import { For, Loading, Show, createEffect, createMemo, createSignal, lazy, onCleanup } from "solid-js";
import { api, getApiTarget, openEventStream, setApiTarget } from "./api";
import {
  IconAlertTriangle,
  IconBranch,
  IconCheck,
  IconChevronDown,
  IconFlask,
  IconFolder,
  IconGitPr,
  IconGlobe,
  IconGrid,
  IconHome,
  IconMenu,
  IconMessage,
  IconPaperclip,
  IconPlus,
  IconSettings,
  IconSparkles,
  IconTerminal,
} from "./icons";
import { type PrReference, extractPrReferences, parsePrUrl, prCacheKey } from "./PrCard";
import type { ThreadInfoPrItem } from "./ThreadInfoDrawer";
import {
  type KeybindActionId,
  type KeybindMap,
  type KeybindWhenContext,
  formatChord,
  loadKeybinds,
  matchesAction,
  resetAllKeybinds,
  saveKeybinds,
} from "./keybinds";
import { attachModalFocusTrap } from "./modalFocus";
import { MachineSwitcher } from "./MachineSwitcher";
import type { VerticalTabsFilter } from "./ThreadTabsSidebar";
import {
  BASE_WORKSPACES,
  type ClosedPaneEntry,
  DRAFTS_STORAGE_KEY,
  type DraftState,
  type DragPayload,
  HOME_WS,
  LAYOUT_STORAGE_KEY,
  OVERVIEW_BASE_HEIGHT,
  OVERVIEW_SCALE,
  WS_MODEL_PREFS_KEY,
  type WsModelPref,
  ensureHomeAtTop,
  isVirtualPaneId,
  loadSavedDrafts,
  loadSavedLayout,
  loadWsModelPrefs,
  makeColId,
  nextWidthFromPresets,
  overviewBaseWidth,
} from "./stripState";
import {
  type BuiltinSlashCommand,
  type ContextTag,
  MentionComposer,
  buildTaggedPrompt,
  cleanPromptText,
} from "./MentionMenu";
import { EffortModePicker, MODEL_OPTIONS, ModePicker, ModelPicker } from "./ModelPicker";
import type { TurnCheckpointItem } from "./DiffPane";
import type { ImportCategory, ImportInitialSource } from "./ImportModal";
import type { SharedBrowserUpdate } from "./PreviewPane";
import type { SettingsTabId } from "./SettingsModal";
import { playAttentionChime, playDoneChime } from "./sound";
import { cancelSpringScroll, isSpringScrolling, springScrollTo } from "./spring";
import {
  ALL_WIDTH_PRESETS,
  type AppearancePrefs,
  THEMES,
  applyAppearance,
  loadAppearance,
  saveAndApplyAppearance,
} from "./themes";
import { type SideChatSummaryItem, ThreadPane, clearThreadColumnCaches, statusMeta } from "./ThreadColumn";
import { VoiceInputButton } from "./VoiceInput";

// Lazy-loaded heavy modals & secondary panes to cut initial JS parse/eval roughly in half
const ThreadTabsSidebar = lazy(() => import("./ThreadTabsSidebar"), { export: "ThreadTabsSidebar" });
const CommandPalette = lazy(() => import("./CommandPalette"), { export: "CommandPalette" });
const SnoozeModal = lazy(() => import("./SnoozeModal"), { export: "SnoozeModal" });

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function isSafeFloatingPreviewUrl(raw: string | null | undefined): boolean {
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
const DiffPane = lazy(() => import("./DiffPane"), { export: "DiffPane" });
const FilesPane = lazy(() => import("./FilesPane"), { export: "FilesPane" });
const PreviewPane = lazy(() => import("./PreviewPane"), { export: "PreviewPane" });
const ConnectModal = lazy(() => import("./ConnectModal"), { export: "ConnectModal" });
const ImportModal = lazy(() => import("./ImportModal"), { export: "ImportModal" });
const OpenThreadModal = lazy(() => import("./OpenThreadModal"), { export: "OpenThreadModal" });
const ComputerUsePane = lazy(() => import("./ComputerUsePane"), { export: "ComputerUsePane" });
const ImagePane = lazy(() => import("./ImagePane"), { export: "ImagePane" });
const PrPane = lazy(() => import("./PrPane"), { export: "PrPane" });
const ProjectCreatorModal = lazy(() => import("./ProjectCreatorModal"), { export: "ProjectCreatorModal" });
const SettingsModal = lazy(() => import("./SettingsModal"), { export: "SettingsModal" });
const TerminalPane = lazy(() => import("./TerminalPane"), { export: "TerminalPane" });
const CheatsheetModal = lazy(() => import("./CheatsheetModal"), { export: "CheatsheetModal" });
const UsageDashboardModal = lazy(() => import("./UsageDashboardModal"), { export: "UsageDashboardModal" });
const PullRequestsModal = lazy(() => import("./PullRequestsModal"), { export: "PullRequestsModal" });
const IssuesModal = lazy(() => import("./IssuesModal"), { export: "IssuesModal" });
const ThemeEditorModal = lazy(() => import("./ThemeEditorModal"), { export: "ThemeEditorModal" });
const GuestShareModal = lazy(() => import("./GuestView"), { export: "GuestShareModal" });
const WelcomeWizard = lazy(() => import("./WelcomeWizard"), { export: "WelcomeWizard" });
const RecentThreadsOverlay = lazy(() => import("./RecentThreadsOverlay"), { export: "RecentThreadsOverlay" });
const DevicePane = lazy(() => import("./DevicePane"), { export: "DevicePane" });
import { ReadAloudBar } from "./VoiceInput";
const ImageLightboxModal = lazy(() => import("./ImageLightboxModal"), { export: "ImageLightboxModal" });
const QuickLaunchModal = lazy(() => import("./QuickLaunchModal"), { export: "QuickLaunchModal" });
const BroadcastModal = lazy(() => import("./BroadcastModal"), { export: "BroadcastModal" });
import type { BroadcastTarget } from "./BroadcastModal";
import { ContextMenu } from "./ContextMenu";
import { ReconnectBanner } from "./ReconnectBanner";
import { safeHttpUrl } from "./urlSafety";
import {
  importSourceLabel,
  type BudgetStatusResponse,
  type ColumnWidthPreset,
  ConnectionRecord,
  EventRecord,
  type IssueSummary,
  type LinkedRemoteHost,
  StripColumn,
  ProviderStatus,
  type RaceEntryResult,
  type RepoDuetConfig,
  RunDetailResponse,
  RunRecord,
  type StepRecord,
  TerminalInfo,
  UsageSummaryResponse,
  WorkflowFileInfo,
  WorkspacePreset,
} from "./types";

export function App() {
  return <AppMain />;
}

function AppMain() {
  const [connected, setConnected] = createSignal(false);
  const [initialBootDone, setInitialBootDone] = createSignal(false);
  const [serverUpdated, setServerUpdated] = createSignal(false);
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
    void api
      .budgetStatus()
      .then((b) => setBudgetStatus(b))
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
  const [workspaceDirs, setWorkspaceDirs] = createSignal<Record<string, string>>(
    { ...(savedLayout?.workspaceDirs ?? { main: ".", review: "." }), [HOME_WS]: "" },
  );
  const [sideMeta, setSideMeta] = createSignal<
    Record<string, { parentRunId: string; parentTitle: string }>
  >(savedLayout?.sideMeta ?? {});
  const [minimizedSideIds, setMinimizedSideIds] = createSignal<string[]>(
    savedLayout?.minimizedSideIds ?? [],
  );
  const [minimizedThreadIds, setMinimizedThreadIds] = createSignal<string[]>(
    savedLayout?.minimizedThreadIds ?? [],
  );
  const [removedWorkspaces, setRemovedWorkspaces] = createSignal<string[]>(
    savedLayout?.removedWorkspaces ?? [],
  );
  const [sideDockOpen, setSideDockOpen] = createSignal(false);
  const [minimizedDockOpen, setMinimizedDockOpen] = createSignal(false);
  const [stripScrollTick, setStripScrollTick] = createSignal(0);

  // Quick Spin-Up launcher (Alt+X) — pick any row and spin up a chat without leaving your spot
  const [quickLaunchOpen, setQuickLaunchOpen] = createSignal(false);
  const [quickLaunchWs, setQuickLaunchWs] = createSignal<string>(HOME_WS);
  const [quickLaunchPrompt, setQuickLaunchPrompt] = createSignal("");
  const [quickLaunchTags, setQuickLaunchTags] = createSignal<ContextTag[]>([]);
  const [quickLaunchProvider, setQuickLaunchProvider] = createSignal("");
  const [quickLaunchModel, setQuickLaunchModel] = createSignal("");
  const [quickLaunchEffort, setQuickLaunchEffort] = createSignal("");
  const [quickLaunchMode, setQuickLaunchMode] = createSignal("");
  const [quickLaunchWorktree, setQuickLaunchWorktree] = createSignal(false);
  const [quickLaunchBackground, setQuickLaunchBackground] = createSignal(false);
  const [quickLaunchSending, setQuickLaunchSending] = createSignal(false);
  const [quickCompareMode, setQuickCompareMode] = createSignal(false);
  const [quickCompareKeys, setQuickCompareKeys] = createSignal<string[]>([]);
  const [quickRaceWorktree, setQuickRaceWorktree] = createSignal(true);
  const [quickRaceAutoVerify, setQuickRaceAutoVerify] = createSignal(true);
  const [compareGroups, setCompareGroups] = createSignal<Record<string, string[]>>({});
  const [raceScorecards, setRaceScorecards] = createSignal<Record<string, RaceEntryResult[]>>({});
  const [raceScoreLoading, setRaceScoreLoading] = createSignal(false);
  const [raceAdoptingId, setRaceAdoptingId] = createSignal("");
  const [homeQuickPrompt, setHomeQuickPrompt] = createSignal("");
  const [homeIssues, setHomeIssues] = createSignal<IssueSummary[]>([]);
  const [homeIssuesLoading, setHomeIssuesLoading] = createSignal(false);
  const [homeIssuesLoaded, setHomeIssuesLoaded] = createSignal(false);
  const [homeIssuesErr, setHomeIssuesErr] = createSignal("");
  const [homeQuickSending, setHomeQuickSending] = createSignal(false);
  const [lastAttentionRunId, setLastAttentionRunId] = createSignal<string>("");
  const [railPeekOpen, setRailPeekOpen] = createSignal(false);
  const [railHidden, setRailHidden] = createSignal(
    safeStorageGet("duet.ui.railHidden") === "1",
  );
  let railPeekTimer: number | null = null;
  let railPeekSuppressUntil = 0;
  const openRailPeek = () => {
    if (performance.now() < railPeekSuppressUntil) return;
    if (railPeekTimer !== null) {
      window.clearTimeout(railPeekTimer);
      railPeekTimer = null;
    }
    setRailPeekOpen(true);
  };
  const scheduleCloseRailPeek = () => {
    if (railPeekTimer !== null) window.clearTimeout(railPeekTimer);
    railPeekTimer = window.setTimeout(() => {
      railPeekTimer = null;
      setRailPeekOpen(false);
    }, 150);
  };
  const toggleRailHidden = () => {
    if (railPeekTimer !== null) {
      window.clearTimeout(railPeekTimer);
      railPeekTimer = null;
    }
    railPeekSuppressUntil = performance.now() + 280;
    setRailPeekOpen(false);
    setRailHidden((v) => {
      const next = !v;
      try {
        localStorage.setItem("duet.ui.railHidden", next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  const [topbarHidden, setTopbarHidden] = createSignal(
    safeStorageGet("duet.ui.topbarHidden") === "1",
  );
  const [topbarPeekOpen, setTopbarPeekOpen] = createSignal(false);
  let topbarPeekTimer: number | null = null;
  let topbarPeekSuppressUntil = 0;
  const openTopbarPeek = () => {
    if (performance.now() < topbarPeekSuppressUntil) return;
    if (topbarPeekTimer !== null) {
      window.clearTimeout(topbarPeekTimer);
      topbarPeekTimer = null;
    }
    setTopbarPeekOpen(true);
  };
  const scheduleCloseTopbarPeek = () => {
    if (topbarPeekTimer !== null) window.clearTimeout(topbarPeekTimer);
    topbarPeekTimer = window.setTimeout(() => {
      topbarPeekTimer = null;
      setTopbarPeekOpen(false);
    }, 170);
  };
  const toggleTopbarHidden = () => {
    if (topbarPeekTimer !== null) {
      window.clearTimeout(topbarPeekTimer);
      topbarPeekTimer = null;
    }
    topbarPeekSuppressUntil = performance.now() + 280;
    setTopbarPeekOpen(false);
    setTopbarHidden((v) => {
      const next = !v;
      try {
        localStorage.setItem("duet.ui.topbarHidden", next ? "1" : "0");
      } catch {}
      return next;
    });
  };
  const [projectCreatorOpen, setProjectCreatorOpen] = createSignal(false);
  const [projectCreatorTab, setProjectCreatorTab] = createSignal<"open" | "create">("open");
  const [importModalOpen, setImportModalOpen] = createSignal(false);
  const [threadInfoOpenByRun, setThreadInfoOpenByRun] = createSignal<Record<string, boolean>>({});
  const [openThreadOpen, setOpenThreadOpen] = createSignal(false);
  const [openThreadQuery, setOpenThreadQuery] = createSignal("");
  const [openThreadTab, setOpenThreadTab] = createSignal<"all" | "working" | "settled" | "external">("all");
  const triggerOpenThread = (
    initialQ = "",
    initialTab: "all" | "working" | "settled" | "external" = "all",
  ) => {
    setOpenThreadQuery(initialQ);
    setOpenThreadTab(initialTab);
    setOpenThreadOpen(true);
  };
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
  const [deviceHubOpen, setDeviceHubOpen] = createSignal(false);
  const [guestShareTarget, setGuestShareTarget] = createSignal<{ runId: string; title: string } | null>(null);
  const [floatingPreviewUrl, setFloatingPreviewUrl] = createSignal<string | null>(null);
  const [recentOverlayOpen, setRecentOverlayOpen] = createSignal(false);
  const [recentSelectedIdx, setRecentSelectedIdx] = createSignal(0);
  const [recentRunIds, setRecentRunIds] = createSignal<string[]>([]);
  const [linkedRemotes, setLinkedRemotes] = createSignal<LinkedRemoteHost[]>([]);
  const [activeRemote, setActiveRemote] = createSignal<{
    id: string;
    name: string;
    url: string;
  } | null>(null);
  const [machineMenuOpen, setMachineMenuOpen] = createSignal(false);
  const [switchingMachine, setSwitchingMachine] = createSignal(false);
  const [streamEpoch, setStreamEpoch] = createSignal(0);
  const [sharedBrowser, setSharedBrowser] = createSignal<SharedBrowserUpdate | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = createSignal(false);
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
  const [railDropWs, setRailDropWs] = createSignal("");
  const [vtabsDragRunId, setVtabsDragRunId] = createSignal("");
  const [vtabsDropWs, setVtabsDropWs] = createSignal("");
  const [vtabsDropRunId, setVtabsDropRunId] = createSignal("");
  const [vtabsDragWs, setVtabsDragWs] = createSignal("");
  const [vtabsDropWsPos, setVtabsDropWsPos] = createSignal<{ ws: string; pos: "before" | "after" } | null>(null);
  const [pointerDrag, setPointerDrag] = createSignal<{
    kind: "ov-col" | "ov-ws" | "strip-col" | "vtab-run" | "vtabs-ws";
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
    void api
      .syncStateGet()
      .then((remote) => {
        const hasRemoteWs =
          remote.version > 0 && Boolean(remote.workspaces_json) && remote.workspaces_json !== "[]";
        let applied: { ws: string[]; dirs: Record<string, string>; activeWs: string } | null = null;
        if (hasRemoteWs) {
          applied = applyRemoteSyncState(JSON.stringify(remote), isInitialBoot);
          // If the server returned non-empty workspaces that failed to parse/apply,
          // do not enable sync writes or overwrite server state with local defaults.
          if (!applied) return;
        }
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
      if (!syncBootstrapped) return;
      if (sig === lastSyncedSig) return;
      lastSyncedSig = sig;
      if (syncSaveTimer) clearTimeout(syncSaveTimer);
      syncSaveTimer = setTimeout(() => {
        syncSaveTimer = null;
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

  const openProjectCreator = (initialTab: "open" | "create" = "open") => {
    setWsMenuOpen(false);
    setNewMenuOpen(false);
    setProjectCreatorTab(initialTab);
    setProjectCreatorOpen(true);
  };

  const openImportModal = (category?: ImportCategory, source?: ImportInitialSource) => {
    setWsMenuOpen(false);
    setNewMenuOpen(false);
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
            prev.map((r) => (r.id === first.run_id ? { ...r, archived: false } : r)),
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

  const wsUnreadCount = (ws: string) => {
    const u = unreadRunIds();
    if (u.length === 0) return 0;
    const uSet = new Set(u);
    let n = 0;
    for (const r of runs()) {
      if (!r.archived && r.thread_kind !== "subagent" && (r.workspace || "main") === ws && uSet.has(r.id)) {
        n += 1;
      }
    }
    return n;
  };

  const wsDefaultWorktree = (ws: string): boolean => {
    if (isHomeWorkspace(ws)) return false;
    return Boolean(wsModelPrefs()[ws]?.defaultWorktree);
  };

  const wsDefaultModelPref = (ws: string): WsModelPref => {
    const saved = wsModelPrefs()[ws];
    return {
      provider: saved?.provider || defaultProvider(),
      model: saved?.model ?? "",
      effort: saved?.effort ?? defaultEffortSetting(),
      mode: saved?.mode || defaultModeSetting(),
      defaultWorktree: Boolean(saved?.defaultWorktree),
    };
  };

  const rememberWsModelPref = (ws: string, patch: Partial<WsModelPref>) => {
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
    if (overviewMode()) {
      scrollOvToTarget(ws);
    }
  };
  const [notifyEnabled, setNotifyEnabled] = createSignal<boolean>(
    safeStorageGet("duet.notify") === "1",
  );
  const [drafts, setDrafts] = createSignal<Record<string, DraftState>>(loadSavedDrafts());
  const [terminalsMap, setTerminalsMap] = createSignal<Record<string, TerminalInfo>>({});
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
  const [lightboxImage, setLightboxImage] = createSignal<{ url: string; name: string } | null>(null);

  // Modes: Normal Workspace Strip | Single-Thread Focus Mode (Alt+F) | Expanded-Out Overview (Alt+O)
  const [overviewMode, setOverviewMode] = createSignal(false);
  const [overviewMounted, setOverviewMounted] = createSignal(false);
  const [overviewClosing, setOverviewClosing] = createSignal(false);
  const [overviewAnim, setOverviewAnim] = createSignal(false);
  const [overviewSettled, setOverviewSettled] = createSignal(false);
  const [ovExitOrigin, setOvExitOrigin] = createSignal<string>("");
  let overviewCloseTimer: ReturnType<typeof setTimeout> | null = null;
  let overviewSettleTimer: ReturnType<typeof setTimeout> | null = null;
  const [zenFocusMode, setZenFocusMode] = createSignal(false);
  const [quickSnoozeTarget, setQuickSnoozeTarget] = createSignal<{ runId: string; title: string } | null>(null);

  // Named Workspace Switcher / Creator Popover
  const [wsMenuOpen, setWsMenuOpen] = createSignal(false);
  const [wsCreateOpen, setWsCreateOpen] = createSignal(false);
  const [newWsName, setNewWsName] = createSignal("");
  const [newWsDir, setNewWsDir] = createSignal("");
  let wsInputRef: HTMLInputElement | undefined;

  // Sleek "+ New" split dropdown menu, Column Layout menu, & Attention Inbox
  const [newMenuOpen, setNewMenuOpen] = createSignal(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = createSignal(false);
  const [attentionInboxOpen, setAttentionInboxOpen] = createSignal(false);
  const [homeMode, setHomeMode] = createSignal<"conductor" | "default">(
    safeStorageGet("duet.home.mode") === "default" ? "default" : "conductor",
  );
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
  const [defaultEffortSetting, setDefaultEffortSetting] = createSignal("");
  const [defaultModeSetting, setDefaultModeSetting] = createSignal("default");
  const [autoMinimizeSides, setAutoMinimizeSides] = createSignal(false);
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

  const updateKeybind = (action: KeybindActionId, chord: string) => {
    setKeybinds((prev) => {
      const next = { ...prev, [action]: chord };
      saveKeybinds(next);
      return next;
    });
  };

  const resetKeybinds = () => {
    const def = resetAllKeybinds();
    setKeybinds(def);
  };

  // Drag-and-Drop in Overview (columns & workspace rows)
  const [dragging, setDragging] = createSignal<DragPayload | null>(null);
  const [dropTargetWs, setDropTargetWs] = createSignal<string>("");
  const [dropTargetCol, setDropTargetCol] = createSignal<string>("");
  const [draggingWs, setDraggingWs] = createSignal<string | null>(null);
  const [dropWsTarget, setDropWsTarget] = createSignal<{
    ws: string;
    pos: "before" | "after";
  } | null>(null);
  const [ctrlPeek, setCtrlPeek] = createSignal(false);
  let ctrlPeekTimer: number | null = null;
  const [altPeek, setAltPeek] = createSignal(false);
  let altPeekTimer: number | null = null;
  let sidebarJumpFn: ((idx1Based: number) => boolean) | null = null;

  // Command Palette / Code Lab modal
  const [modalOpen, setModalOpen] = createSignal(false);
  const [modalMode, setModalMode] = createSignal<"palette" | "lab">("palette");
  const [toastState, setToastState] = createSignal<{
    text: string;
    undoLabel?: string;
    onUndo?: () => void;
    actionLabel?: string;
    onClick?: () => void;
  } | null>(null);
  const [nowMs, setNowMs] = createSignal(Date.now());

  // Settle Drawer (Working / Settled), Usage Popover, Workspace Presets, Remote Connections & Queued Follow-ups
  const [settledDrawerOpen, setSettledDrawerOpen] = createSignal(
    safeStorageGet("duet.ui.vtabsPinned") === "1",
  );
  const [vtabsPinned, setVtabsPinned] = createSignal(
    safeStorageGet("duet.ui.vtabsPinned") === "1",
  );
  const toggleVtabsPinned = () => {
    setVtabsPinned((v) => {
      const next = !v;
      try {
        localStorage.setItem("duet.ui.vtabsPinned", next ? "1" : "0");
      } catch {}
      if (next) setSettledDrawerOpen(true);
      return next;
    });
  };
  const [settledTab, setSettledTab] = createSignal<VerticalTabsFilter>("inbox");
  const [liveColWidths, setLiveColWidths] = createSignal<Record<string, ColumnWidthPreset>>({});
  const [liveActivityHints, setLiveActivityHints] = createSignal<Record<string, string>>({});
  const [settledSearch, setSettledSearch] = createSignal("");
  const [usageSummary, setUsageSummary] = createSignal<UsageSummaryResponse | null>(null);
  const [remoteConnections, setRemoteConnections] = createSignal<ConnectionRecord[]>([]);
  const [workspacePresets, setWorkspacePresets] = createSignal<Record<string, WorkspacePreset>>({});
  const [queuedByRun, setQueuedByRun] = createSignal<Record<string, string[]>>({});

  const colElementRefs = new Map<string, HTMLElement>();
  const ovRibbonRefs = new Map<string, HTMLElement>();
  const ovStripRefs = new Map<string, HTMLDivElement>();
  const ovSlotRefs = new Map<string, HTMLDivElement>();
  let ovContainerRef: HTMLDivElement | undefined;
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
  let widthGlideTimer: number | null = null;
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
    const ae = document.activeElement as HTMLElement | null;
    if (!ae || ae === document.body) return;
    const aeCol = ae.closest(".strip-col, .strip-col-warm");
    if (!aeCol) return;
    const targetEl = colElementRefs.get(targetColId);
    if (targetEl && aeCol === targetEl) return;
    ae.blur();
  };

  const findFocusedComposerTextarea = (colId = focusedColId()): HTMLTextAreaElement | null => {
    if (overviewMode()) return null;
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
    blurStaleColumnInput(colId);
    const seq = ++focusComposerSeq;
    const tryFocus = (attempt = 0) => {
      if (seq !== focusComposerSeq) return;
      if (ws !== activeWorkspace() || overviewMode()) return;
      if (focusedColId() !== colId) return;
      if (document.querySelector(".modal-backdrop")) return;
      const ae = document.activeElement as HTMLElement | null;
      const aeIsEditable =
        !!ae &&
        (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable);
      if (
        ae?.closest(".modal-backdrop, .glass-menu") ||
        (aeIsEditable && ae?.closest(".vtabs-sidebar, .chrome-bar, .ctrl-row-hud"))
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

  const scrollOvStrip = (ws: string, direction: -1 | 1) => {
    const el = ovStripRefs.get(ws);
    if (!el) return;
    const step = Math.max(360, Math.round(el.clientWidth * 0.72));
    springScrollTo(el, "left", el.scrollLeft + direction * step, { omega: 34 });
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
  const showError = (msg: string) => showToast(msg);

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

  // Dynamic workspace list: always ensures one empty workspace at the bottom
  const visibleWorkspaces = createMemo(() => {
    const list = [...workspaces()];
    const last = list[list.length - 1];
    if (!last || (columnsByWs()[last] ?? []).length > 0) {
      let n = list.length + 1;
      while (list.includes(`ws-${n}`)) n += 1;
      list.push(`ws-${n}`);
    }
    return list;
  });

  const runsById = createMemo(() => {
    const map = new Map<string, RunRecord>();
    for (const r of runs()) map.set(r.id, r);
    return map;
  });

  const shallowRecordEquals = (a: Record<string, string>, b: Record<string, string>) => {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (let i = 0; i < aKeys.length; i++) {
      const k = aKeys[i];
      if (a[k] !== b[k]) return false;
    }
    return true;
  };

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

  const parkedRunIdSet = createMemo(() => new Set(minimizedThreadIds()));
  const unreadRunIdSet = createMemo(() => new Set(unreadRunIds()));

  const allOpenStripRunIds = createMemo(() => {
    const s = new Set<string>();
    const map = columnsByWs();
    for (const ws of Object.keys(map)) {
      for (const c of map[ws] ?? []) {
        for (const id of c.runIds) {
          if (!isVirtualPaneId(id)) s.add(id);
        }
      }
    }
    return s;
  });

  // Cross-project Live threads surfaced directly inside the ⌂ Home row:
  // every running, waiting_input, waiting_approval, rate_limited, failed, or unread thread
  // across all repos appears right on Home (alongside native Home Conductor threads).
  const liveRunEntries = createMemo(() => {
    const unread = unreadRunIdSet();
    const stMap = liveStatusById();
    const urgent: Array<{ run: RunRecord; prio: number }> = [];
    for (const r of runs()) {
      if (r.archived || r.thread_kind === "subagent") continue;
      const st = stMap[r.id] ?? r.status;
      if (st === "waiting_approval" || st === "waiting_input") {
        urgent.push({ run: r, prio: 0 });
      } else if (st === "running") {
        urgent.push({ run: r, prio: 1 });
      } else if (st === "rate_limited" || st === "failed") {
        urgent.push({ run: r, prio: 2 });
      } else if (unread.has(r.id)) {
        urgent.push({ run: r, prio: 3 });
      }
    }
    // Stable tie-breaker (created_at, then id) so two running threads don't swap columns
    // on every 400ms updated_at tick and cause WebKitGTK scroll/repaint flicker.
    urgent.sort(
      (a, b) =>
        a.prio - b.prio ||
        (b.run.created_at || 0) - (a.run.created_at || 0) ||
        a.run.id.localeCompare(b.run.id),
    );
    return { runs: urgent.map((u) => u.run), activeCount: urgent.length };
  });

  const liveActiveCount = createMemo(() => liveRunEntries().activeCount);

  const homeCombinedColumns = createMemo<StripColumn[]>(() => {
    const nativeCols = columnsByWs()[HOME_WS] ?? [];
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
      liveCols.push({
        id: colId,
        runIds: [r.id],
        activePane: 0,
        width: widths[colId] ?? defW,
      });
    }
    return [...nativeCols, ...liveCols];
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
  };

  // Viewport-aware strip virtualization: allows ALL workspace threads (100+) on the workspace strip
  // while only mounting full <ThreadPane> DOM trees + fetching details for visible & nearby columns.
  // Keeps a small sticky LRU per workspace so gently scrolling never unmounts/remounts columns (0 flicker).
  const stickyHydratedByWs = new Map<string, string[]>();
  const hydratedColIds = createMemo<Set<string>>(
    () => {
      void stripScrollTick();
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
          const container = getActiveStrip();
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
          // Preserve up to 8 recently hydrated columns in this workspace to eliminate edge-scroll flash
          const prevSticky = (stickyHydratedByWs.get(curWs) ?? []).filter((id) => validIds.has(id));
          const mergedSticky = [...out, ...prevSticky.filter((id) => !out.has(id))].slice(0, 8);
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
        if (r.archived) {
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

  // PERF-1: Single O(R) per-workspace running/attention counts memo over runs() + liveStatusById()
  const wsStatusCounts = createMemo(() => {
    const stMap = liveStatusById();
    const byWs = new Map<string, { running: number; attn: number }>();
    for (const r of runs()) {
      if (r.archived || r.thread_kind === "subagent") continue;
      const ws = r.workspace || "main";
      let rec = byWs.get(ws);
      if (!rec) {
        rec = { running: 0, attn: 0 };
        byWs.set(ws, rec);
      }
      const s = stMap[r.id] ?? r.status;
      if (s === "running") {
        rec.running += 1;
      } else if (s === "waiting_approval" || s === "waiting_input" || s === "rate_limited" || s === "failed") {
        rec.attn += 1;
      }
    }
    return byWs;
  });

  const activeWsPreset = createMemo(() => workspacePresets()[activeWorkspace()] ?? null);

  const activeWsOpenRunIds = createMemo(() => {
    const s = new Set<string>();
    for (const c of activeColumns()) {
      for (const id of c.runIds) {
        if (!isVirtualPaneId(id)) s.add(id);
      }
    }
    return s;
  });

  // Exact set of run IDs currently hydrated in the visible viewport (or focused in Zen mode).
  // Keeps LRU eviction & SSE run_synced refetches strictly O(visible columns) instead of O(all 100+ columns).
  const hydratedRunIds = createMemo<Set<string>>(
    () => {
      const s = new Set<string>();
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

  const glideToColumn = (colId: string, instant = false) => {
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
      const mode = appearance().centerFocused;
      const cs = getComputedStyle(container);
      const padL = parseFloat(cs.paddingLeft) || 8;
      const padR = parseFloat(cs.paddingRight) || 8;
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

      let targetLeft: number | null = null;
      if (isFullCol) {
        // 100% columns always snap flush & centered into the viewport
        targetLeft = centeredLeft;
      } else if (fits && isSideBySideCol) {
        // Already sitting completely in view beside another column — keep both steady instead of yanking to center
        targetLeft = null;
      } else if (mode === "always") {
        targetLeft = centeredLeft;
      } else if (mode === "on-overflow") {
        if (!fits) {
          // Frame side-by-side pairs flush edge-to-edge; center standalone or wide columns
          targetLeft = isSideBySideCol ? minimalLeft : centeredLeft;
        }
      } else {
        // "never": only scroll minimally when column clips out of view
        if (!fits) {
          targetLeft = minimalLeft;
        }
      }
      if (targetLeft !== null) {
        animateStripScroll(container, targetLeft, instant);
      }
      setStripScrollTick((t) => t + 1);
      scheduleStripHydrate();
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

  const [widthAnimColId, setWidthAnimColId] = createSignal<string | null>(null);
  // Re-center after a column width preset changes (accounts for the 155ms CSS width transition)
  const glideAfterWidthChange = (colId: string) => {
    setWidthAnimColId(colId);
    glideToColumn(colId);
    if (widthGlideTimer !== null) window.clearTimeout(widthGlideTimer);
    widthGlideTimer = window.setTimeout(() => {
      widthGlideTimer = null;
      setWidthAnimColId(null);
      if (focusedColId() === colId && !overviewMode() && !zenFocusMode()) {
        glideToColumn(colId);
      }
    }, 180);
  };

  // Measure the strip's exact inner width so 50% (2 cols) and 100% (1 col) fill the full window cleanly
  // across WebKitGTK and Chromium regardless of sidebar/rail/gap toggles.
  createEffect(
    () => [
      activeWorkspace(),
      appearance().columnGaps,
      railHidden(),
      vtabsPinned(),
      settledDrawerOpen() && vtabsPinned(),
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
          if (cur && !overviewMode() && !zenFocusMode()) {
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
          }, 190);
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
          }, 185);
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
        if (cur) glideToColumn(cur);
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
  ) => {
    const alreadyFocused = focusedColByWs()[ws] === colId;
    if (!alreadyFocused) {
      setFocusedColByWs((prev) => ({ ...prev, [ws]: colId }));
    }
    const col = columnsForWorkspace(ws).find((c) => c.id === colId);
    if (col && !col.collapsed) {
      for (const id of col.runIds) {
        if (!isVirtualPaneId(id) && !detailsMap()[id]) void ensureRunDetail(id, false);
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
    if (ws === activeWorkspace() && !overviewMode() && !zenFocusMode()) {
      if (!alreadyFocused || forceGlide) {
        glideToColumn(colId);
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
    const targetColId = cols.length > 0 ? (focusedColByWs()[ws] ?? cols[cols.length - 1].id) : "";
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
    setActiveWorkspace(ws);
    recordNavVisit(ws, targetColId);
    setWsMenuOpen(false);
    setWsCreateOpen(false);
    setOverviewMode(false);
    setZenFocusMode(false);
    if (targetColId) {
      glideToColumn(targetColId, true);
      focusColumnComposer(targetColId, ws);
    }
  };

  const goHome = () => goToWorkspace(HOME_WS);

  const createAndSwitchWorkspace = (rawName: string, rawDir = "") => {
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
    setActiveWorkspace(name);
    setWsMenuOpen(false);
    setNewWsName("");
    setNewWsDir("");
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

  const removeWorkspace = (ws: string) => {
    if (ws === HOME_WS) {
      showError("Home is pinned at the top of the workspace stack.");
      return;
    }
    const curList = workspaces();
    if (curList.length <= 2) {
      showError("Keep at least one project workspace.");
      return;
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
          void api.closeTerminal(id).catch(() => {});
          setTerminalsMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        } else if (id.startsWith("files-")) {
          setFilesPanesMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        } else if (id.startsWith("diff-")) {
          setDiffPanesMap((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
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
        } else if (!activeRunIds.includes(id)) {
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
        ? `Removed /${ws} (${activeRunIds.length} thread${activeRunIds.length === 1 ? "" : "s"} moved to Settled)`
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
        setActiveWorkspace(ws);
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
          const prevStepMap = new Map(cur.steps.map((s) => [s.step_id, s]));
          let stepsChanged = cur.steps.length !== incoming.steps.length;
          const mergedSteps = incoming.steps.map((ns, idx) => {
            const os = prevStepMap.get(ns.step_id);
            // Backend persists step.output on step completion, while live SSE chunks stream in RAM.
            // Never wipe in-progress streamed assistant output back to "" during a mid-turn refetch.
            const keepLiveOutput =
              ns.status === "running" &&
              os &&
              os.status === "running" &&
              os.output.length > ns.output.length &&
              (!ns.output || os.output.startsWith(ns.output));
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
          // Preserve any newer SSE-synthesized steps if this fetch started before the steer/chunk arrived
          if (pendingRefetchDetails.has(runId)) {
            const incomingIds = new Set(mergedSteps.map((s) => s.step_id));
            for (const os of cur.steps) {
              if ((os.step_id.startsWith("steer_") || os.status === "running") && !incomingIds.has(os.step_id)) {
                mergedSteps.push(os);
                stepsChanged = true;
              }
            }
          }

          const prevEvMap = new Map(cur.events.map((e) => [e.id, e]));
          let evsChanged = cur.events.length !== incoming.events.length;
          const mergedEvents = incoming.events.map((ne, idx) => {
            const byId = prevEvMap.get(ne.id);
            const oe = byId ?? cur.events[idx];
            if (oe && oe.kind === ne.kind && oe.step_id === ne.step_id && oe.text === ne.text) {
              if (cur.events[idx] !== oe) evsChanged = true;
              return oe;
            }
            evsChanged = true;
            return ne;
          });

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

          const runSame =
            cur.run.status === incoming.run.status &&
            cur.run.title === incoming.run.title &&
            cur.run.updated_at === incoming.run.updated_at &&
            cur.run.finished_at === incoming.run.finished_at &&
            cur.run.archived === incoming.run.archived &&
            cur.run.error === incoming.run.error &&
            cur.run.rate_limit_msg === incoming.run.rate_limit_msg &&
            cur.run.resume_at === incoming.run.resume_at &&
            cur.run.workspace === incoming.run.workspace &&
            cur.run.cwd === incoming.run.cwd;

          const metaSame =
            (cur.total_steps ?? cur.steps.length) === (incoming.total_steps ?? incoming.steps.length) &&
            Boolean(cur.has_earlier_steps) === Boolean(incoming.has_earlier_steps);

          if (runSame && metaSame && !stepsChanged && !evsChanged && !childrenChanged && !promptsChanged) {
            return prev;
          }

          const nextDetail: RunDetailResponse = {
            ...incoming,
            run: runSame ? cur.run : incoming.run,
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
    const det = detailsMap();
    const byId = new Map<string, RunRecord>();
    for (const r of list) byId.set(r.id, r);
    const staleUnhydratedIds: string[] = [];
    for (const [id, d] of Object.entries(det)) {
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
      const d = det[id];
      const hasStaleStep =
        Boolean(d) &&
        r.status !== "running" &&
        r.status !== "queued" &&
        d.steps.some((s) => s.status === "running" || s.status === "pending");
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
      const curDetails = detailsMap();
      const byId = runsById();
      for (const id of ids) {
        const d = curDetails[id];
        if (!d) {
          void ensureRunDetail(id, false);
          continue;
        }
        const rec = byId.get(id);
        if (
          d.run.status === "running" ||
          pendingDbConfirmAfterComplete.has(id) ||
          (rec &&
            (rec.status !== d.run.status ||
              (rec.updated_at || 0) > (d.run.updated_at || 0) ||
              (rec.finished_at || 0) > (d.run.finished_at || 0)))
        ) {
          void ensureRunDetail(id, true);
        }
      }
    },
  );

  const spawnTerminalColumn = async (
    ws = activeWorkspace(),
    cwd?: string,
    sshTarget = "",
    initCmd = "",
  ) => {
    ensureWorkspaceRegistered(ws);
    const dir = (cwd ?? workspaceDirOf(ws)) || ".";
    try {
      const info = await api.createTerminal({ cwd: dir, cols: 90, rows: 30, ssh_target: sshTarget });
      const colId = makeColId();
      setTerminalsMap((prev) => ({ ...prev, [info.id]: info }));
      insertColumnsAfterFocused(ws, [
        {
          id: colId,
          runIds: [info.id],
          activePane: 0,
          width: appearance().defaultToolWidth,
        },
      ]);
      setActiveWorkspace(ws);
      setOverviewMode(false);
      setZenFocusMode(false);
      setWsMenuOpen(false);
      focusColumn(colId, ws);
      if (initCmd.trim()) {
        window.setTimeout(() => {
          void api.terminalInput(info.id, `${initCmd.trim()}\n`).catch(() => {});
        }, 320);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to open terminal");
    }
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
    setWsMenuOpen(false);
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
    setWsMenuOpen(false);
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
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    setWsMenuOpen(false);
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
    setWsMenuOpen(false);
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
    setWsMenuOpen(false);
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
    setWsMenuOpen(false);
    focusColumn(colId, ws);
  };

  const spawnDraftColumn = (
    workflowName = "quick",
    ws = activeWorkspace(),
    prefillPrompt = "",
    sideOf?: DraftState["sideOf"],
    overrideCwd?: string,
    forceWorktree?: boolean,
  ) => {
    ensureWorkspaceRegistered(ws);
    const draftId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colId = makeColId();
    const pref = wsDefaultModelPref(ws);
    const draftCwd = overrideCwd || workspaceDirOf(ws);
    const defaultWt = forceWorktree ?? (!sideOf && wsDefaultWorktree(ws));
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
        sideOf,
      },
    }));
    // Apply repo-level .duet.dcf defaults (provider/model/effort) when present
    if (draftCwd && draftCwd !== ".") {
      void loadRepoConfig(draftCwd).then((rc) => {
        if (!rc?.found) return;
        setDrafts((prev) => {
          const cur = prev[draftId];
          if (!cur) return prev;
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
    }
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
    setWsMenuOpen(false);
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
      setWsMenuOpen(false);
      requestAnimationFrame(() => {
        const el = document.querySelector(`[data-draft-input="${botId}"]`) as HTMLTextAreaElement | null;
        el?.focus();
      });
      return;
    }

    const draftId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const insertIdx = Math.min(targetCol.runIds.length, (targetCol.activePane ?? 0) + 1);
    setDrafts((prev) => ({ ...prev, [draftId]: makeDraftEntry() }));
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
    setWsMenuOpen(false);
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
    } else if (cmd === "lab") {
      setModalMode("lab");
      setModalOpen(true);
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
    const minSet = new Set([...minimizedSideIds(), ...minimizedThreadIds()]);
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
            if (seenRunIds.has(id) || minSet.has(id) || (!isVirtualPaneId(id) && !activeIds.has(id))) {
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
              if (!seenRunIds.has(id) && !minSet.has(id) && (isVirtualPaneId(id) || activeIds.has(id))) {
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
          if (!placed.has(r.id) && !minSet.has(r.id)) {
            deferredRunCreatedSync = true;
            break;
          }
        }
        computedCols = anyChanged ? next : prev;
        return computedCols;
      }
      // Place ALL non-archived, non-minimized runs (including all imported threads) onto their workspace strip;
      // horizontal viewport virtualization keeps 100+ columns smooth at 60fps.
      const ordered = [...activeRuns].reverse();
      const addedByWs = new Map<string, StripColumn[]>();
      for (const r of ordered) {
        if (placed.has(r.id) || minSet.has(r.id)) continue;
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

  const minimizeSideChat = (paneId: string, ws = activeWorkspace()) => {
    setMinimizedSideIds((prev) => (prev.includes(paneId) ? prev : [...prev, paneId]));
    setColumnsByWs((prev) => {
      const list = [...(prev[ws] ?? [])];
      const nextList: StripColumn[] = [];
      for (const c of list) {
        const rem = c.runIds.filter((id) => id !== paneId);
        if (rem.length > 0) {
          nextList.push({ ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) });
        }
      }
      return { ...prev, [ws]: nextList };
    });
  };

  const restoreSideChat = (paneId: string) => {
    setMinimizedSideIds((prev) => prev.filter((id) => id !== paneId));
    setSideDockOpen(false);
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
    const out: PrReference[] = [];
    const seen = new Set<string>();
    const push = (ref: PrReference) => {
      const k = prCacheKey(ref);
      if (seen.has(k)) return;
      seen.add(k);
      out.push(ref);
    };
    for (const ev of d.events ?? []) {
      if (!ev.text) continue;
      if (ev.kind === "pr_opened" || ev.kind === "pr_linked") {
        let ref: PrReference | null = null;
        try {
          const parsed = JSON.parse(ev.text) as { url?: string; title?: string; draft?: boolean };
          if (parsed?.url) {
            const p = parsePrUrl(parsed.url);
            if (p) ref = { ...p, titleHint: parsed.title || undefined, draftHint: Boolean(parsed.draft) };
          }
        } catch {}
        if (!ref) ref = parsePrUrl(ev.text);
        if (ref) push(ref);
      } else if (ev.kind === "command" || ev.kind === "tool" || ev.kind === "info") {
        for (const r of extractPrReferences(ev.text)) push(r);
      }
    }
    for (const st of d.steps ?? []) {
      if (st.output) {
        for (const r of extractPrReferences(st.output)) push(r);
      }
    }
    detailPrCache.set(d, out);
    return out;
  };

  const EMPTY_SUBAGENT_RUNS: RunRecord[] = [];
  const EMPTY_SIDE_CHATS: SideChatSummaryItem[] = [];
  const EMPTY_SIDE_CHAT_PRS: ThreadInfoPrItem[] = [];

  const subagentsByParentMap = createMemo(() => {
    const map = new Map<string, RunRecord[]>();
    for (const r of runs()) {
      if (r.thread_kind === "subagent" && r.parent_run_id) {
        const list = map.get(r.parent_run_id);
        if (list) list.push(r);
        else map.set(r.parent_run_id, [r]);
      }
    }
    return map;
  });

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
    const minSet = new Set(minimizedSideIds());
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
        minimized: minSet.has(r.id),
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
        minimized: minSet.has(d.id),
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

  const focusedThreadInfoSummary = createMemo(() => {
    void runStatusVersion();
    const fCol = focusedCol();
    const fPane = fCol ? fCol.runIds[fCol.activePane] ?? fCol.runIds[0] : "";
    let targetRunId = fPane && !isVirtualPaneId(fPane) ? fPane : "";
    if (!targetRunId && fPane.startsWith("pr-")) {
      targetRunId = prPanesMap()[fPane]?.sourceRunId || "";
    }
    if (!targetRunId) return null;
    const detail = detailsCache.get(targetRunId);
    const sideList = sideChatsForParent(targetRunId);
    const prKeys = new Set<string>();
    for (const p of extractPrsFromDetail(detail)) prKeys.add(prCacheKey(p));
    for (const sp of sideChatPrsForList(sideList)) prKeys.add(prCacheKey(sp.pr));

    const subIds = new Set<string>();
    let liveSubs = 0;
    for (const r of subagentsByParentMap().get(targetRunId) ?? EMPTY_SUBAGENT_RUNS) {
      subIds.add(r.id);
      const st = detailsCache.get(r.id)?.run.status ?? r.status;
      if (st === "running" || st === "pending" || st === "waiting_approval" || st === "waiting_input") {
        liveSubs += 1;
      }
    }
    for (const ch of detail?.children ?? []) {
      if (ch.run.thread_kind === "subagent" && !subIds.has(ch.run.id)) {
        subIds.add(ch.run.id);
        const st = ch.run.status;
        if (st === "running" || st === "pending" || st === "waiting_approval" || st === "waiting_input") {
          liveSubs += 1;
        }
      }
    }

    return {
      runId: targetRunId,
      open: Boolean(threadInfoOpenByRun()[targetRunId]),
      prCount: prKeys.size,
      sideCount: sideList.length,
      subCount: subIds.size,
      liveSubs,
      total: prKeys.size + sideList.length + subIds.size,
    };
  });

  const allWorkspaceSideChats = createMemo<Array<SideChatSummaryItem & { parentTitle: string }>>(() => {
    const ws = activeWorkspace();
    const minSet = new Set(minimizedSideIds());
    const out: Array<SideChatSummaryItem & { parentTitle: string }> = [];
    for (const r of runs()) {
      if (r.archived || (r.workspace || "main") !== ws) continue;
      const meta = sideMeta()[r.id];
      if (r.thread_kind !== "side" && !meta) continue;
      out.push({
        id: r.id,
        title: cleanPromptText(r.prompt || "", "Side chat").slice(0, 56) || "Side chat",
        parentTitle: meta?.parentTitle || "Thread",
        status: detailsMap()[r.id]?.run.status ?? r.status,
        minimized: minSet.has(r.id),
      });
    }
    for (const [did, d] of Object.entries(drafts())) {
      if (d.sideOf) {
        out.push({
          id: did,
          title: d.prompt.trim().slice(0, 56) || "Side draft",
          parentTitle: d.sideOf.parentTitle,
          status: "draft",
          minimized: minSet.has(did),
        });
      }
    }
    return out;
  });

  const minimizedSideChats = createMemo(() => allWorkspaceSideChats().filter((s) => s.minimized));

  const toggleCollapseColumn = (colId: string, ws = activeWorkspace()) => {
    let becameCollapsed = false;
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) => {
        if (c.id !== colId) return c;
        becameCollapsed = !c.collapsed;
        return { ...c, collapsed: !c.collapsed };
      }),
    }));
    if (!becameCollapsed && ws === activeWorkspace()) {
      focusColumn(colId, ws);
    }
  };

  const minimizeThreadToDock = (paneId: string, ws?: string) => {
    const runRec = runsById().get(paneId);
    const targetWs = ws || runRec?.workspace || activeWorkspace();
    if (sideMeta()[paneId] || drafts()[paneId]?.sideOf) {
      minimizeSideChat(paneId, targetWs);
      return;
    }
    setMinimizedThreadIds((prev) => (prev.includes(paneId) ? prev : [...prev, paneId]));
    setColumnsByWs((prev) => {
      const next: Record<string, StripColumn[]> = { ...prev };
      for (const k of Object.keys(next)) {
        const list = next[k] ?? [];
        if (!list.some((c) => c.runIds.includes(paneId))) continue;
        const nextList: StripColumn[] = [];
        for (const c of list) {
          const rem = c.runIds.filter((id) => id !== paneId);
          if (rem.length > 0) {
            nextList.push({ ...c, runIds: rem, activePane: Math.min(c.activePane, rem.length - 1) });
          }
        }
        next[k] = nextList;
      }
      return next;
    });
  };

  const restoreMinimizedThread = (paneId: string) => {
    setMinimizedThreadIds((prev) => prev.filter((id) => id !== paneId));
    setMinimizedDockOpen(false);
    const runRec = runsById().get(paneId);
    const ws = runRec?.workspace || activeWorkspace();
    ensureWorkspaceRegistered(ws);
    setActiveWorkspace(ws);
    setOverviewMode(false);
    setZenFocusMode(false);
    if (runRec) void ensureRunDetail(runRec.id);

    const existing = (columnsByWs()[ws] ?? []).find((c) => c.runIds.includes(paneId));
    if (existing) {
      if (existing.collapsed) {
        setColumnsByWs((prev) => ({
          ...prev,
          [ws]: (prev[ws] ?? []).map((c) => (c.id === existing.id ? { ...c, collapsed: false } : c)),
        }));
      }
      focusColumn(existing.id, ws);
      return;
    }
    const newColId = makeColId();
    insertColumnsAfterFocused(ws, [
      { id: newColId, runIds: [paneId], activePane: 0, width: appearance().defaultChatWidth },
    ]);
    focusColumn(newColId, ws);
  };

  const restoreAllMinimizedThreads = () => {
    const ids = [...minimizedThreadIds()];
    for (const id of ids) {
      restoreMinimizedThread(id);
    }
  };

  const minimizedThreads = createMemo(() => {
    const out: Array<{ id: string; title: string; workspace: string; status: string }> = [];
    for (const id of minimizedThreadIds()) {
      if (id.startsWith("draft-")) {
        const d = drafts()[id];
        if (!d) continue;
        out.push({
          id,
          title: d.prompt.trim().slice(0, 56) || "New chat draft",
          workspace: activeWorkspace(),
          status: "draft",
        });
        continue;
      }
      const r = runsById().get(id) ?? detailsMap()[id]?.run;
      if (!r || r.archived) continue;
      const liveSt = detailsMap()[r.id]?.run.status ?? r.status;
      out.push({
        id: r.id,
        title:
          (r.title || "").trim() ||
          cleanPromptText(r.prompt || "", r.workflow_name || "Thread").slice(0, 56) ||
          "Thread",
        workspace: r.workspace || "main",
        status: liveSt,
      });
    }
    return out;
  });

  // Cross-workspace "Needs Attention" queue (Alt+U):
  // waiting_approval/input -> rate_limited -> failed -> unread/woke completed -> completed
  // Respects snoozed & parked runs so deferred items stay out of sight until ready.
  const attentionRuns = createMemo(() => {
    const now = Date.now();
    const unreadSet = new Set(unreadRunIds());
    const parked = parkedRunIdSet();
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
      if (parked.has(r.id)) continue;
      if (r.snoozed_until && r.snoozed_until > now) continue;
      const st = detailsMap()[r.id]?.run.status ?? r.status;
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

  const toggleComparePreset = (key: string) => {
    setQuickCompareKeys((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key);
      if (prev.length >= 3) return [...prev.slice(1), key];
      return [...prev, key];
    });
  };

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
          : `Kept winner · settled ${losers.length} comparison ${losers.length === 1 ? "thread" : "threads"}`,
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

  const toggleInboxRail = () => {
    if (settledDrawerOpen() && settledTab() === "inbox" && !vtabsPinned()) {
      setSettledDrawerOpen(false);
      return;
    }
    setSettledTab("inbox");
    setSettledDrawerOpen(true);
  };

  // Calm Inbox Mode (Alt+Shift+F): T3-style pinned Inbox sidebar + single-thread Focus Mode + hidden workspace rail
  const calmModeActive = createMemo(
    () => zenFocusMode() && vtabsPinned() && settledDrawerOpen(),
  );
  const toggleCalmMode = () => {
    if (calmModeActive()) {
      setZenFocusMode(false);
      setVtabsPinned(false);
      setSettledDrawerOpen(false);
      try {
        localStorage.setItem("duet.ui.vtabsPinned", "0");
      } catch {}
      showToast("Returned to multi-column strip");
      return;
    }
    setOverviewMode(false);
    setSettledTab("inbox");
    setVtabsPinned(true);
    setSettledDrawerOpen(true);
    try {
      localStorage.setItem("duet.ui.vtabsPinned", "1");
    } catch {}
    if (!railHidden()) {
      setRailHidden(true);
      try {
        localStorage.setItem("duet.ui.railHidden", "1");
      } catch {}
    }
    setZenFocusMode(true);
    showToast("Calm Inbox Mode — pinned Inbox + single thread");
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
    const parked = parkedRunIdSet();
    const unread = unreadRunIdSet();
    const activeCandidates = runs()
      .filter(
        (r) =>
          !r.archived &&
          r.id !== skipRunId &&
          r.thread_kind !== "subagent" &&
          !parked.has(r.id) &&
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
        if (!jumpToNextFlowThread(runId)) {
          setZenFocusMode(false);
        }
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed settling thread");
    }
  };

  // Flow-preserving 1-key snooze (Alt+Z): opens SnoozeModal with 1–5 instant preset keys
  const snoozeFocusedThread = () => {
    const curCol = focusedCol();
    const runId = curCol ? curCol.runIds[curCol.activePane] ?? curCol.runIds[0] : "";
    if (!curCol || !runId || isVirtualPaneId(runId)) {
      showToast("Focus a thread to snooze it.");
      return;
    }
    const rec = runsById().get(runId);
    const title = (rec?.title || "").trim() || cleanPromptText(rec?.prompt || "", "Thread");
    setQuickSnoozeTarget({ runId, title });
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

  // Quick Spin-Up launcher (Alt+X): fire off a new chat into any workspace row
  const openQuickLaunch = (targetWs = activeWorkspace()) => {
    const pref = wsDefaultModelPref(targetWs);
    setQuickLaunchWs(targetWs);
    setQuickLaunchBackground(targetWs !== activeWorkspace());
    setQuickLaunchProvider(pref.provider);
    setQuickLaunchModel(pref.model);
    setQuickLaunchEffort(pref.effort);
    setQuickLaunchMode(pref.mode);
    setQuickLaunchWorktree(wsDefaultWorktree(targetWs));
    setQuickLaunchOpen(true);
    requestAnimationFrame(() => {
      const el = document.querySelector("[data-draft-input=\"quick-launch\"]") as HTMLTextAreaElement | null;
      el?.focus();
    });
  };

  const toggleQuickLaunch = () => {
    if (quickLaunchOpen()) setQuickLaunchOpen(false);
    else openQuickLaunch(activeWorkspace());
  };

  const selectQuickLaunchWs = (ws: string) => {
    const pref = wsDefaultModelPref(ws);
    setQuickLaunchWs(ws);
    setQuickLaunchBackground(ws !== activeWorkspace());
    setQuickLaunchProvider(pref.provider);
    setQuickLaunchModel(pref.model);
    setQuickLaunchEffort(pref.effort);
    setQuickLaunchMode(pref.mode);
    setQuickLaunchWorktree(wsDefaultWorktree(ws));
  };

  const submitQuickLaunch = async (keepOpen = false) => {
    const raw = quickLaunchPrompt().trim();
    const tags = quickLaunchTags();
    if ((!raw && tags.length === 0) || quickLaunchSending()) return;
    setQuickLaunchSending(true);
    const targetWs = quickLaunchWs();
    const targetDir = workspaceDirOf(targetWs) || ".";
    const inBg = quickLaunchBackground();
    beginLocalCreate();
    try {
      const fullPrompt = await buildTaggedPrompt(raw, tags, targetDir);
      ensureWorkspaceRegistered(targetWs);

      // Multi-Model Side-by-Side Compare Arena
      if (quickCompareMode()) {
        const chosenKeys = quickCompareKeys();
        const presets = comparePresets();
        const targets = presets.filter((p) => chosenKeys.includes(p.key));
        if (targets.length < 2) {
          showError("Pick at least 2 models to compare side-by-side.");
          return;
        }
        const useWt = quickRaceWorktree() && targetWs !== HOME_WS;
        const vLoop = quickRaceAutoVerify() ? 2 : 0;
        const created = await Promise.all(
          targets.map((t) =>
            api.createRun({
              workspace: targetWs,
              workflow: "quick",
              prompt: fullPrompt,
              provider: t.provider,
              model: t.model,
              cwd: targetDir,
              thread_kind: "main",
              use_worktree: useWt,
              verify_loop_max: vLoop,
              effort: quickLaunchEffort() || defaultEffortSetting(),
              mode: quickLaunchMode() || defaultModeSetting(),
            }),
          ),
        );
        const colW: ColumnWidthPreset = created.length >= 3 ? "narrow" : "half";
        const newCols: StripColumn[] = [];
        setDetailsMap((prev) => {
          const next = { ...prev };
          for (const r of created) next[r.run.id] = r;
          return next;
        });
        for (const r of created) {
          newCols.push({ id: makeColId(), runIds: [r.run.id], activePane: 0, width: colW });
        }
        insertColumnsAfterFocused(targetWs, newCols);
        const gid = `cmp-${Date.now()}`;
        setCompareGroups((prev) => ({ ...prev, [gid]: created.map((r) => r.run.id) }));
        setQuickLaunchPrompt("");
        setQuickLaunchTags([]);
        if (!keepOpen) setQuickLaunchOpen(false);
        setActiveWorkspace(targetWs);
        setOverviewMode(false);
        setZenFocusMode(false);
        if (newCols[0]) focusColumn(newCols[0].id, targetWs);
        await refreshRunsAndUsage();
        return;
      }

      const prov = quickLaunchProvider() || defaultProvider();
      const useWt = quickLaunchWorktree() && targetWs !== HOME_WS;
      rememberWsModelPref(targetWs, {
        provider: prov,
        model: quickLaunchModel(),
        effort: quickLaunchEffort() || defaultEffortSetting(),
        mode: quickLaunchMode() || defaultModeSetting(),
        defaultWorktree: useWt,
      });
      const res = await api.createRun({
        workspace: targetWs,
        workflow: "quick",
        prompt: fullPrompt,
        provider: prov,
        model: quickLaunchModel(),
        cwd: targetDir,
        thread_kind: "main",
        use_worktree: useWt,
        effort: quickLaunchEffort() || defaultEffortSetting(),
        mode: quickLaunchMode() || defaultModeSetting(),
      });
      setQuickLaunchPrompt("");
      setQuickLaunchTags([]);
      setDetailsMap((prev) => ({ ...prev, [res.run.id]: res }));
      const newColId = makeColId();
      insertColumnsAfterFocused(targetWs, [
        { id: newColId, runIds: [res.run.id], activePane: 0, width: appearance().defaultChatWidth },
      ]);
      if (!keepOpen) setQuickLaunchOpen(false);
      if (inBg && targetWs !== activeWorkspace()) {
        showToast(
          `Spun up in ${targetWs === HOME_WS ? "Home" : `/${targetWs}`}`,
          {
            undoLabel: "Open",
            onUndo: () => jumpToRun(res.run),
          },
        );
      } else {
        setActiveWorkspace(targetWs);
        setOverviewMode(false);
        setZenFocusMode(false);
        focusColumn(newColId, targetWs);
      }
      await refreshRunsAndUsage();
      if (keepOpen) {
        requestAnimationFrame(() => {
          const el = document.querySelector("[data-draft-input=\"quick-launch\"]") as HTMLTextAreaElement | null;
          el?.focus();
        });
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to spin up chat");
    } finally {
      finishLocalCreate();
      setQuickLaunchSending(false);
    }
  };

  const loadHomeIssues = async () => {
    if (homeIssuesLoading()) return;
    setHomeIssuesLoading(true);
    setHomeIssuesErr("");
    try {
      const res = await api.issuesList();
      setHomeIssues(res.items || []);
      if (res.error && (!res.items || res.items.length === 0)) setHomeIssuesErr(res.error);
      setHomeIssuesLoaded(true);
    } catch (err) {
      setHomeIssuesErr(err instanceof Error ? err.message : "Could not load GitHub issues");
    } finally {
      setHomeIssuesLoading(false);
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
      const res = await api.createRun({
        workspace: HOME_WS,
        workflow: "quick",
        prompt: text,
        provider: pref.provider,
        model: pref.model,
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

  // Debounced Workspace layout persistence so focusing/spawning/gliding never blocks a paint frame.
  let layoutPersistTimer: ReturnType<typeof setTimeout> | null = null;
  createEffect(
    () => ({
      workspaces: workspaces(),
      activeWorkspace: activeWorkspace(),
      columnsByWs: columnsByWs(),
      focusedColByWs: focusedColByWs(),
      workspaceDirs: workspaceDirs(),
      sideMeta: sideMeta(),
      minimizedSideIds: minimizedSideIds(),
      minimizedThreadIds: minimizedThreadIds(),
      removedWorkspaces: removedWorkspaces(),
      drafts: drafts(),
    }),
    (state) => {
      if (layoutPersistTimer) clearTimeout(layoutPersistTimer);
      layoutPersistTimer = setTimeout(() => {
        layoutPersistTimer = null;
        if (activeRemote()) return;
        try {
          const draftMap = state.drafts;
          const persistedDrafts: Record<string, DraftState> = {};
          for (const [id, d] of Object.entries(draftMap)) {
            persistedDrafts[id] = { ...d, launching: false };
          }
          localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(persistedDrafts));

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
              workspaceDirs: state.workspaceDirs,
              sideMeta: state.sideMeta,
              minimizedSideIds: state.minimizedSideIds,
              minimizedThreadIds: state.minimizedThreadIds,
              removedWorkspaces: state.removedWorkspaces,
            }),
          );
        } catch {
          // Ignore storage quota / private mode errors
        }
      }, 280);
    },
  );

  let machineSwitchSeq = 0;
  // BUG-2: Hoisted outside streamEpoch effect so SSE reconnects don't lose dedup high-water marks; cleared only on switchActiveMachine()
  const lastChunkEventIdByRun = new Map<string, number>();

  const loadBootstrap = async (expectedSeq = machineSwitchSeq) => {
    const seq = expectedSeq;
    try {
      const data = await api.bootstrap();
      if (seq !== machineSwitchSeq) return;
      setProviders(data.providers);
      setWorkflows(data.workflows);
      setRuns(data.runs);
      if (data.default_provider) setDefaultProvider(data.default_provider);
      const syncedCols = syncRunsIntoColumns(data.runs);
      void api
        .settingsGet()
        .then((s) => {
          if (seq !== machineSwitchSeq) return;
          setDefaultEffortSetting(s.default_effort || "");
          setDefaultModeSetting(s.default_mode || "default");
          setAutoMinimizeSides(Boolean(s.auto_minimize_sides));
          setSoundEnabled(s.sound_enabled !== false);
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
      try {
        const qs = new URLSearchParams(window.location.search);
        const popoutRunId = (qs.get("popout") || "").trim();
        const linkRunId = (qs.get("run") || popoutRunId).trim();
        const linkTurnId = (qs.get("turn") || "").trim();
        if (linkRunId) {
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
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to connect to duet server");
    } finally {
      setInitialBootDone(true);
    }
  };

  createEffect(
    () => wsMenuOpen() && wsCreateOpen(),
    (open) => {
      if (open) requestAnimationFrame(() => wsInputRef?.focus());
    },
  );

  const refreshLinkedRemotes = () => {
    void api
      .connectRemotesList()
      .then((list) => setLinkedRemotes(list))
      .catch(() => {});
  };

  // Persist boot_id, sync version, and prior-connection state per active machine across SSE reconnects
  // so server restarts and state drift after disconnects (>3.5s) are always reconciled.
  let seenBootId = 0;
  let seenBootMachineId = "";
  let seenSyncVersion = -1;
  let hasConnectedOnce = false;

  const switchActiveMachine = async (hostId: string | null) => {
    setMachineMenuOpen(false);
    setWsMenuOpen(false);
    setNewMenuOpen(false);
    if (hostId === (activeRemote()?.id ?? null)) return;
    const seq = ++machineSwitchSeq;
    setSwitchingMachine(true);
    setConnected(false);
    try {
      seenBootId = 0;
      seenBootMachineId = "";
      seenSyncVersion = -1;
      hasConnectedOnce = false;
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
      // Reset per-machine transient state & virtual pane maps so zero data leaks across machines
      setQueuedByRun({});
      setDrafts({});
      setSideMeta({});
      setMinimizedSideIds([]);
      setMinimizedThreadIds([]);
      setUnreadRunIds([]);
      setUnreadStartIdxByRun({});
      setRecentRunIds([]);
      setClosedHistory([]);
      setRepoConfigByDir({});
      setQuoteInbox({});
      setTerminalsMap({});
      setFilesPanesMap({});
      setDiffPanesMap({});
      setPreviewPanesMap({});
      setImagePanesMap({});
      setPrPanesMap({});
      setDetailsMap({});
      for (const sig of runDetailSignals.values()) sig[1](undefined);
      runDetailSignals.clear();
      detailsCache.clear();
      if (!hostId) {
        setApiTarget(null);
        setActiveRemote(null);
        const restored = loadSavedLayout();
        setRuns([]);
        setWorkspaces(
          ensureHomeAtTop(restored?.workspaces?.length ? restored.workspaces : BASE_WORKSPACES),
        );
        setActiveWorkspace(restored?.activeWorkspace || "main");
        setColumnsByWs({ [HOME_WS]: [], ...(restored?.columnsByWs ?? { main: [], review: [] }) });
        setFocusedColByWs(restored?.focusedColByWs ?? {});
        setWorkspaceDirs({ ...(restored?.workspaceDirs ?? { main: ".", review: "." }), [HOME_WS]: "" });
        setStreamEpoch((n) => n + 1);
        await loadBootstrap(seq);
        if (seq !== machineSwitchSeq) return;
        bootstrapSyncFromServer(true);
        showToast("Switched back to Local machine");
      } else {
        const sess = await api.connectRemoteSession(hostId);
        if (seq !== machineSwitchSeq) return;
        setApiTarget({
          id: sess.id,
          name: sess.name,
          url: sess.url,
          token: sess.token,
        });
        setActiveRemote({ id: sess.id, name: sess.name, url: sess.url });
        setRuns([]);
        setWorkspaces(ensureHomeAtTop([HOME_WS, "main"]));
        setActiveWorkspace("main");
        setColumnsByWs({ [HOME_WS]: [], main: [] });
        setFocusedColByWs({});
        setWorkspaceDirs({ [HOME_WS]: "", main: "." });
        setStreamEpoch((n) => n + 1);
        await loadBootstrap(seq);
        if (seq !== machineSwitchSeq) return;
        bootstrapSyncFromServer(false);
        showToast(`Connected to ${sess.name}`);
      }
    } catch (err) {
      if (seq !== machineSwitchSeq) return;
      setApiTarget(null);
      setActiveRemote(null);
      setStreamEpoch((n) => n + 1);
      bootstrapSyncFromServer(true);
      showError(err instanceof Error ? err.message : "Failed to switch machine");
    } finally {
      if (seq === machineSwitchSeq) setSwitchingMachine(false);
    }
  };

  // Live SSE stream bound to active machine (Local or Remote) — reconnects whenever streamEpoch bumps
  createEffect(
    () => streamEpoch(),
    () => {
      const curMach = activeRemote()?.id ?? "local";
      if (curMach !== seenBootMachineId) {
        seenBootMachineId = curMach;
        seenBootId = 0;
        seenSyncVersion = -1;
        hasConnectedOnce = false;
      }
      let closedReconnectTimer: ReturnType<typeof setTimeout> | null = null;
      const subagentTimers = new Set<ReturnType<typeof setTimeout>>();
      let onDuetEvent: (rawData: string) => void = () => {};
      const reconcileOnReconnect = (remoteSyncVer?: number) => {
        const seq = machineSwitchSeq;
        api.clearRunsEtagCache();
        void refreshRunsAndUsage(true);
        if (!syncBootstrapped || remoteSyncVer === undefined || remoteSyncVer !== seenSyncVersion) {
          void api
            .syncStateGet()
            .then((remote) => {
              if (seq !== machineSwitchSeq) return;
              if (remote.version > 0 && remote.workspaces_json && remote.workspaces_json !== "[]") {
                const applied = applyRemoteSyncState(JSON.stringify(remote), !syncBootstrapped);
                if (applied) syncBootstrapped = true;
              } else if (remote.version === 0) {
                syncBootstrapped = true;
              }
              seenSyncVersion = remote.version;
            })
            .catch(() => {});
        }
        const hyd = hydratedRunIds();
        for (const id of hyd) {
          void ensureRunDetail(id, true);
        }
      };
      const es = openEventStream("/api/stream", {
        events: ["ping", "ready", "duet"],
        onOpen: () => {
          lastSseActivityAt = Date.now();
          if (closedReconnectTimer !== null) {
            clearTimeout(closedReconnectTimer);
            closedReconnectTimer = null;
          }
        },
        onMessage: (eventName, raw) => {
          if (eventName === "ping") {
            lastSseActivityAt = Date.now();
            if (!connected()) setConnected(true);
            return;
          }
          if (eventName === "ready") {
            lastSseActivityAt = Date.now();
            setConnected(true);
            const wasConnectedBefore = hasConnectedOnce;
            hasConnectedOnce = true;
            refreshBudgetStatus();
            let readyBootId = 0;
            let readySyncVer: number | undefined;
            let readyResync = false;
            try {
              if (typeof raw === "string" && raw.trim().startsWith("{")) {
                const parsed = JSON.parse(raw) as {
                  boot_id?: number;
                  sync_version?: number;
                  resync?: boolean;
                };
                if (typeof parsed.boot_id === "number" && parsed.boot_id > 0) readyBootId = parsed.boot_id;
                if (typeof parsed.sync_version === "number") readySyncVer = parsed.sync_version;
                if (parsed.resync) readyResync = true;
              }
            } catch {}
            if (readyBootId > 0) {
              if (seenBootId === 0) seenBootId = readyBootId;
              else if (readyBootId !== seenBootId) {
                seenBootId = readyBootId;
                setServerUpdated(true);
              }
            } else {
              void api
                .health()
                .then((h) => {
                  if (!h.boot_id) return;
                  if (seenBootId === 0) seenBootId = h.boot_id;
                  else if (h.boot_id !== seenBootId) {
                    seenBootId = h.boot_id;
                    setServerUpdated(true);
                  }
                })
                .catch(() => {});
            }
            if (wasConnectedBefore || readyResync) {
              reconcileOnReconnect(readySyncVer);
            } else if (readySyncVer !== undefined) {
              seenSyncVersion = readySyncVer;
            }
            return;
          }
          if (eventName === "duet") {
            onDuetEvent(raw);
          }
        },
        onError: (_err, info) => {
          setConnected(false);
          // Remote fetch-based SSE manages its own exponential backoff & Last-Event-ID;
          // only restart streamEpoch when a native EventSource enters CLOSED state.
          if (info?.managedReconnect) return;
          if (info?.closed && closedReconnectTimer === null) {
            closedReconnectTimer = setTimeout(() => {
              closedReconnectTimer = null;
              if (!connected() && es.isClosed()) {
                api.clearRunsEtagCache();
                setStreamEpoch((v) => v + 1);
              }
            }, 3500);
          }
        },
      });

      const pendingRuns = new Set<string>();
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      // Coalesce high-frequency streaming SSE events at ~30fps (~33ms) so 120-240Hz monitors
      // do not burn CPU on redundant markdown re-parses while keeping token streaming butter-smooth.
      const LIVE_EVENTS_CAP = 600;
      const STREAM_FLUSH_MIN_MS = 33;
      const pendingStreamByRun = new Map<string, EventRecord[]>();
      let streamFlushRaf: number | null = null;
      let streamFlushFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      let lastStreamFlushAt = 0;

      const flushStreamBatch = () => {
        if (streamFlushRaf !== null) {
          cancelAnimationFrame(streamFlushRaf);
          streamFlushRaf = null;
        }
        if (streamFlushFallbackTimer !== null) {
          clearTimeout(streamFlushFallbackTimer);
          streamFlushFallbackTimer = null;
        }
        if (pendingStreamByRun.size === 0) return;
        lastStreamFlushAt = performance.now();
        const batch = Array.from(pendingStreamByRun.entries());
        pendingStreamByRun.clear();
        // Capture compact 1-line live activity hints for unhydrated threads too
        let hintPatch: Record<string, string> | null = null;
        for (const [runId, evs] of batch) {
          for (let i = evs.length - 1; i >= 0; i--) {
            const ev = evs[i];
            if (
              ev.kind === "command" ||
              ev.kind === "tool" ||
              ev.kind === "thought" ||
              (ev.kind === "info" && ev.text && !ev.text.startsWith("POST "))
            ) {
              const txt = (ev.text || "").replace(/\s+/g, " ").trim();
              if (!txt) continue;
              const prefix = ev.kind === "command" ? "$ " : "";
              if (!hintPatch) hintPatch = {};
              hintPatch[runId] = `${prefix}${txt.slice(0, 72)}`;
              break;
            }
          }
        }
        if (hintPatch) {
          const patch = hintPatch;
          setLiveActivityHints((prev) => {
            let changed = false;
            for (const k of Object.keys(patch)) {
              if (prev[k] !== patch[k]) {
                changed = true;
                break;
              }
            }
            return changed ? { ...prev, ...patch } : prev;
          });
        }
        const missingStepRuns = new Set<string>();
        const missingHydratedRuns = new Set<string>();
        const mergeIntoEventsAndSteps = (
          runId: string,
          events: EventRecord[],
          steps: RunDetailResponse["steps"],
          incoming: EventRecord[],
        ) => {
          const lastExistingId = events.length > 0 ? events[events.length - 1].id : -1;
          const fresh: EventRecord[] = [];
          const chunkDeltas = new Map<string, string>();
          let latestChunkTs = 0;
          for (const ev of incoming) {
            if (ev.kind === "chunk") {
              if (ev.step_id) {
                chunkDeltas.set(ev.step_id, (chunkDeltas.get(ev.step_id) ?? "") + ev.text);
                if (ev.ts > latestChunkTs) latestChunkTs = ev.ts;
              }
              continue;
            }
            if (ev.id <= lastExistingId && events.some((e) => e.id === ev.id)) continue;
            fresh.push(ev);
          }
          if (fresh.length === 0 && chunkDeltas.size === 0) return null;
          // Preserve exact events[] array reference on pure token chunks so eventsByStep /
          // htmlRendersByStep / latestTasks / ActivityWindow never re-scan on streamed tokens.
          let nextEvents = fresh.length > 0 ? events.concat(fresh) : events;
          if (
            fresh.length > 0 &&
            !fullHistoryLoaded.has(runId) &&
            nextEvents.length > LIVE_EVENTS_CAP
          ) {
            nextEvents = nextEvents.slice(nextEvents.length - LIVE_EVENTS_CAP);
          }
          let nextSteps = steps;
          if (chunkDeltas.size > 0) {
            const matched = new Set<string>();
            nextSteps = steps.map((s) => {
              const delta = chunkDeltas.get(s.step_id);
              if (!delta) return s;
              matched.add(s.step_id);
              return { ...s, output: s.output + delta };
            });
            // Never silently drop chunks for a newly started step not yet in cur.steps:
            // synthesize a live placeholder step and schedule a background detail reconcile.
            if (matched.size < chunkDeltas.size) {
              const appended = nextSteps === steps ? steps.slice() : nextSteps;
              const ts = latestChunkTs || Date.now();
              for (const [sid, delta] of chunkDeltas) {
                if (matched.has(sid)) continue;
                appended.push({
                  run_id: runId,
                  step_id: sid,
                  title: sid.startsWith("steer_") ? "Reply" : "Respond",
                  kind: "agent",
                  provider: steps[0]?.provider || defaultProvider(),
                  model: steps[0]?.model || "",
                  needs: [],
                  prompt: "",
                  system: "",
                  command: "",
                  status: "running",
                  approval_required: false,
                  approved: true,
                  retry_max: 0,
                  attempt: 1,
                  output: delta,
                  error: "",
                  started_at: ts,
                  finished_at: 0,
                  seq: appended.length + 1,
                });
                missingStepRuns.add(runId);
              }
              nextSteps = appended;
            }
          }
          return { nextEvents, nextSteps };
        };
        const hydNow = hydratedRunIds();
        let metaChanged = false;
        for (const [runId, incoming] of batch) {
          if (incoming.length === 0) continue;
          const cur = detailsCache.get(runId);
          if (cur) {
            const merged = mergeIntoEventsAndSteps(runId, cur.events, cur.steps, incoming);
            if (merged) {
              const structuralChange =
                merged.nextEvents !== cur.events || merged.nextSteps.length !== cur.steps.length;
              if (structuralChange) metaChanged = true;
              patchRunDetailFine(
                runId,
                { ...cur, steps: merged.nextSteps, events: merged.nextEvents },
                false,
              );
            }
          } else if (hydNow.has(runId)) {
            missingHydratedRuns.add(runId);
          }
          // Also live-patch any loaded parent thread whose children[] contains this subagent
          for (const [parentId, parent] of detailsCache.entries()) {
            if (!parent.children || parent.children.length === 0) continue;
            const childIdx = parent.children.findIndex((c) => c.run.id === runId);
            if (childIdx < 0) continue;
            const child = parent.children[childIdx];
            const merged = mergeIntoEventsAndSteps(runId, child.events, child.steps, incoming);
            if (!merged) continue;
            if (merged.nextEvents !== child.events || merged.nextSteps.length !== child.steps.length) {
              metaChanged = true;
            }
            const nextChildren = parent.children.slice();
            nextChildren[childIdx] = {
              ...child,
              steps: merged.nextSteps,
              events: merged.nextEvents,
            };
            patchRunDetailFine(parentId, { ...parent, children: nextChildren }, false);
          }
        }
        if (metaChanged) {
          setRunStatusVersion((v) => v + 1);
        }
        for (const rid of missingStepRuns) {
          void ensureRunDetail(rid, true);
        }
        for (const rid of missingHydratedRuns) {
          void ensureRunDetail(rid, true);
        }
      };

      const enqueueStreamEvent = (ev: EventRecord) => {
        if (ev.kind === "chunk") {
          const prevHighWater = lastChunkEventIdByRun.get(ev.run_id) ?? -1;
          if (ev.id <= prevHighWater) return;
          lastChunkEventIdByRun.delete(ev.run_id);
          lastChunkEventIdByRun.set(ev.run_id, ev.id);
          if (lastChunkEventIdByRun.size > 512) {
            const oldestRun = lastChunkEventIdByRun.keys().next().value;
            if (oldestRun !== undefined && oldestRun !== ev.run_id) {
              lastChunkEventIdByRun.delete(oldestRun);
            }
          }
        }
        const list = pendingStreamByRun.get(ev.run_id);
        if (list) list.push(ev);
        else pendingStreamByRun.set(ev.run_id, [ev]);
        if (streamFlushRaf === null && streamFlushFallbackTimer === null) {
          if (typeof document !== "undefined" && document.hidden) {
            streamFlushFallbackTimer = setTimeout(flushStreamBatch, 100);
          } else {
            const elapsed = performance.now() - lastStreamFlushAt;
            if (elapsed >= STREAM_FLUSH_MIN_MS) {
              streamFlushRaf = requestAnimationFrame(flushStreamBatch);
            } else {
              streamFlushFallbackTimer = setTimeout(() => {
                streamFlushFallbackTimer = null;
                if (pendingStreamByRun.size > 0 && streamFlushRaf === null) {
                  streamFlushRaf = requestAnimationFrame(flushStreamBatch);
                }
              }, Math.max(1, Math.ceil(STREAM_FLUSH_MIN_MS - elapsed)));
            }
          }
        }
      };

      let needsFullList = false;
      const pendingSyncRuns = new Set<string>();
      let syncFlushTimer: ReturnType<typeof setTimeout> | null = null;

      const flushPendingRuns = (ids: string[]) => {
        const hyd = hydratedRunIds();
        const loaded = detailsMap();
        let staleToEvict: string[] | null = null;
        for (const id of ids) {
          if (hyd.has(id)) {
            void ensureRunDetail(id, true);
          } else if (loaded[id]) {
            // Off-screen cached detail changed: evict stale entry instead of eagerly
            // downloading hundreds of KB in the background for a non-visible column.
            if (!staleToEvict) staleToEvict = [];
            staleToEvict.push(id);
          }
        }
        if (staleToEvict && staleToEvict.length > 0) {
          const toDrop = staleToEvict;
          setDetailsMap((prev) => {
            let next: Record<string, RunDetailResponse> | null = null;
            for (const id of toDrop) {
              if (prev[id] && !hydratedRunIds().has(id)) {
                if (!next) next = { ...prev };
                delete next[id];
                detailAccessOrder.delete(id);
                autoTiledRunIds.delete(id);
                lastSseRunEventAt.delete(id);
                // Invalidate any stale in-flight fetch so it cannot resurrect outdated data
                bumpDetailSeq(id);
              }
            }
            return next ?? prev;
          });
        }
      };

      const scheduleRefresh = (runId: string, refreshList = false) => {
        if (runId) pendingRuns.add(runId);
        if (refreshList) needsFullList = true;
        if (flushTimer) return;
        flushTimer = setTimeout(() => {
          flushTimer = null;
          const seq = machineSwitchSeq;
          const ids = Array.from(pendingRuns);
          const doList = needsFullList;
          pendingRuns.clear();
          needsFullList = false;
          if (doList) {
            void api
              .runs()
              .then((all) => {
                if (seq !== machineSwitchSeq) return;
                setRuns(all);
                syncRunsIntoColumns(all);
                reconcileHydratedRunsFromList(all);
              })
              .catch(() => {});
          }
          flushPendingRuns(ids);
        }, 20);
      };

      const scheduleSyncedRefresh = (runId: string, refreshList = false) => {
        if (refreshList) {
          scheduleRefresh(runId, true);
          return;
        }
        if (runId) pendingSyncRuns.add(runId);
        if (syncFlushTimer) return;
        syncFlushTimer = setTimeout(() => {
          syncFlushTimer = null;
          const ids = Array.from(pendingSyncRuns);
          pendingSyncRuns.clear();
          flushPendingRuns(ids);
        }, 80);
      };

      const applyInstantLifecycle = <T extends { run: RunRecord; steps: StepRecord[]; events: EventRecord[] }>(
        cur: T,
        ev: EventRecord,
      ): T | null => {
        const lastId = cur.events.length > 0 ? cur.events[cur.events.length - 1].id : -1;
        const alreadyHasEvent = ev.id <= lastId && cur.events.some((e) => e.id === ev.id);
        let nextEvents = alreadyHasEvent ? cur.events : cur.events.concat(ev);
        if (
          !alreadyHasEvent &&
          !fullHistoryLoaded.has(cur.run.id) &&
          nextEvents.length > LIVE_EVENTS_CAP
        ) {
          nextEvents = nextEvents.slice(nextEvents.length - LIVE_EVENTS_CAP);
        }

        let nextRun = cur.run;
        let nextSteps = cur.steps;
        const ts = ev.ts || Date.now();

        if (ev.kind === "steer" && ev.step_id) {
          if (!cur.steps.some((s) => s.step_id === ev.step_id)) {
            const synth: StepRecord = {
              run_id: ev.run_id,
              step_id: ev.step_id,
              title: "Reply",
              kind: "agent",
              provider: cur.steps[0]?.provider || defaultProvider(),
              model: cur.steps[0]?.model || "",
              needs: [],
              prompt: ev.text,
              system: "",
              command: "",
              status: "running",
              approval_required: false,
              approved: true,
              retry_max: 0,
              attempt: 1,
              output: "",
              error: "",
              started_at: ts,
              finished_at: 0,
              seq: cur.steps.length + 1,
            };
            nextSteps = cur.steps.concat(synth);
          }
          nextRun = { ...cur.run, status: "running", archived: false, updated_at: ts };
        } else if (ev.kind === "step_started" && ev.step_id) {
          if (cur.steps.some((s) => s.step_id === ev.step_id)) {
            nextSteps = cur.steps.map((s) =>
              s.step_id === ev.step_id
                ? { ...s, status: "running", started_at: s.started_at || ts }
                : s,
            );
          } else {
            nextSteps = cur.steps.concat({
              run_id: ev.run_id,
              step_id: ev.step_id,
              title: ev.step_id.startsWith("steer_") ? "Reply" : "Respond",
              kind: "agent",
              provider: cur.steps[0]?.provider || defaultProvider(),
              model: cur.steps[0]?.model || "",
              needs: [],
              prompt: "",
              system: "",
              command: "",
              status: "running",
              approval_required: false,
              approved: true,
              retry_max: 0,
              attempt: 1,
              output: "",
              error: "",
              started_at: ts,
              finished_at: 0,
              seq: cur.steps.length + 1,
            });
          }
          if (cur.run.status !== "running") {
            nextRun = { ...cur.run, status: "running", updated_at: ts };
          }
        } else if (ev.kind === "step_completed" && ev.step_id) {
          nextSteps = cur.steps.map((s) =>
            s.step_id === ev.step_id ? { ...s, status: "completed", finished_at: ts } : s,
          );
        } else if (ev.kind === "step_failed" && ev.step_id) {
          nextSteps = cur.steps.map((s) =>
            s.step_id === ev.step_id
              ? { ...s, status: "failed", error: ev.text || s.error, finished_at: ts }
              : s,
          );
        } else if (ev.kind === "step_cancelled" && ev.step_id) {
          nextSteps = cur.steps.map((s) =>
            s.step_id === ev.step_id ? { ...s, status: "cancelled", finished_at: ts } : s,
          );
        } else if (ev.kind === "run_started") {
          nextRun = { ...cur.run, status: "running", updated_at: ts };
        } else if (ev.kind === "run_completed") {
          nextRun = { ...cur.run, status: "completed", updated_at: ts, finished_at: ts };
        } else if (ev.kind === "run_failed") {
          nextRun = { ...cur.run, status: "failed", updated_at: ts, finished_at: ts };
        } else if (ev.kind === "run_cancelled") {
          nextRun = { ...cur.run, status: "cancelled", updated_at: ts, finished_at: ts };
        } else if (ev.kind === "rate_limited") {
          nextRun = { ...cur.run, status: "rate_limited", rate_limit_msg: ev.text, updated_at: ts };
        } else if (ev.kind === "rate_limit_resumed") {
          nextRun = { ...cur.run, status: "running", rate_limit_msg: "", updated_at: ts };
        } else if (ev.kind === "approval_needed") {
          nextRun = { ...cur.run, status: "waiting_approval", updated_at: ts };
        } else if (ev.kind === "prompt_needed") {
          nextRun = { ...cur.run, status: "waiting_input", updated_at: ts };
        } else if (ev.kind === "run_settled") {
          nextRun = {
            ...cur.run,
            archived: true,
            settle_note: ev.text || cur.run.settle_note,
            settled_at: ts,
            updated_at: ts,
          };
        } else if (ev.kind === "run_restored") {
          nextRun = { ...cur.run, archived: false, snoozed_until: 0, updated_at: ts };
        } else if (ev.kind === "run_snoozed") {
          const until = Number(ev.text) || 0;
          nextRun = { ...cur.run, snoozed_until: until, woke_from_snooze: false, updated_at: ts };
        } else if (ev.kind === "run_woke") {
          nextRun = { ...cur.run, snoozed_until: 0, woke_from_snooze: true, updated_at: ts };
        } else if (ev.kind === "run_updated" && ev.text) {
          let nextTitle = cur.run.title;
          let nextPinned = cur.run.pinned;
          if (ev.text.trim().startsWith("{")) {
            try {
              const p = JSON.parse(ev.text) as {
                title?: string;
                set_title?: boolean;
                pinned?: boolean;
                set_pinned?: boolean;
              };
              if (p.set_title && typeof p.title === "string") nextTitle = p.title;
              if (p.set_pinned && typeof p.pinned === "boolean") nextPinned = p.pinned;
            } catch {
              nextTitle = ev.text;
            }
          } else {
            nextTitle = ev.text;
          }
          nextRun = { ...cur.run, title: nextTitle, pinned: nextPinned, updated_at: ts };
        }

        if (nextEvents === cur.events && nextRun === cur.run && nextSteps === cur.steps) {
          return null;
        }
        return { ...cur, run: nextRun, steps: nextSteps, events: nextEvents };
      };

      onDuetEvent = (rawData: string) => {
        lastSseActivityAt = Date.now();
        setConnected(true);
        try {
          const ev = JSON.parse(rawData) as EventRecord;
          if (ev.run_id) {
            lastSseRunEventAt.set(ev.run_id, Date.now());
            if (
              ev.kind === "step_completed" ||
              ev.kind === "run_completed" ||
              ev.kind === "step_failed" ||
              ev.kind === "run_failed"
            ) {
              pendingDbConfirmAfterComplete.add(ev.run_id);
            }
          }
          if (ev.kind === "config_reloaded") {
            void api.providers().then((p) => setProviders(p)).catch(() => {});
            return;
          }
          if (ev.kind === "runs_imported") {
            scheduleRefresh("", true);
            return;
          }
          if (ev.kind === "run_synced") {
            // Coalesce bursty T3 / Antigravity live sync notifications and only refetch hydrated columns,
            // while immediately bumping updated_at in runs() so Working & Live stay fresh.
            const known = runsById().has(ev.run_id);
            const cur = known ? runsById().get(ev.run_id) : undefined;
            if (cur && ev.run_id && ev.ts && ev.ts > (cur.updated_at || 0)) {
              setRuns((prev) => {
                const idx = prev.findIndex((r) => r.id === ev.run_id);
                if (idx < 0 || ev.ts <= (prev[idx].updated_at || 0)) return prev;
                const copy = prev.slice();
                copy[idx] = { ...prev[idx], updated_at: ev.ts };
                return copy;
              });
            }
            scheduleSyncedRefresh(ev.run_id, !known);
            // If a subagent synced, also refresh its hydrated parent thread so inline subagent cards stay live
            if (cur?.parent_run_id) {
              scheduleSyncedRefresh(cur.parent_run_id, false);
            } else {
              const loaded = detailsMap();
              for (const pid of Object.keys(loaded)) {
                if (loaded[pid]?.children?.some((c) => c.run.id === ev.run_id)) {
                  scheduleSyncedRefresh(pid, false);
                }
              }
            }
            return;
          }
          if (ev.kind === "sync_state") {
            applyRemoteSyncState(ev.text);
            return;
          }
          if (ev.kind === "run_deleted" && ev.run_id) {
            const delId = ev.run_id;
            let nextRunsAfterDel: RunRecord[] | null = null;
            setRuns((prev) => {
              if (!prev.some((r) => r.id === delId)) return prev;
              nextRunsAfterDel = prev.filter((r) => r.id !== delId);
              return nextRunsAfterDel;
            });
            setDetailsMap((prev) => {
              if (!prev[delId]) return prev;
              const copy = { ...prev };
              delete copy[delId];
              return copy;
            });
            setUnreadRunIds((prev) => (prev.includes(delId) ? prev.filter((id) => id !== delId) : prev));
            setMinimizedThreadIds((prev) => (prev.includes(delId) ? prev.filter((id) => id !== delId) : prev));
            if (nextRunsAfterDel) syncRunsIntoColumns(nextRunsAfterDel);
            return;
          }
          if (ev.kind === "device_paired") {
            showToast(`Paired device: ${ev.text || "Phone"}`);
            return;
          }
          if (ev.kind === "device_revoked") {
            return;
          }
          if (ev.kind === "open_pane" && ev.text) {
            try {
              const req = JSON.parse(ev.text) as {
                kind?: string;
                workspace?: string;
                dir?: string;
                target?: string;
              };
              const targetWs = (req.workspace || activeWorkspace()).trim() || activeWorkspace();
              const targetDir = (req.dir || workspaceDirOf(targetWs) || ".").trim();
              const k = (req.kind || "diff").trim();
              setZenFocusMode(false);
              setOverviewMode(false);
              if (k === "diff") {
                spawnDiffColumn(targetWs, targetDir);
                showToast("Conductor opened Git Diff");
              } else if (k === "files") {
                spawnFilesColumn(targetWs, targetDir, req.target || "", 0);
                showToast(`Conductor opened ${req.target || "Files"}`);
              } else if (k === "preview") {
                const validatedUrl = safeHttpUrl(req.target) || "";
                spawnPreviewColumn(targetWs, validatedUrl);
                showToast(
                  validatedUrl
                    ? "Conductor opened Preview"
                    : "Conductor opened Preview (blocked invalid URL)",
                );
              } else if (k === "terminal") {
                // Never auto-execute arbitrary shell commands from SSE open_pane events
                const requestedCmd = (req.target || "").trim();
                void spawnTerminalColumn(targetWs, targetDir, "", "");
                showToast(
                  requestedCmd
                    ? `Conductor opened Terminal (suggested: ${requestedCmd.slice(0, 80)})`
                    : "Conductor opened Terminal",
                );
              } else if (k === "thread" && req.target) {
                const found = runsById().get(req.target);
                if (found) {
                  jumpToRun(found);
                } else {
                  const seq = machineSwitchSeq;
                  void api.runDetail(req.target).then((d) => {
                    if (seq !== machineSwitchSeq) return;
                    setDetailsMap((prev) => ({ ...prev, [d.run.id]: d }));
                    jumpToRun(d.run);
                  }).catch(() => {});
                }
              }
            } catch {}
            return;
          }
          if (ev.kind === "focus_run") {
            const targetId = (ev.run_id || ev.text || "").trim();
            if (targetId) {
              window.focus();
              focusRunById(targetId);
            }
            return;
          }
          if (ev.kind === "open_workspace" && ev.text) {
            const parts = ev.text.split("\t");
            const targetWs = (parts[0] || "main").trim();
            const targetDir = (parts[1] || "").trim();
            if (targetWs) {
              ensureWorkspaceRegistered(targetWs);
              if (targetDir) {
                setWorkspaceDirs((prev) => ({ ...prev, [targetWs]: targetDir }));
              }
              setActiveWorkspace(targetWs);
              setOverviewMode(false);
              setZenFocusMode(false);
              showToast(`Opened /${targetWs}${targetDir ? ` (${targetDir})` : ""}`);
            }
            return;
          }
          if (ev.kind === "browser_updated") {
            try {
              const b = JSON.parse(ev.text) as SharedBrowserUpdate;
              setSharedBrowser(b);
            } catch {}
            return;
          }
          // Direct SSE delta patching: coalesce high-frequency streaming frames at ~30fps!
          const isStreamingDelta =
            ev.kind === "chunk" ||
            ev.kind === "thought" ||
            ev.kind === "command" ||
            ev.kind === "tool" ||
            ev.kind === "info" ||
            ev.kind === "log";
          if (isStreamingDelta) {
            enqueueStreamEvent(ev);
            // When Antigravity spawns a native subagent, conversation_summaries.db flushes 1-5s after
            // invoke_subagent returns; schedule follow-up detail reconciles so cards appear immediately.
            if (ev.kind === "tool" && ev.run_id && (ev.text || "").includes("invoke_subagent")) {
              const rid = ev.run_id;
              for (const delay of [2200, 6500]) {
                const tid = setTimeout(() => {
                  subagentTimers.delete(tid);
                  if (hydratedRunIds().has(rid)) void ensureRunDetail(rid, true);
                }, delay);
                subagentTimers.add(tid);
              }
            }
            return;
          }
          // Flush any pending streaming tokens before lifecycle events so order stays exact
          flushStreamBatch();

          // Prune stale liveActivityHints when a run finishes or is deleted
          if (
            ev.run_id &&
            (ev.kind === "run_completed" ||
              ev.kind === "run_failed" ||
              ev.kind === "run_cancelled" ||
              ev.kind === "run_deleted")
          ) {
            const finishedId = ev.run_id;
            setLiveActivityHints((prev) => {
              if (!(finishedId in prev)) return prev;
              const next = { ...prev };
              delete next[finishedId];
              return next;
            });
          }

          // Instant 0ms run_created upsert when backend emits full RunRecord JSON
          let createdRunInstant: RunRecord | null = null;
          if (ev.kind === "run_created" && ev.text && ev.text.trim().startsWith("{")) {
            try {
              const parsed = JSON.parse(ev.text) as RunRecord;
              if (parsed && parsed.id) {
                createdRunInstant = parsed;
                let updatedRuns: RunRecord[] = [];
                setRuns((prev) => {
                  if (prev.some((r) => r.id === parsed.id)) {
                    updatedRuns = prev;
                    return prev;
                  }
                  updatedRuns = [parsed, ...prev];
                  return updatedRuns;
                });
                if (parsed.thread_kind !== "subagent") {
                  syncRunsIntoColumns(updatedRuns);
                }
                // Pre-seed detail cache with the initial prompt turn so the column renders at 0ms
                setDetailsMap((prev) => {
                  if (prev[parsed.id]) return prev;
                  const initStep: StepRecord = {
                    run_id: parsed.id,
                    step_id: "respond",
                    title: "Respond",
                    kind: "agent",
                    provider: defaultProvider(),
                    model: "",
                    needs: [],
                    prompt: parsed.prompt,
                    system: "",
                    command: "",
                    status: "running",
                    approval_required: false,
                    approved: true,
                    retry_max: 0,
                    attempt: 1,
                    output: "",
                    error: "",
                    started_at: parsed.created_at || Date.now(),
                    finished_at: 0,
                    seq: 1,
                  };
                  return {
                    ...prev,
                    [parsed.id]: {
                      run: parsed,
                      steps: [initStep],
                      events: [ev],
                      children: [],
                      prompts: [],
                    },
                  };
                });
              }
            } catch {}
          }

          // Instant 0ms in-place patch of detailsMap (including subagent children[])
          setDetailsMap((prev) => {
            let next: Record<string, RunDetailResponse> | null = null;
            const cur = prev[ev.run_id];
            if (cur) {
              const patched = applyInstantLifecycle(cur, ev);
              if (patched) {
                next = { ...prev, [ev.run_id]: patched };
              }
            }
            const curMap = next ?? prev;
            for (const pid of Object.keys(curMap)) {
              const p = curMap[pid];
              if (!p.children || p.children.length === 0) continue;
              const cIdx = p.children.findIndex((c) => c.run.id === ev.run_id);
              if (cIdx < 0) continue;
              const patchedChild = applyInstantLifecycle(p.children[cIdx], ev);
              if (!patchedChild) continue;
              if (!next) next = { ...prev };
              const nextChildren = p.children.slice();
              nextChildren[cIdx] = patchedChild;
              next[pid] = { ...p, children: nextChildren };
            }
            return next ?? prev;
          });

          // Instant 0ms in-place patch of top-level runs() list metadata
          if (ev.run_id && !createdRunInstant) {
            const ts = ev.ts || Date.now();
            let patchedArchive = false;
            let nextRunsSnapshot: RunRecord[] | null = null;
            setRuns((prev) => {
              const idx = prev.findIndex((r) => r.id === ev.run_id);
              if (idx < 0) return prev;
              const cur = prev[idx];
              let upd: RunRecord | null = null;
              if (ev.kind === "steer" || ev.kind === "run_started" || ev.kind === "rate_limit_resumed") {
                upd = { ...cur, status: "running", archived: false, rate_limit_msg: "", updated_at: ts };
                if (cur.archived) patchedArchive = true;
              } else if (ev.kind === "run_completed") {
                upd = { ...cur, status: "completed", updated_at: ts, finished_at: ts };
              } else if (ev.kind === "run_failed") {
                upd = { ...cur, status: "failed", updated_at: ts, finished_at: ts };
              } else if (ev.kind === "run_cancelled") {
                upd = { ...cur, status: "cancelled", updated_at: ts, finished_at: ts };
              } else if (ev.kind === "rate_limited") {
                upd = { ...cur, status: "rate_limited", rate_limit_msg: ev.text, updated_at: ts };
              } else if (ev.kind === "approval_needed") {
                upd = { ...cur, status: "waiting_approval", updated_at: ts };
              } else if (ev.kind === "prompt_needed") {
                upd = { ...cur, status: "waiting_input", updated_at: ts };
              } else if (ev.kind === "run_settled") {
                upd = { ...cur, archived: true, settle_note: ev.text || cur.settle_note, settled_at: ts, updated_at: ts };
                patchedArchive = true;
                setMinimizedThreadIds((m) => (m.includes(ev.run_id) ? m.filter((id) => id !== ev.run_id) : m));
              } else if (ev.kind === "run_restored") {
                upd = { ...cur, archived: false, snoozed_until: 0, updated_at: ts };
                patchedArchive = true;
              } else if (ev.kind === "run_snoozed") {
                const until = Number(ev.text) || 0;
                upd = { ...cur, snoozed_until: until, woke_from_snooze: false, updated_at: ts };
                patchedArchive = true;
              } else if (ev.kind === "run_woke") {
                upd = { ...cur, snoozed_until: 0, woke_from_snooze: true, updated_at: ts };
                patchedArchive = true;
              } else if (ev.kind === "workspace_moved" && ev.text) {
                upd = { ...cur, workspace: ev.text, updated_at: ts };
                patchedArchive = true;
              } else if (ev.kind === "run_updated" && ev.text) {
                let nextTitle = cur.title;
                let nextPinned = cur.pinned;
                if (ev.text.trim().startsWith("{")) {
                  try {
                    const p = JSON.parse(ev.text) as {
                      title?: string;
                      set_title?: boolean;
                      pinned?: boolean;
                      set_pinned?: boolean;
                    };
                    if (p.set_title && typeof p.title === "string") nextTitle = p.title;
                    if (p.set_pinned && typeof p.pinned === "boolean") nextPinned = p.pinned;
                  } catch {
                    nextTitle = ev.text;
                  }
                } else {
                  nextTitle = ev.text;
                }
                upd = { ...cur, title: nextTitle, pinned: nextPinned, updated_at: ts };
              }
              if (!upd) return prev;
              const copy = prev.slice();
              copy[idx] = upd;
              nextRunsSnapshot = copy;
              return copy;
            });
            if (patchedArchive && nextRunsSnapshot) {
              syncRunsIntoColumns(nextRunsSnapshot);
            }
          }

          if (!isStreamingDelta) {
            const knownRun = Boolean(createdRunInstant) || runsById().has(ev.run_id);
            const needsListRefresh =
              !knownRun ||
              ev.kind === "workspace_moved" ||
              ev.kind === "run_promoted" ||
              ev.kind === "subagent";
            // For steer / run_created, trigger immediate background detail reconciliation (0ms)
            if (ev.kind === "steer" || ev.kind === "run_created") {
              if (ev.run_id && (detailsMap()[ev.run_id] || activeWsOpenRunIds().has(ev.run_id))) {
                void ensureRunDetail(ev.run_id, true);
              }
              if (needsListRefresh) scheduleRefresh("", true);
            } else {
              scheduleRefresh(ev.run_id, needsListRefresh);
            }
            const rec = createdRunInstant ?? runsById().get(ev.run_id);
            if (rec?.parent_run_id) scheduleRefresh(rec.parent_run_id, false);
            // Also refresh any currently loaded parent whose children[] includes ev.run_id
            const loadedDetails = detailsMap();
            for (const pid of Object.keys(loadedDetails)) {
              if (loadedDetails[pid]?.children?.some((c) => c.run.id === ev.run_id)) {
                scheduleRefresh(pid, false);
              }
            }

            // Auto-tile newly spawned Conductor worker columns right beside the Lead when enabled
            if (
              ev.kind === "run_created" &&
              autoTileWorkers() &&
              ev.run_id &&
              !autoTiledRunIds.has(ev.run_id)
            ) {
              autoTiledRunIds.add(ev.run_id);
              const seq = machineSwitchSeq;
              void api
                .runDetail(ev.run_id)
                .then((d) => {
                  if (seq !== machineSwitchSeq) return;
                  const parentId = d.run.parent_run_id;
                  if (d.run.thread_kind !== "subagent" || !parentId) return;
                  const ws = activeWorkspace();
                  const curCols = columnsByWs()[ws] ?? [];
                  const parentColIdx = curCols.findIndex((c) => c.runIds.includes(parentId));
                  if (parentColIdx < 0) return;
                  if (curCols.some((c) => c.runIds.includes(d.run.id))) return;
                  setDetailsMap((prev) => ({ ...prev, [d.run.id]: d }));
                  const newColId = makeColId();
                  setColumnsByWs((prev) => {
                    const list = [...(prev[ws] ?? [])];
                    const pIdx = list.findIndex((c) => c.runIds.includes(parentId));
                    const ins = pIdx >= 0 ? pIdx + 1 : resolveInsertIndex(ws, list);
                    list.splice(ins, 0, {
                      id: newColId,
                      runIds: [d.run.id],
                      activePane: 0,
                      width: "narrow",
                    });
                    return { ...prev, [ws]: list };
                  });
                })
                .catch(() => {});
            }

            // Mark unread when a thread finishes, wakes from snooze, or needs attention while not focused/visible
            if (
              ev.run_id &&
              (ev.kind === "run_completed" ||
                ev.kind === "run_failed" ||
                ev.kind === "approval_needed" ||
                ev.kind === "prompt_needed" ||
                ev.kind === "rate_limited" ||
                ev.kind === "run_woke")
            ) {
              const curC = focusedCol();
              const curPaneId =
                curC && !curC.collapsed
                  ? curC.runIds[curC.activePane] ?? curC.runIds[0]
                  : "";
              const isViewingNow =
                !document.hidden && !overviewMode() && curPaneId === ev.run_id;
              if (!isViewingNow && rec?.thread_kind !== "subagent") {
                markRunUnread(ev.run_id);
              }
            }

            // Gentle glass completion/attention chimes (Web Audio API) — respect per-thread mute
            const muted = Boolean(ev.run_id && isRunMuted(ev.run_id));
            if (soundEnabled() && !muted) {
              if (ev.kind === "run_completed") playDoneChime();
              else if (
                ev.kind === "approval_needed" ||
                ev.kind === "prompt_needed" ||
                ev.kind === "rate_limited" ||
                ev.kind === "run_woke"
              ) {
                playAttentionChime();
              }
            }

            // Auto-dispatch next queued follow-up message when a thread finishes a turn!
            if (ev.kind === "run_completed") {
              void api.usageSummary().then((u) => setUsageSummary(u)).catch(() => {});
              const qList = queuedByRun()[ev.run_id];
              if (qList && qList.length > 0) {
                const [nextMsg, ...rest] = qList;
                setQueuedByRun((prev) => ({ ...prev, [ev.run_id]: rest }));
                const detail = detailsCache.get(ev.run_id);
                const prov = detail?.steps[0]?.provider || defaultProvider();
                const mod = detail?.steps[0]?.model || "";
                const eff = detail?.run.effort || "";
                const mode = detail?.run.interaction_mode || "";
                const reqMachineId = activeRemote()?.id ?? "local";
                void api
                  .steerRun(ev.run_id, nextMsg, prov, mod, eff, mode)
                  .then(() => ensureRunDetail(ev.run_id))
                  .catch((err) => {
                    const msg = err instanceof Error ? err.message : String(err);
                    if (!connected() || /failed to fetch|networkerror|load failed|fetch|aborted|offline/i.test(msg)) {
                      setOfflineSteerQueue((q) => [
                        ...q,
                        { machineId: reqMachineId, runId: ev.run_id, note: nextMsg, prov, model: mod, effort: eff, mode },
                      ]);
                      showToast("Server offline — queued message will auto-send on reconnect");
                    } else {
                      setQueuedByRun((prev) => ({
                        ...prev,
                        [ev.run_id]: [nextMsg, ...(prev[ev.run_id] ?? [])],
                      }));
                      showError(msg);
                    }
                  });
              }
            }
            if (
              notifyEnabled() &&
              !muted &&
              (ev.kind === "run_completed" ||
                ev.kind === "run_failed" ||
                ev.kind === "approval_needed" ||
                ev.kind === "prompt_needed" ||
                ev.kind === "rate_limited" ||
                ev.kind === "rate_limit_resumed")
            ) {
              const curC = focusedCol();
              const curPaneId =
                curC && !curC.collapsed
                  ? curC.runIds[curC.activePane] ?? curC.runIds[0]
                  : "";
              const activelyWatching =
                !document.hidden &&
                document.hasFocus() &&
                !overviewMode() &&
                curPaneId === ev.run_id;
              if (!activelyWatching) {
                const title =
                  ev.kind === "approval_needed"
                    ? "duet · Approval needed"
                    : ev.kind === "prompt_needed"
                      ? "duet · Input requested"
                      : ev.kind === "run_failed"
                        ? "duet · Thread error"
                        : ev.kind === "rate_limited"
                          ? "duet · Usage limit hit (auto-resume armed)"
                          : ev.kind === "rate_limit_resumed"
                            ? "duet · Usage reset — resumed"
                            : "duet · Thread done";
                const body = (
                  (rec?.title || "").trim() ||
                  cleanPromptText(rec?.prompt || "") ||
                  ev.text ||
                  "Run updated"
                ).slice(0, 120);
                const urg =
                  ev.kind === "approval_needed" || ev.kind === "prompt_needed" || ev.kind === "run_failed"
                    ? "critical"
                    : "normal";
                void api.desktopNotify(title, body, urg, ev.run_id);
                if (typeof Notification !== "undefined" && Notification.permission === "granted") {
                  const n = new Notification(title, { body });
                  n.onclick = () => {
                    window.focus();
                    focusRunById(ev.run_id);
                  };
                }
                if (!document.hidden && appearance().inAppNotifications !== false) {
                  showToast(`${title} — ${body}`, {
                    actionLabel: "Open",
                    onClick: () => focusRunById(ev.run_id),
                  });
                }
              }
            }
          }
        } catch {
          // Ignore malformed event
        }
      };

      return () => {
        if (flushTimer) clearTimeout(flushTimer);
        if (syncFlushTimer) clearTimeout(syncFlushTimer);
        if (streamFlushRaf !== null) cancelAnimationFrame(streamFlushRaf);
        if (streamFlushFallbackTimer !== null) clearTimeout(streamFlushFallbackTimer);
        if (closedReconnectTimer !== null) clearTimeout(closedReconnectTimer);
        for (const tid of subagentTimers) clearTimeout(tid);
        subagentTimers.clear();
        es.close();
      };
    },
  );

  // Mount: bootstrap + clock + global Workspace shortcuts
  createEffect(
    () => true,
    () => {
      void loadBootstrap();
      refreshLinkedRemotes();
      // Only tick the live duration clock when visible and at least one run is active (1s cadence)
      let hiddenAt = 0;
      let lastWakeSyncAt = 0;
      const runWakeCatchUp = (forceReconnect = false) => {
        const now = Date.now();
        if (now - lastWakeSyncAt < 3000) return;
        lastWakeSyncAt = now;
        const seq = machineSwitchSeq;
        void refreshRunsAndUsage();
        void api
          .syncStateGet()
          .then((remote) => {
            if (seq !== machineSwitchSeq) return;
            if (remote.version > 0 && remote.workspaces_json && remote.workspaces_json !== "[]") {
              const applied = applyRemoteSyncState(JSON.stringify(remote), !syncBootstrapped);
              if (applied) syncBootstrapped = true;
            } else if (remote.version === 0) {
              syncBootstrapped = true;
            }
          })
          .catch(() => {});
        for (const id of hydratedRunIds()) {
          void ensureRunDetail(id, true);
        }
        if (forceReconnect || !connected()) {
          setStreamEpoch((v) => v + 1);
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
          const det = detailsMap();
          const hasLiveOrUnloaded = Array.from(hydratedRunIds()).some(
            (id) =>
              !det[id] ||
              det[id].run.status === "running" ||
              pendingDbConfirmAfterComplete.has(id),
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
        const curRuns = runs();
        const active = curRuns.some(
          (r) =>
            r.status === "running" ||
            r.status === "queued" ||
            r.status === "waiting_approval" ||
            r.status === "waiting_input" ||
            r.status === "rate_limited",
        );
        if (active) setNowMs(Date.now());
        reconcileTick = (reconcileTick + 1) % 60;
        const now = Date.now();
        // SSE liveness watchdog: server emits `event: ping` every 15s; if silent > 38s (or disconnected > 12s), revive stream
        if ((connected() && now - lastSseActivityAt > 38_000) || (!connected() && now - lastSseActivityAt > 12_000)) {
          lastSseActivityAt = now;
          setConnected(false);
          api.clearRunsEtagCache();
          setStreamEpoch((v) => v + 1);
          void reconcileRunsLight(true);
        }
        // Lightweight ETag-backed /api/runs reconciliation (0-byte 304 when unchanged) so
        // sidebar badges, Overview, and other workspaces never keep stale 'running' state.
        const runsPollMs = !connected() || active ? 6_000 : 15_000;
        if (now - lastRunsReconcileAt >= runsPollMs) {
          void reconcileRunsLight(false);
        }
        // Every 3s: auto-heal any hydrated column whose initial detail load transiently failed
        if (reconcileTick % 3 === 0) {
          const det = detailsMap();
          for (const id of hydratedRunIds()) {
            if (!det[id] && !inFlightDetails.has(id)) {
              void ensureRunDetail(id, false);
            }
          }
        }
        // Every 4s: reconcile hydrated running threads whose SSE stream has been quiet (or
        // have live subagents / unconfirmed completion) so AI replies never stall until reload.
        if (reconcileTick % 4 === 0) {
          const det = detailsMap();
          for (const id of hydratedRunIds()) {
            const d = det[id];
            if (!d) continue;
            if (pendingDbConfirmAfterComplete.has(id)) {
              void ensureRunDetail(id, true);
              continue;
            }
            const isStepRunning = d.steps.some((s) => s.status === "running" || s.status === "pending");
            if (d.run.status !== "running" && !isStepRunning) continue;
            const hasSubActivity =
              (d.children ?? []).some(
                (c) => c.run.thread_kind === "subagent" && (c.run.status === "running" || c.run.status === "pending"),
              ) ||
              (d.events ?? []).slice(-40).some((e) => e.kind === "tool" && (e.text || "").includes("invoke_subagent"));
            const sseQuietMs = now - (lastSseRunEventAt.get(id) ?? 0);
            if (hasSubActivity || sseQuietMs >= 4000) {
              void ensureRunDetail(id, true);
            }
          }
        }
      }, 1000);

      // Optional auto-park for idle, unpinned completed threads (Settings -> Layout & Theme)
      const sweepIdleToParked = () => {
        const hrs = appearance().autoParkHours;
        if (!hrs || hrs <= 0) return;
        const cutoff = Date.now() - hrs * 3600_000;
        const unread = new Set(unreadRunIds());
        const alreadyParked = new Set(minimizedThreadIds());
        const focusedId = focusedCol()?.runIds[focusedCol()?.activePane ?? 0] ?? "";
        const map = columnsByWs();
        const toPark: Array<{ id: string; ws: string }> = [];
        for (const ws of Object.keys(map)) {
          if (ws === HOME_WS) continue;
          for (const col of map[ws] ?? []) {
            for (const rid of col.runIds) {
              if (isVirtualPaneId(rid) || rid === focusedId || alreadyParked.has(rid) || unread.has(rid)) {
                continue;
              }
              const r = runsById().get(rid);
              if (!r || r.archived || r.pinned || r.thread_kind === "subagent") continue;
              const st = liveStatusById()[r.id] ?? r.status;
              if (st !== "completed") continue;
              const ts = r.finished_at || r.updated_at || r.created_at || 0;
              if (ts > 0 && ts < cutoff) {
                toPark.push({ id: rid, ws });
              }
            }
          }
        }
        for (const item of toPark) {
          minimizeThreadToDock(item.id, item.ws);
        }
      };

      // Optional auto-settle for stale, unpinned completed threads (Settings -> Inbox & Auto-Settle)
      const sweepIdleToSettled = () => {
        const days = appearance().autoSettleDays ?? 0;
        if (!days || days <= 0) return;
        const now = Date.now();
        const cutoff = now - days * 86_400_000;
        const keepPrs = appearance().autoSettleKeepPrs !== false;
        const unread = new Set(unreadRunIds());
        const focusedId = focusedCol()?.runIds[focusedCol()?.activePane ?? 0] ?? "";
        const toSettle: string[] = [];
        for (const r of runs()) {
          if (r.archived || r.pinned || r.auto_settle_disabled || r.thread_kind === "subagent") continue;
          if (r.id === focusedId || unread.has(r.id) || r.woke_from_snooze) continue;
          if (r.snoozed_until && r.snoozed_until > now) continue;
          const st = liveStatusById()[r.id] ?? r.status;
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
            .then(() => refreshRunsAndUsage())
            .catch(() => {});
        }
      };
      const autoParkBoot = window.setTimeout(() => {
        sweepIdleToParked();
        sweepIdleToSettled();
      }, 4000);
      const autoParkTimer = window.setInterval(() => {
        sweepIdleToParked();
        sweepIdleToSettled();
      }, 5 * 60_000);

      const onKeyDown = (e: KeyboardEvent) => {
        const kb = keybinds();
        const aeEl = document.activeElement as HTMLElement | null;
        const targetEl = (e.target as HTMLElement | null) ?? aeEl;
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
          settingsOpen() ||
            modalOpen() ||
            openThreadOpen() ||
            quickLaunchOpen() ||
            importModalOpen() ||
            connectModalOpen() ||
            broadcastOpen() ||
            shortcutsOpen() ||
            projectCreatorOpen() ||
            lightboxImage() ||
            deviceHubOpen() ||
            document.querySelector(
              '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .html-modal-backdrop',
            ),
        );
        const curFocusedCol = focusedCol();
        const curPaneId = curFocusedCol?.runIds[curFocusedCol.activePane] ?? curFocusedCol?.runIds[0];
        const whenCtx: KeybindWhenContext = {
          inInput,
          inTerminal,
          inDiff,
          hasModal,
          hasFocusedThread: Boolean(curPaneId && !isVirtualPaneId(curPaneId)),
          overviewOpen: overviewMode(),
          view: overviewMode() ? "overview" : zenFocusMode() ? "focus" : "strip",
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

        if (e.key === "Escape") {
          // KB-4: Let SettingsModal cancel keybind recording before closing Settings
          if (document.querySelector('[data-recording-keybind="true"]')) {
            return;
          }
          if (ctxMenu()) {
            e.preventDefault();
            e.stopPropagation();
            setCtxMenu(null);
            return;
          }
          if (broadcastOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setBroadcastOpen(false);
            return;
          }
          if (openThreadOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setOpenThreadOpen(false);
            return;
          }
          if (lightboxImage()) {
            e.preventDefault();
            e.stopPropagation();
            setLightboxImage(null);
            return;
          }
          if (shortcutsOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setShortcutsOpen(false);
            return;
          }
          if (projectCreatorOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setProjectCreatorOpen(false);
            return;
          }
          if (quickLaunchOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setQuickLaunchOpen(false);
            return;
          }
          if (deviceHubOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setDeviceHubOpen(false);
            return;
          }
          if (settingsOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setSettingsOpen(false);
            return;
          }
          if (minimizedDockOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setMinimizedDockOpen(false);
            return;
          }
          if (attentionInboxOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setAttentionInboxOpen(false);
            return;
          }
          if (layoutMenuOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setLayoutMenuOpen(false);
            return;
          }
          if (newMenuOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setNewMenuOpen(false);
            return;
          }
          if (machineMenuOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setMachineMenuOpen(false);
            return;
          }
          if (wsMenuOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setWsMenuOpen(false);
            setWsCreateOpen(false);
            return;
          }
          if (modalOpen()) {
            e.preventDefault();
            e.stopPropagation();
            setModalOpen(false);
            return;
          }
          // FM-3: Never close Zen Focus, Overview, or Threads Sidebar while an inner modal/popup/find-bar is open
          if (
            e.defaultPrevented ||
            importModalOpen() ||
            connectModalOpen() ||
            document.querySelector(
              '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .html-modal-backdrop, .glass-menu, .tp-find-bar, .term-find-bar, .mention-popover',
            )
          ) {
            return;
          }
          if (settledDrawerOpen() && !vtabsPinned()) {
            e.preventDefault();
            e.stopPropagation();
            setSettledDrawerOpen(false);
            return;
          }
          if (overviewMode()) {
            e.preventDefault();
            e.stopPropagation();
            setOverviewMode(false);
            return;
          }
          if (zenFocusMode()) {
            e.preventDefault();
            e.stopPropagation();
            setZenFocusMode(false);
            return;
          }
          return;
        }

        // KB-4: Ignore global shortcuts (including openPalette / openThread / toggleVerticalTabs) when Settings is open
        if (settingsOpen()) return;

        if (matchAct("openPalette")) {
          e.preventDefault();
          setModalMode("palette");
          setModalOpen((v) => !v);
          return;
        }
        if (matchAct("openThread")) {
          e.preventDefault();
          if (openThreadOpen()) setOpenThreadOpen(false);
          else triggerOpenThread("", "all");
          return;
        }
        if (matchAct("toggleVerticalTabs")) {
          e.preventDefault();
          if (settledDrawerOpen()) {
            if (vtabsPinned()) {
              setVtabsPinned(false);
              try {
                localStorage.setItem("duet.ui.vtabsPinned", "0");
              } catch {}
            }
            setSettledDrawerOpen(false);
          } else {
            setSettledTab("working");
            setSettledDrawerOpen(true);
          }
          return;
        }

        // Overview mode direct keyboard navigation: arrows / hjkl to browse all cards, Enter to open, S to settle
        if (
          overviewMode() &&
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !modalOpen() &&
          !openThreadOpen() &&
          !quickLaunchOpen() &&
          !importModalOpen() &&
          !connectModalOpen()
        ) {
          const tag = (e.target as HTMLElement | null)?.tagName;
          const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
          if (!inInput) {
            const ovCols = activeColumns();
            const ovIdx = ovCols.findIndex((c) => c.id === focusedColId());
            if (e.key === "ArrowLeft" || e.key === "h") {
              e.preventDefault();
              if (ovCols.length > 0) {
                const nextIdx = ovIdx > 0 ? ovIdx - 1 : 0;
                focusColumn(ovCols[nextIdx].id, activeWorkspace());
              }
              return;
            }
            if (e.key === "ArrowRight" || e.key === "l") {
              e.preventDefault();
              if (ovCols.length > 0) {
                const nextIdx = ovIdx >= 0 ? Math.min(ovCols.length - 1, ovIdx + 1) : 0;
                focusColumn(ovCols[nextIdx].id, activeWorkspace());
              }
              return;
            }
            if (e.key === "ArrowDown" || e.key === "j") {
              e.preventDefault();
              focusWindowOrWorkspace(1);
              return;
            }
            if (e.key === "ArrowUp" || e.key === "k") {
              e.preventDefault();
              focusWindowOrWorkspace(-1);
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              if (ovIdx >= 0) {
                selectOverviewColumn(activeWorkspace(), ovCols[ovIdx].id);
              } else {
                setOverviewMode(false);
              }
              return;
            }
            if (e.key === "s" && !e.shiftKey) {
              if (ovIdx >= 0) {
                const c = ovCols[ovIdx];
                const rid = c.runIds[c.activePane] ?? c.runIds[0];
                if (rid && !isVirtualPaneId(rid)) {
                  e.preventDefault();
                  void settleRunAction(rid, c.id, activeWorkspace(), {
                    note: "",
                    cleanupWorktree: false,
                    commitMessage: "",
                  }).catch((err) => showError(err instanceof Error ? err.message : "Failed settling thread"));
                }
              }
              return;
            }
          }
        }

        if (matchAct("goHome")) {
          e.preventDefault();
          goHome();
          return;
        }

        if (matchAct("toggleLiveHome")) {
          e.preventDefault();
          toggleLiveHome();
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
          (e.keyCode >= 49 && e.keyCode <= 57 ? [String(e.keyCode - 48), String(e.keyCode - 48)] : null);
        if (
          isHorizMod &&
          digitMatch &&
          !modalOpen() &&
          !openThreadOpen() &&
          !quickLaunchOpen() &&
          !importModalOpen() &&
          !connectModalOpen()
        ) {
          const n = Number(digitMatch[1]);
          if (ctrlPeekTimer) {
            window.clearTimeout(ctrlPeekTimer);
            ctrlPeekTimer = null;
          }
          setCtrlPeek(false);
          if (overviewMode()) {
            const ovCols = activeColumns();
            if (ovCols.length > 0) {
              const target = n === 9 && ovCols.length > 9 ? ovCols[ovCols.length - 1] : ovCols[n - 1];
              if (target) {
                e.preventDefault();
                e.stopPropagation();
                selectOverviewColumn(activeWorkspace(), target.id);
              }
            }
            return;
          }
          // Only route Ctrl+1..9 to the vertical Threads drawer when it's popped open as a transient overlay
          if (settledDrawerOpen() && !vtabsPinned() && sidebarJumpFn) {
            if (sidebarJumpFn(n)) {
              e.preventDefault();
              e.stopPropagation();
              return;
            }
          }
          const stripCols = activeColumns();
          if (stripCols.length > 0) {
            const target =
              n === 9 && stripCols.length > 9 ? stripCols[stripCols.length - 1] : stripCols[n - 1];
            if (target) {
              e.preventDefault();
              e.stopPropagation();
              focusColumn(target.id, activeWorkspace(), true);
            }
          }
          return;
        }

        // Hold Ctrl (alone) briefly to peek the horizontal 1..9 row switcher HUD & badges (KB-7: 280ms delay)
        if (e.key === "Control" && !e.repeat && !e.altKey && !e.shiftKey && !e.metaKey) {
          if (ctrlPeekTimer) window.clearTimeout(ctrlPeekTimer);
          ctrlPeekTimer = window.setTimeout(() => {
            setCtrlPeek(true);
            ctrlPeekTimer = null;
          }, 280);
          return;
        } else if (e.key !== "Control") {
          if (ctrlPeekTimer) {
            window.clearTimeout(ctrlPeekTimer);
            ctrlPeekTimer = null;
          }
          if (ctrlPeek()) setCtrlPeek(false);
        }

        // Hold Alt (alone) briefly to peek the vertical 0..9 workspace sidebar & badges (KB-7: 280ms delay)
        if (
          e.key === "Alt" &&
          !e.repeat &&
          !e.ctrlKey &&
          !e.shiftKey &&
          !e.metaKey &&
          !modalOpen() &&
          !openThreadOpen() &&
          !quickLaunchOpen() &&
          !importModalOpen() &&
          !connectModalOpen()
        ) {
          if (altPeekTimer) window.clearTimeout(altPeekTimer);
          altPeekTimer = window.setTimeout(() => {
            setAltPeek(true);
            altPeekTimer = null;
          }, 280);
          return;
        } else if (e.key !== "Alt" && !e.altKey) {
          if (altPeekTimer) {
            window.clearTimeout(altPeekTimer);
            altPeekTimer = null;
          }
          if (altPeek()) setAltPeek(false);
        }

        // Alt+1..9 quick jump to project workspace vertically by index (Alt+0 = Home)
        const altDigitMatch =
          /^(?:Digit|Numpad)([1-9])$/.exec(e.code) ||
          /^([1-9])$/.exec(e.key) ||
          (e.keyCode >= 49 && e.keyCode <= 57 ? [String(e.keyCode - 48), String(e.keyCode - 48)] : null);
        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && altDigitMatch) {
          const list = visibleWorkspaces();
          const hasHomeFirst = list[0] === HOME_WS;
          const targetIdx = hasHomeFirst ? Number(altDigitMatch[1]) : Number(altDigitMatch[1]) - 1;
          if (targetIdx < list.length) {
            e.preventDefault();
            e.stopPropagation();
            goToWorkspace(list[targetIdx]);
          }
          return;
        }

        const cols = activeColumns();
        const idx = cols.findIndex((c) => c.id === focusedColId());

        if (matchAct("showShortcuts")) {
          e.preventDefault();
          setShortcutsOpen((v) => !v);
        } else if (matchAct("reopenClosed")) {
          e.preventDefault();
          reopenLastClosed();
        } else if (matchAct("quickLaunch")) {
          e.preventDefault();
          toggleQuickLaunch();
        } else if (matchAct("jumpAttention")) {
          e.preventDefault();
          jumpToNextAttention();
        } else if (matchAct("toggleInbox")) {
          e.preventDefault();
          toggleInboxRail();
        } else if (matchAct("settleAndNext")) {
          e.preventDefault();
          void settleFocusedThread(true);
        } else if (matchAct("settleFocused")) {
          e.preventDefault();
          void settleFocusedThread(false);
        } else if (matchAct("snoozeFocused")) {
          e.preventDefault();
          snoozeFocusedThread();
        } else if (matchAct("toggleCalmMode")) {
          e.preventDefault();
          toggleCalmMode();
        } else if (matchAct("newWorktreeChat")) {
          e.preventDefault();
          setOverviewMode(false);
          setZenFocusMode(false);
          spawnDraftColumn("quick", activeWorkspace(), "", undefined, undefined, true);
        } else if (matchAct("navBack")) {
          e.preventDefault();
          navigateHistory(-1);
        } else if (matchAct("navForward")) {
          e.preventDefault();
          navigateHistory(1);
        } else if (matchAct("approveAndNext")) {
          e.preventDefault();
          void approveFocusedGate(true);
        } else if (matchAct("approveFocused")) {
          e.preventDefault();
          void approveFocusedGate(false);
        } else if (matchAct("toggleCollapse")) {
          e.preventDefault();
          if (idx >= 0) toggleCollapseColumn(cols[idx].id);
        } else if (matchAct("minimizeToDock")) {
          e.preventDefault();
          if (idx >= 0) {
            const col = cols[idx];
            const paneRunId = col.runIds[col.activePane] ?? col.runIds[0];
            if (paneRunId) minimizeThreadToDock(paneRunId);
          }
        } else if (matchAct("toggleOverview")) {
          e.preventDefault();
          setZenFocusMode(false);
          setOverviewMode((v) => !v);
        } else if (matchAct("toggleTopbar")) {
          e.preventDefault();
          toggleTopbarHidden();
        } else if (matchAct("toggleThreadInfo")) {
          e.preventDefault();
          toggleThreadInfoForRun();
        } else if (matchAct("toggleRail")) {
          e.preventDefault();
          toggleRailHidden();
        } else if (matchAct("toggleFocus")) {
          e.preventDefault();
          setOverviewMode(false);
          if (focusedCol()) setZenFocusMode((v) => !v);
        } else if (matchAct("newChat")) {
          e.preventDefault();
          spawnDraftColumn("quick");
        } else if (matchAct("stackNewChat")) {
          e.preventDefault();
          spawnStackedDraftBelow();
        } else if (matchAct("sideChat")) {
          e.preventDefault();
          spawnSideChatForRun();
        } else if (matchAct("newTerminal")) {
          e.preventDefault();
          void spawnTerminalColumn();
        } else if (matchAct("openFiles")) {
          e.preventDefault();
          spawnFilesColumn();
        } else if (matchAct("openDiff")) {
          e.preventDefault();
          spawnDiffColumn();
        } else if (matchAct("openPreview")) {
          e.preventDefault();
          spawnPreviewColumn();
        } else if (matchAct("openComputerUse")) {
          e.preventDefault();
          spawnComputerColumn();
        } else if (matchAct("openSettings")) {
          e.preventDefault();
          if (!settingsOpen()) setSettingsTab("general");
          setSettingsOpen((v) => !v);
        } else if (matchAct("openLab")) {
          e.preventDefault();
          setModalMode("lab");
          setModalOpen((v) => !v);
        } else if (matchAct("moveColWsDown")) {
          e.preventDefault();
          moveFocusedColumnAcrossWorkspace(1);
        } else if (matchAct("moveColWsUp")) {
          e.preventDefault();
          moveFocusedColumnAcrossWorkspace(-1);
        } else if (matchAct("movePaneDown")) {
          e.preventDefault();
          if (idx >= 0) movePaneInColumn(cols[idx].id, 1);
        } else if (matchAct("movePaneUp")) {
          e.preventDefault();
          if (idx >= 0) movePaneInColumn(cols[idx].id, -1);
        } else if (matchAct("moveWsDown")) {
          e.preventDefault();
          moveWorkspaceOrder(activeWorkspace(), 1);
        } else if (matchAct("moveWsUp")) {
          e.preventDefault();
          moveWorkspaceOrder(activeWorkspace(), -1);
        } else if (matchAct("wsDown") || (e.altKey && !e.shiftKey && !e.ctrlKey && e.key === "ArrowDown")) {
          e.preventDefault();
          focusWindowOrWorkspace(1);
        } else if (matchAct("wsUp") || (e.altKey && !e.shiftKey && !e.ctrlKey && e.key === "ArrowUp")) {
          e.preventDefault();
          focusWindowOrWorkspace(-1);
        } else if (matchAct("consumeOrExpelLeft")) {
          e.preventDefault();
          if (idx >= 0) consumeOrExpelWindow(cols[idx].id, -1);
        } else if (matchAct("consumeOrExpelRight")) {
          e.preventDefault();
          if (idx >= 0) consumeOrExpelWindow(cols[idx].id, 1);
        } else if (matchAct("toggleTabbed")) {
          e.preventDefault();
          if (idx >= 0) toggleColumnTabbed(cols[idx].id);
        } else if (matchAct("moveColLeft") || (e.altKey && e.shiftKey && !e.ctrlKey && e.key === "ArrowLeft")) {
          e.preventDefault();
          if (idx > 0) moveColumn(cols[idx].id, -1);
        } else if (matchAct("moveColRight") || (e.altKey && e.shiftKey && !e.ctrlKey && e.key === "ArrowRight")) {
          e.preventDefault();
          if (idx >= 0 && idx < cols.length - 1) moveColumn(cols[idx].id, 1);
        } else if (matchAct("focusLeft") || (e.altKey && !e.shiftKey && !e.ctrlKey && e.key === "ArrowLeft")) {
          e.preventDefault();
          if (idx > 0) focusColumn(cols[idx - 1].id);
        } else if (matchAct("focusRight") || (e.altKey && !e.shiftKey && !e.ctrlKey && e.key === "ArrowRight")) {
          e.preventDefault();
          if (idx >= 0 && idx < cols.length - 1) focusColumn(cols[idx + 1].id);
        } else if (matchAct("cycleWidth")) {
          e.preventDefault();
          if (idx >= 0) cycleColumnWidth(cols[idx].id);
        } else if (matchAct("consumeRight")) {
          e.preventDefault();
          if (idx >= 0) consumeRightColumn(cols[idx].id);
        } else if (matchAct("expelPane")) {
          e.preventDefault();
          if (idx >= 0) {
            const col = cols[idx];
            const paneRunId = col.runIds[col.activePane] ?? col.runIds[0];
            if (paneRunId) expelPane(col.id, paneRunId);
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
                  await Promise.all([ensureRunDetail(paneRunId), refreshRunsAndUsage()]);
                })
                .catch((err) => {
                  showError(err instanceof Error ? err.message : "Failed to stop active response");
                });
            }
          }
        } else if (matchAct("closePane")) {
          e.preventDefault();
          if (idx >= 0) {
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
                if (!handled) closePane(col.id, paneRunId);
              } else {
                closePane(col.id, paneRunId);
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
          !overviewMode() &&
          !modalOpen() &&
          !openThreadOpen() &&
          !quickLaunchOpen() &&
          !importModalOpen() &&
          !connectModalOpen() &&
          !broadcastOpen() &&
          !shortcutsOpen() &&
          !projectCreatorOpen() &&
          !deviceHubOpen() &&
          !lightboxImage() &&
          !ctxMenu() &&
          !wsMenuOpen() &&
          !layoutMenuOpen() &&
          !newMenuOpen() &&
          !machineMenuOpen() &&
          !document.querySelector(
            '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .html-modal-backdrop, .glass-menu',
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
            const ta = findFocusedComposerTextarea();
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
        const curC = focusedCol();
        if (curC && !curC.collapsed) {
          const activeId = curC.runIds[curC.activePane] ?? curC.runIds[0];
          if (activeId) markRunRead(activeId);
        }
        runWakeCatchUp(false);
      };

      const clearModifierPeeks = () => {
        if (ctrlPeekTimer) {
          window.clearTimeout(ctrlPeekTimer);
          ctrlPeekTimer = null;
        }
        if (ctrlPeek()) setCtrlPeek(false);
        if (altPeekTimer) {
          window.clearTimeout(altPeekTimer);
          altPeekTimer = null;
        }
        if (altPeek()) setAltPeek(false);
      };

      const onKeyUp = (e: KeyboardEvent) => {
        if (e.key === "Control" || !e.ctrlKey) {
          if (ctrlPeekTimer) {
            window.clearTimeout(ctrlPeekTimer);
            ctrlPeekTimer = null;
          }
          if (ctrlPeek()) setCtrlPeek(false);
        }
        if (e.key === "Alt" || !e.altKey) {
          if (altPeekTimer) {
            window.clearTimeout(altPeekTimer);
            altPeekTimer = null;
          }
          if (altPeek()) setAltPeek(false);
        }
      };

      window.addEventListener("keydown", onKeyDown, true);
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
        window.removeEventListener("keyup", onKeyUp, true);
        window.removeEventListener("blur", clearModifierPeeks);
        window.removeEventListener("focus", onWindowFocus);
      };
    },
  );

  // Quietly prefetch the focused thread of adjacent workspaces (above & below) 160ms after
  // landing on a workspace so Alt+J / Alt+K always hits a warm in-memory detailsMap.
  createEffect(
    () => [activeWorkspace(), visibleWorkspaces()] as const,
    ([curWs, list]) => {
      const idx = list.indexOf(curWs);
      if (idx < 0) return;
      const timer = window.setTimeout(() => {
        if (document.hidden) return;
        const neighbors = [list[idx - 1], list[idx + 1]].filter((w): w is string => Boolean(w));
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
    const list = visibleWorkspaces();
    const cur = list.indexOf(activeWorkspace());
    const nextIdx = Math.max(0, Math.min(list.length - 1, cur + delta));
    const targetWs = list[nextIdx];
    if (targetWs === activeWorkspace()) return;
    ensureWorkspaceRegistered(targetWs);
    const cols = columnsForWorkspace(targetWs);
    const targetColId = focusedColByWs()[targetWs] ?? cols[cols.length - 1]?.id ?? "";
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
      if (!zenFocusMode() && !wasWarm) {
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
    setColumnsByWs((prev) => {
      const list = [...(prev[ws] ?? [])];
      const idx = list.findIndex((c) => c.id === colId);
      if (idx < 0) return prev;
      const col = list[idx];
      if (col.runIds.length <= 1) return prev;
      const cur = Math.max(0, Math.min(col.activePane ?? 0, col.runIds.length - 1));
      const target = cur + delta;
      if (target < 0 || target >= col.runIds.length) return prev;
      const nextIds = [...col.runIds];
      const [item] = nextIds.splice(cur, 1);
      nextIds.splice(target, 0, item);
      list[idx] = { ...col, runIds: nextIds, activePane: target };
      return { ...prev, [ws]: list };
    });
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
      const list = [...(prev[ws] ?? [])];
      const idx = list.findIndex((c) => c.id === colId);
      if (idx < 0) return prev;
      const col = list[idx];
      const curPane = Math.max(0, Math.min(col.activePane ?? 0, col.runIds.length - 1));

      if (col.runIds.length === 1) {
        const targetIdx = idx + dir;
        if (targetIdx < 0 || targetIdx >= list.length) return prev;
        const winId = col.runIds[0];
        const targetCol = list[targetIdx];
        const nextRunIds = [...targetCol.runIds, winId];
        list[targetIdx] = {
          ...targetCol,
          runIds: nextRunIds,
          activePane: nextRunIds.length - 1,
        };
        list.splice(idx, 1);
        nextFocusColId = targetCol.id;
        nextFocusPaneIdx = nextRunIds.length - 1;
        return { ...prev, [ws]: list };
      }

      // Multi-window column: expel active window to left or right as its own column
      const winId = col.runIds[curPane];
      const remaining = col.runIds.filter((_, i) => i !== curPane);
      list[idx] = {
        ...col,
        runIds: remaining,
        activePane: Math.min(curPane, remaining.length - 1),
      };
      const newColId = makeColId();
      const insertAt = dir < 0 ? idx : idx + 1;
      list.splice(insertAt, 0, {
        id: newColId,
        runIds: [winId],
        activePane: 0,
        width: col.width,
      });
      nextFocusColId = newColId;
      nextFocusPaneIdx = 0;
      return { ...prev, [ws]: list };
    });
    if (nextFocusPaneIdx !== null) {
      focusPane(nextFocusColId, nextFocusPaneIdx, ws);
    }
  };

  /** Workspace toggle-column-tabbed-display (Alt+G): switch between vertical stack & overlapping tabs. */
  const toggleColumnTabbed = (colId: string, ws = activeWorkspace()) => {
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) =>
        c.id === colId ? { ...c, tabbed: !c.tabbed } : c,
      ),
    }));
  };

  const moveWorkspaceOrder = (ws: string, delta: -1 | 1) => {
    if (ws === HOME_WS) return;
    setWorkspaces((prev) => {
      const idx = prev.indexOf(ws);
      const minTarget = prev[0] === HOME_WS ? 1 : 0;
      const target = idx + delta;
      if (idx < minTarget || target < minTarget || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
    if (overviewMode()) {
      scrollOvToTarget(ws);
    }
  };

  const moveWorkspaceTo = (sourceWs: string, targetWs: string, pos: "before" | "after") => {
    if (!sourceWs || sourceWs === HOME_WS || sourceWs === targetWs) return;
    setWorkspaces((prev) => {
      const fromIdx = prev.indexOf(sourceWs);
      const minTarget = prev[0] === HOME_WS ? 1 : 0;
      if (fromIdx < minTarget) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      if (targetWs === HOME_WS) {
        next.splice(minTarget, 0, moved);
        return next;
      }
      const tgtIdx = next.indexOf(targetWs);
      if (tgtIdx < 0) {
        next.push(moved);
        return next;
      }
      const insertAt = Math.max(minTarget, pos === "before" ? tgtIdx : tgtIdx + 1);
      next.splice(insertAt, 0, moved);
      return next;
    });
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
      const cur = liveColWidths()[colId] ?? appearance().defaultChatWidth;
      setColumnCustomWidth(colId, undefined, ws);
      setLiveColWidths((prev) => ({ ...prev, [colId]: cur === "full" ? "half" : "full" }));
      glideAfterWidthChange(colId);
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
    for (const c of others) {
      for (const pid of c.runIds) {
        if (!isVirtualPaneId(pid)) {
          minimizeThreadToDock(pid, ws);
        } else {
          closePane(c.id, pid, ws);
        }
      }
    }
    focusColumn(keepColId, ws, true);
    showToast(`Kept focused column · tucked ${others.length} other${others.length === 1 ? "" : "s"}`);
  };

  const openWorkspaceContextMenu = (e: MouseEvent, ws: string) => {
    const isHome = isHomeWorkspace(ws);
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
          goToWorkspace(ws);
          spawnDraftColumn("quick", ws);
        },
      },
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
    ];
    if (!isHome && pos > 1) {
      items.push({
        label: "Move row up",
        hint: formatChord(keybinds().moveWsUp),
        onSelect: () => moveWorkspaceOrder(ws, -1),
      });
    }
    if (!isHome && pos >= 0 && pos < list.length - 1) {
      items.push({
        label: "Move row down",
        hint: formatChord(keybinds().moveWsDown),
        onSelect: () => moveWorkspaceOrder(ws, 1),
      });
    }
    items.push({
      label: railHidden() ? "Pin workspace rail" : "Hide workspace rail",
      hint: formatChord(keybinds().toggleRail),
      sep: true,
      onSelect: () => toggleRailHidden(),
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
          label: "Park to Mission Rail",
          hint: formatChord(keybinds().minimizeToDock),
          sep: true,
          onSelect: () => minimizeThreadToDock(paneId, ws),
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
    if (colId.startsWith("live-")) {
      const cur = liveColWidths()[colId] ?? appearance().defaultChatWidth;
      setColumnCustomWidth(colId, undefined, ws);
      setLiveColWidths((prev) => ({ ...prev, [colId]: nextWidthFromPresets(cur, presets) }));
      glideAfterWidthChange(colId);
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
      glideAfterWidthChange(colId);
    }
  };

  const setColumnWidth = (colId: string, width: ColumnWidthPreset, ws = activeWorkspace()) => {
    if (colId.startsWith("live-")) {
      setColumnCustomWidth(colId, undefined, ws);
      setLiveColWidths((prev) => ({ ...prev, [colId]: width }));
      glideAfterWidthChange(colId);
      return;
    }
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) => (c.id === colId ? { ...c, width, customWidthPx: undefined } : c)),
    }));
    if (overviewMode()) {
      scrollOvToTarget(ws, colId);
    } else {
      glideAfterWidthChange(colId);
    }
  };

  const isToolPaneId = (id: string) =>
    id.startsWith("term-") ||
    id.startsWith("files-") ||
    id.startsWith("diff-") ||
    id.startsWith("preview-") ||
    id.startsWith("computer-") ||
    id.startsWith("img-");

  const applyWidthToOpenChats = (width: ColumnWidthPreset) => {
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
    if (cur) glideAfterWidthChange(cur);
  };

  const applyWidthToOpenTools = (width: ColumnWidthPreset) => {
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
    if (cur) glideAfterWidthChange(cur);
  };

  const applyWorkspaceColumnsWidth = (width: ColumnWidthPreset, ws = activeWorkspace()) => {
    setColumnsByWs((prev) => ({
      ...prev,
      [ws]: (prev[ws] ?? []).map((c) => ({ ...c, width, customWidthPx: undefined })),
    }));
    const cur = focusedColId();
    if (cur) glideAfterWidthChange(cur);
  };

  const moveColumn = (colId: string, delta: -1 | 1, ws = activeWorkspace()) => {
    setColumnsByWs((prev) => {
      const list = [...(prev[ws] ?? [])];
      const idx = list.findIndex((c) => c.id === colId);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= list.length) return prev;
      const [item] = list.splice(idx, 1);
      list.splice(target, 0, item);
      return { ...prev, [ws]: list };
    });
    setFocusedColByWs((prev) => ({ ...prev, [ws]: colId }));
    if (overviewMode()) {
      scrollOvToTarget(ws, colId);
    } else {
      glideToColumn(colId);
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
    setRailDropWs("");
    if (!drag) return;
    if (drag.fromWs === targetWs && beforeColId === drag.colId) return;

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
    setColumnsByWs((prev) => {
      const list = [...(prev[ws] ?? [])];
      const idx = list.findIndex((c) => c.id === colId);
      if (idx < 0 || idx >= list.length - 1) return prev;
      const right = list[idx + 1];
      const [moved, ...remaining] = right.runIds;
      if (!moved) return prev;
      list[idx] = { ...list[idx], runIds: [...list[idx].runIds, moved] };
      if (remaining.length === 0) list.splice(idx + 1, 1);
      else list[idx + 1] = { ...right, runIds: remaining, activePane: 0 };
      return { ...prev, [ws]: list };
    });
  };

  const expelPane = (colId: string, runId: string, ws = activeWorkspace()) => {
    const newColId = makeColId();
    setColumnsByWs((prev) => {
      const list = [...(prev[ws] ?? [])];
      const idx = list.findIndex((c) => c.id === colId);
      if (idx < 0 || list[idx].runIds.length <= 1) return prev;
      const remaining = list[idx].runIds.filter((id) => id !== runId);
      list[idx] = { ...list[idx], runIds: remaining, activePane: 0 };
      list.splice(idx + 1, 0, {
        id: newColId,
        runIds: [runId],
        activePane: 0,
        width: appearance().defaultChatWidth,
      });
      return { ...prev, [ws]: list };
    });
    focusColumn(newColId, ws);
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
      void api.unarchiveRun(entry.id).catch(() => {});
      setRuns((prev) => prev.map((r) => (r.id === entry.id ? { ...r, archived: false } : r)));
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
  ) => {
    if (fromWs === targetWs) return;
    ensureWorkspaceRegistered(targetWs);
    const nextDir = workspaceDirOf(targetWs);
    setDrafts((prev) => {
      const d = prev[draftId];
      if (!d) return prev;
      return {
        ...prev,
        [draftId]: {
          ...d,
          cwd: nextDir,
          useWorktree: targetWs === HOME_WS ? false : d.useWorktree,
        },
      };
    });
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
    setColumnsByWs((prev) => {
      const list = [...(prev[ws] ?? [])];
      const fromIdx = list.findIndex((c) => c.id === fromColId);
      const toIdx = list.findIndex((c) => c.id === toColId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      return { ...prev, [ws]: list };
    });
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

  const startDesktopPointerDrag = (
    e: PointerEvent,
    spec:
      | { kind: "ov-col"; colId: string; fromWs: string; label?: string }
      | { kind: "ov-ws"; fromWs: string; label?: string }
      | { kind: "strip-col"; colId: string; fromWs: string; label?: string; immediate?: boolean }
      | { kind: "vtab-run"; runId: string; fromWs: string; label: string }
      | { kind: "vtabs-ws"; fromWs: string; label?: string },
  ) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const threshold = spec.kind === "ov-ws" || spec.kind === "vtabs-ws" || (spec.kind === "strip-col" && spec.immediate) ? 3 : 6;
    let activated = false;
    let finished = false;
    let autoScrollRaf: number | null = null;
    let lastClientX = startX;
    let lastClientY = startY;

    const label =
      spec.label ||
      (spec.kind === "ov-col" || spec.kind === "strip-col"
        ? columnDragLabel(spec.colId, spec.fromWs)
        : spec.fromWs === HOME_WS
          ? "Home"
          : `/${spec.fromWs}`);

    const findEl = (els: Element[], attr: string): Element | null => {
      for (const el of els) {
        const hit = el.closest?.(`[${attr}]`);
        if (hit) return hit;
      }
      return null;
    };

    const clearAllDragIndicators = () => {
      setPointerDrag(null);
      setDragging(null);
      setDraggingWs(null);
      setDropTargetWs("");
      setDropTargetCol("");
      setDropWsTarget(null);
      setStripDragColId(null);
      setStripDropTargetId(null);
      setRailDropWs("");
      setVtabsDragRunId("");
      setVtabsDropWs("");
      setVtabsDropRunId("");
      setVtabsDragWs("");
      setVtabsDropWsPos(null);
      document.body.classList.remove("is-pointer-dragging");
    };

    const evaluateHit = (cx: number, cy: number) => {
      const els = document.elementsFromPoint(cx, cy);
      let targetLabel = "";

      if (spec.kind === "ov-col") {
        const colEl = findEl(els, "data-ov-drop-col");
        const wsEl = findEl(els, "data-ov-drop-ws");
        const colId = colEl?.getAttribute("data-ov-drop-col") || "";
        const colWs = colEl?.getAttribute("data-ov-drop-col-ws") || "";
        const wsName = colWs || wsEl?.getAttribute("data-ov-drop-ws") || "";
        const validCol = colId && colId !== spec.colId ? colId : "";
        setDropTargetWs(wsName);
        setDropTargetCol(validCol);
        if (wsName && wsName !== spec.fromWs) {
          targetLabel = wsName === HOME_WS ? "→ Home" : `→ /${wsName}`;
        } else if (validCol) {
          targetLabel = "Reorder";
        }
        return { wsName, validCol, targetLabel };
      }

      if (spec.kind === "ov-ws") {
        const wsEl = findEl(els, "data-ov-drop-ws");
        const wsName = wsEl?.getAttribute("data-ov-drop-ws") || "";
        if (wsEl && wsName && wsName !== spec.fromWs) {
          const rect = wsEl.getBoundingClientRect();
          const pos: "before" | "after" =
            wsName === HOME_WS ? "after" : cy < rect.top + rect.height / 2 ? "before" : "after";
          setDropWsTarget({ ws: wsName, pos });
          targetLabel = `${pos === "before" ? "Above" : "Below"} ${wsName === HOME_WS ? "Home" : `/${wsName}`}`;
          return { wsName, pos, targetLabel };
        }
        setDropWsTarget(null);
        return { wsName: "", pos: "after" as const, targetLabel };
      }

      if (spec.kind === "strip-col") {
        if (cx <= 140 || findEl(els, "data-rail-drop-ws")) {
          openRailPeek();
        }
        const railEl = findEl(els, "data-rail-drop-ws");
        const railWs = railEl?.getAttribute("data-rail-drop-ws") || "";
        if (railWs && railWs !== spec.fromWs) {
          setRailDropWs(railWs);
          setVtabsDropWs("");
          setStripDropTargetId(null);
          targetLabel = railWs === HOME_WS ? "→ Home" : `→ /${railWs}`;
          return { railWs, vtabWs: "", stripCol: "", targetLabel };
        }
        const vtabEl = findEl(els, "data-vtabs-drop-ws");
        const vtabWs = vtabEl?.getAttribute("data-vtabs-drop-ws") || "";
        if (vtabWs && vtabWs !== spec.fromWs) {
          setRailDropWs("");
          setVtabsDropWs(vtabWs);
          setStripDropTargetId(null);
          targetLabel = vtabWs === HOME_WS ? "→ Home" : `→ /${vtabWs}`;
          return { railWs: "", vtabWs, stripCol: "", targetLabel };
        }
        const colEl = findEl(els, "data-strip-drop-col");
        const stripCol = colEl?.getAttribute("data-strip-drop-col") || "";
        const stripWs = colEl?.getAttribute("data-strip-drop-ws") || "";
        if (stripCol && stripCol !== spec.colId && stripWs === spec.fromWs) {
          setRailDropWs("");
          setVtabsDropWs("");
          setStripDropTargetId(stripCol);
          targetLabel = "Reorder";
          return { railWs: "", vtabWs: "", stripCol, targetLabel };
        }
        setRailDropWs("");
        setVtabsDropWs("");
        setStripDropTargetId(null);
        return { railWs: "", vtabWs: "", stripCol: "", targetLabel };
      }

      if (spec.kind === "vtab-run") {
        if (cx <= 76 || findEl(els, "data-rail-drop-ws")) {
          openRailPeek();
        }
        const railEl = findEl(els, "data-rail-drop-ws");
        const railWs = railEl?.getAttribute("data-rail-drop-ws") || "";
        if (railWs && railWs !== spec.fromWs) {
          setRailDropWs(railWs);
          setVtabsDropWs("");
          setVtabsDropRunId("");
          targetLabel = railWs === HOME_WS ? "→ Home" : `→ /${railWs}`;
          return { targetWs: railWs, reorderRunId: "", targetLabel };
        }
        const runEl = findEl(els, "data-vtabs-drop-run");
        const runTarget = runEl?.getAttribute("data-vtabs-drop-run") || "";
        const runTargetWs = runEl?.getAttribute("data-vtabs-drop-run-ws") || "";
        if (
          runTarget &&
          runTarget !== spec.runId &&
          runTargetWs === spec.fromWs &&
          activeWorkspace() === spec.fromWs &&
          activeWsOpenRunIds().has(spec.runId) &&
          activeWsOpenRunIds().has(runTarget)
        ) {
          setRailDropWs("");
          setVtabsDropWs("");
          setVtabsDropRunId(runTarget);
          targetLabel = "Reorder";
          return { targetWs: "", reorderRunId: runTarget, targetLabel };
        }
        const vtabEl = findEl(els, "data-vtabs-drop-ws");
        const vtabWs = vtabEl?.getAttribute("data-vtabs-drop-ws") || "";
        if (vtabWs && vtabWs !== spec.fromWs) {
          setRailDropWs("");
          setVtabsDropWs(vtabWs);
          setVtabsDropRunId("");
          targetLabel = vtabWs === HOME_WS ? "→ Home" : `→ /${vtabWs}`;
          return { targetWs: vtabWs, reorderRunId: "", targetLabel };
        }
        setRailDropWs("");
        setVtabsDropWs("");
        setVtabsDropRunId("");
        return { targetWs: "", reorderRunId: "", targetLabel };
      }

      // vtabs-ws
      const wsEl = findEl(els, "data-vtabs-drop-ws");
      const wsName = wsEl?.getAttribute("data-vtabs-drop-ws") || "";
      if (wsEl && wsName && wsName !== spec.fromWs) {
        const rect = wsEl.getBoundingClientRect();
        const pos: "before" | "after" =
          wsName === HOME_WS ? "after" : cy < rect.top + rect.height / 2 ? "before" : "after";
        setVtabsDropWsPos({ ws: wsName, pos });
        targetLabel = `${pos === "before" ? "Above" : "Below"} ${wsName === HOME_WS ? "Home" : `/${wsName}`}`;
        return { wsName, pos, targetLabel };
      }
      setVtabsDropWsPos(null);
      return { wsName: "", pos: "after" as const, targetLabel };
    };

    const tickAutoScroll = () => {
      if (finished || !activated) return;
      if ((spec.kind === "ov-col" || spec.kind === "ov-ws") && ovContainerRef) {
        const rect = ovContainerRef.getBoundingClientRect();
        const edge = 68;
        let dy = 0;
        if (lastClientY < rect.top + edge) {
          dy = -Math.max(4, Math.round(((rect.top + edge - lastClientY) / edge) * 16));
        } else if (lastClientY > rect.bottom - edge) {
          dy = Math.max(4, Math.round(((lastClientY - (rect.bottom - edge)) / edge) * 16));
        }
        if (dy !== 0) {
          ovContainerRef.scrollTop += dy;
          const res = evaluateHit(lastClientX, lastClientY);
          setPointerDrag((cur) => (cur ? { ...cur, targetLabel: res.targetLabel } : cur));
        }
      }
      autoScrollRaf = requestAnimationFrame(tickAutoScroll);
    };

    const onMove = (ev: PointerEvent) => {
      if (finished) return;
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      if (!activated) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < threshold) return;
        activated = true;
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-pointer-dragging");
        if (spec.kind === "ov-col") {
          setDragging({ colId: spec.colId, fromWs: spec.fromWs });
        } else if (spec.kind === "ov-ws") {
          setDraggingWs(spec.fromWs);
        } else if (spec.kind === "strip-col") {
          setStripDragColId(spec.colId);
          openRailPeek();
        } else if (spec.kind === "vtab-run") {
          setVtabsDragRunId(spec.runId);
        } else if (spec.kind === "vtabs-ws") {
          setVtabsDragWs(spec.fromWs);
        }
        autoScrollRaf = requestAnimationFrame(tickAutoScroll);
      }
      ev.preventDefault();
      const hit = evaluateHit(ev.clientX, ev.clientY);
      setPointerDrag({
        kind: spec.kind,
        label,
        fromWs: spec.fromWs,
        targetLabel: hit.targetLabel,
        x: ev.clientX,
        y: ev.clientY,
      });
    };

    const cleanup = (commit: boolean, cx: number, cy: number) => {
      if (finished) return;
      finished = true;
      if (autoScrollRaf !== null) cancelAnimationFrame(autoScrollRaf);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("keydown", onKey, true);

      if (!activated) return;

      // Suppress the synthetic trailing click event after releasing a drag
      const swallowClick = (ce: MouseEvent) => {
        ce.preventDefault();
        ce.stopPropagation();
      };
      window.addEventListener("click", swallowClick, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallowClick, true), 250);

      const finalHit = commit ? evaluateHit(cx, cy) : null;
      clearAllDragIndicators();
      if (spec.kind === "strip-col" || spec.kind === "vtab-run") {
        setRailPeekOpen(false);
      }
      if (!commit || !finalHit) return;

      if (spec.kind === "ov-col") {
        const h = finalHit as { wsName: string; validCol: string };
        if (h.wsName) {
          dropColumnInto(h.wsName, h.validCol || undefined, { colId: spec.colId, fromWs: spec.fromWs }, true);
        }
      } else if (spec.kind === "ov-ws") {
        const h = finalHit as { wsName: string; pos: "before" | "after" };
        if (h.wsName && h.wsName !== spec.fromWs) {
          moveWorkspaceTo(spec.fromWs, h.wsName, h.pos);
        }
      } else if (spec.kind === "strip-col") {
        const h = finalHit as { railWs: string; vtabWs: string; stripCol: string };
        const destWs = h.railWs || h.vtabWs;
        if (destWs && destWs !== spec.fromWs) {
          dropColumnInto(destWs, undefined, { colId: spec.colId, fromWs: spec.fromWs }, false);
        } else if (h.stripCol && h.stripCol !== spec.colId) {
          reorderColumnByDrop(spec.colId, h.stripCol, spec.fromWs);
        }
      } else if (spec.kind === "vtab-run") {
        const h = finalHit as { targetWs: string; reorderRunId: string };
        if (h.reorderRunId && h.reorderRunId !== spec.runId) {
          const ws = activeWorkspace();
          setColumnsByWs((prev) => {
            const list = [...(prev[ws] ?? [])];
            const fromIdx = list.findIndex((c) => c.runIds.includes(spec.runId));
            const toIdx = list.findIndex((c) => c.runIds.includes(h.reorderRunId));
            if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
            const [moved] = list.splice(fromIdx, 1);
            list.splice(toIdx, 0, moved);
            return { ...prev, [ws]: list };
          });
        } else if (h.targetWs && h.targetWs !== spec.fromWs) {
          moveRunToWorkspaceAction(spec.runId, "", spec.fromWs, h.targetWs);
        }
      } else if (spec.kind === "vtabs-ws") {
        const h = finalHit as { wsName: string; pos: "before" | "after" };
        if (h.wsName && h.wsName !== spec.fromWs) {
          moveWorkspaceTo(spec.fromWs, h.wsName, h.pos);
        }
      }
    };

    const onUp = (ev: PointerEvent) => cleanup(true, ev.clientX, ev.clientY);
    const onCancel = () => cleanup(false, lastClientX, lastClientY);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        cleanup(false, lastClientX, lastClientY);
      }
    };

    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("keydown", onKey, true);
  };

  const closePane = (colId: string, runId: string, ws = activeWorkspace()) => {
    const wsCols = columnsByWs()[ws] ?? [];
    const colIdx = Math.max(0, wsCols.findIndex((c) => c.id === colId));
    const colWidth = wsCols[colIdx]?.width ?? appearance().defaultChatWidth;
    let closedEntry: ClosedPaneEntry | null = null;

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
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("term-")) {
      void api.closeTerminal(runId).catch(() => {});
      setTerminalsMap((prev) => {
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("files-")) {
      setFilesPanesMap((prev) => {
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("diff-")) {
      setDiffPanesMap((prev) => {
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("pr-")) {
      setPrPanesMap((prev) => {
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("preview-")) {
      setPreviewPanesMap((prev) => {
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else if (runId.startsWith("img-")) {
      setImagePanesMap((prev) => {
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } else {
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
      // Archive real threads cleanly on the backend so closing stays persisted across reloads
      // while remaining searchable and reopenable in Cmd+K!
      void api.archiveRun(runId).catch(() => {});
      setRuns((prev) => prev.map((r) => (r.id === runId ? { ...r, archived: true } : r)));
    }
    setColumnsByWs((prev) => {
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
    if (closedEntry) {
      setClosedHistory((prev) => [closedEntry!, ...prev].slice(0, 15));
      showToast(`Closed "${closedEntry.title}"`, {
        undoLabel: "Undo",
        onUndo: () => reopenLastClosed(),
      });
    }
  };

  const launchDraftInPlace = async (colId: string, draftId: string, ws: string) => {
    const draft = drafts()[draftId];
    if (!draft || draft.launching) return;
    const prompt = draft.prompt.trim();
    if (!prompt && draft.workflow === "quick" && draft.tags.length === 0) {
      showError("Type a prompt or choose a workflow to launch.");
      return;
    }
    setDrafts((prev) => ({ ...prev, [draftId]: { ...draft, launching: true } }));
    beginLocalCreate();
    try {
      const rawDraftCwd = draft.cwd.trim();
      const wsDir = ws === HOME_WS ? "." : workspaceDirOf(ws);
      const cwd = rawDraftCwd && rawDraftCwd !== "." ? rawDraftCwd : wsDir || ".";
      const basePrompt = prompt || (draft.workflow === "quick" ? "" : `Run ${draft.workflow}`);
      let finalPrompt = await buildTaggedPrompt(basePrompt, draft.tags, cwd);
      if (draft.sideOf?.parentContext) {
        finalPrompt = `<side_chat parent="${draft.sideOf.parentTitle}">\n${draft.sideOf.parentContext}\n</side_chat>\n\n${finalPrompt}`;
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
        effort: draft.effort,
        mode: draft.mode,
      });
      const newRunId = detail.run.id;
      if (draft.sideOf) {
        setSideMeta((prev) => ({
          ...prev,
          [newRunId]: {
            parentRunId: draft.sideOf!.parentRunId,
            parentTitle: draft.sideOf!.parentTitle,
          },
        }));
      }
      setDetailsMap((prev) => ({ ...prev, [newRunId]: detail }));
      setRuns((prev) => [detail.run, ...prev.filter((r) => r.id !== newRunId)]);
      setColumnsByWs((prev) => {
        const next: Record<string, StripColumn[]> = {};
        for (const [k, cols] of Object.entries(prev)) {
          const cleaned: StripColumn[] = [];
          for (const c of cols) {
            if (k === ws && c.id === colId) {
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
        return next;
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[draftId];
        return next;
      });
      focusColumn(colId, ws);
    } catch (err) {
      setDrafts((prev) => ({ ...prev, [draftId]: { ...draft, launching: false } }));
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
      if (all !== runs()) {
        setRuns(all);
        syncRunsIntoColumns(all);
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
      if (all !== runs()) {
        setRuns(all);
        syncRunsIntoColumns(all);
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
    if (!preserveFocus) setZenFocusMode(false);
    // Remove pane from strip locally right away
    setColumnsByWs((prev) => {
      const list = (prev[ws] ?? [])
        .map((c) => (c.id === colId ? { ...c, runIds: c.runIds.filter((x) => x !== runId) } : c))
        .filter((c) => c.runIds.length > 0);
      return { ...prev, [ws]: list };
    });
    await refreshRunsAndUsage();
    const runObj = runsById().get(runId);
    const label = (
      (runObj?.title || "").trim() ||
      cleanPromptText(runObj?.prompt || "", "Thread")
    ).slice(0, 36);
    showToast(`Settled "${label}"`, {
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
      showError(
        res.settled_count > 0
          ? `Settled ${res.settled_count} finished ${res.settled_count === 1 ? "thread" : "threads"} in /${ws}.`
          : `No finished unpinned threads to settle in /${ws}.`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Bulk settle failed");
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
      showError(`Exported ${res.filename}`);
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
      showError(res.detail || "Thread handed off to remote host.");
      await ensureRunDetail(runId);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Remote handoff failed");
    }
  };

  const enqueueMessage = (runId: string, text: string) => {
    setQueuedByRun((prev) => ({ ...prev, [runId]: [...(prev[runId] ?? []), text] }));
  };

  const removeQueuedMessage = (runId: string, index: number) => {
    setQueuedByRun((prev) => ({
      ...prev,
      [runId]: (prev[runId] ?? []).filter((_, i) => i !== index),
    }));
  };

  const sendQueuedMessageNow = async (runId: string, index: number) => {
    const list = queuedByRun()[runId] ?? [];
    const msg = list[index];
    if (!msg) return;
    removeQueuedMessage(runId, index);
    const detail = detailsCache.get(runId);
    const prov = detail?.steps[0]?.provider || defaultProvider();
    const mod = detail?.steps[0]?.model || "";
    const eff = detail?.run.effort || "";
    const mode = detail?.run.interaction_mode || "";
    const reqMachineId = activeRemote()?.id ?? "local";
    try {
      if (detail?.run.status === "running" || detail?.run.status === "waiting_input") {
        await api.cancelRun(runId).catch(() => {});
      }
      await api.steerRun(runId, msg, prov, mod, eff, mode);
      await ensureRunDetail(runId, true);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Failed sending queued message";
      if (!connected() || /failed to fetch|networkerror|load failed|fetch|aborted|offline/i.test(errMsg)) {
        setOfflineSteerQueue((q) => [
          ...q,
          { machineId: reqMachineId, runId, note: msg, prov, model: mod, effort: eff, mode },
        ]);
        showToast("Server offline — queued message will auto-send on reconnect");
      } else {
        setQueuedByRun((prev) => ({
          ...prev,
          [runId]: [msg, ...(prev[runId] ?? [])],
        }));
        showError(errMsg);
      }
    }
  };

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
    void ensureRunDetail(run.id, false);
    if (minimizedThreadIds().includes(run.id)) {
      setMinimizedThreadIds((prev) => prev.filter((id) => id !== run.id));
    }
    if (minimizedSideIds().includes(run.id)) {
      setMinimizedSideIds((prev) => prev.filter((id) => id !== run.id));
    }
    if (run.archived) {
      void api.unarchiveRun(run.id).catch(() => {});
      setRuns((prev) => prev.map((r) => (r.id === run.id ? { ...r, archived: false } : r)));
    }
    setActiveWorkspace(ws);
    setOverviewMode(false);
    // Keep single-thread Focus / Calm Mode active when switching threads so Inbox triage stays calm
    setWsMenuOpen(false);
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
    if (minimizedThreadIds().includes(run.id)) {
      setMinimizedThreadIds((prev) => prev.filter((id) => id !== run.id));
    }
    if (run.archived) {
      void api.unarchiveRun(run.id).catch(() => {});
      setRuns((prev) => prev.map((r) => (r.id === run.id ? { ...r, archived: false } : r)));
    }
    setOverviewMode(false);
    setZenFocusMode(false);
    void ensureRunDetail(run.id, false);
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
      const st = detailsMap()[rid]?.run.status ?? runsById().get(rid)?.status;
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
    if (id.startsWith("diff-")) return { label: "PR & Diff", status: "diff" };
    if (id.startsWith("pr-")) {
      const prInfo = prPanesMap()[id];
      return { label: prInfo ? `PR #${prInfo.pr.number}` : "Pull Request", status: "diff" };
    }
    if (id.startsWith("preview-")) return { label: "Preview", status: "preview" };
    if (id.startsWith("img-")) return { label: imagePanesMap()[id]?.name || "Image", status: "preview" };
    const r = detailsMap()[id]?.run ?? runsById().get(id);
    const label =
      (r?.title || "").trim() ||
      cleanPromptText(r?.prompt || "", r?.workflow_name || "Thread");
    return { label: label.slice(0, 36), status: r?.status || "completed" };
  };

  // Ultra-lightweight native card for Overview mode (~12 DOM nodes vs ~1,750 for a scaled ThreadPane).
  // Renders directly at native card size with zero markdown parsing, zero xterm/diff/iframe cloning,
  // and zero 860x760 transform:scale offscreen GPU textures.
  const renderOverviewCard = (col: () => StripColumn, ws: () => string) => {
    const activeRid = () => col().runIds[col().activePane] ?? col().runIds[0] ?? "";
    const extraCount = () => Math.max(0, col().runIds.length - 1);
    const info = createMemo(() => {
      const rid = activeRid();
      const curWs = ws();
      if (!rid) {
        return {
          kind: "draft" as const,
          title: "New chat",
          dotCls: "",
          wsTag: curWs === HOME_WS ? "Home" : `/${curWs}`,
          srcTag: "",
          liveLine: "",
          liveWarn: false,
          promptLine: "",
          replyLine: "",
          metaLine: curWs === HOME_WS ? "Home · no project" : `/${curWs}`,
        };
      }
      if (rid.startsWith("draft-")) {
        const d = drafts()[rid];
        const p = (d?.prompt || "").trim();
        return {
          kind: "draft" as const,
          title: d?.sideOf ? `Side · ${d.sideOf.parentTitle}` : "New chat",
          dotCls: "",
          wsTag: curWs === HOME_WS ? "Home" : `/${curWs}`,
          srcTag: d?.workflow === "conductor" ? "Conductor" : "",
          liveLine: "",
          liveWarn: false,
          promptLine: p ? p.slice(0, 200) : "",
          replyLine: "",
          metaLine: p ? "" : curWs === HOME_WS ? "Home · no project" : `/${curWs} · Ready to prompt`,
        };
      }
      if (rid.startsWith("term-")) {
        const t = terminalsMap()[rid];
        return {
          kind: "virtual" as const,
          title: t?.shell ? t.shell.split("/").pop() || "Terminal" : "Terminal",
          dotCls: "ok",
          wsTag: curWs === HOME_WS ? "Home" : `/${curWs}`,
          srcTag: "Shell",
          liveLine: "",
          liveWarn: false,
          promptLine: t?.cwd || workspaceDirOf(curWs) || "",
          replyLine: "",
          metaLine: "Interactive PTY terminal",
        };
      }
      if (rid.startsWith("files-")) {
        const fp = filesPanesMap()[rid];
        return {
          kind: "virtual" as const,
          title: fp?.path ? fp.path.split("/").pop() || "Files" : "Files",
          dotCls: "",
          wsTag: curWs === HOME_WS ? "Home" : `/${curWs}`,
          srcTag: "Files",
          liveLine: "",
          liveWarn: false,
          promptLine: fp?.path || fp?.dir || "",
          replyLine: "",
          metaLine: "File viewer",
        };
      }
      if (rid.startsWith("diff-")) {
        const df = diffPanesMap()[rid];
        return {
          kind: "virtual" as const,
          title: "PR & Diff",
          dotCls: "",
          wsTag: curWs === HOME_WS ? "Home" : `/${curWs}`,
          srcTag: "Diff",
          liveLine: "",
          liveWarn: false,
          promptLine: df?.dir || "",
          replyLine: "",
          metaLine: "Changes & checkpoints",
        };
      }
      if (rid.startsWith("pr-")) {
        const pp = prPanesMap()[rid];
        return {
          kind: "virtual" as const,
          title: pp ? `PR #${pp.pr.number}` : "Pull Request",
          dotCls: "",
          wsTag: curWs === HOME_WS ? "Home" : `/${curWs}`,
          srcTag: "PR",
          liveLine: "",
          liveWarn: false,
          promptLine: pp?.pr.titleHint || pp?.pr.repo || "",
          replyLine: "",
          metaLine: "Pull Request · CI & Diff",
        };
      }
      if (rid.startsWith("preview-")) {
        const pv = previewPanesMap()[rid];
        return {
          kind: "virtual" as const,
          title: "Browser Preview",
          dotCls: "",
          wsTag: curWs === HOME_WS ? "Home" : `/${curWs}`,
          srcTag: "Web",
          liveLine: "",
          liveWarn: false,
          promptLine: pv?.url || "",
          replyLine: "",
          metaLine: "Live preview",
        };
      }
      if (rid.startsWith("computer-")) {
        return {
          kind: "virtual" as const,
          title: "Computer Use",
          dotCls: "",
          wsTag: curWs === HOME_WS ? "Home" : `/${curWs}`,
          srcTag: "Desktop",
          liveLine: "",
          liveWarn: false,
          promptLine: "",
          replyLine: "",
          metaLine: "Live screen control",
        };
      }
      if (rid.startsWith("img-")) {
        const im = imagePanesMap()[rid];
        return {
          kind: "virtual" as const,
          title: im?.name || "Image",
          dotCls: "",
          wsTag: curWs === HOME_WS ? "Home" : `/${curWs}`,
          srcTag: "Image",
          liveLine: "",
          liveWarn: false,
          promptLine: im?.name || "",
          replyLine: "",
          metaLine: "Attachment preview",
        };
      }
      const det = detailsMap()[rid];
      const rec = det?.run ?? runsById().get(rid);
      const st = liveStatusById()[rid] ?? rec?.status ?? "completed";
      const dotCls =
        st === "running"
          ? "running"
          : st === "waiting_approval" || st === "waiting_input" || st === "rate_limited"
            ? "warn"
            : st === "failed" || st === "rejected"
              ? "err"
              : "ok";
      const title =
        (rec?.title || "").trim() ||
        cleanPromptText(rec?.prompt || "", rec?.workflow_name || "Thread") ||
        "Thread";
      const realWs = (rec?.workspace || "").trim() || curWs;
      const wsTag = realWs === HOME_WS ? "Home" : `/${realWs}`;
      const srcTag = importSourceLabel(rec?.external_ref, rec?.workflow_name);
      const liveLine = liveActivityById()[rid] || "";
      const liveWarn = st === "waiting_input" || st === "waiting_approval";
      const promptLine = cleanPromptText(rec?.prompt || "", "").slice(0, 180);
      let replyLine = "";
      let turnCount = 0;
      if (det && det.steps.length > 0) {
        turnCount = det.steps.length;
        for (let si = det.steps.length - 1; si >= 0; si--) {
          const out = (det.steps[si].output || "").trim();
          if (out) {
            replyLine = out.replace(/```[\s\S]*?```/g, " [code] ").replace(/[#*_`>\[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);
            break;
          }
        }
      }
      const metaParts: string[] = [];
      if (turnCount > 0) metaParts.push(`${turnCount}t`);
      if (rec?.effort) metaParts.push(rec.effort);
      return {
        kind: "thread" as const,
        title,
        dotCls,
        wsTag,
        srcTag,
        liveLine,
        liveWarn,
        promptLine,
        replyLine,
        metaLine: metaParts.join(" · "),
      };
    });

    return (
      <div class={`ov-card ov-card-${info().kind}`}>
        <div class="ov-card-head">
          <span class={`t-dot ${info().dotCls}`} />
          <span class="ov-card-title">{info().title}</span>
          <span class="ov-card-tag">{info().wsTag}</span>
          <Show when={info().srcTag}>
            <span class="ov-card-tag muted">{info().srcTag}</span>
          </Show>
          <Show when={extraCount() > 0}>
            <span class="ov-card-tag muted">+{extraCount()}</span>
          </Show>
        </div>
        <div class="ov-card-body">
          <Show when={info().liveLine}>
            <div class={`ov-card-live ${info().liveWarn ? "warn" : ""}`}>{info().liveLine}</div>
          </Show>
          <Show when={info().promptLine}>
            <div class="ov-card-prompt">{info().promptLine}</div>
          </Show>
          <Show when={info().replyLine}>
            <div class="ov-card-reply">{info().replyLine}</div>
          </Show>
          <Show when={!info().promptLine && !info().replyLine && !info().liveLine && info().metaLine}>
            <div class="ov-card-empty">{info().metaLine}</div>
          </Show>
        </div>
        <Show when={info().kind === "thread" && info().metaLine}>
          <div class="ov-card-foot">{info().metaLine}</div>
        </Show>
      </div>
    );
  };

  const renderColumnInner = (
    col: () => StripColumn,
    ws: () => string,
    colIndex: () => number,
    totalCols: () => number,
    isZen = false,
    isVisibleWs: () => boolean = () => true,
  ) => {
    const isFocusedCol = () => isZen || (activeWorkspace() === ws() && focusedColId() === col().id);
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
                          if (!isVirtualPaneId(rid())) minimizeThreadToDock(rid(), ws());
                          else closePane(col().id, rid(), ws());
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
                const isImage = () => rid().startsWith("img-");
                const isActiveInCol = () => activeIdx() === paneIdx();
                const isFocusedPane = () => isFocusedCol() && isActiveInCol();
                const hiddenByTab = () => isTabbed() && !isActiveInCol();
                return (
                  <div
                    class={`strip-pane-slot ${hiddenByTab() ? "tab-hidden" : ""} ${isFocusedPane() ? "pane-focused" : ""}`}
                    onMouseDown={() => focusPane(col().id, paneIdx(), ws(), false, false)}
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
                                focused={isFocusedPane()}
                                zenFocused={isZen}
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
                                onOpenDiffColumn={(dir) => {
                                  setZenFocusMode(false);
                                  spawnDiffColumn(ws(), dir, col().id);
                                }}
                                onFixCi={(prompt) => {
                                  setZenFocusMode(false);
                                  const srcId = prInfo().sourceRunId;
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
                                onNotify={(msg) => showToast(msg)}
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
                                zenFocused={isZen}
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
                            hidden={!isVisibleWs()}
                            focused={isFocusedPane()}
                            overviewMode={false}
                            columnWidth={col().width}
                            onFocus={() => focusPane(col().id, paneIdx(), ws())}
                            onCycleWidth={() => cycleColumnWidth(col().id, ws())}
                            onClosePane={() => closePane(col().id, rid(), ws())}
                            onPreviewImage={(url, name) => setLightboxImage({ url, name })}
                            onAskAgent={(promptText) => spawnDraftColumn("quick", ws(), promptText)}
                            onNotify={(msg) => showToast(msg)}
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
                                hidden={!isVisibleWs()}
                                onFloatPreview={(url) => {
                                  if (isSafeFloatingPreviewUrl(url)) {
                                    setFloatingPreviewUrl(url);
                                  } else {
                                    showToast("Blocked unsafe or same-origin URL in floating preview");
                                  }
                                }}
                                focused={isFocusedPane()}
                                zenFocused={isZen}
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
                                dir={finfo().dir}
                                initialPath={finfo().path}
                                initialLine={finfo().line}
                                focused={isFocusedPane()}
                                zenFocused={isZen}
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
                                        showToast("Sent diff review comment to active thread");
                                        void ensureRunDetail(targetRunId);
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
                                zenFocused={isZen}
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
                                        showToast("Sent diff review comment to active thread");
                                        void ensureRunDetail(targetRunId);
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
                      when={!isTerm()}
                      fallback={
                        <Show when={terminalsMap()[rid()]}>
                          {(tinfo) => (
                            <Loading fallback={<div class="virtual-shell-loading"><span class="mini-spinner" /><span>Loading…</span></div>}>
                              <TerminalPane
                                info={tinfo()}
                                focused={isFocusedPane()}
                                zenFocused={isZen}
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
                                  spawnDraftColumn("quick", ws(), block);
                                }}
                                onRestart={() => {
                                  const dir = tinfo().cwd || workspaceDirOf(ws());
                                  closePane(col().id, rid(), ws());
                                  void spawnTerminalColumn(ws(), dir);
                                }}
                                onClosePane={() => {
                                  setZenFocusMode(false);
                                  closePane(col().id, rid(), ws());
                                }}
                                onExited={() => {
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
                      when={!isDraft()}
                      fallback={
                        <Show when={drafts()[rid()]}>
                          {(draft) => (
                            <article
                              class={`thread-pane draft-pane ${draft().sideOf ? "side-pane" : ""} ${isFocusedPane() ? "focused" : ""} ${isZen ? "zen-pane" : ""}`}
                            >
                      <header class={`tp-header ${draftProjMenuId() === rid() ? "has-menu" : ""}`}>
                        <div class="tp-header-left">
                          <Show when={!isZen}>
                            <span
                              class="tp-drag-grip"
                              title="Drag to reorder or drop onto a workspace"
                              onMouseDown={(e) => e.stopPropagation()}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                e.preventDefault();
                                startDesktopPointerDrag(e, {
                                  kind: "strip-col",
                                  colId: col().id,
                                  fromWs: ws(),
                                  label: "New chat",
                                  immediate: true,
                                });
                              }}
                            >
                              ⋮⋮
                            </span>
                          </Show>
                          <Show
                            when={draft().sideOf}
                            fallback={
                              <>
                                <span class="t-dot" />
                                <span class="tp-title">New chat</span>
                              </>
                            }
                          >
                            {(side) => (
                              <>
                                <button
                                  type="button"
                                  class="side-badge-pill"
                                  title={
                                    side().parentRunId
                                      ? `Jump back to "${side().parentTitle}"`
                                      : "Side scratchpad"
                                  }
                                  onClick={() => {
                                    if (side().parentRunId) {
                                      const parent = runsById().get(side().parentRunId);
                                      if (parent) jumpToRun(parent);
                                    }
                                  }}
                                >
                                  <IconBranch size={11} />
                                  <span>Side</span>
                                </button>
                                <span class="tp-title" title={side().parentTitle}>
                                  ↳ {side().parentTitle}
                                </span>
                              </>
                            )}
                          </Show>
                          {(() => {
                            const isHome = () => isHomeWorkspace(ws());
                            const rawDir = () => (draft().cwd || workspaceDirOf(ws()) || "").replace(/\/+$/, "");
                            const baseName = () => {
                              if (isHome()) return "Home";
                              const d = rawDir();
                              if (!d || d === ".") return ws();
                              return d.split("/").filter(Boolean).pop() || ws();
                            };
                            const otherWs = () => workspaces().filter((w) => w !== ws());
                            return (
                              <div class="menu-anchor">
                                <button
                                  type="button"
                                  class={`tp-tag proj-tag ${isHome() ? "home" : "tp-quiet-meta"} ${draftProjMenuId() === rid() ? "active" : ""}`}
                                  title={isHome() ? "Home · click to move draft to a project" : `Project: ${rawDir() || `/${ws()}`} — click for Files or Move`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDraftProjMenuId((cur) => (cur === rid() ? null : rid()));
                                  }}
                                >
                                  <Show when={!isHome()} fallback={<IconHome size={11} />}>
                                    <IconFolder size={11} />
                                  </Show>
                                  <span>{baseName()}</span>
                                </button>
                                <Show when={draftProjMenuId() === rid()}>
                                  <div
                                    class="glass-menu proj-move-popover"
                                    onMouseDown={(e) => e.stopPropagation()}
                                  >
                                    <Show when={!isHome()}>
                                      <button
                                        type="button"
                                        class="menu-row"
                                        onClick={() => {
                                          setDraftProjMenuId(null);
                                          spawnFilesColumn(ws(), rawDir() || ".");
                                        }}
                                      >
                                        <IconFolder size={12} />
                                        <span class="menu-row-label">Open Files</span>
                                      </button>
                                      <div class="menu-divider" />
                                    </Show>
                                    <div class="menu-section-label">Move Draft to Row</div>
                                    <div class="menu-list">
                                      <For each={otherWs()} keyed={(w) => w}>
                                        {(targetWs) => (
                                          <button
                                            type="button"
                                            class="menu-row"
                                            onClick={() => {
                                              setDraftProjMenuId(null);
                                              retargetDraftWorkspace(rid(), col().id, ws(), targetWs());
                                            }}
                                          >
                                            <span class="menu-glyph">
                                              {targetWs() === HOME_WS ? <IconHome size={11} /> : "/"}
                                            </span>
                                            <span class="menu-row-label">
                                              {targetWs() === HOME_WS ? "Home" : targetWs()}
                                            </span>
                                          </button>
                                        )}
                                      </For>
                                    </div>
                                  </div>
                                </Show>
                              </div>
                            );
                          })()}
                          <Show when={draft().workflow !== "quick"}>
                            <span class="tp-tag">{draft().workflow}</span>
                          </Show>
                        </div>
                          <div class="tp-actions">
                            <Show when={draft().sideOf}>
                              <button
                                type="button"
                                class="icon-btn tp-hover-only"
                                title="Minimize side chat to dock"
                                onClick={() => minimizeSideChat(rid(), ws())}
                              >
                                —
                              </button>
                            </Show>
                            <Show when={!draft().sideOf && !isZen}>
                              <button
                                type="button"
                                class="icon-btn tp-hover-only"
                                title="Collapse to spine (Alt+M) · Shift+click to minimize to dock"
                                onClick={(e) => {
                                  if (e.shiftKey) minimizeThreadToDock(rid(), ws());
                                  else toggleCollapseColumn(col().id, ws());
                                }}
                              >
                                —
                              </button>
                            </Show>
                            <button
                              type="button"
                              class={`icon-btn tp-hover-only ${isZen ? "active" : ""}`}
                              title="Toggle focus mode (Alt+F)"
                              onClick={() => setZenFocusMode((v) => !v)}
                            >
                              {isZen ? "⤡" : "⤢"}
                            </button>
                            <Show when={!isZen}>
                              <button
                                type="button"
                                class="icon-btn tp-hover-only"
                                title="Cycle width (Alt+R)"
                                onClick={() => cycleColumnWidth(col().id, ws())}
                              >
                                {col().width === "narrow"
                                  ? "⅓"
                                  : col().width === "wide"
                                    ? "⅔"
                                    : col().width === "full"
                                      ? "1"
                                      : "½"}
                              </button>
                              <button
                                type="button"
                                class="icon-btn tp-hover-only"
                                title="Close column"
                                onClick={() => closePane(col().id, rid(), ws())}
                              >
                                ×
                              </button>
                            </Show>
                          </div>
                      </header>

                      {/* Calm, uncluttered empty chat canvas — or sleek Side Chat handoff note */}
                      <div class="empty-chat-canvas">
                        <Show
                          when={draft().sideOf}
                          fallback={
                            <div class="empty-chat-mark">
                              <span class="brand-glyph lg">
                                {isHomeWorkspace(ws()) ? <IconHome size={20} /> : "d"}
                              </span>
                              <div class="empty-chat-sub">
                                {isHomeWorkspace(ws()) ? "Home · no project" : `/${ws()}`}
                              </div>
                            </div>
                          }
                        >
                          {(side) => (
                            <div class="side-canvas-note">
                              <span class="side-badge-pill lg">
                                <IconBranch size={13} />
                                <span>Side Chat</span>
                              </span>
                              <div class="side-canvas-parent">↳ {side().parentTitle}</div>
                              <p>
                                Context from the parent thread is attached automatically. Explore a
                                tangent or ask another model without cluttering your main thread.
                              </p>
                            </div>
                          )}
                        </Show>
                      </div>

                        <div class={isZen ? "zen-composer-wrap" : "strip-composer-wrap"}>
                          <form
                            class="tp-composer"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void launchDraftInPlace(col().id, rid(), ws());
                            }}
                          >
                            <MentionComposer
                              dir={draft().cwd}
                              dataAttr={rid()}
                              rows={2}
                              placeholder={
                                draft().sideOf
                                  ? "Ask a side question… / for commands & skills, @ for files"
                                  : "Ask anything… / for commands & skills, @ for files"
                              }
                              value={draft().prompt}
                              tags={draft().tags}
                              attachPulse={draftAttachPulse()[rid()] ?? 0}
                              voiceInterim={draftVoiceInterim()[rid()] ?? ""}
                              onPreviewImage={(url, name) => setLightboxImage({ url, name })}
                              onValueChange={(val) =>
                                setDrafts((p) => ({
                                  ...p,
                                  [rid()]: { ...p[rid()], prompt: val },
                                }))
                              }
                              onTagsChange={(nextTags) =>
                                setDrafts((p) => ({
                                  ...p,
                                  [rid()]: { ...p[rid()], tags: nextTags },
                                }))
                              }
                              onBuiltinCommand={(cmd, arg) =>
                                executeSlashCommand(cmd, arg, draft().sideOf?.parentRunId, ws())
                              }
                              onSubmit={() => void launchDraftInPlace(col().id, rid(), ws())}
                            />
                            <div class="tp-composer-foot">
                              <ModelPicker
                                providers={pickerProviders()}
                                provider={draft().provider}
                                model={draft().model}
                                onChange={(prov, mod) => {
                                  rememberWsModelPref(ws(), { provider: prov, model: mod });
                                  setDrafts((p) => ({
                                    ...p,
                                    [rid()]: { ...p[rid()], provider: prov, model: mod },
                                  }));
                                }}
                              />

                              <ModePicker
                                workflow={draft().workflow}
                                workflows={validWorkflows()}
                                onChange={(wf) =>
                                  setDrafts((p) => ({
                                    ...p,
                                    [rid()]: { ...p[rid()], workflow: wf },
                                  }))
                                }
                              />

                              <EffortModePicker
                                mode={draft().mode}
                                effort={draft().effort}
                                onChange={(m, ef) => {
                                  rememberWsModelPref(ws(), { mode: m, effort: ef });
                                  setDrafts((p) => ({
                                    ...p,
                                    [rid()]: { ...p[rid()], mode: m, effort: ef },
                                  }));
                                }}
                              />

                              <Show when={!isHomeWorkspace(ws())}>
                                <button
                                  type="button"
                                  class={`composer-pill quiet mono ${draft().useWorktree ? "tinted" : ""}`}
                                  title="Isolate this thread in its own Git/jj worktree (remembered per workspace · Alt+Shift+W)"
                                  onClick={() => {
                                    const nextWt = !draft().useWorktree;
                                    if (!draft().sideOf) {
                                      rememberWsModelPref(ws(), { defaultWorktree: nextWt });
                                    }
                                    setDrafts((p) => ({
                                      ...p,
                                      [rid()]: { ...p[rid()], useWorktree: nextWt },
                                    }));
                                  }}
                                >
                                  <IconBranch size={11} />
                                  <span>{draft().useWorktree ? "Worktree" : "wt"}</span>
                                </button>
                              </Show>
                              <button
                                type="button"
                                class="composer-pill quiet"
                                title="Attach any file or image from disk (or drag & drop)"
                                onClick={() =>
                                  setDraftAttachPulse((prev) => ({
                                    ...prev,
                                    [rid()]: (prev[rid()] ?? 0) + 1,
                                  }))
                                }
                              >
                                <IconPaperclip size={12} />
                              </button>
                              <VoiceInputButton
                                soundEnabled={soundEnabled()}
                                activeShortcut={isFocusedPane() && !overviewMode()}
                                shortcutChord={keybinds().toggleVoice}
                                onTranscript={(txt) =>
                                  setDrafts((p) => ({
                                    ...p,
                                    [rid()]: {
                                      ...p[rid()],
                                      prompt: p[rid()].prompt.trim()
                                        ? `${p[rid()].prompt.trim()} ${txt}`
                                        : txt,
                                    },
                                  }))
                                }
                                onStatusChange={(st) =>
                                  setDraftVoiceInterim((prev) => ({ ...prev, [rid()]: st.interim }))
                                }
                                onError={(msg) => showToast(msg)}
                              />

                              <Show
                                when={editingCwdDraft() === rid()}
                                fallback={
                                  <button
                                    type="button"
                                    class="composer-pill quiet mono"
                                    title={`Working directory: ${draft().cwd} (click to change)`}
                                    onClick={() => setEditingCwdDraft(rid())}
                                  >
                                    <IconFolder size={12} />
                                    <span>
                                      {draft().cwd === "."
                                        ? "./"
                                        : draft().cwd.split("/").filter(Boolean).pop() || draft().cwd}
                                    </span>
                                  </button>
                                }
                              >
                                <input
                                  class="cwd-mini"
                                  type="text"
                                  title="Working directory"
                                  value={draft().cwd}
                                  autofocus
                                  onBlur={() => setEditingCwdDraft("")}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === "Escape") {
                                      e.preventDefault();
                                      setEditingCwdDraft("");
                                    }
                                  }}
                                  onInput={(e) =>
                                    setDrafts((p) => ({
                                      ...p,
                                      [rid()]: { ...draft(), cwd: e.currentTarget.value },
                                    }))
                                  }
                                />
                              </Show>
                              <div class="spacer" />
                              <button
                                type="submit"
                                class="send-btn primary"
                                disabled={
                                  draft().launching ||
                                  (!draft().prompt.trim() &&
                                    draft().workflow === "quick" &&
                                    draft().tags.length === 0)
                                }
                                title="Send (Enter)"
                              >
                                {draft().launching ? "…" : "↑"}
                              </button>
                            </div>
                          </form>
                        </div>
                    </article>
                  )}
                </Show>
              }
            >
              {(() => {
                const shouldHydrate = () =>
                  isZen || hydratedColIds().has(col().id);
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
                    onMoveWorkspace={(runId, targetWs) => moveRunToWorkspaceAction(runId, col().id, ws(), targetWs)}
                    onRefreshRuns={() => void refreshRunsAndUsage()}
                    providers={pickerProviders()}
                    workflows={workflows()}
                    focused={isFocusedPane() && isVisibleWs() && (isZen || !zenFocusMode())}
                    zenFocused={isZen}
                    overviewMode={false}
                    hidden={!isVisibleWs() || overviewMode() || (!isZen && zenFocusMode())}
                    columnWidth={col().width}
                    isStacked={col().runIds.length > 1}
                    isLiveMirror={col().id.startsWith("live-")}
                    onJumpToProject={
                      col().id.startsWith("live-")
                        ? () => {
                            const r = detailsMap()[rid()]?.run ?? runsById().get(rid());
                            if (r) jumpToRun(r);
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
                      spawnFilesColumn(ws(), target.dir, target.path, line ?? 0);
                    }}
                    onOpenProjectFiles={(dir) => {
                      setZenFocusMode(false);
                      spawnFilesColumn(ws(), dir);
                    }}
                    onOpenDiff={(dir) => {
                      setZenFocusMode(false);
                      spawnDiffColumn(ws(), dir, col().id);
                    }}
                    onOpenPrColumn={(pr, dir) => {
                      setZenFocusMode(false);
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
                      void spawnTerminalColumn(ws(), dir, "", cmd);
                    }}
                    isCompareCandidate={Boolean(findCompareGroupForRun(rid()))}
                    onKeepCompareWinner={() => keepCompareWinner(rid(), ws())}
                    onPreviewImage={(url, name) => setLightboxImage({ url, name })}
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
                    onSpawnSideChat={(prefill, turnCtx) =>
                      spawnSideChatForRun(rid(), prefill ?? "", ws(), turnCtx ?? "")
                    }
                    onSecondOpinion={(out, prm, prov) =>
                      void launchSecondOpinion(rid(), ws(), out, prm, prov)
                    }
                    projectFree={isHomeWorkspace(detail().run.workspace || ws())}
                    unread={isRunUnread(rid())}
                    unreadStartIndex={unreadStartIdxByRun()[rid()]}
                    muted={isRunMuted(rid())}
                    onToggleMute={() => toggleMuteRun(rid())}
                    onHeaderDblClick={() => toggleColumnFullHalf(col().id, ws())}
                    onHeaderMiddleClick={() => minimizeThreadToDock(rid(), ws())}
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
                      !isZen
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
                    onCollapseColumn={!isZen ? () => toggleCollapseColumn(col().id, ws()) : undefined}
                    onMinimizeToDock={!isZen ? () => minimizeThreadToDock(rid(), ws()) : undefined}
                    onMinimizeSideChat={
                      sideMeta()[rid()] ? () => minimizeSideChat(rid(), ws()) : undefined
                    }
                    onRestoreSideChat={(sideId) => restoreSideChat(sideId)}
                    onMinimizeSpecificSideChat={(sideId) => minimizeSideChat(sideId, ws())}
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
                      if (autoMinimizeSides()) {
                        minimizeSideChat(rid(), ws());
                      }
                      if (parent) jumpToRun(parent);
                    }}
                    onOpenSubagentColumn={(subRunId) => {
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
                      void api
                        .rewindRun(rid(), opId ?? "")
                        .then(() => ensureRunDetail(rid()))
                        .catch((err) => showError(err.message))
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
                    onSettleRun={(payload) => settleRunAction(rid(), col().id, ws(), payload)}
                    onUpdateMeta={(patch) => updateRunMetaAction(rid(), patch)}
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
                    onExportRun={() => void exportRunAction(rid())}
                    threadBudgetMicros={threadBudgetMicros()}
                    onHandoffRun={(connId) => void handoffRunAction(rid(), connId, ws())}
                    onQueueMessage={(txt) => enqueueMessage(rid(), txt)}
                    onRemoveQueued={(idx) => removeQueuedMessage(rid(), idx)}
                    onSendQueuedNow={(idx) => sendQueuedMessageNow(rid(), idx)}
                    onBuiltinCommand={(cmd, arg) => executeSlashCommand(cmd, arg, rid(), ws())}
                    onClosePane={() => {
                      setZenFocusMode(false);
                      closePane(col().id, rid(), ws());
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
                    onRetry={(stepId, note) =>
                      void api
                        .retryStep(rid(), stepId, note)
                        .then(() => ensureRunDetail(rid()))
                        .catch((err) => showError(err.message))
                    }
                    onSteer={(note, prov, model, eff, mode) => {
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
                      void api
                        .steerRun(rid(), note, prov, model, eff ?? "", mode ?? "")
                        .then(() => ensureRunDetail(rid()))
                        .catch((err) => {
                          const msg = err instanceof Error ? err.message : String(err);
                          if (/failed to fetch|networkerror|load failed|fetch/i.test(msg)) {
                            enqueueOffline();
                          } else {
                            showError(msg);
                          }
                        });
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
                  </div>
                );
              }}
            </For>
          </div>
        </div>
      </>
    );
  };

  const topbarAnyPopoverOpen = createMemo(
    () =>
      wsMenuOpen() ||
      newMenuOpen() ||
      layoutMenuOpen() ||
      machineMenuOpen() ||
      attentionInboxOpen(),
  );

  // Compact keycap label while holding Alt (strips leading "Alt+" since Alt is already held)
  const altHintLabel = (chord: string): string =>
    formatChord(chord)
      .replace(/^Alt\+/i, "")
      .replace(/^Shift\+/i, "⇧");

  return (
    <div
      class={`compositor-shell ${overviewMode() ? "in-overview" : ""} ${topbarHidden() ? "topbar-hidden" : ""} ${ctrlPeek() ? "ctrl-peek" : ""} ${altPeek() ? "alt-peek" : ""} ${settledDrawerOpen() && !vtabsPinned() ? "vtabs-overlay-open" : ""}`}
    >
      {/* Top-edge hover trigger + subtle edge handle when Top Chrome Bar is hidden */}
      <Show when={topbarHidden()}>
        <div
          class={`topbar-hover-edge ${topbarPeekOpen() || topbarAnyPopoverOpen() || altPeek() ? "is-open" : ""} ${globalStatusCounts().approval > 0 || urgentAttentionCount() > 0 ? "st-warn" : globalStatusCounts().running > 0 ? "st-running" : ""}`}
          title="Hover top edge or hold Alt to peek top bar (Alt+Shift+B)"
          onMouseEnter={openTopbarPeek}
          onMouseLeave={scheduleCloseTopbarPeek}
          onClick={openTopbarPeek}
        />
      </Show>

      {/* Whisper-quiet 38px Top Chrome (auto-peeks smoothly when hidden or holding Alt) */}
      <header
        class={`chrome-bar ${topbarHidden() ? "is-hidden" : ""} ${topbarPeekOpen() || topbarAnyPopoverOpen() || altPeek() ? "peek-open" : ""}`}
        onMouseEnter={() => {
          if (topbarHidden()) openTopbarPeek();
        }}
        onMouseLeave={() => {
          if (topbarHidden()) scheduleCloseTopbarPeek();
        }}
      >
        <div class="chrome-left">
          <div class="brand-lockup">
            <span class="brand-glyph">d</span>
            <span class="brand-name">duet</span>
          </div>
          <span class={connected() ? "t-dot ok" : "t-dot err"} title="Live Dyn SSE stream" />

          {/* Top-Bar Machine Switcher (Local ↔ Linked Remote Machines / Online Relay) */}
          <MachineSwitcher
            open={machineMenuOpen()}
            switching={switchingMachine()}
            activeRemote={activeRemote()}
            linkedRemotes={linkedRemotes()}
            onToggle={() => {
              setWsMenuOpen(false);
              setNewMenuOpen(false);
              setMachineMenuOpen((v) => !v);
              refreshLinkedRemotes();
            }}
            onSwitchMachine={(hostId) => void switchActiveMachine(hostId)}
            onOpenConnect={() => {
              setMachineMenuOpen(false);
              setConnectModalOpen(true);
            }}
          />

          {/* Interactive Workspace Switcher & Creator */}
          <div class="ws-menu-anchor">
            <button
              type="button"
              class={`ws-crumb-btn has-alt-hint ${isHomeWorkspace(activeWorkspace()) ? "is-home" : ""} ${wsMenuOpen() ? "open" : ""}`}
              onClick={() => {
                setNewMenuOpen(false);
                setMachineMenuOpen(false);
                setWsMenuOpen((v) => !v);
              }}
              title="Switch or create a workspace (Alt+0 Home · Alt+J / Alt+K)"
            >
              <Show when={!isHomeWorkspace(activeWorkspace())} fallback={<IconHome size={12} class="ws-slash" />}>
                <span class="ws-slash">/</span>
              </Show>
              <span class="ws-crumb-name">
                {isHomeWorkspace(activeWorkspace()) ? "Home" : activeWorkspace()}
              </span>
              <Show when={isHomeWorkspace(activeWorkspace()) && liveActiveCount() > 0}>
                <span class="ws-home-live-tag" title="Live threads across all projects">
                  <span class="t-dot running" />
                  <span>{liveActiveCount()}</span>
                </span>
              </Show>
              <IconChevronDown size={11} class="pill-caret" />
              <span class="alt-kbd-hint" aria-hidden="true">
                {`${altHintLabel(keybinds().wsDown)}/${altHintLabel(keybinds().wsUp)}`}
              </span>
            </button>

            <Show when={wsMenuOpen()}>
              <div class="glass-menu ws-popover">
                <div class="ws-menu-head">
                  <span class="menu-section-label">Workspaces</span>
                  <span class="ws-head-hint">
                    {formatChord(keybinds().wsDown)} / {formatChord(keybinds().wsUp)}
                  </span>
                </div>
                <div class="menu-list">
                  <For each={workspaces()} keyed={(ws) => ws}>
                    {(ws, idx) => {
                      const isHome = () => isHomeWorkspace(ws());
                      const st = () => workspaceStatus(ws());
                      const cnt = () => columnsForWorkspace(ws()).length;
                      const dir = () => (isHome() ? "Live threads across all repos + Conductor" : workspaceDirs()[ws()] || "");
                      const isCur = () => activeWorkspace() === ws();
                      return (
                        <div class={`menu-row ws-row ${isCur() ? "active" : ""} ${isHome() ? "is-home" : ""}`}>
                          <button
                            type="button"
                            class="ws-row-hit"
                            onMouseEnter={() => {
                              const cols = columnsForWorkspace(ws());
                              const fid = focusedColByWs()[ws()] ?? cols[cols.length - 1]?.id;
                              const fcol = cols.find((c) => c.id === fid);
                              if (fcol) {
                                for (const id of fcol.runIds) {
                                  if (!isVirtualPaneId(id) && !detailsMap()[id]) {
                                    void ensureRunDetail(id, false);
                                  }
                                }
                              }
                            }}
                            onClick={() => goToWorkspace(ws())}
                          >
                            <span
                              class={`ws-row-dot ${
                                st() === "running"
                                  ? "running"
                                  : st() === "warn"
                                    ? "warn"
                                    : isCur()
                                      ? "active"
                                      : ""
                              }`}
                            />
                            <span class="menu-row-stack">
                              <span class="menu-row-label">
                                {isHome() ? "Home" : ws()}
                              </span>
                              <Show
                                when={!isHome()}
                                fallback={<span class="menu-row-path">No project · Alt+0</span>}
                              >
                                <Show when={dir() && dir() !== "."}>
                                  <span class="menu-row-path">{dir()}</span>
                                </Show>
                              </Show>
                            </span>
                            <span class="spacer" />
                            <Show when={cnt() > 0}>
                              <span class="ws-count-pill">{cnt()}</span>
                            </Show>
                          </button>
                          <Show when={!isHome()}>
                            <div class="ws-row-reorder">
                              <button
                                type="button"
                                class="ws-ord-btn"
                                disabled={idx() <= (workspaces()[0] === HOME_WS ? 1 : 0)}
                                title={`Move up (${formatChord(keybinds().moveWsUp)})`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  moveWorkspaceOrder(ws(), -1);
                                }}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                class="ws-ord-btn"
                                disabled={idx() === workspaces().length - 1}
                                title={`Move down (${formatChord(keybinds().moveWsDown)})`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  moveWorkspaceOrder(ws(), 1);
                                }}
                              >
                                ↓
                              </button>
                              <Show when={workspaces().length > 2}>
                                <button
                                  type="button"
                                  class="ws-ord-btn danger"
                                  title={`Remove /${ws()}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeWorkspace(ws());
                                  }}
                                >
                                  ×
                                </button>
                              </Show>
                            </div>
                          </Show>
                          <Show when={isCur()}>
                            <span class="menu-check-slot">
                              <IconCheck size={12} />
                            </span>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </div>

                <div class="menu-divider" />

                <Show
                  when={wsCreateOpen()}
                  fallback={
                    <div class="ws-menu-footer">
                      <button
                        type="button"
                        class="menu-subtle-action"
                        onClick={() => openProjectCreator("open")}
                      >
                        <IconPlus size={12} />
                        <span>Open or create project…</span>
                      </button>
                      <button
                        type="button"
                        class="ws-manage-btn"
                        title="Configure workspaces in Settings"
                        onClick={() => {
                          setWsMenuOpen(false);
                          setSettingsTab("projects");
                          setSettingsOpen(true);
                        }}
                      >
                        <IconSettings size={12} />
                      </button>
                    </div>
                  }
                >
                  <form
                    class="ws-create-form col"
                    onSubmit={(e) => {
                      e.preventDefault();
                      createAndSwitchWorkspace(newWsName(), newWsDir());
                      setWsCreateOpen(false);
                    }}
                  >
                    <div class="ws-create-row">
                      <input
                        ref={wsInputRef}
                        class="ws-create-input"
                        type="text"
                        placeholder="Workspace name…"
                        value={newWsName()}
                        onInput={(e) => setNewWsName(e.currentTarget.value)}
                      />
                      <button type="submit" class="ws-create-btn">
                        Create
                      </button>
                    </div>
                    <input
                      class="ws-create-input path"
                      type="text"
                      placeholder="Project folder (optional)"
                      value={newWsDir()}
                      onInput={(e) => setNewWsDir(e.currentTarget.value)}
                    />
                  </form>
                </Show>
              </div>
            </Show>
          </div>

          {/* One-click Workspace Dev Preset Launcher (when dev_cmd or preview_url is configured) */}
          <Show when={activeWsPreset()?.dev_cmd || activeWsPreset()?.preview_url}>
            <button
              type="button"
              class="chrome-btn preset-launch-btn"
              title={`Launch workspace preset: ${[activeWsPreset()?.dev_cmd, activeWsPreset()?.preview_url].filter(Boolean).join(" + ")}`}
              onClick={() => {
                const p = activeWsPreset();
                if (p) launchWorkspacePreset(activeWorkspace(), p);
              }}
            >
              ▶ Launch
            </button>
          </Show>

          {/* One-click Jump to ⌂ Home (Live across all repos) / return to previous project */}
          <button
            type="button"
            class={`live-strip-pill has-alt-hint ${isHomeWorkspace(activeWorkspace()) ? "active" : ""}`}
            title={
              isHomeWorkspace(activeWorkspace())
                ? `Return to /${lastProjectWs()} (or Alt+J)`
                : "Jump to Home — see all live running, waiting-for-input, and unread threads across every repo (Alt+0)"
            }
            onClick={(e) => {
              e.stopPropagation();
              setNewMenuOpen(false);
              setWsMenuOpen(false);
              setMachineMenuOpen(false);
              setLayoutMenuOpen(false);
              toggleLiveHome();
            }}
          >
            <span
              class={
                globalStatusCounts().approval > 0
                  ? "t-dot warn"
                  : globalStatusCounts().running > 0
                    ? "t-dot running"
                    : "t-dot ok"
              }
            />
            <span>Live</span>
            <Show when={liveActiveCount() > 0}>
              <strong>{liveActiveCount()}</strong>
            </Show>
            <span class="alt-kbd-hint" aria-hidden="true">
              {altHintLabel(keybinds().goHome)}
            </span>
          </button>

          {/* Unified Calm Inbox Trigger Pill: single click opens/closes Mission Rail on Inbox */}
          <button
            type="button"
            class={`vtabs-top-pill ${settledDrawerOpen() ? "open" : ""}`}
            title={`Toggle Inbox & Threads Rail (${formatChord(keybinds().toggleVerticalTabs)})`}
            onClick={(e) => {
              e.stopPropagation();
              setNewMenuOpen(false);
              setWsMenuOpen(false);
              setMachineMenuOpen(false);
              setLayoutMenuOpen(false);
              setSettledDrawerOpen((v) => !v);
            }}
          >
            <span class="vtabs-top-seg">
              <span
                class={
                  urgentAttentionCount() > 0
                    ? "t-dot warn"
                    : globalStatusCounts().running > 0
                      ? "t-dot running"
                      : "t-dot ok"
                }
              />
              <span>Inbox</span>
              <Show when={urgentAttentionCount() > 0}>
                <strong>{urgentAttentionCount()}</strong>
              </Show>
            </span>
            <Show when={globalStatusCounts().running > 0}>
              <span class="vtabs-top-sep" />
              <span class="vtabs-top-seg muted">
                <span>Working</span>
                <strong>{globalStatusCounts().running}</strong>
              </span>
            </Show>
          </button>

          {/* 1-click Calm Inbox Mode (T3-style pinned Inbox + single-thread Focus) */}
          <button
            type="button"
            class={`chrome-btn has-alt-hint ${calmModeActive() ? "active" : ""}`}
            title={
              calmModeActive()
                ? `Exit Calm Inbox Mode back to strip (${formatChord(keybinds().toggleCalmMode)})`
                : `Enter Calm Inbox Mode: pinned Inbox + 1 focused thread (${formatChord(keybinds().toggleCalmMode)})`
            }
            onClick={(e) => {
              e.stopPropagation();
              toggleCalmMode();
            }}
          >
            <span>{calmModeActive() ? "Calm · On" : "Calm"}</span>
            <span class="alt-kbd-hint" aria-hidden="true">
              {altHintLabel(keybinds().toggleCalmMode)}
            </span>
          </button>

          {/* Ambient Live Status Summary — single unified needs-you callout */}
          <div class="chrome-status-strip">
            <Show when={urgentAttentionCount() > 0 || attentionInboxOpen()}>
              <div class="menu-anchor">
                <button
                  type="button"
                  class={`status-pill has-alt-hint ${urgentAttentionCount() > 0 ? "st-warn" : "st-muted"} clickable`}
                  title={`Attention Inbox (Alt+A) · Next (${formatChord(keybinds().jumpAttention)})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setNewMenuOpen(false);
                    setWsMenuOpen(false);
                    setLayoutMenuOpen(false);
                    setAttentionInboxOpen((v) => !v);
                  }}
                >
                  <span class="t-dot warn" />
                  <span>{urgentAttentionCount()} needs you</span>
                  <span class="alt-kbd-hint" aria-hidden="true">
                    {altHintLabel(keybinds().jumpAttention)}
                  </span>
                </button>
                <Show when={attentionInboxOpen()}>
                  <div
                    class="glass-menu attention-inbox-pop"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <div class="ws-menu-head">
                      <span class="menu-section-label">Attention Inbox</span>
                      <div style="display:flex;align-items:center;gap:6px;">
                        <Show when={unreadRunIds().length > 0}>
                          <button
                            type="button"
                            class="mini-btn"
                            onClick={() => setUnreadRunIds([])}
                          >
                            Mark all read
                          </button>
                        </Show>
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() => {
                            setAttentionInboxOpen(false);
                            jumpToNextAttention();
                          }}
                        >
                          Next ({formatChord(keybinds().jumpAttention)})
                        </button>
                      </div>
                    </div>
                    <Show
                      when={attentionRuns().length > 0}
                      fallback={
                        <div class="inbox-empty">All clear — no threads waiting on you.</div>
                      }
                    >
                      <div class="menu-list inbox-list">
                        <For each={attentionRuns().slice(0, 12)} keyed={(x) => x.run.id}>
                          {(item) => {
                            const label = () =>
                              (item().run.title || "").trim() ||
                              cleanPromptText(item().run.prompt, "Thread");
                            const badge = () =>
                              item().status === "waiting_approval"
                                ? { text: "Approval", cls: "warn" }
                                : item().status === "waiting_input"
                                  ? { text: "Needs input", cls: "warn" }
                                  : item().status === "rate_limited"
                                    ? { text: "Limit", cls: "warn" }
                                    : item().status === "failed"
                                      ? { text: "Failed", cls: "err" }
                                      : item().run.woke_from_snooze
                                        ? { text: "Woke", cls: "ok" }
                                        : item().prio === 3
                                          ? { text: "New reply", cls: "ok" }
                                          : { text: "Done", cls: "muted" };
                            return (
                              <button
                                type="button"
                                class="menu-row inbox-row"
                                onClick={() => {
                                  setAttentionInboxOpen(false);
                                  jumpToRun(item().run);
                                }}
                              >
                                <span class={`t-dot ${badge().cls}`} />
                                <span class="inbox-copy">
                                  <span class="menu-row-label">{label()}</span>
                                  <span class="menu-row-path">
                                    /{item().run.workspace || "main"} · {badge().text}
                                  </span>
                                </span>
                              </button>
                            );
                          }}
                        </For>
                      </div>
                    </Show>
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        </div>

        <div class="chrome-right">
          <button
            type="button"
            class="chrome-btn"
            onClick={() => setPrInboxOpen(true)}
            title="Pull Requests Inbox (All Projects)"
          >
            PRs
          </button>
          <button
            type="button"
            class="chrome-btn"
            onClick={() => setIssuesOpen(true)}
            title="Issues Browser & Tracker"
          >
            Issues
          </button>
          <button
            type="button"
            class="chrome-btn"
            onClick={() => setUsageDashOpen(true)}
            title="Usage & 5h/7d Rate-Limits Dashboard"
          >
            Usage
          </button>
          <button
            type="button"
            class="chrome-btn"
            onClick={() => setDeviceHubOpen(true)}
            title="Mobile Device Hub (Emulators & ADB)"
          >
            Devices
          </button>
          <Show when={serverUpdated()}>
            <button
              type="button"
              class="status-pill st-info clickable"
              title="Duet server restarted with a newer build — click to reload UI"
              onClick={() => window.location.reload()}
            >
              <span>↻ Update ready · Reload</span>
            </button>
          </Show>
          <Show when={zenFocusMode()}>
            <button
              type="button"
              class="chrome-btn has-alt-hint active"
              onClick={() => setZenFocusMode(false)}
              title="Back to horizontal workspace strip (Alt+F / Esc)"
            >
              ← Strip
              <span class="alt-kbd-hint" aria-hidden="true">
                {altHintLabel(keybinds().toggleFocus)}
              </span>
            </button>
          </Show>

          {/* Sleek Split "+ New" Menu (Chat, Terminal, Files, PR/Diff, Preview, Code Lab) */}
          <div class="menu-anchor">
            <div class={`split-pill ${newMenuOpen() ? "open" : ""}`}>
              <button
                type="button"
                class="split-pill-main"
                onClick={() => {
                  setNewMenuOpen(false);
                  setZenFocusMode(false);
                  spawnDraftColumn("quick");
                }}
                title="New Chat (Alt+N)"
              >
                <IconPlus size={12} />
                <span>New</span>
              </button>
              <button
                type="button"
                class="split-pill-caret"
                aria-label="Open pane menu"
                title="Open Terminal, Files, PR/Diff, Preview, or Code Lab"
                onClick={(e) => {
                  e.stopPropagation();
                  setWsMenuOpen(false);
                  setNewMenuOpen((v) => !v);
                }}
              >
                <IconChevronDown size={11} />
              </button>
            </div>
            <span class="alt-kbd-hint" aria-hidden="true">
              {altHintLabel(keybinds().newChat)}
            </span>

            <Show when={newMenuOpen()}>
              <div class="glass-menu spawn-menu">
                <div class="menu-section-label">Open Column</div>
                <div class="menu-list">
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      triggerOpenThread("", "all");
                    }}
                  >
                    <IconMessage size={13} class="menu-ico" />
                    <span class="menu-row-label">Open Thread…</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().openThread)}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      setZenFocusMode(false);
                      spawnDraftColumn("quick");
                    }}
                  >
                    <IconMessage size={13} class="menu-ico" />
                    <span class="menu-row-label">New Chat</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().newChat)}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      setZenFocusMode(false);
                      spawnStackedDraftBelow();
                    }}
                  >
                    <span class="layout-menu-sym">⊞</span>
                    <span class="menu-row-label">Stack Chat Below</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().stackNewChat)}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      openQuickLaunch(activeWorkspace());
                    }}
                  >
                    <IconPlus size={13} class="menu-ico" />
                    <span class="menu-row-label">Quick Spin-Up (Any Row)</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().quickLaunch)}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      spawnSideChatForRun();
                    }}
                  >
                    <IconBranch size={13} class="menu-ico" />
                    <span class="menu-row-label">Side Chat</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().sideChat)}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      void spawnTerminalColumn();
                    }}
                  >
                    <IconTerminal size={13} class="menu-ico" />
                    <span class="menu-row-label">Terminal</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().newTerminal)}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      spawnFilesColumn();
                    }}
                  >
                    <IconFolder size={13} class="menu-ico" />
                    <span class="menu-row-label">Files</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().openFiles)}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      spawnDiffColumn();
                    }}
                  >
                    <IconGitPr size={13} class="menu-ico" />
                    <span class="menu-row-label">PR &amp; Diff</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().openDiff)}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      spawnPreviewColumn();
                    }}
                  >
                    <IconGlobe size={13} class="menu-ico" />
                    <span class="menu-row-label">Dev Preview</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().openPreview)}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      spawnComputerColumn();
                    }}
                  >
                    <IconSparkles size={13} class="menu-ico" />
                    <span class="menu-row-label">Computer Use</span>
                    <span class="spacer" />
                    <span class="kbd">{formatChord(keybinds().openComputerUse)}</span>
                  </button>
                </div>

                <div class="menu-divider" />

                <div class="menu-list">
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setNewMenuOpen(false);
                      setModalMode("lab");
                      setModalOpen(true);
                    }}
                  >
                    <IconFlask size={13} class="menu-ico" />
                    <span class="menu-row-label">Code Lab</span>
                    <span class="spacer" />
                    <span class="kbd">Alt+B</span>
                  </button>
                </div>
              </div>
            </Show>
          </div>

          {/* Workspace Column Layout Switcher (toggle focused width or preset layouts) */}
          <Show when={focusedCol()}>
            {(col) => {
              const curMeta = () =>
                ALL_WIDTH_PRESETS.find((w) => w.id === col().width) ?? ALL_WIDTH_PRESETS[0];
              return (
                <div class="menu-anchor">
                  <button
                    type="button"
                    class={`chrome-btn layout-pill-btn has-alt-hint ${layoutMenuOpen() ? "active" : ""}`}
                    title={`Column layout: ${curMeta().label} (${curMeta().pct}) · click to switch or Alt+R to cycle`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setNewMenuOpen(false);
                      setWsMenuOpen(false);
                      setLayoutMenuOpen((v) => !v);
                    }}
                  >
                    <span class="layout-sym">{curMeta().short}</span>
                    <span>{curMeta().pct}</span>
                    <Show when={col().runIds.length > 1 || col().tabbed}>
                      <span class="layout-stack-badge">
                        {col().tabbed ? `⧉${col().runIds.length}` : `⊟${col().runIds.length}`}
                      </span>
                    </Show>
                    <span class="alt-kbd-hint" aria-hidden="true">
                      {altHintLabel(keybinds().cycleWidth)}
                    </span>
                  </button>
                  <Show when={layoutMenuOpen()}>
                    <div
                      class="glass-menu layout-popover"
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      <div class="ws-menu-head">
                        <span class="menu-section-label">Column Layout</span>
                        <span class="ws-head-hint">{formatChord(keybinds().cycleWidth)}</span>
                      </div>
                      <div class="menu-list">
                        {ALL_WIDTH_PRESETS.map((w) => {
                          const active = () => col().width === w.id;
                          const inCycle = () => appearance().presetWidths.includes(w.id);
                          return (
                            <button
                              type="button"
                              class={`menu-row ${active() ? "active" : ""}`}
                              onClick={() => {
                                setColumnWidth(col().id, w.id);
                                setLayoutMenuOpen(false);
                              }}
                            >
                              <span class="layout-menu-sym">{w.short}</span>
                              <span class="menu-row-label">{w.label}</span>
                              <span class="menu-row-path">{w.pct}</span>
                              <span class="spacer" />
                              <Show when={active()}>
                                <IconCheck size={12} />
                              </Show>
                              <Show when={!active() && !inCycle()}>
                                <span class="tp-tag">off</span>
                              </Show>
                            </button>
                          );
                        })}
                      </div>
                      <div class="menu-divider" />
                      <div class="menu-section-label">Pair Presets (50 / 50)</div>
                      <div class="menu-list">
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            setColumnWidth(col().id, "half");
                            spawnDiffColumn(activeWorkspace());
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">±</span>
                          <span class="menu-row-label">Chat + Git Diff</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            setColumnWidth(col().id, "half");
                            void spawnTerminalColumn(activeWorkspace());
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">&gt;_</span>
                          <span class="menu-row-label">Chat + Terminal</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            setColumnWidth(col().id, "half");
                            spawnFilesColumn(activeWorkspace());
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">▤</span>
                          <span class="menu-row-label">Chat + Files</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            setColumnWidth(col().id, "half");
                            spawnPreviewColumn(activeWorkspace());
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">◻</span>
                          <span class="menu-row-label">Chat + Live Preview</span>
                        </button>
                      </div>
                      <div class="menu-divider" />
                      <div class="menu-section-label">Stack &amp; Overlap</div>
                      <div class="menu-list">
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            spawnStackedDraftBelow(col().id);
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">⊞</span>
                          <span class="menu-row-label">Stack Chat Below</span>
                          <span class="spacer" />
                          <span class="kbd">{formatChord(keybinds().stackNewChat)}</span>
                        </button>
                        <button
                          type="button"
                          class={`menu-row ${col().tabbed ? "active" : ""}`}
                          onClick={() => {
                            toggleColumnTabbed(col().id);
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">⧉</span>
                          <span class="menu-row-label">Overlapping Tabs</span>
                          <span class="spacer" />
                          <Show
                            when={col().tabbed}
                            fallback={<span class="kbd">{formatChord(keybinds().toggleTabbed)}</span>}
                          >
                            <IconCheck size={12} />
                          </Show>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            consumeOrExpelWindow(col().id, -1);
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">⇤</span>
                          <span class="menu-row-label">
                            {col().runIds.length > 1 ? "Expel Left" : "Stack Into Left"}
                          </span>
                          <span class="spacer" />
                          <span class="kbd">{formatChord(keybinds().consumeOrExpelLeft)}</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            consumeOrExpelWindow(col().id, 1);
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">⇥</span>
                          <span class="menu-row-label">
                            {col().runIds.length > 1 ? "Expel Right" : "Stack Into Right"}
                          </span>
                          <span class="spacer" />
                          <span class="kbd">{formatChord(keybinds().consumeOrExpelRight)}</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            toggleCollapseColumn(col().id);
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">⇥</span>
                          <span class="menu-row-label">
                            {col().collapsed ? "Expand Spine" : "Collapse to Spine"}
                          </span>
                          <span class="spacer" />
                          <span class="kbd">{formatChord(keybinds().toggleCollapse)}</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            const paneId = col().runIds[col().activePane] ?? col().runIds[0];
                            if (paneId) minimizeThreadToDock(paneId);
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">—</span>
                          <span class="menu-row-label">Minimize to Dock</span>
                          <span class="spacer" />
                          <span class="kbd">{formatChord(keybinds().minimizeToDock)}</span>
                        </button>
                        <Show when={col().runIds.length > 1}>
                          <button
                            type="button"
                            class="menu-row"
                            onClick={() => {
                              movePaneInColumn(col().id, -1);
                              setLayoutMenuOpen(false);
                            }}
                          >
                            <span class="layout-menu-sym">↑</span>
                            <span class="menu-row-label">Move Window Up</span>
                            <span class="spacer" />
                            <span class="kbd">{formatChord(keybinds().movePaneUp)}</span>
                          </button>
                          <button
                            type="button"
                            class="menu-row"
                            onClick={() => {
                              movePaneInColumn(col().id, 1);
                              setLayoutMenuOpen(false);
                            }}
                          >
                            <span class="layout-menu-sym">↓</span>
                            <span class="menu-row-label">Move Window Down</span>
                            <span class="spacer" />
                            <span class="kbd">{formatChord(keybinds().movePaneDown)}</span>
                          </button>
                        </Show>
                      </div>
                      <div class="menu-divider" />
                      <div class="menu-section-label">Workspace Strip</div>
                      <div class="menu-list">
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            applyWorkspaceColumnsWidth("full");
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">1</span>
                          <span class="menu-row-label">All Full Screen</span>
                          <span class="spacer" />
                          <span class="menu-row-path">100%</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            applyWorkspaceColumnsWidth("half");
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">½</span>
                          <span class="menu-row-label">Split Side-by-Side</span>
                          <span class="spacer" />
                          <span class="menu-row-path">50 / 50</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            setSettledTab("working");
                            setSettledDrawerOpen((v) => !v);
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <IconMenu size={12} class="menu-ico" />
                          <span class="menu-row-label">
                            {settledDrawerOpen() ? "Hide Vertical Tabs" : "Show Vertical Tabs"}
                          </span>
                          <span class="spacer" />
                          <span class="kbd">{formatChord(keybinds().toggleVerticalTabs)}</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            toggleRailHidden();
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">{railHidden() ? "⇥" : "⇤"}</span>
                          <span class="menu-row-label">
                            {railHidden() ? "Show Left Workspace Rail" : "Hide Left Workspace Rail"}
                          </span>
                          <span class="spacer" />
                          <span class="kbd">{formatChord(keybinds().toggleRail)}</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            toggleTopbarHidden();
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <span class="layout-menu-sym">{topbarHidden() ? "⌄" : "⌃"}</span>
                          <span class="menu-row-label">
                            {topbarHidden() ? "Pin Top Bar" : "Hide Top Bar"}
                          </span>
                          <span class="spacer" />
                          <span class="kbd">{formatChord(keybinds().toggleTopbar)}</span>
                        </button>
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            setLayoutMenuOpen(false);
                            setSettingsTab("appearance");
                            setSettingsOpen(true);
                          }}
                        >
                          <IconSettings size={12} class="menu-ico" />
                          <span class="menu-row-label">Configure Workspace defaults…</span>
                        </button>
                      </div>
                    </div>
                  </Show>
                </div>
              );
            }}
          </Show>

          <Show when={focusedThreadInfoSummary()}>
            {(info) => (
              <button
                type="button"
                class={`chrome-btn chrome-info-btn has-alt-hint ${info().open ? "active" : ""} ${info().liveSubs > 0 ? "is-live" : ""}`}
                onClick={() => {
                  setNewMenuOpen(false);
                  setWsMenuOpen(false);
                  setLayoutMenuOpen(false);
                  toggleThreadInfoForRun(info().runId);
                }}
                title={`Thread Info: ${info().prCount} PRs · ${info().sideCount} side chats · ${info().subCount} subagents (${formatChord(keybinds().toggleThreadInfo)})`}
              >
                <span>Info</span>
                <Show when={info().liveSubs > 0}>
                  <span class="subagent-live-dot" />
                </Show>
                <span class="alt-kbd-hint" aria-hidden="true">
                  {altHintLabel(keybinds().toggleThreadInfo)}
                </span>
              </button>
            )}
          </Show>

          <button
            type="button"
            class={`chrome-btn icon-only has-alt-hint ${overviewMode() ? "active" : ""}`}
            onClick={() => {
              setNewMenuOpen(false);
              setZenFocusMode(false);
              setOverviewMode((v) => !v);
            }}
            title="Expanded-out Workspace Overview (Alt+O)"
            aria-label="Toggle Workspace Overview"
          >
            <IconGrid size={14} />
            <span class="alt-kbd-hint" aria-hidden="true">
              {altHintLabel(keybinds().toggleOverview)}
            </span>
          </button>
          <Show when={budgetStatus()?.over_daily}>
            <button
              type="button"
              class="chrome-btn budget-warn-pill"
              title={`24h spend ($${budgetStatus()!.today_usd}) reached daily cap ($${budgetStatus()!.daily_limit_usd}) · Click to review Spend Guardrails`}
              onClick={() => {
                setSettingsTab("general");
                setSettingsOpen(true);
              }}
            >
              <IconAlertTriangle size={12} />
              <span>
                ${budgetStatus()!.today_usd}
                {budgetStatus()!.daily_limit_usd ? ` / $${budgetStatus()!.daily_limit_usd}` : ""}
              </span>
            </button>
          </Show>
          <button
            type="button"
            class="chrome-btn"
            onClick={() => {
              setNewMenuOpen(false);
              setModalMode("palette");
              setModalOpen(true);
            }}
            title="Command Palette (⌘K)"
            aria-label="Open Command Palette"
          >
            <span class="kbd">⌘K</span>
          </button>
          <button
            type="button"
            class={`chrome-btn icon-only has-alt-hint ${settingsOpen() ? "active" : ""}`}
            onClick={() => {
              setNewMenuOpen(false);
              if (!settingsOpen()) setSettingsTab("general");
              setSettingsOpen((v) => !v);
            }}
            title="Settings (Alt+,)"
            aria-label="Open Settings"
          >
            <IconSettings size={14} />
            <span class="alt-kbd-hint" aria-hidden="true">
              {altHintLabel(keybinds().openSettings)}
            </span>
          </button>
          <button
            type="button"
            class={`chrome-btn icon-only topbar-hide-btn has-alt-hint ${topbarHidden() ? "active" : ""}`}
            onClick={() => toggleTopbarHidden()}
            title={
              topbarHidden()
                ? "Pin Top Bar (Alt+Shift+B)"
                : "Hide Top Bar (Alt+Shift+B · hover top edge anytime to peek)"
            }
            aria-label={topbarHidden() ? "Pin top bar" : "Hide top bar"}
          >
            {topbarHidden() ? "⌄" : "⌃"}
            <span class="alt-kbd-hint align-right" aria-hidden="true">
              {altHintLabel(keybinds().toggleTopbar)}
            </span>
          </button>
        </div>
      </header>

      {/* Main Workspace Canvas */}
      <main
        class={`strip-stage ${railHidden() ? "rail-hidden" : ""} ${settledDrawerOpen() && vtabsPinned() ? "vtabs-pinned" : ""}`}
        onMouseDown={() => {
          if (ctxMenu()) setCtxMenu(null);
          if (machineMenuOpen()) {
            setMachineMenuOpen(false);
            return;
          }
          if (wsMenuOpen()) {
            setWsMenuOpen(false);
            setWsCreateOpen(false);
          }
          if (newMenuOpen()) setNewMenuOpen(false);
          if (layoutMenuOpen()) setLayoutMenuOpen(false);
          if (settledDrawerOpen() && !vtabsPinned()) setSettledDrawerOpen(false);
          if (minimizedDockOpen()) setMinimizedDockOpen(false);
          if (sideDockOpen()) setSideDockOpen(false);
          if (draftProjMenuId()) setDraftProjMenuId(null);
        }}
      >
        {/* Far-left minimal Workspace workspace rail with Home pin, hover Quick-Peek, and Alt-hold vertical peek */}
        <nav
          class={`ws-dots-rail ${railPeekOpen() || Boolean(railDropWs()) || Boolean(stripDragColId()) || (altPeek() && !settledDrawerOpen() && !overviewMode()) ? "peek-open" : ""} ${altPeek() ? "alt-peeking" : ""} ${railHidden() ? "is-hidden" : ""} ${globalStatusCounts().approval > 0 || urgentAttentionCount() > 0 ? "st-warn" : globalStatusCounts().running > 0 ? "st-running" : ""}`}
          aria-label="Workspaces"
          title={railHidden() ? "Hover left edge to peek workspaces (Alt+B · hold Alt)" : undefined}
          onMouseEnter={openRailPeek}
          onMouseLeave={() => {
            if (!stripDragColId() && !vtabsDragRunId()) scheduleCloseRailPeek();
          }}
        >
          <Show when={!railHidden()}>
            <For each={visibleWorkspaces()} keyed={(ws) => ws}>
              {(ws, idx) => {
                const isHome = () => isHomeWorkspace(ws());
                const st = () => workspaceStatus(ws());
                const isActive = () => activeWorkspace() === ws();
                const count = () => columnsForWorkspace(ws()).length;
                const hasUnread = () => wsUnreadCount(ws()) > 0;
                return (
                  <>
                    <button
                      type="button"
                      data-rail-drop-ws={ws()}
                      class={`ws-dot-btn ${isActive() ? "active" : ""} ${isHome() ? "is-home" : ""} ${hasUnread() ? "has-unread" : ""} ${railDropWs() === ws() ? "drop-hover" : ""} st-${st()}`}
                      title={isHome() ? `Home (${count()}) · Alt+0 · right-click for actions` : `/${ws()} (${count()}) · right-click for actions`}
                      onClick={() => goToWorkspace(ws())}
                      onContextMenu={(e) => openWorkspaceContextMenu(e, ws())}
                    >
                      <Show when={!isHome()} fallback={<span class="ws-home-glyph"><IconHome size={12} /></span>}>
                        <span class="ws-dot-pill" />
                      </Show>
                    </button>
                    <Show when={isHome() && idx() === 0}>
                      <span class="ws-rail-sep" aria-hidden="true" />
                    </Show>
                  </>
                );
              }}
            </For>
            <button
              type="button"
              class="ws-dot-add"
              title="Open or create project workspace"
              aria-label="Open or create project workspace"
              onClick={(e) => {
                e.stopPropagation();
                openProjectCreator("open");
              }}
            >
              +
            </button>
            <button
              type="button"
              class="ws-dot-hide"
              title="Hide workspace rail (Alt+B · hover left edge anytime to peek)"
              aria-label="Hide workspace rail"
              onClick={(e) => {
                e.stopPropagation();
                toggleRailHidden();
              }}
            >
              ‹
            </button>
          </Show>

          {/* Left Rail Quick-Peek: hover rail (or left edge when hidden) to see every row name + live status badges */}
          <div class="ws-rail-peek" onMouseDown={(e) => e.stopPropagation()}>
            <For each={visibleWorkspaces()} keyed={(ws) => ws}>
              {(ws, idx) => {
                const isHome = () => isHomeWorkspace(ws());
                const st = () => workspaceStatus(ws());
                const isActive = () => activeWorkspace() === ws();
                const count = () => columnsForWorkspace(ws()).length;
                const runningCount = () =>
                  isHome()
                    ? globalStatusCounts().running
                    : (wsStatusCounts().get(ws())?.running ?? 0);
                const attnCount = () =>
                  isHome()
                    ? globalStatusCounts().approval
                    : (wsStatusCounts().get(ws())?.attn ?? 0);
                return (
                  <>
                    <button
                      type="button"
                      data-rail-drop-ws={ws()}
                      class={`ws-peek-row ${isActive() ? "active" : ""} ${isHome() ? "is-home" : ""} ${railDropWs() === ws() ? "drop-hover" : ""}`}
                      onClick={() => {
                        setRailPeekOpen(false);
                        setAltPeek(false);
                        goToWorkspace(ws());
                      }}
                      onContextMenu={(e) => openWorkspaceContextMenu(e, ws())}
                    >
                      <Show when={isHome() || idx() <= 9}>
                        <span class={`ws-peek-num ${altPeek() ? "lit" : ""}`}>
                          {isHome() ? 0 : idx()}
                        </span>
                      </Show>
                      <span
                        class={`ws-peek-dot ${
                          st() === "running"
                            ? "running"
                            : st() === "warn"
                              ? "warn"
                              : st() === "ok"
                                ? "ok"
                                : ""
                        }`}
                      />
                      <span class="ws-peek-name">
                        {isHome() ? "Home" : `/${ws()}`}
                      </span>
                      <span class="spacer" />
                      <Show when={runningCount() > 0}>
                        <span class="ws-peek-badge running">{runningCount()}●</span>
                      </Show>
                      <Show when={attnCount() > 0}>
                        <span class="ws-peek-badge warn">{attnCount()}!</span>
                      </Show>
                      <Show when={wsUnreadCount(ws()) > 0}>
                        <span class="ws-peek-badge unread">•{wsUnreadCount(ws())}</span>
                      </Show>
                      <Show when={count() > 0}>
                        <span class="ws-peek-count">{count()}</span>
                      </Show>
                    </button>
                    <Show when={isHome() && idx() === 0}>
                      <div class="ws-peek-divider" />
                    </Show>
                  </>
                );
              }}
            </For>
            <div class="ws-peek-divider" />
            <button
              type="button"
              class="ws-peek-row ws-peek-toggle"
              onClick={() => toggleRailHidden()}
            >
              <span class="ws-peek-name">{railHidden() ? "⇥ Pin workspace rail" : "⇤ Hide rail"}</span>
              <span class="spacer" />
              <span class={`ws-peek-num ${altPeek() ? "lit" : ""}`}>
                {altPeek() ? altHintLabel(keybinds().toggleRail) : formatChord(keybinds().toggleRail)}
              </span>
            </button>
          </div>
        </nav>

        {/* Left Multi-Project Mission Rail — lazy-loaded & mounted only when open or pinned */}
        <Show when={settledDrawerOpen() || vtabsPinned()}>
          <Loading fallback={null}>
            <ThreadTabsSidebar
          open={settledDrawerOpen()}
          pinned={vtabsPinned()}
          tab={settledTab()}
          search={settledSearch()}
          runs={runs()}
          activeWorkspace={activeWorkspace()}
          liveMode={isHomeWorkspace(activeWorkspace())}
          liveActiveCount={liveActiveCount()}
          runningCount={globalStatusCounts().running}
          attentionCount={globalStatusCounts().approval}
          openRunIds={activeWsOpenRunIds()}
          allOpenRunIds={allOpenStripRunIds()}
          parkedRunIds={parkedRunIdSet()}
          unreadRunIds={unreadRunIdSet()}
          liveStatusById={liveStatusById()}
          liveActivityById={liveActivityById()}
          focusedRunId={focusedCol()?.runIds[focusedCol()?.activePane ?? 0]}
          workingCount={globalStatusCounts().working}
          parkedCount={minimizedThreads().length}
          settledCount={globalStatusCounts().settled}
          doneWorkingCount={globalStatusCounts().done}
          onTabChange={(t) => setSettledTab(t)}
          onSearchChange={(q) => setSettledSearch(q)}
          onToggleLiveMode={() => toggleLiveHome()}
          onTogglePin={() => toggleVtabsPinned()}
          onClose={() => {
            if (vtabsPinned()) {
              setVtabsPinned(false);
              try {
                localStorage.setItem("duet.ui.vtabsPinned", "0");
              } catch {}
            }
            setSettledDrawerOpen(false);
          }}
          onOpenRun={(r) => {
            if (!vtabsPinned()) setSettledDrawerOpen(false);
            if (r.thread_kind === "subagent") {
              openSubagentRunFromSidebar(r);
            } else {
              jumpToRun(r);
            }
          }}
          sideMeta={sideMeta()}
          onPrefetchRun={(rid) => {
            if (!detailsMap()[rid]) void ensureRunDetail(rid, false);
          }}
          onOpenWorkspace={(ws) => {
            if (!vtabsPinned()) setSettledDrawerOpen(false);
            goToWorkspace(ws);
          }}
          onParkRun={(r) => {
            minimizeThreadToDock(r.id, r.workspace || "main");
          }}
          onRestoreParkedRun={(id) => {
            if (!vtabsPinned()) setSettledDrawerOpen(false);
            restoreMinimizedThread(id);
          }}
          onStackRun={(r) => {
            if (!vtabsPinned()) setSettledDrawerOpen(false);
            openRunStackedBelow(r);
          }}
          onNewThread={() => {
            setZenFocusMode(false);
            spawnDraftColumn("quick");
          }}
          onNewWorktreeThread={() => {
            setZenFocusMode(false);
            spawnDraftColumn("quick", activeWorkspace(), "", undefined, undefined, true);
          }}
          onSettleRun={(id) => {
            const r = runsById().get(id);
            const ws = r?.workspace || activeWorkspace();
            const col = (columnsByWs()[ws] ?? []).find((c) => c.runIds.includes(id));
            void settleRunAction(id, col?.id ?? "", ws, {
              note: "",
              cleanupWorktree: Boolean(r?.worktree_path),
              commitMessage: "",
            }).catch((err) => showError(err instanceof Error ? err.message : "Settle failed"));
          }}
          onApproveRun={(id) => void approveRunGate(id, false)}
          onSweepAll={() => void settleAllAction(activeWorkspace())}
          onDeleteRun={(id) =>
            void api.deleteRun(id).then(() => {
              autoTiledRunIds.delete(id);
              detailReqSeq.delete(id);
              lastSseRunEventAt.delete(id);
              detailAccessOrder.delete(id);
              lastChunkEventIdByRun.delete(id);
              setLiveActivityHints((prev) => {
                if (!(id in prev)) return prev;
                const next = { ...prev };
                delete next[id];
                return next;
              });
              return refreshRunsAndUsage();
            })
          }
          onRefreshRuns={() => void refreshRunsAndUsage()}
          onMarkUnread={(id) => markRunUnread(id)}
          onNewThreadInWorkspace={(ws) => {
            setZenFocusMode(false);
            spawnDraftColumn("quick", ws);
          }}
          workspaceDirs={workspaceDirs()}
          onToast={(msg) => showToast(msg)}
          onReorderRunColumns={(dragRunId, targetRunId) => {
            const ws = activeWorkspace();
            setColumnsByWs((prev) => {
              const list = [...(prev[ws] ?? [])];
              const fromIdx = list.findIndex((c) => c.runIds.includes(dragRunId));
              const toIdx = list.findIndex((c) => c.runIds.includes(targetRunId));
              if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev;
              const [moved] = list.splice(fromIdx, 1);
              list.splice(toIdx, 0, moved);
              return { ...prev, [ws]: list };
            });
          }}
          workspaceOrder={workspaces()}
          onReorderWorkspace={(srcWs, tgtWs, pos) => moveWorkspaceTo(srcWs, tgtWs, pos)}
          onMoveRunToWorkspace={(runId, targetWs) => moveRunToWorkspaceAction(runId, "", "", targetWs)}
          onMoveColumnToWorkspace={(colId, targetWs) =>
            dropColumnInto(targetWs, undefined, { colId, fromWs: activeWorkspace() }, false)
          }
          pointerDragRunId={vtabsDragRunId()}
          pointerDropWs={vtabsDropWs()}
          pointerDropRunId={vtabsDropRunId()}
          pointerDragWs={vtabsDragWs()}
          pointerDropWsPos={vtabsDropWsPos()}
          pointerDragActive={Boolean(pointerDrag())}
          onPointerDragRun={(e, r, title) =>
            startDesktopPointerDrag(e, {
              kind: "vtab-run",
              runId: r.id,
              fromWs: r.workspace || "main",
              label: title,
            })
          }
          onPointerDragWs={(e, wsName) => {
            e.stopPropagation();
            e.preventDefault();
            startDesktopPointerDrag(e, {
              kind: "vtabs-ws",
              fromWs: wsName,
            });
          }}
          ctrlPeek={ctrlPeek()}
          altPeek={altPeek()}
          onRegisterJumpIndex={(fn) => {
            sidebarJumpFn = fn;
          }}
        />
          </Loading>
        </Show>

        {/* View 1: Frameless Workspace Expanded-Out Overview (layered smoothly over kept-warm strip) */}
        <Show when={overviewMounted()}>
          <div
            ref={(el) => (ovContainerRef = el)}
            class={`strip-overview ${overviewClosing() ? "is-closing" : ""}`}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setOverviewMode(false);
            }}
          >
              <div
                class="ov-workspaces"
                style={ovExitOrigin() ? `transform-origin:${ovExitOrigin()};` : undefined}
              >
                <For each={visibleWorkspaces()} keyed={(ws) => ws}>
                  {(ws, wsIdx) => {
                    const isHome = () => isHomeWorkspace(ws());
                    const cols = () => columnsForWorkspace(ws());
                    const isActiveWs = () => activeWorkspace() === ws();
                    const isEmpty = () => cols().length === 0;
                    const isRegisteredWs = () => !isHome() && workspaces().includes(ws());
                    const wsOrderIdx = () => workspaces().indexOf(ws());
                    const minWsOrderIdx = () => (workspaces()[0] === HOME_WS ? 1 : 0);
                    const isDraggingThisWs = () => draggingWs() === ws();
                    const dropPos = () => {
                      const t = dropWsTarget();
                      return t && t.ws === ws() ? t.pos : null;
                    };
                    return (
                      <section
                        ref={(el) => registerElRef(ovRibbonRefs, ws(), el)}
                        data-ov-drop-ws={ws()}
                        class={`ov-ribbon ${isActiveWs() ? "active" : ""} ${isEmpty() ? "empty" : ""} ${dropTargetWs() === ws() ? "drop-hover" : ""} ${isDraggingThisWs() ? "is-dragging-ws" : ""} ${dropPos() === "before" ? "drop-ws-before" : ""} ${dropPos() === "after" ? "drop-ws-after" : ""}`}
                      >
                        <div class="ov-ribbon-meta">
                          <Show when={isRegisteredWs()}>
                            <span
                              class="ov-ws-grip"
                              title="Drag workspace row up or down to reorder"
                              onMouseDown={(e) => e.stopPropagation()}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                e.preventDefault();
                                startDesktopPointerDrag(e, { kind: "ov-ws", fromWs: ws() });
                              }}
                            >
                              ⋮⋮
                            </span>
                          </Show>
                          <span class={`ov-ws-label ${isActiveWs() ? "active" : ""}`}>
                            {isHome() ? "home" : ws()}
                          </span>
                          <Show when={!isHome() && wsIdx() <= 9}>
                            <span class="ov-ws-kbd" title={`Jump to /${ws()} with Alt+${wsIdx()}`}>
                              Alt+{wsIdx()}
                            </span>
                          </Show>
                          <Show when={isRegisteredWs() && workspaces().length > minWsOrderIdx() + 1}>
                            <div class="ov-ws-reorder">
                              <button
                                type="button"
                                class="ov-ws-ord-btn"
                                disabled={wsOrderIdx() <= minWsOrderIdx()}
                                title={`Move workspace up (${formatChord(keybinds().moveWsUp)})`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  moveWorkspaceOrder(ws(), -1);
                                }}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                class="ov-ws-ord-btn"
                                disabled={wsOrderIdx() >= workspaces().length - 1}
                                title={`Move workspace down (${formatChord(keybinds().moveWsDown)})`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  moveWorkspaceOrder(ws(), 1);
                                }}
                              >
                                ↓
                              </button>
                            </div>
                          </Show>
                          <Show
                            when={
                              isHome()
                                ? (columnsByWs()[HOME_WS]?.length ?? 0) > 0
                                : cols().length > 0
                            }
                          >
                            <span class="ov-ws-count">
                              {isHome() ? (columnsByWs()[HOME_WS]?.length ?? 0) : cols().length}
                            </span>
                          </Show>
                          <Show when={isHome() && liveActiveCount() > 0}>
                            <span class="ov-live-pill" title="Active, waiting-for-input, or unread threads across all projects">
                              <span class="t-dot running" />
                              <span>live</span>
                              <strong>{liveActiveCount()}</strong>
                            </span>
                          </Show>
                          <Show when={cols().length > 3}>
                            <div class="ov-scroll-nav">
                              <button
                                type="button"
                                class="ov-scroll-btn"
                                title="Scroll row left (or Shift+Wheel / ←)"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  scrollOvStrip(ws(), -1);
                                }}
                              >
                                ‹
                              </button>
                              <button
                                type="button"
                                class="ov-scroll-btn"
                                title="Scroll row right (or Shift+Wheel / →)"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  scrollOvStrip(ws(), 1);
                                }}
                              >
                                ›
                              </button>
                            </div>
                          </Show>
                          <Show when={cols().length > 0}>
                            <button
                              type="button"
                              class="ov-sweep-btn"
                              title={`Settle all finished unpinned threads in /${ws()}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                void settleAllAction(ws());
                              }}
                            >
                              Settle finished
                            </button>
                          </Show>
                        </div>

                        <div
                          class="ov-strip"
                          ref={(el) => registerElRef(ovStripRefs, ws(), el)}
                          onWheel={(e) => {
                            if (e.shiftKey && Math.abs(e.deltaY) > 0 && Math.abs(e.deltaX) < Math.abs(e.deltaY)) {
                              e.preventDefault();
                              e.currentTarget.scrollLeft += e.deltaY;
                            }
                          }}
                        >
                          <For
                            each={cols()}
                            keyed={(c) => c.id}
                            fallback={
                              <button
                                type="button"
                                class="ov-empty-frame"
                                style={`width:${Math.round(580 * OVERVIEW_SCALE)}px; height:${Math.round(OVERVIEW_BASE_HEIGHT * OVERVIEW_SCALE)}px;`}
                                title={`Start a thread in ${ws()} or drop a column here`}
                                onClick={() => spawnDraftColumn("quick", ws())}
                              >
                                +
                              </button>
                            }
                          >
                            {(col, i) => {
                              const baseW = () => overviewBaseWidth(col().width);
                              const scaledW = () => Math.round(baseW() * OVERVIEW_SCALE);
                              const scaledH = Math.round(OVERVIEW_BASE_HEIGHT * OVERVIEW_SCALE);
                              const isFocused = () =>
                                isActiveWs() && focusedColId() === col().id;
                              const colSt = () => columnPrimaryStatus(col());
                              const badge = () => statusMeta(colSt());
                              const primaryRunId = () => {
                                const cur = col().runIds[col().activePane] ?? col().runIds[0];
                                return cur && !isVirtualPaneId(cur) ? cur : col().runIds.find((id) => !isVirtualPaneId(id)) ?? "";
                              };
                              return (
                                <div
                                  ref={(el) => registerElRef(ovSlotRefs, col().id, el)}
                                  data-ov-drop-col={col().id}
                                  data-ov-drop-col-ws={ws()}
                                  class={`ov-window-slot ${isFocused() ? "focused" : ""} ${dropTargetCol() === col().id ? "drop-before" : ""} ${dragging()?.colId === col().id ? "is-drag-source" : ""}`}
                                  style={`width:${scaledW()}px; height:${scaledH}px;`}
                                  onPointerDown={(e) => {
                                    const target = e.target as HTMLElement | null;
                                    if (target?.closest("button, a, input, textarea, select")) return;
                                    startDesktopPointerDrag(e, {
                                      kind: "ov-col",
                                      colId: col().id,
                                      fromWs: ws(),
                                    });
                                  }}
                                  onMouseEnter={() => {
                                    const rid = primaryRunId();
                                    if (rid && !detailsMap()[rid]) void ensureRunDetail(rid, false);
                                  }}
                                  onClick={() => {
                                    selectOverviewColumn(ws(), col().id);
                                  }}
                                >
                                  {renderOverviewCard(col, ws)}

                                  {/* Ctrl+1..9 shortcut badge on active Overview row cards */}
                                  <Show when={isActiveWs() && (i() < 8 || i() === cols().length - 1)}>
                                    <span class="ctrl-idx-badge ov-idx-badge" aria-hidden="true">
                                      {i() < 8 ? i() + 1 : 9}
                                    </span>
                                  </Show>

                                  {/* Crisp status badge visible even zoomed out */}
                                  <span class={`ov-status-badge status-pill st-${badge().cls}`}>
                                    <Show when={colSt() === "running"}>
                                      <span class="mini-spinner" />
                                    </Show>
                                    <Show when={colSt() === "waiting_approval" || colSt() === "waiting_input"}>
                                      <span class="t-dot warn" />
                                    </Show>
                                    <Show when={badge().icon}>
                                      <span>{badge().icon}</span>
                                    </Show>
                                    <span>
                                      {col().id.startsWith("live-") && primaryRunId()
                                        ? `/${runsById().get(primaryRunId())?.workspace || "main"} · ${badge().label}`
                                        : badge().label}
                                    </span>
                                  </span>

                                  <div class="ov-card-actions">
                                    <Show when={col().id.startsWith("live-") && primaryRunId()}>
                                      {(rid) => {
                                        const targetRun = () => runsById().get(rid());
                                        const targetWs = () => targetRun()?.workspace || "main";
                                        return (
                                          <button
                                            type="button"
                                            class="ov-settle-chip"
                                            title={`Jump to this thread in /${targetWs()}`}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              const r = targetRun();
                                              if (r) jumpToRun(r);
                                            }}
                                          >
                                            ↗ /{targetWs()}
                                          </button>
                                        );
                                      }}
                                    </Show>
                                    <Show when={primaryRunId()}>
                                      {(rid) => (
                                        <button
                                          type="button"
                                          class="ov-settle-chip"
                                          title="Settle thread (moves to Settled · Undo available)"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void settleRunAction(rid(), col().id, ws(), {
                                              note: "",
                                              cleanupWorktree: false,
                                              commitMessage: "",
                                            }).catch((err) =>
                                              showError(err instanceof Error ? err.message : "Failed settling thread"),
                                            );
                                          }}
                                        >
                                          Settle
                                        </button>
                                      )}
                                    </Show>
                                    <button
                                      type="button"
                                      class="ov-close-chip"
                                      title="Close column"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const rid = col().runIds[0];
                                        if (rid) closePane(col().id, rid, ws());
                                      }}
                                    >
                                      ×
                                    </button>
                                  </div>
                                </div>
                              );
                            }}
                          </For>

                          <Show when={!isEmpty()}>
                            <button
                              type="button"
                              class="ov-add-slot"
                              style={`height:${Math.round(OVERVIEW_BASE_HEIGHT * OVERVIEW_SCALE)}px;`}
                              title={`Open a new thread in ${ws()}`}
                              onClick={() => spawnDraftColumn("quick", ws())}
                            >
                              +
                            </button>
                          </Show>
                        </div>
                      </section>
                    );
                  }}
                </For>
              </div>
            </div>
        </Show>

        <div
          class={`strip-main-view ${overviewMode() ? "overview-behind" : ""} ${overviewAnim() ? "overview-anim" : ""} ${overviewSettled() ? "overview-settled" : ""}`}
        >
          {/* View 2: Single-Thread Zen Focus Mode (Alt+F) layered over kept-warm strip */}
          <Show when={zenFocusMode() && focusedCol()}>
            {(col) => (
              <div class="zen-stage" data-ws-dir={wsEnterDir() || undefined}>
                <div class="zen-column">
                  {renderColumnInner(col, activeWorkspace, () => 0, () => 1, true)}
                </div>
              </div>
            )}
          </Show>
          <div
            class={`ws-strip-shell ${zenFocusMode() && focusedCol() ? "zen-behind" : ""}`}
            ref={(el) => (stripShellRef = el)}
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
                            const det = () => detailsMap()[rid()];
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
            <For each={warmWorkspaces()} keyed={(w) => w}>
              {(stripWs) => {
                const isWsActive = () => activeWorkspace() === stripWs();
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
                  if (bestId !== curId) {
                    focusColumn(bestId, ws, true, true);
                  }
                }, 140);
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
                        <button
                          type="button"
                          class="send-btn primary"
                          style="height: 36px; padding: 0 18px;"
                          onClick={() => spawnDraftColumn("quick", stripWs())}
                        >
                          + Start a Thread
                        </button>
                      </div>
                    }
                  >
                    <div class="home-launchpad">
                      <div class="home-lp-card">
                        <div class="home-lp-head">
                          <span class="home-lp-glyph">
                            {homeMode() === "conductor" ? <IconSparkles size={18} /> : <IconHome size={18} />}
                          </span>
                          <div style="flex:1;min-width:0;">
                            <h2 class="home-lp-title">
                              {homeMode() === "conductor" ? "Home · Conductor" : "Home"}
                            </h2>
                            <p class="home-lp-sub">
                              {homeMode() === "conductor"
                                ? "Global Lead Orchestrator — describe a goal and let it route, delegate, and verify across all your project rows"
                                : "Project-free general chats, quick questions, and scratch work"}
                            </p>
                          </div>
                          <div class="seg-group slim">
                            <button
                              type="button"
                              class={`seg-btn ${homeMode() === "conductor" ? "active" : ""}`}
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
                                ? "Tell your Conductor what to build, fix, or check across any project… (Enter to launch)"
                                : "Ask anything without a project… (Enter to start)"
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

                        <Show when={attentionRuns().length > 0}>
                          <div class="home-lp-section">
                            <div class="home-lp-sec-head">
                              <span>Active Across Projects</span>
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

                        <Show when={homeIssues().length > 0 || homeIssuesLoading()}>
                          <div class="home-lp-section">
                            <div class="home-lp-sec-head">
                              <span>
                                Open Issues
                                <Show when={homeIssues().length > 0}>
                                  {" "}({homeIssues().length})
                                </Show>
                              </span>
                              <div style="display:flex;align-items:center;gap:8px;">
                                <button
                                  type="button"
                                  class="home-lp-link"
                                  onClick={() => {
                                    setSettingsTab("connections");
                                    setSettingsOpen(true);
                                  }}
                                >
                                  Trackers
                                </button>
                                <button
                                  type="button"
                                  class="home-lp-link"
                                  disabled={homeIssuesLoading()}
                                  onClick={() => void loadHomeIssues()}
                                >
                                  {homeIssuesLoading() ? "Loading…" : "↻ Refresh"}
                                </button>
                              </div>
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
                                        <For each={(iss().labels || []).slice(0, 2)}>
                                          {(lbl) => <span class="tp-tag">{lbl}</span>}
                                        </For>
                                        <button
                                          type="button"
                                          class="mini-btn"
                                          title="Hand this issue directly to the Home Conductor"
                                          onClick={() => handIssueToConductor(iss())}
                                        >
                                          Hand to Conductor
                                        </button>
                                      </div>
                                    );
                                  }}
                                </For>
                              </div>
                            </Show>
                          </div>
                        </Show>

                        <div class="home-lp-section">
                          <div class="home-lp-sec-head">
                            <span>Project Rows</span>
                            <div style="display:flex;align-items:center;gap:8px;">
                              <button
                                type="button"
                                class="home-lp-link"
                                onClick={() => {
                                    setSettingsTab("connections");
                                    setSettingsOpen(true);
                                  }}
                              >
                                Issues &amp; Bridges
                              </button>
                              <button
                                type="button"
                                class="home-lp-link"
                                onClick={() => openProjectCreator("create")}
                              >
                                + New project
                              </button>
                              <button
                                type="button"
                                class="home-lp-link"
                                onClick={() => openImportModal()}
                              >
                                Import…
                              </button>
                              <button
                                type="button"
                                class="home-lp-link"
                                onClick={() => openQuickLaunch(HOME_WS)}
                              >
                                Quick spin-up ({formatChord(keybinds().quickLaunch)})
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
                      </div>
                    </div>
                  </Show>
                  </Show>
                }
              >
                {(col, idx) => {
                  const isFocused = () => wsFocusedId() === col().id;
                  const isCollapsed = () => Boolean(col().collapsed);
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
                      class={`${isWsActive() ? "strip-col" : "strip-col-warm"} ${isCollapsed() ? "collapsed" : `w-${col().width}`} ${isFocused() ? "focused" : ""} ${col().tabbed ? "tabbed" : ""} ${col().runIds.length > 1 ? "stacked" : ""} ${isDragging() ? "dragging" : ""} ${isDropTarget() ? "drop-target" : ""} ${resizingColId() === col().id ? "is-resizing" : ""} ${widthAnimColId() === col().id ? "is-width-anim" : ""}`}
                      style={!isCollapsed() && customW() ? `width: ${customW()}px;` : undefined}
                      onMouseDown={() => focusColumn(col().id, stripWs(), false, false)}
                      onClick={(e) => {
                        const target = e.target as HTMLElement | null;
                        if (target?.closest("button, a, input, textarea, select, summary, [contenteditable]")) {
                          return;
                        }
                        const sel = window.getSelection();
                        if (sel && sel.type === "Range" && sel.toString().length > 0) return;
                        focusColumnComposer(col().id, stripWs());
                      }}
                    >
                      <Show when={idx() < 8 || idx() === wsCols().length - 1}>
                        <span class="ctrl-idx-badge col-idx-badge" aria-hidden="true">
                          {idx() < 8 ? idx() + 1 : 9}
                        </span>
                      </Show>
                      <Show
                        when={!isCollapsed()}
                        fallback={
                          <div
                            class={`strip-spine st-${spineStatus()} ${hasUnread() ? "unread" : ""}`}
                            onPointerDown={(e) => {
                              const target = e.target as HTMLElement | null;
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
                            <button
                              type="button"
                              class="strip-spine-dock-btn"
                              title={`Send to bottom dock (${formatChord(keybinds().minimizeToDock)})`}
                              onClick={(e) => {
                                e.stopPropagation();
                                const activeId = col().runIds[col().activePane] ?? col().runIds[0];
                                if (activeId) minimizeThreadToDock(activeId, stripWs());
                              }}
                            >
                              ↓
                            </button>
                          </div>
                        }
                      >
                        {renderColumnInner(
                          col,
                          stripWs,
                          idx,
                          () => wsCols().length,
                          false,
                          isWsActive,
                        )}
                      </Show>
                      <Show when={!isCollapsed()}>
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

            {/* Hold-Ctrl Horizontal Row Switcher HUD (shows every column 1..9 in current row even at 100% width) */}
            <Show when={!overviewMode() && !zenFocusMode() && ctrlPeek() && !(settledDrawerOpen() && !vtabsPinned()) && activeColumns().length > 1}>
              <div class="ctrl-row-hud" role="navigation" aria-label="Row columns">
                <For each={activeColumns().slice(0, 9)} keyed={(c) => c.id}>
                  {(col, i) => {
                    const displayCol = () =>
                      i() === 8 && activeColumns().length > 9
                        ? activeColumns()[activeColumns().length - 1]
                        : col();
                    const keyNum = () => i() + 1;
                    const firstId = () => displayCol().runIds[displayCol().activePane] ?? displayCol().runIds[0];
                    const run = () => runsById().get(firstId());
                    const status = () => columnPrimaryStatus(displayCol());
                    const label = () => {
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
                    return (
                      <button
                        type="button"
                        class={`ctrl-row-chip ${focusedColId() === displayCol().id ? "focused" : ""}`}
                        onClick={() => {
                          setCtrlPeek(false);
                          focusColumn(displayCol().id, activeWorkspace(), true);
                        }}
                      >
                        <span class="ctrl-row-num">{keyNum()}</span>
                        <span class={`t-dot ${status() === "running" ? "running" : status() === "waiting_approval" || status() === "waiting_input" ? "warn" : status() === "failed" ? "err" : "ok"}`} />
                        <span class="ctrl-row-title">{label()}</span>
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>

            {/* Whisper-quiet Floating Pill Minimap with always-visible column position counter (e.g. 2 / 4) */}
            <Show when={!overviewMode() && !zenFocusMode() && activeColumns().length > 1}>
              <div class={`floating-minimap ${ctrlPeek() ? "is-peeking" : ""}`}>
                <button
                  type="button"
                  class="mini-counter-pill"
                  title="Column position in this row (Ctrl+1..9 to jump · hold Ctrl to preview titles)"
                  onClick={() => {
                    setSettledTab("working");
                    setSettledDrawerOpen((v) => !v);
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
                    return (
                      <button
                        type="button"
                        data-strip-drop-col={col().id}
                        data-strip-drop-ws={activeWorkspace()}
                        class={`mini-bar w-${col().width} ${focusedColId() === col().id ? "focused" : ""} ${colHasUnread(col()) ? "unread" : ""} st-${status()}`}
                        title={`${title()} · ${statusMeta(status()).label} (drag to reorder or move workspace)`}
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
              </div>
            </Show>
            {/* Bottom-Right Floating Dock Cluster: Minimized Threads + Side Chats */}
            <Show when={!overviewMode() && !zenFocusMode() && (minimizedThreads().length > 0 || allWorkspaceSideChats().length > 0)}>
              <div class="right-dock-cluster">
                <Show when={minimizedThreads().length > 0}>
                  <div class="min-dock-anchor">
                    <Show when={minimizedDockOpen()}>
                      <div
                        class="glass-menu side-dock-popover"
                        onMouseDown={(e) => e.stopPropagation()}
                      >
                        <div class="ws-menu-head">
                          <span class="menu-section-label">
                            Minimized Threads ({minimizedThreads().length})
                          </span>
                          <button
                            type="button"
                            class="mini-btn"
                            onClick={() => restoreAllMinimizedThreads()}
                          >
                            Restore all
                          </button>
                        </div>
                        <div class="menu-list">
                          <For each={minimizedThreads()} keyed={(t) => t.id}>
                            {(mt) => (
                              <div class="menu-row side-item-row">
                                <button
                                  type="button"
                                  class="ws-row-hit"
                                  onClick={() => restoreMinimizedThread(mt().id)}
                                >
                                  <span
                                    class={`ws-row-dot ${
                                      mt().status === "running"
                                        ? "running"
                                        : mt().status === "waiting_approval" || mt().status === "rate_limited"
                                          ? "warn"
                                          : mt().status === "completed"
                                            ? "active"
                                            : ""
                                    }`}
                                  />
                                  <span class="menu-row-stack">
                                    <span class="menu-row-label">{mt().title}</span>
                                    <span class="menu-row-path">
                                      {mt().workspace === HOME_WS ? "Home" : `/${mt().workspace}`} ·{" "}
                                      {statusMeta(mt().status).label}
                                    </span>
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  class="mini-btn"
                                  onClick={() => restoreMinimizedThread(mt().id)}
                                >
                                  Open
                                </button>
                              </div>
                            )}
                          </For>
                        </div>
                      </div>
                    </Show>

                    <button
                      type="button"
                      class={`side-dock-pill min-dock-pill ${minimizedDockOpen() ? "open" : ""}`}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSideDockOpen(false);
                        setSettledDrawerOpen(false);
                        const list = minimizedThreads();
                        if (list.length === 1) {
                          restoreMinimizedThread(list[0].id);
                          return;
                        }
                        setMinimizedDockOpen((v) => !v);
                      }}
                      title={
                        minimizedThreads().length === 1
                          ? `Click to restore "${minimizedThreads()[0].title}" (Alt+Shift+M to minimize)`
                          : "Click to view & restore minimized threads (Alt+Shift+M to minimize)"
                      }
                    >
                      <span
                        class={
                          minimizedThreads().some((t) => t.status === "running")
                            ? "t-dot running"
                            : minimizedThreads().some(
                                  (t) => t.status === "waiting_approval" || t.status === "failed",
                                )
                              ? "t-dot warn"
                              : "t-dot ok"
                        }
                      />
                      <span style="max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        {minimizedThreads().length === 1
                          ? `↗ ${minimizedThreads()[0].title}`
                          : `${minimizedThreads().length} minimized ▴`}
                      </span>
                    </button>
                  </div>
                </Show>

                <Show when={allWorkspaceSideChats().length > 0}>
                  <div class="side-dock-anchor">
                    <Show when={sideDockOpen()}>
                      <div
                        class="glass-menu side-dock-popover"
                        onMouseDown={(e) => e.stopPropagation()}
                      >
                        <div class="ws-menu-head">
                          <span class="menu-section-label">
                            Side Chats ({allWorkspaceSideChats().length})
                          </span>
                          <button
                            type="button"
                            class="mini-btn"
                            onClick={() => {
                              setSideDockOpen(false);
                              spawnSideChatForRun();
                            }}
                          >
                            + Side
                          </button>
                        </div>
                        <div class="menu-list">
                          <For each={allWorkspaceSideChats()} keyed={(s) => s.id}>
                            {(sc) => (
                              <div class="menu-row side-item-row">
                                <button
                                  type="button"
                                  class="ws-row-hit"
                                  onClick={() => restoreSideChat(sc().id)}
                                >
                                  <span
                                    class={`ws-row-dot ${
                                      sc().status === "running"
                                        ? "running"
                                        : sc().status === "completed"
                                          ? "active"
                                          : ""
                                    }`}
                                  />
                                  <span class="menu-row-stack">
                                    <span class="menu-row-label">{sc().title}</span>
                                    <span class="menu-row-path">
                                      ↳ {sc().parentTitle} · {sc().minimized ? "Minimized" : "Open"}
                                    </span>
                                  </span>
                                </button>
                                <Show
                                  when={sc().minimized}
                                  fallback={
                                    <button
                                      type="button"
                                      class="ws-ord-btn"
                                      title="Minimize side chat"
                                      onClick={() => minimizeSideChat(sc().id, activeWorkspace())}
                                    >
                                      —
                                    </button>
                                  }
                                >
                                  <button
                                    type="button"
                                    class="mini-btn"
                                    onClick={() => restoreSideChat(sc().id)}
                                  >
                                    Open
                                  </button>
                                </Show>
                              </div>
                            )}
                          </For>
                        </div>
                      </div>
                    </Show>

                    <button
                      type="button"
                      class={`side-dock-pill ${sideDockOpen() ? "open" : ""}`}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMinimizedDockOpen(false);
                        setSideDockOpen((v) => !v);
                      }}
                      title="View, restore, or minimize side chats"
                    >
                      <IconBranch size={12} />
                      <span>
                        {minimizedSideChats().length > 0
                          ? `${minimizedSideChats().length} side min`
                          : `${allWorkspaceSideChats().length} side`}
                      </span>
                    </button>
                  </div>
                </Show>
              </div>
            </Show>
        </div>
      </main>

      {/* Quick Spin-Up Bar (Alt+X) — pick any row and fire off a chat without leaving your spot */}
      <Show when={quickLaunchOpen()}>
        <Loading fallback={null}>
        <QuickLaunchModal
          workspaces={workspaces()}
          activeWorkspace={activeWorkspace()}
          quickLaunchWs={quickLaunchWs()}
          quickLaunchDir={workspaceDirOf(quickLaunchWs()) || "."}
          quickLaunchPrompt={quickLaunchPrompt()}
          quickLaunchTags={quickLaunchTags()}
          quickLaunchProvider={quickLaunchProvider()}
          quickLaunchModel={quickLaunchModel()}
          quickLaunchMode={quickLaunchMode()}
          quickLaunchEffort={quickLaunchEffort()}
          quickLaunchWorktree={quickLaunchWorktree()}
          quickLaunchBackground={quickLaunchBackground()}
          quickLaunchSending={quickLaunchSending()}
          quickCompareMode={quickCompareMode()}
          quickCompareKeys={quickCompareKeys()}
          quickRaceWorktree={quickRaceWorktree()}
          quickRaceAutoVerify={quickRaceAutoVerify()}
          comparePresets={comparePresets()}
          providers={pickerProviders()}
          defaultProvider={defaultProvider()}
          defaultMode={defaultModeSetting()}
          defaultEffort={defaultEffortSetting()}
          onClose={() => setQuickLaunchOpen(false)}
          onSelectWs={(ws) => selectQuickLaunchWs(ws)}
          onSetCompareMode={(next) => setQuickCompareMode(next)}
          onSetCompareKeys={(keys) => setQuickCompareKeys(keys)}
          onToggleComparePreset={(key) => toggleComparePreset(key)}
          onToggleRaceWorktree={() => setQuickRaceWorktree((v) => !v)}
          onToggleRaceAutoVerify={() => setQuickRaceAutoVerify((v) => !v)}
          onPromptChange={(val) => setQuickLaunchPrompt(val)}
          onTagsChange={(nextTags) => setQuickLaunchTags(nextTags)}
          onPreviewImage={(url, name) => setLightboxImage({ url, name })}
          onBuiltinCommand={(cmd, arg) => executeSlashCommand(cmd, arg, undefined, quickLaunchWs())}
          onProviderModelChange={(prov, mod) => {
            setQuickLaunchProvider(prov);
            setQuickLaunchModel(mod);
          }}
          onEffortModeChange={(m, ef) => {
            setQuickLaunchMode(m);
            setQuickLaunchEffort(ef);
          }}
          onToggleWorktree={() =>
            setQuickLaunchWorktree((v) => {
              const next = !v;
              rememberWsModelPref(quickLaunchWs(), { defaultWorktree: next });
              return next;
            })
          }
          onToggleBackground={() => setQuickLaunchBackground((v) => !v)}
          onSubmit={(keepOpen) => void submitQuickLaunch(keepOpen)}
        />
        </Loading>
      </Show>

      <Show when={modalOpen()}>
        <Loading fallback={null}>
          <CommandPalette
            open={modalOpen()}
            mode={modalMode()}
            runs={runs()}
            workflows={workflows()}
            workspaces={visibleWorkspaces()}
            keybinds={keybinds()}
            onClose={() => setModalOpen(false)}
            onSelectRun={jumpToRun}
            onGoHome={() => goHome()}
            onToggleCollapse={() => {
              const c = focusedCol();
              if (c) toggleCollapseColumn(c.id);
            }}
            onMinimizeToDock={() => {
              const c = focusedCol();
              if (c) {
                const pid = c.runIds[c.activePane] ?? c.runIds[0];
                if (pid) minimizeThreadToDock(pid);
              }
            }}
            onQuickLaunch={() => openQuickLaunch(activeWorkspace())}
            onOpenProjectCreator={() => openProjectCreator("open")}
            onOpenImport={() => openImportModal()}
            onOpenThreadPicker={(q, tab) => triggerOpenThread(q ?? "", tab ?? "all")}
            onOpenConnect={() => setConnectModalOpen(true)}
            onReopenClosed={() => reopenLastClosed()}
            onShowShortcuts={() => setShortcutsOpen(true)}
            onJumpAttention={() => jumpToNextAttention()}
            onApproveFocused={() => void approveFocusedGate(false)}
            onApproveAndNext={() => void approveFocusedGate(true)}
            onNavBack={() => navigateHistory(-1)}
            onNavForward={() => navigateHistory(1)}
            onToggleMuteFocused={() => {
              const c = focusedCol();
              const pid = c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
              if (pid && !isVirtualPaneId(pid)) toggleMuteRun(pid);
              else showToast("Focus a thread to mute/unmute notifications.");
            }}
            onCopyFocusedLink={() => {
              const c = focusedCol();
              const pid = c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
              if (!pid || isVirtualPaneId(pid)) {
                showToast("Focus a thread to copy its link.");
                return;
              }
              const url = `${window.location.origin}/?run=${encodeURIComponent(pid)}`;
              void navigator.clipboard?.writeText(url).catch(() => {});
              showToast("Copied thread deep-link");
            }}
            onResetColumnWidth={() => {
              const c = focusedCol();
              if (c) {
                setColumnCustomWidth(c.id, undefined, activeWorkspace());
                showToast("Reset column to preset width");
              }
            }}
            onTuckOtherColumns={() => {
              const c = focusedCol();
              if (c) closeOtherColumnsInWorkspace(c.id, activeWorkspace());
            }}
            onOpenBroadcast={() => setBroadcastOpen(true)}
            onOpenSchedules={() => {
              setSettingsTab("schedules");
              setSettingsOpen(true);
            }}
            onOpenUsageDashboard={() => setUsageDashOpen(true)}
            onOpenPrInbox={() => setPrInboxOpen(true)}
            onOpenIssues={() => setIssuesOpen(true)}
            onOpenDevices={() => setDeviceHubOpen(true)}
            onOpenThemeEditor={() => setThemeEditorOpen(true)}
            onOpenDiagnostics={() => {
              setSettingsTab("diagnostics" as SettingsTabId);
              setSettingsOpen(true);
            }}
            onOpenSecrets={() => {
              setSettingsTab("secrets" as SettingsTabId);
              setSettingsOpen(true);
            }}
            onOpenArchiveVault={() => {
              setSettingsTab("vault" as SettingsTabId);
              setSettingsOpen(true);
            }}
            onOpenGuestShare={() => {
              const c = focusedCol();
              const pid = c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
              if (pid && !isVirtualPaneId(pid)) {
                const r = runsById().get(pid);
                setGuestShareTarget({ runId: pid, title: r?.title || r?.prompt || pid });
              } else {
                showToast("Focus a thread to share it with a guest.");
              }
            }}
            onCloneRepo={() => {
              setProjectCreatorTab("clone" as any);
              setProjectCreatorOpen(true);
            }}
            onOpenRecentSwitcher={() => {
              setRecentSelectedIdx(0);
              setRecentOverlayOpen(true);
            }}
            onOpenWelcome={() => setWelcomeOpen(true)}
            onSpawnDraft={(wf, prefill) => {
              setZenFocusMode(false);
              spawnDraftColumn(wf ?? "quick", activeWorkspace(), prefill ?? "");
            }}
            onSpawnSideChat={() => spawnSideChatForRun()}
            onSpawnTerminal={() => void spawnTerminalColumn()}
            onSpawnFiles={() => spawnFilesColumn()}
            onSpawnDiff={() => spawnDiffColumn()}
            onSpawnPreview={() => spawnPreviewColumn()}
            onOpenSettings={() => {
              setSettingsTab("general");
              setSettingsOpen(true);
            }}
            onSwitchWorkspace={(ws) => {
              ensureWorkspaceRegistered(ws);
              setActiveWorkspace(ws);
              setOverviewMode(false);
              setZenFocusMode(false);
            }}
            onToggleOverview={() => {
              setZenFocusMode(false);
              setOverviewMode((v) => !v);
            }}
            onToggleRail={() => toggleRailHidden()}
            onToggleTopbar={() => toggleTopbarHidden()}
            onToggleThreadInfo={() => toggleThreadInfoForRun()}
            onCycleWidth={() => {
              const id = focusedColId();
              if (id) cycleColumnWidth(id);
            }}
            onOpenLab={() => {
              setModalMode("lab");
              setModalOpen(true);
            }}
            onSettleAll={() => void settleAllAction(activeWorkspace())}
            onOpenSettledDrawer={() => {
              setSettledTab("settled");
              setSettledDrawerOpen(true);
            }}
            onSnoozeFocused={() => snoozeFocusedThread()}
            onToggleCalmMode={() => toggleCalmMode()}
            calmMode={calmModeActive()}
          />
        </Loading>
      </Show>

      {/* Global 1-Key Snooze Modal (Alt+Z) */}
      <Show when={quickSnoozeTarget()}>
        {(target) => (
          <Loading fallback={null}>
            <SnoozeModal
              open={true}
              runIds={[target().runId]}
              runTitle={target().title}
              onClose={() => setQuickSnoozeTarget(null)}
              onDone={(untilMs) => {
                const rid = target().runId;
                const label = target().title.slice(0, 36);
                setQuickSnoozeTarget(null);
                setRuns((prev) =>
                  prev.map((r) =>
                    r.id === rid ? { ...r, snoozed_until: untilMs, woke_from_snooze: false } : r,
                  ),
                );
                void refreshRunsAndUsage();
                if (calmModeActive() || zenFocusMode()) {
                  if (!jumpToNextFlowThread(rid)) {
                    setZenFocusMode(false);
                  }
                }
                showToast(`Snoozed "${label}"`, {
                  undoLabel: "Wake",
                  onUndo: () => {
                    void api.wakeRun(rid).then(() => refreshRunsAndUsage());
                  },
                });
              }}
            />
          </Loading>
        )}
      </Show>

      {/* Instant Keyboard Shortcuts Cheatsheet (Alt+/) */}
      <Show when={shortcutsOpen()}>
        <Loading fallback={null}>
          <CheatsheetModal
            keybinds={keybinds()}
            onClose={() => setShortcutsOpen(false)}
            onCustomize={() => {
              setShortcutsOpen(false);
              setSettingsTab("keys");
              setSettingsOpen(true);
            }}
          />
        </Loading>
      </Show>

      <Show when={projectCreatorOpen()}>
        <Loading fallback={null}>
          <ProjectCreatorModal
            open={projectCreatorOpen()}
            initialTab={projectCreatorTab()}
            workspaces={workspaces()}
            workspaceDirs={workspaceDirs()}
            onClose={() => setProjectCreatorOpen(false)}
            onOpenProject={(name, dir) => createAndSwitchWorkspace(name, dir)}
            onSwitchWorkspace={(ws) => goToWorkspace(ws)}
            onOpenImport={() => openImportModal("projects")}
          />
        </Loading>
      </Show>

      <Show when={importModalOpen()}>
        <Loading fallback={null}>
          <ImportModal
            open={importModalOpen()}
            initialSource={importModalSource()}
            initialCategory={importModalCategory()}
            workspaces={workspaces()}
            workspaceDirs={workspaceDirs()}
            activeWorkspace={activeWorkspace()}
            defaultProvider={defaultProvider()}
            onClose={() => setImportModalOpen(false)}
            onImportProjects={(projs) => handleImportProjects(projs)}
            onThreadsImported={(runsInfo, openInStrip) => handleThreadsImported(runsInfo, openInStrip)}
            onOpenByExternalRef={(extRef) => openRunByExternalRef(extRef)}
            onQuickOpenThread={(info) => handleImportAndOpen(info)}
            onMcpsImported={(count) => {
              showToast(`Imported ${count} MCP server${count === 1 ? "" : "s"}`);
            }}
          />
        </Loading>
      </Show>

      <Show when={openThreadOpen()}>
        <Loading fallback={null}>
          <OpenThreadModal
            open={openThreadOpen()}
            initialQuery={openThreadQuery()}
            initialTab={openThreadTab()}
            runs={runs()}
            workspaces={workspaces()}
            workspaceDirs={workspaceDirs()}
            activeWorkspace={activeWorkspace()}
            openRunIds={activeWsOpenRunIds()}
            onClose={() => setOpenThreadOpen(false)}
            onOpenRun={(run) => jumpToRun(run)}
            onStackRun={(run) => openRunStackedBelow(run)}
            onImportProjects={(projs) => handleImportProjects(projs)}
            onImportAndOpen={(info) => handleImportAndOpen(info)}
          />
        </Loading>
      </Show>

      <Show when={connectModalOpen()}>
        <Loading fallback={null}>
          <ConnectModal
            open={connectModalOpen()}
            onClose={() => setConnectModalOpen(false)}
            onToast={(msg) => showToast(msg)}
            activeRemoteId={activeRemote()?.id ?? null}
            onSwitchRemote={(hostId) => void switchActiveMachine(hostId)}
            onRemotesChanged={() => refreshLinkedRemotes()}
          />
        </Loading>
      </Show>

      <Show when={settingsOpen()}>
        <Loading fallback={null}>
          <SettingsModal
            open={settingsOpen()}
            initialTab={settingsTab()}
            providers={providers()}
            defaultProvider={defaultProvider()}
            workspaces={workspaces()}
            workspaceDirs={workspaceDirs()}
            keybinds={keybinds()}
            appearance={appearance()}
            notifyEnabled={notifyEnabled()}
            onOpenImport={(cat) => openImportModal(cat)}
            onOpenThemeEditor={() => {
              setSettingsOpen(false);
              setThemeEditorOpen(true);
            }}
            onOpenUsageDashboard={() => {
              setSettingsOpen(false);
              setUsageDashOpen(true);
            }}
            onOpenWelcome={() => {
              setSettingsOpen(false);
              setWelcomeOpen(true);
            }}
            onToast={(msg) => showToast(msg)}
            onRefreshRuns={() => void refreshRunsAndUsage()}
            onUpdateAppearance={(patch) => updateAppearance(patch)}
            onToggleNotify={(enabled) => {
              setNotifyEnabled(enabled);
              localStorage.setItem("duet.notify", enabled ? "1" : "0");
              if (enabled && typeof Notification !== "undefined" && Notification.permission === "default") {
                void Notification.requestPermission();
              }
            }}
            onClose={() => {
              setSettingsOpen(false);
              refreshBudgetStatus();
            }}
            onSetWorkspaceDir={(ws, dir) =>
              setWorkspaceDirs((prev) => ({ ...prev, [ws]: dir }))
            }
            onCreateWorkspace={(name, dir) => createAndSwitchWorkspace(name, dir)}
            onRemoveWorkspace={(ws) => removeWorkspace(ws)}
            onMoveWorkspaceOrder={(ws, delta) => moveWorkspaceOrder(ws, delta)}
            onUpdateKeybind={(action, chord) => updateKeybind(action, chord)}
            onResetKeybinds={() => resetKeybinds()}
            onConfigReloaded={(defProv, provs) => {
              setDefaultProvider(defProv);
              setProviders(provs);
            }}
            onWorkflowsChanged={() => {
              void api
                .workflows()
                .then((wfs) => setWorkflows(wfs))
                .catch(() => {});
            }}
            onRunWorkflow={(wfName) => spawnDraftColumn(wfName)}
            onOpenSshTerminal={(target, remotePath) =>
              void spawnTerminalColumn(activeWorkspace(), remotePath || workspaceDirOf(activeWorkspace()), target)
            }
            onRunTerminalCommand={(cmd) =>
              void spawnTerminalColumn(activeWorkspace(), workspaceDirOf(activeWorkspace()), "", cmd)
            }
            onLaunchWorkspacePreset={(ws, preset) => launchWorkspacePreset(ws, preset)}
            onApplyWidthToOpenChats={(w) => {
              applyWidthToOpenChats(w);
              showToast(`Resized open chats to ${ALL_WIDTH_PRESETS.find((x) => x.id === w)?.pct ?? w}`);
            }}
            onApplyWidthToOpenTools={(w) => {
              applyWidthToOpenTools(w);
              showToast(`Resized open tools to ${ALL_WIDTH_PRESETS.find((x) => x.id === w)?.pct ?? w}`);
            }}
            onSettingsChanged={(s) => {
              setDefaultEffortSetting(s.default_effort || "");
              setDefaultModeSetting(s.default_mode || "default");
              setAutoMinimizeSides(Boolean(s.auto_minimize_sides));
              setSoundEnabled(s.sound_enabled !== false);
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
            }}
          />
        </Loading>
      </Show>

      <Show when={broadcastOpen()}>
        <Loading fallback={null}>
          <BroadcastModal
            open={broadcastOpen()}
            activeWorkspace={activeWorkspace()}
            targets={getBroadcastTargets()}
            onClose={() => setBroadcastOpen(false)}
            onDispatch={(targets, body) => dispatchBroadcast(targets, body)}
          />
        </Loading>
      </Show>

      {/* Image Lightbox Modal */}
      <Show when={lightboxImage()}>
        {(img) => (
          <Loading fallback={null}>
            <ImageLightboxModal
              url={img().url}
              name={img().name}
              onClose={() => setLightboxImage(null)}
              onOpenInPane={(url, name) => spawnImageColumn(url, name)}
              onError={(msg) => showError(msg)}
            />
          </Loading>
        )}
      </Show>

      {/* Usage & Rate-Limits Dashboard */}
      <Show when={usageDashOpen()}>
        <Loading fallback={null}>
          <UsageDashboardModal
            open={usageDashOpen()}
            onClose={() => setUsageDashOpen(false)}
            providers={providers()}
            onToast={(msg) => showToast(msg)}
          />
        </Loading>
      </Show>

      {/* Cross-Project Pull Requests Inbox */}
      <Show when={prInboxOpen()}>
        <Loading fallback={null}>
          <PullRequestsModal
            open={prInboxOpen()}
            workspaces={workspaces()}
            workspaceDirs={workspaceDirs()}
            activeWorkspace={activeWorkspace()}
            onClose={() => setPrInboxOpen(false)}
            onOpenPr={(prNum, dir) => {
              setPrInboxOpen(false);
              spawnDiffColumn(activeWorkspace(), dir);
              showToast(`Opened PR #${prNum}`);
            }}
            onCheckoutPr={(prNum, dir) => {
              setPrInboxOpen(false);
              void api.gitCheckoutPr(dir, String(prNum), true).then((res) => {
                if (res.ok && res.path) {
                  spawnDraftColumn(
                    "quick",
                    activeWorkspace(),
                    `Review and work on PR #${prNum} checked out at ${res.path}`,
                    undefined,
                    res.path,
                  );
                  showToast(`Checked out PR #${prNum} into worktree`);
                } else {
                  showError(res.error || "Checkout failed");
                }
              });
            }}
            onSendPrompt={(prompt) => {
              setPrInboxOpen(false);
              spawnDraftColumn("quick", activeWorkspace(), prompt);
            }}
          />
        </Loading>
      </Show>

      {/* Full Issues Browser & Detail Panel */}
      <Show when={issuesOpen()}>
        <Loading fallback={null}>
          <IssuesModal
            open={issuesOpen()}
            dir={workspaceDirOf(activeWorkspace())}
            activeRunId={(() => {
              const c = focusedCol();
              const pid = c ? c.runIds[c.activePane] ?? c.runIds[0] : "";
              return pid && !isVirtualPaneId(pid) ? pid : undefined;
            })()}
            onClose={() => setIssuesOpen(false)}
            onStartThreadWithIssue={(prompt) => {
              setIssuesOpen(false);
              spawnDraftColumn("quick", activeWorkspace(), prompt);
            }}
          />
        </Loading>
      </Show>

      {/* Visual Theme Studio & Typography */}
      <Show when={themeEditorOpen()}>
        <Loading fallback={null}>
          <ThemeEditorModal
            open={themeEditorOpen()}
            onClose={() => setThemeEditorOpen(false)}
            prefs={appearance()}
            onUpdatePrefs={(patch) => updateAppearance(patch)}
            onToast={(msg) => showToast(msg)}
          />
        </Loading>
      </Show>

      {/* Guest Thread Share Modal */}
      <Show when={guestShareTarget()}>
        {(target) => (
          <Loading fallback={null}>
            <GuestShareModal
              open={true}
              runId={target().runId}
              runTitle={target().title}
              onClose={() => setGuestShareTarget(null)}
              onToast={(msg) => showToast(msg)}
            />
          </Loading>
        )}
      </Show>

      {/* First-Run Onboarding / Welcome Wizard */}
      <Show when={welcomeOpen()}>
        <Loading fallback={null}>
          <WelcomeWizard
            open={welcomeOpen()}
            onClose={() => setWelcomeOpen(false)}
            onAddProject={(name, dir) => createAndSwitchWorkspace(name, dir)}
            onOpenImport={() => {
              setWelcomeOpen(false);
              openImportModal();
            }}
            prefs={appearance()}
            onUpdatePrefs={(patch) => updateAppearance(patch)}
            onToast={(msg) => showToast(msg)}
          />
        </Loading>
      </Show>

      {/* Recent Threads MRU Switcher Overlay */}
      <Show when={recentOverlayOpen()}>
        <Loading fallback={null}>
          <RecentThreadsOverlay
            open={recentOverlayOpen()}
            runs={runs()}
            recentIds={recentRunIds()}
            selectedIdx={recentSelectedIdx()}
            liveStatusById={liveStatusById()}
            onSelect={(r) => {
              setRecentOverlayOpen(false);
              jumpToRun(r);
            }}
            onClose={() => setRecentOverlayOpen(false)}
          />
        </Loading>
      </Show>

      {/* Mobile Device Hub Modal */}
      <Show when={deviceHubOpen()}>
        <div class="parity-modal-backdrop" onClick={() => setDeviceHubOpen(false)}>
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
                hidden={!deviceHubOpen()}
                onClose={() => setDeviceHubOpen(false)}
                onSendPrompt={(prompt) => {
                  setDeviceHubOpen(false);
                  spawnDraftColumn("quick", activeWorkspace(), prompt);
                }}
              />
            </Loading>
          </div>
        </div>
      </Show>

      {/* Floating Preview Mini-Player (PiP over chat) */}
      <Show
        when={(() => {
          const u = floatingPreviewUrl();
          return u && isSafeFloatingPreviewUrl(u) ? u : null;
        })()}
      >
        {(url) => (
          <div class="floating-mini-player">
            <div class="floating-mini-head">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">{url()}</span>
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
              <button type="button" class="mini-btn" onClick={() => setFloatingPreviewUrl(null)} title="Close mini-player" aria-label="Close floating preview">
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
        visible={initialBootDone() && (!connected() || activeMachineOfflineSteerCount() > 0)}
        queuedCount={activeMachineOfflineSteerCount()}
        onRetryNow={() => {
          if (!connected()) {
            setStreamEpoch((n) => n + 1);
          } else {
            offlineRetryAttempts = 0;
            clearOfflineRetryTimer();
            void flushOfflineSteerQueue();
          }
        }}
      />

      {/* Floating Right-Click Context Menu */}
      <ContextMenu menu={ctxMenu()} onClose={() => setCtxMenu(null)} />

      {/* Floating Pointer-Drag Ghost Pill (works identically on Wayland/WebKitGTK & browsers) */}
      <Show when={pointerDrag()}>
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
      <Show when={toastState()}>
        {(t) => (
          <div
            class={`toast glass-toast ${t().onClick ? "clickable" : ""}`}
            role={t().onClick ? "button" : undefined}
            tabindex={t().onClick ? 0 : undefined}
            onClick={() => {
              const fn = t().onClick;
              if (!fn) return;
              setToastState(null);
              fn();
            }}
            onKeyDown={(e) => {
              if (!t().onClick) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                const fn = t().onClick;
                setToastState(null);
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
                  setToastState(null);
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
  );
}
