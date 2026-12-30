import * as Haptics from "expo-haptics";
import * as SecureStore from "expo-secure-store";
import { StatusBar } from "expo-status-bar";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  BackHandler,
  Keyboard,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { normalizeWorkspaceSlug } from "@duet/core/triage";
import { duetApi, subscribeDuetStream } from "./api";
import { BackHandlerStackContext, createBackHandlerStack } from "./backHandlerStack";
import {
  WorkspaceManagerSheet,
  type WorkspaceManagerTab,
} from "./WorkspaceManagerSheet";
import {
  TOOL_ITEMS,
  ThreadTriageSheet,
  WorkspaceToolsSheet,
  type ToolId,
} from "./AppSheets";
import { CommandPaletteModal, type PaletteActionItem } from "./CommandPaletteModal";
import { ConnectionHealthMachine, type ConnectionHealthSnapshot } from "./connectionState";
import { ComputerUseScreen } from "./ComputerUseScreen";
import { ConnectScreen } from "./ConnectScreen";
import { ControlsModal, type ControlsTab } from "./ControlsModal";
import { DeviceScreen } from "./DeviceScreen";
import { DiffScreen, type DiffScreenHandle } from "./DiffScreen";
import { FilesScreen, type FilesScreenHandle } from "./FilesScreen";
import { GuestShareModal } from "./GuestShareModal";
import {
  deleteHostData,
  loadPairedHosts,
  parseQrOrDeepLink,
  pickReachableUrl,
  savePairedHosts,
} from "./hosts";
import { HOME_VIEW_MODE_STORAGE_KEY, type HomeViewMode, type KanbanColumnId } from "@duet/core/kanban";
import { HomeKanbanScreen } from "./HomeKanbanScreen";
import { isHorizontalSwipeLocked } from "./MarkdownView";
import {
  MobileActionsContext,
  type DrawerBulkAction,
  type MobileActionsContextValue,
  type StartNewThreadPayload,
  type StartRacePayload,
} from "./MobileContexts";
import { notifyLocalEvent, registerPushForHost, subscribeNotificationTap } from "./notifications";
import { NavigationDrawer } from "./NavigationDrawer";
import { OverviewScreen } from "./OverviewScreen";
import { PreviewScreen } from "./PreviewScreen";
import { clearPrInspectCache } from "./prUtils";
import { TerminalScreen } from "./TerminalScreen";
import { MONO_FONT, ThemeProvider, useTheme } from "./theme";
import { ThreadScreen } from "./ThreadScreen";
import { OverviewBarsIcon, pressStyle, PulseDot, StatusDot } from "./ui";
import {
  cleanSnippet,
  computeNextWaitingRun,
  computeRunStatusTone,
  reconcileHostTerminalPanes,
} from "./runFilters";
import { MobileBottomDock } from "./MobileBottomDock";
import { MobileTabSwitcherSheet } from "./MobileTabSwitcherSheet";
import {
  compactThreadTitle,
  computeActiveTabPosition,
  computeAdjacentTabLabels,
  isRunLiveStatus,
  recordNavHistory,
  resolvePingPongTarget,
  type NavHistoryTarget,
} from "./mobileNavHelpers";
import {
  parseQueuedByRunJson,
  parseQueuedListJson,
  type QueuedFollowUpItem,
} from "./composerState";
import { applyBatchToDetail, pruneDetailsMap } from "./streamPatch";
import {
  classifyMobileRunState,
  isRunActiveOnStage,
  type EventRecord,
  type IssueSummary,
  type PairedHost,
  type ProviderStatus,
  type QrPairPayload,
  type RaceEntryResult,
  type RunDetailResponse,
  type RunRecord,
  type StepRecord,
  type SyncStatePayload,
  type TerminalInfo,
  type WorkflowFileInfo,
  type WorkspacePaneItem,
  type WorkspacePaneKind,
} from "./types";

const MOBILE_EDGE_SPAWN = [
  { id: "chat", label: "+ New Chat", badge: "chat" },
  { id: "side", label: "✦ Side Chat", badge: "side" },
  { id: "term", label: ">_ Terminal", badge: "term" },
  { id: "files", label: "Files", badge: "files" },
  { id: "diff", label: "Diff", badge: "diff" },
] as const;

function toolIdToPaneKind(tool: ToolId): WorkspacePaneKind {
  return tool === "terminal" ? "term" : tool;
}

function paneKindToToolId(kind: WorkspacePaneKind): ToolId {
  return kind === "term" ? "terminal" : kind;
}

function defaultPaneTitle(kind: WorkspacePaneKind, ws: string): string {
  const label = ws === "home" ? "Home" : ws;
  switch (kind) {
    case "term":
      return `shell · ${label}`;
    case "files":
      return `Files · ${label}`;
    case "diff":
      return `Diff · ${label}`;
    case "preview":
      return "Dev Preview";
    case "screen":
      return "Desktop Screen";
    case "devices":
      return "Devices";
  }
}

const DECK_ROW_H = 54;
const DECK_ROW_GAP = 6;
const DECK_ROW_PITCH = DECK_ROW_H + DECK_ROW_GAP;
const EMPTY_RUNS: RunRecord[] = [];

const RightEdgeGestureStrip = memo(function RightEdgeGestureStrip({
  panHandlers,
  initialKeyboardOpen,
}: {
  panHandlers: ReturnType<typeof PanResponder.create>["panHandlers"];
  initialKeyboardOpen: boolean;
}) {
  const [kbOpen, setKbOpen] = useState(initialKeyboardOpen);
  useEffect(() => {
    const onShow = () => setKbOpen(true);
    const onHide = () => setKbOpen(false);
    const subs = [
      Keyboard.addListener("keyboardDidShow", onShow),
      Keyboard.addListener("keyboardDidHide", onHide),
      ...(Platform.OS === "ios"
        ? [
            Keyboard.addListener("keyboardWillShow", onShow),
            Keyboard.addListener("keyboardWillHide", onHide),
          ]
        : []),
    ];
    return () => {
      for (const s of subs) s.remove();
    };
  }, []);
  if (kbOpen) return null;
  return <View style={styles.rightEdgeZone} {...panHandlers} />;
});

function DuetMobileInner() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const insetsRef = useRef(insets);
  insetsRef.current = insets;
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const drawerWidth = Math.min(320, Math.round(winWidth * 0.84));
  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;
  const winHeightRef = useRef(winHeight);
  winHeightRef.current = winHeight;
  const [booting, setBooting] = useState(true);
  const [hosts, setHosts] = useState<PairedHost[]>([]);
  const hostsRef = useRef<PairedHost[]>(hosts);
  hostsRef.current = hosts;
  const [activeHostId, setActiveHostId] = useState<string | null>(null);
  const activeHostIdRef = useRef<string | null>(activeHostId);
  activeHostIdRef.current = activeHostId;
  const [connected, setConnected] = useState(true);
  const [offlineBannerVisible, setOfflineBannerVisible] = useState(false);
  const [authFailed, setAuthFailed] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [pendingDeepLink, setPendingDeepLink] = useState<QrPairPayload | null>(null);
  const [isAppActive, setIsAppActive] = useState<boolean>(
    () => (AppState.currentState || "active") === "active",
  );
  const [nowTick, setNowTick] = useState(() => Date.now());
  const showBriefHudRef = useRef<(msg: string, ms?: number) => void>(() => {});

  const persistHosts = useCallback((nextHosts: PairedHost[], nextActiveId: string | null) => {
    void savePairedHosts(nextHosts, nextActiveId).catch((err) => {
      showBriefHudRef.current(
        err instanceof Error ? `Could not save host: ${err.message}` : "Could not save host settings",
        2400,
      );
    });
  }, []);

  // Unified Workspace Panes: terminals, files, diffs, previews live directly on each workspace's horizontal strip
  const [activeTool, setActiveTool] = useState<ToolId | null>(null);
  const activeToolRef = useRef<ToolId | null>(activeTool);
  activeToolRef.current = activeTool;
  const [workspacePanesByWs, setWorkspacePanesByWs] = useState<Record<string, WorkspacePaneItem[]>>({});
  const workspacePanesByWsRef = useRef(workspacePanesByWs);
  workspacePanesByWsRef.current = workspacePanesByWs;
  const [activePaneId, setActivePaneId] = useState<string | null>(null);
  const activePaneIdRef = useRef<string | null>(activePaneId);
  activePaneIdRef.current = activePaneId;

  // Right-edge pull-to-spawn gesture state
  const [edgeSpawnOpen, setEdgeSpawnOpen] = useState(false);
  const [edgeSpawnIdx, setEdgeSpawnIdx] = useState(0);
  const edgeSpawnOpenRef = useRef(false);
  const edgeSpawnIdxRef = useRef(0);
  const rightEdgeSpawnCallbackRef = useRef<(kind: (typeof MOBILE_EDGE_SPAWN)[number]["id"]) => void>(() => {});
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [overviewMounted, setOverviewMounted] = useState(false);
  const [overviewPeeking, setOverviewPeeking] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsSheetMode, setToolsSheetMode] = useState<"new" | "drawer">("new");
  const [controlsOpen, setControlsOpen] = useState(false);
  const [controlsTab, setControlsTab] = useState<ControlsTab>("controls");
  const controlsDismissRef = useRef<(() => void) | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [tabSwitcherOpen, setTabSwitcherOpen] = useState(false);
  const tabSwitcherOpenRef = useRef(false);
  tabSwitcherOpenRef.current = tabSwitcherOpen;
  const [draftAppendText, setDraftAppendText] = useState("");
  const openControlsOn = useCallback((tab: ControlsTab) => {
    Keyboard.dismiss();
    setControlsTab(tab);
    setControlsOpen(true);
  }, []);
  const drawerAnim = useRef(new Animated.Value(0)).current;
  const stageSlideX = useRef(new Animated.Value(0)).current;
  const stageSlideY = useRef(new Animated.Value(0)).current;
  const stageHoldScale = useRef(new Animated.Value(1)).current;
  // Unified 0..1 continuous cross-zoom progress (0 = Thread Stage, 1 = Workspace Overview)
  const overviewProgress = useRef(new Animated.Value(0)).current;
  const wsDeckAnim = useRef(new Animated.Value(0)).current;
  const deckIndicatorY = useRef(new Animated.Value(0)).current;
  const wsDeckScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [wsDeckOpen, setWsDeckOpen] = useState(false);
  const wsDeckOpenRef = useRef(false);
  wsDeckOpenRef.current = wsDeckOpen;
  const [wsDeckHover, setWsDeckHover] = useState<string | null>(null);
  const [wsDeckPinned, setWsDeckPinned] = useState(false);
  const keyboardOpenRef = useRef(false);
  const overviewOpenRef = useRef(false);
  overviewOpenRef.current = overviewOpen;

  const stageZoomScale = useMemo(
    () =>
      overviewProgress.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 0.78],
        extrapolate: "clamp",
      }),
    [overviewProgress],
  );
  const stageZoomOpacity = useMemo(
    () =>
      overviewProgress.interpolate({
        inputRange: [0, 0.85, 1],
        outputRange: [1, 0.14, 0],
        extrapolate: "clamp",
      }),
    [overviewProgress],
  );
  const overviewLayerScale = useMemo(
    () =>
      overviewProgress.interpolate({
        inputRange: [0, 1],
        outputRange: [1.14, 1],
        extrapolate: "clamp",
      }),
    [overviewProgress],
  );
  const overviewLayerOpacity = useMemo(
    () =>
      overviewProgress.interpolate({
        inputRange: [0, 0.05, 0.85, 1],
        outputRange: [0, 0.06, 0.94, 1],
        extrapolate: "clamp",
      }),
    [overviewProgress],
  );

  // Pre-warm OverviewScreen shortly after connecting so first pinch-in has zero mount hitch
  useEffect(() => {
    if (!activeHostId || overviewMounted) return;
    const t = setTimeout(() => setOverviewMounted(true), 380);
    return () => clearTimeout(t);
  }, [activeHostId, overviewMounted]);

  useEffect(() => {
    if (activeTool) Keyboard.dismiss();
  }, [activeTool]);

  useEffect(() => {
    const onShow = () => {
      keyboardOpenRef.current = true;
      clearSingleHoldTimer();
      clearMultiHoldTimer();
    };
    const onHide = () => {
      keyboardOpenRef.current = false;
    };
    const subs = [
      Keyboard.addListener("keyboardDidShow", onShow),
      Keyboard.addListener("keyboardDidHide", onHide),
      ...(Platform.OS === "ios"
        ? [
            Keyboard.addListener("keyboardWillShow", onShow),
            Keyboard.addListener("keyboardWillHide", onHide),
          ]
        : []),
    ];
    return () => {
      for (const s of subs) s.remove();
    };
  }, []);

  const openOverviewAnimated = useCallback(
    (velocity = 0) => {
      Keyboard.dismiss();
      setOverviewMounted(true);
      setOverviewPeeking(false);
      setOverviewOpen(true);
      overviewProgress.stopAnimation();
      Animated.spring(overviewProgress, {
        toValue: 1,
        velocity: Math.max(0, Math.min(6, velocity)),
        useNativeDriver: true,
        damping: 28,
        stiffness: 270,
        mass: 0.72,
      }).start();
    },
    [overviewProgress],
  );

  const closeOverviewAnimated = useCallback(
    (velocity = 0) => {
      setOverviewOpen(false);
      setOverviewPeeking(false);
      overviewProgress.stopAnimation();
      Animated.spring(overviewProgress, {
        toValue: 0,
        velocity: Math.min(0, Math.max(-6, velocity)),
        useNativeDriver: true,
        damping: 28,
        stiffness: 290,
        mass: 0.68,
      }).start();
    },
    [overviewProgress],
  );

  const handleOverviewPinchOutProgress = useCallback(
    (progress: number) => {
      overviewProgress.stopAnimation();
      overviewProgress.setValue(Math.max(0, Math.min(1, progress)));
    },
    [overviewProgress],
  );

  const handleOverviewPinchOutEnd = useCallback(
    (commit: boolean, velocity: number) => {
      if (commit) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        closeOverviewAnimated(velocity);
      } else {
        overviewProgress.stopAnimation();
        Animated.spring(overviewProgress, {
          toValue: 1,
          velocity: Math.max(0, Math.min(4, velocity)),
          useNativeDriver: true,
          damping: 26,
          stiffness: 300,
          mass: 0.7,
        }).start();
      }
    },
    [closeOverviewAnimated, overviewProgress],
  );

  const triggerStageSlide = useCallback(
    (axis: "x" | "y", fromPx: number) => {
      const val = axis === "x" ? stageSlideX : stageSlideY;
      const other = axis === "x" ? stageSlideY : stageSlideX;
      other.setValue(0);
      val.setValue(fromPx);
      Animated.spring(val, {
        toValue: 0,
        useNativeDriver: true,
        damping: 24,
        stiffness: 300,
        mass: 0.7,
      }).start();
    },
    [stageSlideX, stageSlideY],
  );

  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [queuedMsgsByRun, setQueuedMsgsByRun] = useState<Record<string, QueuedFollowUpItem[]>>({});
  const queuedMsgsByRunRef = useRef<Record<string, QueuedFollowUpItem[]>>({});
  queuedMsgsByRunRef.current = queuedMsgsByRun;
  const serverQueuedSyncedRef = useRef(false);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowFileInfo[]>([]);
  const [defaultProvider, setDefaultProvider] = useState("claude");
  const [raceGroups, setRaceGroups] = useState<Record<string, string[]>>({});
  const [raceScorecards, setRaceScorecards] = useState<Record<string, RaceEntryResult[]>>({});
  const [raceVerifying, setRaceVerifying] = useState(false);
  const [raceAdoptingId, setRaceAdoptingId] = useState("");
  const [wsHud, setWsHud] = useState<string>("");
  const [wsHudAction, setWsHudAction] = useState<{ label: string; onPress: () => void } | null>(null);
  const wsHudLabelRef = useRef<string>("");
  if (wsHud) wsHudLabelRef.current = wsHud;
  const wsHudAnim = useRef(new Animated.Value(0)).current;
  const wsHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => {
    Animated.spring(wsHudAnim, {
      toValue: wsHud ? 1 : 0,
      useNativeDriver: true,
      damping: 22,
      stiffness: 360,
      mass: 0.55,
    }).start();
  }, [wsHud, wsHudAnim]);
  const workspacesRef = useRef<string[]>(["home"]);
  const [workspaces, setWorkspaces] = useState<string[]>(["home"]);
  workspacesRef.current = workspaces;
  const [workspaceDirs, setWorkspaceDirs] = useState<Record<string, string>>({});
  const workspaceDirsRef = useRef<Record<string, string>>({});
  workspaceDirsRef.current = workspaceDirs;
  const [wsManagerOpen, setWsManagerOpen] = useState(false);
  const [wsManagerTab, setWsManagerTab] = useState<WorkspaceManagerTab>("manage");
  const [wsManagerFocusWs, setWsManagerFocusWs] = useState("");
  const wsManagerSelectRef = useRef<((ws: string) => void) | null>(null);
  const [selectedWsFilter, setSelectedWsFilter] = useState<string | null>(null);
  const selectedWsFilterRef = useRef<string | null>(null);
  selectedWsFilterRef.current = selectedWsFilter;
  const [draftWorkspace, setDraftWorkspace] = useState("home");
  const draftWorkspaceRef = useRef(draftWorkspace);
  draftWorkspaceRef.current = draftWorkspace;
  const threadQuickActionsRef = useRef<{
    toggleTerm: () => void;
    openInfo: () => void;
  } | null>(null);
  const [overviewCompactMode, setOverviewCompactMode] = useState(true);
  const [showTopTabStrip, setShowTopTabStrip] = useState(false);
  const [stageHoldEnabled, setStageHoldEnabled] = useState(false);
  const stageHoldEnabledRef = useRef(false);
  stageHoldEnabledRef.current = stageHoldEnabled;
  const backHandlerStackRef = useRef(createBackHandlerStack());
  const filesScreenRef = useRef<FilesScreenHandle | null>(null);
  const [boardDockHidden, setBoardDockHidden] = useState(false);
  const [homeViewMode, setHomeViewMode] = useState<HomeViewMode>("strip");
  const homeViewModeRef = useRef<HomeViewMode>("strip");
  homeViewModeRef.current = homeViewMode;
  const [homeBoardOpen, setHomeBoardOpen] = useState(false);
  const homeBoardOpenRef = useRef(false);
  homeBoardOpenRef.current = homeBoardOpen;
  const homeBoardBootedHostRef = useRef<string | null>(null);
  const homeBoardColRef = useRef<KanbanColumnId | null>(null);
  const readCursorsRef = useRef<Record<string, number>>({});
  const syncStateSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connHealthRef = useRef<ConnectionHealthMachine>(
    new ConnectionHealthMachine({ reconnectedToastCooldownMs: 15_000 }),
  );
  const offlineGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openRunByIdRef = useRef<(runId: string) => void>(() => {});
  const [recentRunIds, setRecentRunIds] = useState<string[]>([]);
  const [draftSideContext, setDraftSideContext] = useState<{ parentTitle: string; context: string } | null>(null);
  const [unreadRunIds, setUnreadRunIds] = useState<Record<string, boolean>>({});
  const [triageRun, setTriageRun] = useState<RunRecord | null>(null);
  const [guestShareRun, setGuestShareRun] = useState<{ id: string; title: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [issues, setIssues] = useState<IssueSummary[]>([]);
  const [draftParentRun, setDraftParentRun] = useState<RunRecord | null>(null);

  // Active thread & files jump state
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [detailsMap, setDetailsMap] = useState<Record<string, RunDetailResponse>>({});
  const runsRef = useRef<RunRecord[]>([]);
  runsRef.current = runs;
  const detailsMapRef = useRef<Record<string, RunDetailResponse>>({});
  detailsMapRef.current = detailsMap;
  const defaultProviderRef = useRef<string>("claude");
  defaultProviderRef.current = defaultProvider;
  const [fileJump, setFileJump] = useState<{ dir?: string; path: string; line: number } | null>(null);
  const openRunIdRef = useRef<string | null>(null);
  const lastFailoverRef = useRef(0);

  useEffect(() => {
    openRunIdRef.current = openRunId;
    if (openRunId && !openRunId.startsWith("opt-run-")) {
      setRecentRunIds((prev) => [openRunId, ...prev.filter((id) => id !== openRunId)].slice(0, 12));
    }
  }, [openRunId]);

  const activeHost = useMemo(
    () => hosts.find((h) => h.id === activeHostId) ?? hosts[0] ?? null,
    [hosts, activeHostId],
  );

  const openDrawer = useCallback(() => {
    Keyboard.dismiss();
    setDrawerOpen(true);
    Animated.spring(drawerAnim, {
      toValue: 1,
      useNativeDriver: true,
      damping: 26,
      stiffness: 290,
      mass: 0.75,
    }).start();
  }, [drawerAnim]);

  const closeDrawer = useCallback(() => {
    Animated.timing(drawerAnim, {
      toValue: 0,
      duration: 165,
      useNativeDriver: true,
    }).start(() => setDrawerOpen(false));
  }, [drawerAnim]);

  const startDrawerDrag = useCallback(() => {
    Keyboard.dismiss();
    setDrawerOpen(true);
  }, []);

  const updateDrawerDrag = useCallback(
    (progress: number) => {
      const clamped = Math.max(0, Math.min(1, progress));
      drawerAnim.setValue(clamped);
    },
    [drawerAnim],
  );

  const finishDrawerDrag = useCallback(
    (shouldOpen: boolean) => {
      if (shouldOpen) {
        openDrawer();
      } else {
        closeDrawer();
      }
    },
    [openDrawer, closeDrawer],
  );

  const updateStageDragX = useCallback(
    (dx: number) => {
      stageSlideY.setValue(0);
      stageSlideX.setValue(dx);
    },
    [stageSlideX, stageSlideY],
  );

  const snapStageBackX = useCallback(() => {
    Animated.spring(stageSlideX, {
      toValue: 0,
      useNativeDriver: true,
      damping: 26,
      stiffness: 340,
      mass: 0.65,
    }).start();
  }, [stageSlideX]);

  // Right-edge pull-to-spawn gesture: pull left past detent -> quick release = New Chat; slide up/down = Side Chat / Term / Files / Diff
  const rightEdgeSpawnPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        !keyboardOpenRef.current &&
        gs.dx < -14 &&
        Math.abs(gs.dx) > Math.abs(gs.dy) * 1.1,
      onPanResponderMove: (_evt, gs) => {
        if (!edgeSpawnOpenRef.current) {
          if (gs.dx < -34) {
            edgeSpawnOpenRef.current = true;
            edgeSpawnIdxRef.current = 0;
            setEdgeSpawnOpen(true);
            setEdgeSpawnIdx(0);
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          }
          return;
        }
        const nextIdx = Math.max(
          0,
          Math.min(MOBILE_EDGE_SPAWN.length - 1, Math.round(gs.dy / 42)),
        );
        if (nextIdx !== edgeSpawnIdxRef.current) {
          edgeSpawnIdxRef.current = nextIdx;
          setEdgeSpawnIdx(nextIdx);
          void Haptics.selectionAsync();
        }
      },
      onPanResponderRelease: () => {
        const wasOpen = edgeSpawnOpenRef.current;
        const chosen = MOBILE_EDGE_SPAWN[edgeSpawnIdxRef.current]?.id ?? "chat";
        edgeSpawnOpenRef.current = false;
        edgeSpawnIdxRef.current = 0;
        setEdgeSpawnOpen(false);
        setEdgeSpawnIdx(0);
        if (wasOpen) {
          rightEdgeSpawnCallbackRef.current(chosen);
        }
      },
      onPanResponderTerminate: () => {
        edgeSpawnOpenRef.current = false;
        edgeSpawnIdxRef.current = 0;
        setEdgeSpawnOpen(false);
        setEdgeSpawnIdx(0);
      },
    }),
  ).current;

  // Swipe right from left edge inside a workspace pane to smoothly open Navigator drawer (1:1 parity with ThreadScreen)
  const startDrawerDragRef = useRef(startDrawerDrag);
  startDrawerDragRef.current = startDrawerDrag;
  const updateDrawerDragRef = useRef(updateDrawerDrag);
  updateDrawerDragRef.current = updateDrawerDrag;
  const finishDrawerDragRef = useRef(finishDrawerDrag);
  finishDrawerDragRef.current = finishDrawerDrag;

  // Tight Stage Gestures (1-Finger Hold Workspace Switcher + Continuous 60fps Pinch-to-Overview):
  // 1) 1-Finger Hold (~270ms, anywhere on stage outside header/composer) -> pops open Floating Workspace Deck
  //    with subtle Haptic Touch press-in scale and spring-gliding highlight bar; slide that same finger up/down
  //    to scrub workspaces with haptic ticks, release to switch (or lift to pin for 1-tap).
  // 2) 2-Finger Pinch-in (zoom out) -> real-time continuous 1:1 cross-zoom morph into pre-warmed Workspace Overview
  //    with velocity-carrying spring settle and zero per-frame re-renders.
  const multiModeRef = useRef<"none" | "pending" | "pinch" | "ws_scrub">("none");
  const multiStartDistRef = useRef<number | null>(null);
  const multiStartMidYRef = useRef<number | null>(null);
  const multiLastMidYRef = useRef<number>(0);
  const multiScrubAnchorYRef = useRef<number>(0);
  const multiLastDistDeltaRef = useRef(0);
  const multiLastProgressRef = useRef(0);
  const multiLastPinchTimeRef = useRef(0);
  const multiPinchVelRef = useRef(0);
  const multiDetentRef = useRef(false);
  const multiStartWsIdxRef = useRef(0);
  const multiHoverWsRef = useRef<string | null>(null);
  const multiMovedDuringScrubRef = useRef(false);
  const multiOpenedByHoldRef = useRef(false);
  const multiHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleHoldStartRef = useRef<{ x: number; y: number } | null>(null);
  const singlePanCapturedRef = useRef(false);
  const suppressSingleHoldUntilRef = useRef(0);
  const selectWorkspaceDirectRef = useRef<(targetWs: string, dirHint?: -1 | 1) => void>(() => {});
  const openOverviewRef = useRef<(velocity?: number) => void>(() => {});
  openOverviewRef.current = openOverviewAnimated;
  const activeStripWsRef = useRef("home");
  const drawerOpenRef = useRef(false);
  drawerOpenRef.current = drawerOpen;
  const wsDeckPinnedRef = useRef(false);
  wsDeckPinnedRef.current = wsDeckPinned;

  const clearMultiHoldTimer = () => {
    if (multiHoldTimerRef.current) {
      clearTimeout(multiHoldTimerRef.current);
      multiHoldTimerRef.current = null;
    }
  };

  const clearSingleHoldTimer = useCallback(() => {
    if (singleHoldTimerRef.current) {
      clearTimeout(singleHoldTimerRef.current);
      singleHoldTimerRef.current = null;
    }
    singleHoldStartRef.current = null;
  }, []);

  const suppressStageSingleHold = useCallback(() => {
    suppressSingleHoldUntilRef.current = Date.now() + 140;
    clearSingleHoldTimer();
  }, [clearSingleHoldTimer]);

  useEffect(() => {
    return () => {
      clearMultiHoldTimer();
      clearSingleHoldTimer();
      if (wsHudTimerRef.current) {
        clearTimeout(wsHudTimerRef.current);
        wsHudTimerRef.current = null;
      }
      if (syncStateSaveTimerRef.current) {
        clearTimeout(syncStateSaveTimerRef.current);
        syncStateSaveTimerRef.current = null;
      }
    };
  }, []);

  const closeWsDeck = useCallback(() => {
    setWsDeckPinned(false);
    wsDeckPinnedRef.current = false;
    setWsDeckHover(null);
    multiHoverWsRef.current = null;
    Animated.parallel([
      Animated.timing(wsDeckAnim, {
        toValue: 0,
        duration: 130,
        useNativeDriver: true,
      }),
      Animated.spring(stageHoldScale, {
        toValue: 1,
        useNativeDriver: true,
        damping: 26,
        stiffness: 340,
        mass: 0.65,
      }),
    ]).start(() => {
      setWsDeckOpen(false);
    });
  }, [wsDeckAnim, stageHoldScale]);

  const moveDeckIndicator = (idx: number, animated: boolean) => {
    const targetY = Math.max(0, idx) * DECK_ROW_PITCH;
    if (animated) {
      Animated.spring(deckIndicatorY, {
        toValue: targetY,
        useNativeDriver: true,
        damping: 24,
        stiffness: 430,
        mass: 0.48,
      }).start();
    } else {
      deckIndicatorY.setValue(targetY);
    }
    if (workspacesRef.current.length > 5) {
      wsDeckScrollRef.current?.scrollTo({
        y: Math.max(0, targetY - DECK_ROW_PITCH * 1.5),
        animated,
      });
    }
  };

  const enterWsScrub = (anchorY: number, fromHold: boolean) => {
    if (workspacesRef.current.length < 2 || keyboardOpenRef.current) return;
    Keyboard.dismiss();
    clearMultiHoldTimer();
    clearSingleHoldTimer();
    multiModeRef.current = "ws_scrub";
    multiScrubAnchorYRef.current = anchorY;
    multiOpenedByHoldRef.current = fromHold;
    multiMovedDuringScrubRef.current = false;
    const curWs = activeStripWsRef.current || "home";
    const curIdx = Math.max(0, workspacesRef.current.indexOf(curWs));
    multiStartWsIdxRef.current = curIdx;
    multiHoverWsRef.current = curWs;
    setWsDeckHover(curWs);
    setWsDeckPinned(false);
    setWsDeckOpen(true);
    moveDeckIndicator(curIdx, false);
    wsDeckAnim.setValue(0);
    Animated.parallel([
      Animated.spring(wsDeckAnim, {
        toValue: 1,
        useNativeDriver: true,
        damping: 22,
        stiffness: 380,
        mass: 0.6,
      }),
      Animated.spring(stageHoldScale, {
        toValue: 0.955,
        useNativeDriver: true,
        damping: 24,
        stiffness: 320,
        mass: 0.65,
      }),
    ]).start();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  };

  const beginTwoFinger = (touches: ReadonlyArray<{ pageX: number; pageY: number }>) => {
    clearSingleHoldTimer();
    setOverviewMounted(true);
    const t0 = touches[0];
    const t1 = touches[1];
    const dist = Math.hypot(t0.pageX - t1.pageX, t0.pageY - t1.pageY);
    const midY = (t0.pageY + t1.pageY) / 2;
    multiModeRef.current = "pending";
    multiStartDistRef.current = dist;
    multiStartMidYRef.current = midY;
    multiLastMidYRef.current = midY;
    multiLastDistDeltaRef.current = 0;
    multiLastProgressRef.current = 0;
    multiLastPinchTimeRef.current = Date.now();
    multiPinchVelRef.current = 0;
    multiDetentRef.current = false;
    multiMovedDuringScrubRef.current = false;
    multiOpenedByHoldRef.current = false;
    clearMultiHoldTimer();
    if (workspacesRef.current.length >= 2) {
      multiHoldTimerRef.current = setTimeout(() => {
        if (multiModeRef.current === "pending" && !keyboardOpenRef.current) {
          enterWsScrub(multiLastMidYRef.current, true);
        }
      }, 175);
    }
  };

  const resetMultiTouch = (animateBack: boolean, keepDeckOpen = false) => {
    clearMultiHoldTimer();
    clearSingleHoldTimer();
    singlePanCapturedRef.current = false;
    const prevMode = multiModeRef.current;
    multiModeRef.current = "none";
    multiStartDistRef.current = null;
    multiStartMidYRef.current = null;
    multiLastDistDeltaRef.current = 0;
    multiLastProgressRef.current = 0;
    multiPinchVelRef.current = 0;
    multiDetentRef.current = false;
    if (!keepDeckOpen) {
      closeWsDeck();
    }
    if (prevMode === "pinch") {
      setOverviewPeeking(false);
    }
    if (animateBack) {
      const anims: Animated.CompositeAnimation[] = [
        Animated.spring(stageSlideY, {
          toValue: 0,
          useNativeDriver: true,
          damping: 26,
          stiffness: 360,
        }),
      ];
      if (prevMode === "pinch") {
        overviewProgress.stopAnimation();
        anims.push(
          Animated.spring(overviewProgress, {
            toValue: 0,
            useNativeDriver: true,
            damping: 26,
            stiffness: 340,
            mass: 0.7,
          }),
        );
      }
      if (!keepDeckOpen) {
        anims.push(
          Animated.spring(stageHoldScale, {
            toValue: 1,
            useNativeDriver: true,
            damping: 26,
            stiffness: 340,
          }),
        );
      }
      Animated.parallel(anims).start();
    } else {
      stageSlideY.setValue(0);
      if (!keepDeckOpen) {
        stageHoldScale.setValue(1);
      }
    }
  };

  const handleStageTouchStart = (evt: { nativeEvent: { touches: ReadonlyArray<{ pageX: number; pageY: number }> } }) => {
    if (!stageHoldEnabledRef.current) return;
    if (
      drawerOpenRef.current ||
      overviewOpenRef.current ||
      tabSwitcherOpenRef.current ||
      wsDeckPinnedRef.current ||
      keyboardOpenRef.current ||
      Date.now() < suppressSingleHoldUntilRef.current
    ) {
      return;
    }
    const touches = evt.nativeEvent.touches;
    if (!touches || touches.length !== 1) {
      clearSingleHoldTimer();
      return;
    }
    if (workspacesRef.current.length < 2 || multiModeRef.current !== "none") return;
    const t = touches[0];
    const winH = winHeightRef.current;
    const topSafeLimit = insetsRef.current.top + 56;
    const bottomSafeLimit = homeBoardOpenRef.current
      ? Math.max(84, insetsRef.current.bottom + 72)
      : 168;
    // Keep Dynamic Island / top header buttons and bottom composer + thumb dock free
    if (t.pageY < topSafeLimit || t.pageY > winH - bottomSafeLimit) return;
    clearSingleHoldTimer();
    singlePanCapturedRef.current = false;
    singleHoldStartRef.current = { x: t.pageX, y: t.pageY };
    const anchorY = t.pageY;
    singleHoldTimerRef.current = setTimeout(() => {
      if (
        singleHoldStartRef.current &&
        multiModeRef.current === "none" &&
        !drawerOpenRef.current &&
        !overviewOpenRef.current &&
        !tabSwitcherOpenRef.current &&
        !keyboardOpenRef.current
      ) {
        enterWsScrub(anchorY, true);
      }
    }, 550);
  };

  const handleStageTouchMove = (evt: { nativeEvent: { touches: ReadonlyArray<{ pageX: number; pageY: number }> } }) => {
    const start = singleHoldStartRef.current;
    if (!start) return;
    const touches = evt.nativeEvent.touches;
    if (!touches || touches.length !== 1) {
      clearSingleHoldTimer();
      return;
    }
    if (Math.hypot(touches[0].pageX - start.x, touches[0].pageY - start.y) > 12) {
      clearSingleHoldTimer();
    }
  };

  const handleStageTouchEnd = () => {
    clearSingleHoldTimer();
    // If 1-finger hold opened the deck and user lifted without dragging (so PanResponder never captured),
    // pin the deck open so they can tap any workspace 1-handed.
    if (multiModeRef.current === "ws_scrub" && !singlePanCapturedRef.current) {
      wsDeckPinnedRef.current = true;
      setWsDeckPinned(true);
      resetMultiTouch(true, true);
    }
  };

  const multiTouchPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponderCapture: (evt) => {
        if (
          drawerOpenRef.current ||
          overviewOpenRef.current ||
          tabSwitcherOpenRef.current ||
          wsDeckPinnedRef.current ||
          keyboardOpenRef.current
        ) {
          return false;
        }
        const touches = evt.nativeEvent.touches;
        if (touches && touches.length === 2) {
          beginTwoFinger(touches);
          return true;
        }
        return false;
      },
      onMoveShouldSetPanResponderCapture: (evt) => {
        if (
          drawerOpenRef.current ||
          overviewOpenRef.current ||
          tabSwitcherOpenRef.current ||
          wsDeckPinnedRef.current ||
          keyboardOpenRef.current
        ) {
          return false;
        }
        if (multiModeRef.current === "ws_scrub") {
          singlePanCapturedRef.current = true;
          return true;
        }
        const touches = evt.nativeEvent.touches;
        if (touches && touches.length === 2) {
          if (multiModeRef.current === "none") {
            beginTwoFinger(touches);
          }
          return true;
        }
        return false;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (evt) => {
        const touches = evt.nativeEvent.touches;
        if (!touches || touches.length === 0) return;

        // 1-finger or 2-finger Workspace Switcher scrubbing
        if (multiModeRef.current === "ws_scrub") {
          const midY =
            touches.length >= 2
              ? (touches[0].pageY + touches[1].pageY) / 2
              : touches[0].pageY;
          const scrubDy = midY - multiScrubAnchorYRef.current;
          const visualDy = Math.max(-24, Math.min(24, scrubDy * 0.16));
          stageSlideY.setValue(visualDy);
          const list = workspacesRef.current;
          if (list.length >= 2) {
            const rawSteps =
              Math.abs(scrubDy) < 12
                ? 0
                : Math.sign(scrubDy) * Math.floor((Math.abs(scrubDy) - 12) / 30 + 1);
            const nextIdx = Math.max(
              0,
              Math.min(list.length - 1, multiStartWsIdxRef.current + rawSteps),
            );
            const nextWs = list[nextIdx] || list[0];
            if (nextWs !== multiHoverWsRef.current) {
              multiHoverWsRef.current = nextWs;
              multiMovedDuringScrubRef.current = true;
              setWsDeckHover(nextWs);
              moveDeckIndicator(nextIdx, true);
              void Haptics.selectionAsync();
            }
          }
          return;
        }

        // Pinch / pending 2-finger detection: freeze last value if 1 finger lifts first
        if (touches.length < 2) return;
        const t0 = touches[0];
        const t1 = touches[1];
        const dist = Math.hypot(t0.pageX - t1.pageX, t0.pageY - t1.pageY);
        const midY = (t0.pageY + t1.pageY) / 2;
        multiLastMidYRef.current = midY;
        if (multiStartDistRef.current === null || multiStartMidYRef.current === null) {
          beginTwoFinger(touches);
          return;
        }
        const dd = dist - multiStartDistRef.current;
        const midDy = midY - multiStartMidYRef.current;

        if (multiModeRef.current === "pending") {
          if (dd <= -9 && Math.abs(dd) > Math.abs(midDy) * 0.7) {
            clearMultiHoldTimer();
            Keyboard.dismiss();
            multiModeRef.current = "pinch";
            multiLastPinchTimeRef.current = Date.now();
            multiLastProgressRef.current = 0;
            multiPinchVelRef.current = 0;
            overviewProgress.stopAnimation();
            setOverviewPeeking(true);
          } else if (
            workspacesRef.current.length >= 2 &&
            Math.abs(midDy) >= 16 &&
            Math.abs(dd) < Math.abs(midDy) * 0.68
          ) {
            enterWsScrub(multiStartMidYRef.current, false);
            return;
          }
        }

        if (multiModeRef.current === "pinch") {
          // Real-time continuous 0 -> 0.72 cross-zoom morph driven 100% on GPU native driver (zero React re-renders)
          const raw = Math.max(0, Math.min(1, -dd / 160));
          const progress = 0.74 * (1 - Math.pow(1 - raw, 1.32));
          const now = Date.now();
          const dt = Math.max(8, now - multiLastPinchTimeRef.current) / 1000;
          const instVel = (progress - multiLastProgressRef.current) / dt;
          multiPinchVelRef.current = multiPinchVelRef.current * 0.45 + instVel * 0.55;
          multiLastPinchTimeRef.current = now;
          multiLastDistDeltaRef.current = dd;
          multiLastProgressRef.current = progress;
          overviewProgress.setValue(progress);
          const ready = dd <= -26 || progress >= 0.2;
          if (ready && !multiDetentRef.current) {
            multiDetentRef.current = true;
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          } else if (!ready) {
            multiDetentRef.current = false;
          }
        }
      },
      onPanResponderRelease: () => {
        const mode = multiModeRef.current;
        const dd = multiLastDistDeltaRef.current;
        const p = multiLastProgressRef.current;
        const vel = multiPinchVelRef.current;
        const targetWs = multiHoverWsRef.current;
        const fromHold = multiOpenedByHoldRef.current;
        const movedScrub = multiMovedDuringScrubRef.current;

        if (mode === "pinch" && (dd <= -24 || p >= 0.18 || (dd <= -10 && vel > 0.55))) {
          clearMultiHoldTimer();
          clearSingleHoldTimer();
          multiModeRef.current = "none";
          multiStartDistRef.current = null;
          multiStartMidYRef.current = null;
          multiLastDistDeltaRef.current = 0;
          multiLastProgressRef.current = 0;
          multiPinchVelRef.current = 0;
          multiDetentRef.current = false;
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          openOverviewRef.current(vel);
          return;
        }

        if (mode === "ws_scrub") {
          if (targetWs && targetWs !== activeStripWsRef.current) {
            const curIdx = workspacesRef.current.indexOf(activeStripWsRef.current);
            const nextIdx = workspacesRef.current.indexOf(targetWs);
            const dirHint: -1 | 1 = nextIdx >= curIdx ? 1 : -1;
            resetMultiTouch(false, false);
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            selectWorkspaceDirectRef.current(targetWs, dirHint);
            return;
          }
          if (fromHold && !movedScrub) {
            wsDeckPinnedRef.current = true;
            setWsDeckPinned(true);
            resetMultiTouch(true, true);
            return;
          }
          resetMultiTouch(true, false);
          return;
        }

        resetMultiTouch(true, false);
      },
      onPanResponderTerminate: () => {
        resetMultiTouch(true, false);
      },
    }),
  ).current;

  useEffect(() => {
    void (async () => {
      const saved = await loadPairedHosts();
      hostsRef.current = saved.hosts;
      activeHostIdRef.current = saved.activeId;
      setHosts(saved.hosts);
      setActiveHostId(saved.activeId);
      setBooting(false);
    })();
  }, []);

  // Handle duet://pair?... deep links via explicit confirmation modal (never auto-pairing silently)
  useEffect(() => {
    const handleIncomingUrl = (rawUrl: string | null | undefined) => {
      if (!rawUrl || !rawUrl.startsWith("duet://pair")) return;
      const parsed = parseQrOrDeepLink(rawUrl);
      if (!parsed) return;
      setPendingDeepLink(parsed);
      setConnectOpen(true);
    };
    void Linking.getInitialURL().then(handleIncomingUrl).catch(() => {});
    const sub = Linking.addEventListener("url", ({ url }) => handleIncomingUrl(url));
    return () => sub.remove();
  }, []);

  // Automatically wake snoozed threads once their snoozed_until timestamp passes
  useEffect(() => {
    const now = Date.now();
    let soonest = Infinity;
    for (const r of runs) {
      if (r.snoozed_until && r.snoozed_until > now && r.snoozed_until < soonest) {
        soonest = r.snoozed_until;
      }
    }
    if (!Number.isFinite(soonest)) return;
    const delayMs = Math.min(Math.max(500, soonest - now + 250), 2_147_483_647);
    const t = setTimeout(() => setNowTick(Date.now()), delayMs);
    return () => clearTimeout(t);
  }, [runs, nowTick]);

  const detailReqSeqRef = useRef<Record<string, number>>({});
  const detailRefreshTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const lastDetailFetchAtRef = useRef<Record<string, number>>({});
  const lastRunEventAtRef = useRef<Record<string, number>>({});
  const lastLocalMutationAtRef = useRef<Record<string, number>>({});
  const optimisticSteerPrevRef = useRef<
    Record<string, { status: string; archived?: boolean; updated_at: number }>
  >({});
  const deletedRunIdsRef = useRef<Map<string, number>>(new Map());
  const closedTerminalIdsRef = useRef<Map<string, number>>(new Map());
  const lastRunsRefreshAtRef = useRef<number>(0);
  const lastIssuesRefreshAtRef = useRef<number>(0);
  const syncGenRef = useRef(0);
  const issuesGenRef = useRef(0);
  const syncInFlightRef = useRef(false);
  const inFlightHostKeyRef = useRef("");
  const consecutivePollFailuresRef = useRef(0);
  const syncPendingOptsRef = useRef<{
    host: PairedHost;
    full: boolean;
    force: boolean;
    openRun: boolean;
  } | null>(null);
  const syncPendingWaitersRef = useRef<Array<() => void>>([]);
  const coalescedSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appStateRef = useRef<string>(AppState.currentState || "active");
  const activeHostRef = useRef<PairedHost | null>(null);
  activeHostRef.current = activeHost;
  const seenBootIdRef = useRef(0);
  const seenSyncVersionRef = useRef(-1);
  const lastEventIdRef = useRef(0);

  const hostKeyOf = (host: PairedHost | null | undefined) =>
    host ? `${host.id}:${host.activeUrl}` : "";

  const applyRemoteQueuedMap = useCallback((rawMapJson: string) => {
    serverQueuedSyncedRef.current = true;
    const nextMap = parseQueuedByRunJson(rawMapJson);
    setQueuedMsgsByRun((prev) => {
      if (JSON.stringify(prev) === JSON.stringify(nextMap)) return prev;
      queuedMsgsByRunRef.current = nextMap;
      return nextMap;
    });
  }, []);

  const applyRemoteQueuedForRun = useCallback((runId: string, rawItemsJson: string) => {
    if (!runId) return;
    serverQueuedSyncedRef.current = true;
    const nextList = parseQueuedListJson(rawItemsJson, runId);
    setQueuedMsgsByRun((prev) => {
      const cur = prev[runId] ?? [];
      if (JSON.stringify(cur) === JSON.stringify(nextList)) return prev;
      let updated: Record<string, QueuedFollowUpItem[]>;
      if (nextList.length === 0) {
        if (!(runId in prev)) return prev;
        const copy = { ...prev };
        delete copy[runId];
        updated = copy;
      } else {
        updated = { ...prev, [runId]: nextList };
      }
      queuedMsgsByRunRef.current = updated;
      return updated;
    });
  }, []);

  const handleHydrateLocalQueuedFallback = useCallback(
    (localMap: Record<string, QueuedFollowUpItem[]>) => {
      if (serverQueuedSyncedRef.current) return;
      setQueuedMsgsByRun((prev) => {
        if (serverQueuedSyncedRef.current) return prev;
        const merged = { ...localMap, ...prev };
        queuedMsgsByRunRef.current = merged;
        return merged;
      });
    },
    [],
  );

  const handleUpdateRunQueue = useCallback(
    (
      runId: string,
      updater: QueuedFollowUpItem[] | ((prev: QueuedFollowUpItem[]) => QueuedFollowUpItem[]),
    ) => {
      if (!runId) return;
      const prev = queuedMsgsByRunRef.current;
      const cur = prev[runId] ?? [];
      const nextList = typeof updater === "function" ? updater(cur) : updater;
      let updated: Record<string, QueuedFollowUpItem[]>;
      if (nextList.length === 0) {
        if (runId in prev) {
          const copy = { ...prev };
          delete copy[runId];
          updated = copy;
        } else {
          updated = prev;
        }
      } else {
        updated = { ...prev, [runId]: nextList };
      }
      queuedMsgsByRunRef.current = updated;
      setQueuedMsgsByRun(updated);
      const host = activeHostRef.current;
      if (host) {
        void duetApi.runQueueSave(host, runId, nextList).catch(() => {});
      }
    },
    [],
  );

  const handleClaimRunQueue = useCallback(
    async (runId: string, msgId: string): Promise<boolean> => {
      const host = activeHostRef.current;
      if (!host || !runId || !msgId) return false;
      try {
        const res = await duetApi.runQueueClaim(host, runId, msgId);
        applyRemoteQueuedForRun(runId, res.items_json);
        return Boolean(res.claimed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        // Graceful fallback for older servers lacking /api/runs/:id/queue/claim (404)
        if (/\b404\b|not found/i.test(msg)) {
          setQueuedMsgsByRun((prev) => {
            const rest = (prev[runId] ?? []).filter((item) => item.id !== msgId);
            if (rest.length === 0) {
              if (!(runId in prev)) return prev;
              const copy = { ...prev };
              delete copy[runId];
              queuedMsgsByRunRef.current = copy;
              return copy;
            }
            const updated = { ...prev, [runId]: rest };
            queuedMsgsByRunRef.current = updated;
            return updated;
          });
          return true;
        }
        return false;
      }
    },
    [applyRemoteQueuedForRun],
  );

  const applySyncStatePayload = useCallback((sync: Partial<SyncStatePayload> | null | undefined) => {
    if (!sync) return;
    if (typeof sync.version === "number" && sync.version >= 0) {
      seenSyncVersionRef.current = Math.max(seenSyncVersionRef.current, sync.version);
    }
    if (sync.workspaces_json) {
      try {
        const wsList = JSON.parse(sync.workspaces_json) as string[];
        if (Array.isArray(wsList) && wsList.length > 0) {
          setWorkspaces((prev) =>
            prev.length === wsList.length && prev.every((w, i) => w === wsList[i]) ? prev : wsList,
          );
        }
      } catch {}
    }
    if (sync.workspace_dirs_json) {
      try {
        const dirs = JSON.parse(sync.workspace_dirs_json) as Record<string, string>;
        if (dirs && typeof dirs === "object") {
          setWorkspaceDirs((prev) => {
            const pk = Object.keys(prev);
            const nk = Object.keys(dirs);
            if (pk.length === nk.length && nk.every((k) => prev[k] === dirs[k])) return prev;
            return dirs;
          });
        }
      } catch {}
    }
    if (sync.read_cursors_json) {
      try {
        const cursors = JSON.parse(sync.read_cursors_json) as Record<string, number>;
        if (cursors && typeof cursors === "object") {
          readCursorsRef.current = { ...readCursorsRef.current, ...cursors };
          setUnreadRunIds((prev) => {
            const next = { ...prev };
            for (const r of runsRef.current) {
              const seenAt = cursors[r.id];
              if (typeof seenAt === "number" && seenAt >= (r.updated_at || 0)) {
                delete next[r.id];
              }
            }
            return next;
          });
        }
      } catch {}
    }
  }, []);

  // Load persisted mobile UI prefs (Overview density, top tab strip, Home view mode) per active host
  useEffect(() => {
    if (!activeHost) return;
    let cancelled = false;
    void SecureStore.getItemAsync("duet.overview.compact")
      .then((raw) => {
        if (cancelled || raw === null) return;
        setOverviewCompactMode(raw !== "0");
      })
      .catch(() => {});
    void SecureStore.getItemAsync("duet.mobile.topTabStrip")
      .then((raw) => {
        if (cancelled || raw === null) return;
        setShowTopTabStrip(raw === "1");
      })
      .catch(() => {});
    void SecureStore.getItemAsync("duet.mobile.stageHoldGesture")
      .then((raw) => {
        if (cancelled || raw === null) return;
        setStageHoldEnabled(raw === "1");
      })
      .catch(() => {});
    void SecureStore.getItemAsync(HOME_VIEW_MODE_STORAGE_KEY)
      .then((raw) => {
        if (cancelled || raw === null) return;
        const mode: HomeViewMode = raw === "board" ? "board" : "strip";
        setHomeViewMode(mode);
        homeViewModeRef.current = mode;
        const alreadyBooted = homeBoardBootedHostRef.current === activeHost.id;
        homeBoardBootedHostRef.current = activeHost.id;
        if (
          !alreadyBooted &&
          mode === "board" &&
          activeStripWsRef.current === "home" &&
          !openRunIdRef.current &&
          !keyboardOpenRef.current
        ) {
          setHomeBoardOpen(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeHost?.id]);

  const schedulePushReadCursors = useCallback(
    (host: PairedHost | null) => {
      if (!host) return;
      const reqHostKey = hostKeyOf(host);
      if (syncStateSaveTimerRef.current) clearTimeout(syncStateSaveTimerRef.current);
      syncStateSaveTimerRef.current = setTimeout(() => {
        syncStateSaveTimerRef.current = null;
        if (hostKeyOf(activeHostRef.current) !== reqHostKey) return;
        if (seenSyncVersionRef.current < 0) return;
        void duetApi
          .syncStateSave(host, {
            version: seenSyncVersionRef.current + 1,
            workspaces_json: JSON.stringify(workspacesRef.current),
            workspace_dirs_json: JSON.stringify(workspaceDirsRef.current),
            active_workspace: activeStripWsRef.current || "home",
            read_cursors_json: JSON.stringify(readCursorsRef.current),
          })
          .then((res) => {
            if (hostKeyOf(activeHostRef.current) !== reqHostKey) return;
            if (typeof res?.version === "number" && res.version > seenSyncVersionRef.current) {
              seenSyncVersionRef.current = res.version;
            }
          })
          .catch(() => {});
      }, 400);
    },
    [],
  );

  // Handle notification tap → navigate to thread
  useEffect(() => {
    return subscribeNotificationTap((runId) => {
      openRunByIdRef.current(runId);
    });
  }, []);

  // Hydrate persistent Race Arena groups from runs sharing a race thread_group_id
  useEffect(() => {
    const byGroup: Record<string, string[]> = {};
    for (const r of runs) {
      if (r.thread_group_id && r.thread_group_id.startsWith("race")) {
        if (!byGroup[r.thread_group_id]) byGroup[r.thread_group_id] = [];
        byGroup[r.thread_group_id].push(r.id);
      }
    }
    const entries = Object.entries(byGroup).filter(([, ids]) => ids.length >= 2);
    if (entries.length === 0) return;
    setRaceGroups((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [gid, ids] of entries) {
        if (!next[gid] || next[gid].length !== ids.length) {
          next[gid] = ids;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [runs]);

  const scheduleDetailRefreshRef = useRef<(runId: string, delayMs?: number) => void>(() => {});

  const loadRunDetail = useCallback(
    async (runId: string, opts?: { full?: boolean }) => {
      const host = activeHostRef.current;
      if (!host) return;
      if (runId.startsWith("opt-run-")) return;
      if (deletedRunIdsRef.current.has(runId)) return;
      const reqHostKey = hostKeyOf(host);
      const nextSeq = (detailReqSeqRef.current[runId] ?? 0) + 1;
      detailReqSeqRef.current[runId] = nextSeq;
      const reqStartedAt = Date.now();
      lastDetailFetchAtRef.current[runId] = reqStartedAt;
      try {
        const d = await duetApi.runDetail(host, runId, opts);
        // Ignore stale out-of-order response or response from a previous host / deleted thread
        if (hostKeyOf(activeHostRef.current) !== reqHostKey) return;
        if (detailReqSeqRef.current[runId] !== nextSeq) return;
        if (deletedRunIdsRef.current.has(runId)) return;
        const sseAdvancedDuringFetch = (lastRunEventAtRef.current[runId] ?? 0) > reqStartedAt;
        const localMutatedDuringFetch = (lastLocalMutationAtRef.current[runId] ?? 0) > reqStartedAt;
        const curSnap = detailsMapRef.current[runId];
        const needsFollowupConfirm = Boolean(
          curSnap &&
            (sseAdvancedDuringFetch || localMutatedDuringFetch) &&
            (curSnap.run.updated_at || 0) > (d.run.updated_at || 0) &&
            (curSnap.run.status !== d.run.status ||
              Boolean(curSnap.run.archived) !== Boolean(d.run.archived) ||
              (curSnap.run.snoozed_until || 0) !== (d.run.snoozed_until || 0) ||
              (curSnap.run.vault_archived_at || 0) !== (d.run.vault_archived_at || 0)),
        );

        if (needsFollowupConfirm) {
          scheduleDetailRefreshRef.current(runId, 350);
          return;
        }

        setDetailsMap((prev) => {
          const cur = prev[runId];
          let nextDetail = d;
          if (cur) {
            if (
              (sseAdvancedDuringFetch || localMutatedDuringFetch) &&
              (cur.run.updated_at || 0) > (d.run.updated_at || 0) &&
              (cur.run.status !== d.run.status ||
                Boolean(cur.run.archived) !== Boolean(d.run.archived) ||
                (cur.run.snoozed_until || 0) !== (d.run.snoozed_until || 0) ||
                (cur.run.vault_archived_at || 0) !== (d.run.vault_archived_at || 0))
            ) {
              return prev;
            }
            let mergedSteps = d.steps;
            // Preserve live SSE chunks received while this HTTP fetch was in flight
            if (sseAdvancedDuringFetch && d.run.status === "running") {
              mergedSteps = d.steps.map((ns) => {
                const prevStep = cur.steps.find((ps) => ps.step_id === ns.step_id);
                if (
                  prevStep &&
                  prevStep.status === "running" &&
                  ns.status === "running" &&
                  prevStep.output.length > ns.output.length &&
                  prevStep.output.startsWith(ns.output)
                ) {
                  return { ...ns, output: prevStep.output };
                }
                return ns;
              });
            }
            const now = Date.now();
            const pendingOpts = cur.steps.filter((s) => {
              if (!s.step_id.startsWith("opt-")) return false;
              // Expire unconfirmed optimistic bubbles after 20s so they never get stuck forever
              if (now - (s.started_at || 0) > 20_000) return false;
              const optPrompt = s.prompt.trim();
              const alreadyCommitted = mergedSteps.some(
                (ns) =>
                  ns.prompt.trim() === optPrompt &&
                  (ns.started_at >= (s.started_at || 0) - 5_000 || ns.seq >= cur.steps.length - 1),
              );
              return !alreadyCommitted;
            });
            if (pendingOpts.length > 0) {
              mergedSteps = [...mergedSteps, ...pendingOpts];
            }
            if (mergedSteps !== d.steps) {
              nextDetail = { ...d, steps: mergedSteps };
            }
          }
          const next: Record<string, RunDetailResponse> = { ...prev, [runId]: nextDetail };
          return pruneDetailsMap(next, [runId, openRunIdRef.current]);
        });

        // Keep runs list in sync with freshly fetched detail without reverting newer local/SSE state
        setRuns((prev) => {
          if (deletedRunIdsRef.current.has(runId)) return prev;
          const idx = prev.findIndex((r) => r.id === runId);
          if (idx < 0) return [d.run, ...prev];
          const cur = prev[idx];
          if ((cur.updated_at || 0) > (d.run.updated_at || 0)) {
            return prev;
          }
          if (
            cur.status === d.run.status &&
            cur.updated_at === d.run.updated_at &&
            cur.title === d.run.title &&
            cur.archived === d.run.archived &&
            cur.workspace === d.run.workspace &&
            (cur.snoozed_until || 0) === (d.run.snoozed_until || 0) &&
            (cur.vault_archived_at || 0) === (d.run.vault_archived_at || 0)
          ) {
            return prev;
          }
          const next = prev.slice();
          next[idx] = d.run;
          return next;
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (
          /\b404\b|not found/i.test(msg) &&
          hostKeyOf(activeHostRef.current) === reqHostKey &&
          openRunIdRef.current === runId
        ) {
          setOpenRunId(null);
        }
      }
    },
    [],
  );

  const scheduleDetailRefresh = useCallback(
    (runId: string, delayMs = 220) => {
      if (!runId || deletedRunIdsRef.current.has(runId)) return;
      const existing = detailRefreshTimersRef.current[runId];
      if (existing) clearTimeout(existing);
      detailRefreshTimersRef.current[runId] = setTimeout(() => {
        delete detailRefreshTimersRef.current[runId];
        void loadRunDetail(runId);
      }, delayMs);
    },
    [loadRunDetail],
  );
  scheduleDetailRefreshRef.current = scheduleDetailRefresh;

  const syncDetailsFromRunsList = useCallback(
    (freshRuns: RunRecord[], skipOpenDetailReload = false) => {
      const byId = new Map<string, RunRecord>();
      for (const r of freshRuns) byId.set(r.id, r);
      let openNeedsDetailReload = false;
      const curOpenId = openRunIdRef.current;
      if (curOpenId && !skipOpenDetailReload) {
        const freshOpen = byId.get(curOpenId);
        const cachedOpen = detailsMapRef.current[curOpenId];
        const openHasStaleStep =
          Boolean(cachedOpen) &&
          Boolean(freshOpen) &&
          freshOpen!.status !== "running" &&
          freshOpen!.status !== "queued" &&
          cachedOpen.steps.some((s) => s.status === "running" || s.status === "pending");
        if (
          freshOpen &&
          (!cachedOpen ||
            cachedOpen.run.status !== freshOpen.status ||
            (freshOpen.updated_at || 0) > (cachedOpen.run.updated_at || 0) ||
            (freshOpen.finished_at || 0) !== (cachedOpen.run.finished_at || 0) ||
            openHasStaleStep)
        ) {
          openNeedsDetailReload = true;
        }
      }
      setDetailsMap((prev) => {
        let changed = false;
        const next: Record<string, RunDetailResponse> = { ...prev };
        for (const [rid, cur] of Object.entries(prev)) {
          const fresh = byId.get(rid);
          if (!fresh) {
            if (rid !== curOpenId) {
              delete next[rid];
              changed = true;
            }
            continue;
          }
          const hasStaleStep =
            fresh.status !== "running" &&
            fresh.status !== "queued" &&
            cur.steps.some((s) => s.status === "running" || s.status === "pending");
          const metadataChanged =
            cur.run.status !== fresh.status ||
            cur.run.title !== fresh.title ||
            cur.run.archived !== fresh.archived ||
            cur.run.workspace !== fresh.workspace ||
            (cur.run.snoozed_until || 0) !== (fresh.snoozed_until || 0) ||
            (cur.run.vault_archived_at || 0) !== (fresh.vault_archived_at || 0) ||
            (fresh.updated_at || 0) > (cur.run.updated_at || 0) ||
            (fresh.finished_at || 0) !== (cur.run.finished_at || 0);
          if (rid !== curOpenId && (cur.run.status !== fresh.status || hasStaleStep || (fresh.updated_at || 0) > (cur.run.updated_at || 0))) {
            // Evict stale non-open cached detail so swiping to it fetches fresh steps instead of flashing old 'running' state
            delete next[rid];
            changed = true;
            continue;
          }
          if (metadataChanged) {
            next[rid] = { ...cur, run: { ...cur.run, ...fresh } };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      if (openNeedsDetailReload && curOpenId) {
        void loadRunDetail(curOpenId);
      }
    },
    [loadRunDetail],
  );

  // Decoupled background issues fetch so slow gh/Linear/GitLab/Jira subprocesses never block or race thread sync
  const loadIssues = useCallback(async (host: PairedHost) => {
    const reqHostKey = hostKeyOf(host);
    const gen = ++issuesGenRef.current;
    try {
      const iss = await duetApi.issuesList(host);
      if (gen !== issuesGenRef.current || hostKeyOf(activeHostRef.current) !== reqHostKey) return;
      lastIssuesRefreshAtRef.current = Date.now();
      if (iss?.items) setIssues(iss.items);
    } catch {}
  }, []);

  const syncHostRef = useRef<
    (host: PairedHost, opts?: { full?: boolean; force?: boolean; openRun?: boolean }) => Promise<void>
  >(async () => {});
  const syncHostTerminalsRef = useRef<(host: PairedHost) => Promise<void>>(async () => {});

  // Apply an authoritative server runs snapshot without letting an in-flight snapshot
  // resurrect just-deleted threads or revert newer SSE/optimistic mutations.
  const applyRunsSnapshot = useCallback(
    (
      host: PairedHost,
      freshRuns: RunRecord[],
      reqStartedAt: number,
      skipOpenDetailReload = false,
    ): RunRecord[] => {
      const now = Date.now();
      // Prune tombstones older than 60s
      for (const [delId, delAt] of deletedRunIdsRef.current.entries()) {
        if (now - delAt > 60_000) deletedRunIdsRef.current.delete(delId);
      }
      const prevRuns = runsRef.current;
      const prevById = new Map<string, RunRecord>();
      for (const r of prevRuns) prevById.set(r.id, r);
      const seenIds = new Set<string>();
      let needsTrailingConfirm = false;

      const merged: RunRecord[] = [];
      for (const r of freshRuns) {
        const delAt = deletedRunIdsRef.current.get(r.id);
        if (delAt && delAt >= reqStartedAt - 1_000) {
          needsTrailingConfirm = true;
          continue;
        }
        seenIds.add(r.id);
        const localMutAt = lastLocalMutationAtRef.current[r.id] ?? 0;
        const cur = prevById.get(r.id);
        if (cur && localMutAt > reqStartedAt && (cur.updated_at || 0) > (r.updated_at || 0)) {
          merged.push(cur);
          needsTrailingConfirm = true;
        } else {
          merged.push(r);
        }
      }

      // Preserve brand-new runs created via SSE/createRun while this snapshot was in flight
      const newlyCreated: RunRecord[] = [];
      for (const cur of prevRuns) {
        if (seenIds.has(cur.id)) continue;
        if (cur.id.startsWith("opt-run-")) {
          newlyCreated.push(cur);
          continue;
        }
        const delAt = deletedRunIdsRef.current.get(cur.id);
        if (delAt) continue;
        const localMutAt = lastLocalMutationAtRef.current[cur.id] ?? 0;
        if (localMutAt > reqStartedAt && (cur.created_at || 0) >= reqStartedAt - 5_000) {
          newlyCreated.push(cur);
          needsTrailingConfirm = true;
        }
      }

      const finalRuns = newlyCreated.length > 0 ? [...newlyCreated, ...merged] : merged;
      setRuns(finalRuns);
      syncDetailsFromRunsList(finalRuns, skipOpenDetailReload);

      if (needsTrailingConfirm) {
        if (coalescedSyncTimerRef.current) clearTimeout(coalescedSyncTimerRef.current);
        coalescedSyncTimerRef.current = setTimeout(() => {
          coalescedSyncTimerRef.current = null;
          if (hostKeyOf(activeHostRef.current) === hostKeyOf(host)) {
            void syncHostRef.current(host, { full: false, force: true, openRun: false });
          }
        }, 450);
      }
      return finalRuns;
    },
    [syncDetailsFromRunsList],
  );

  /**
   * Single unified, single-flight, generation-guarded sync entry point for mobile.
   * - `full: true` fetches /api/bootstrap ONCE (providers, workflows, runs, sync_state, runs_etag, boot_id, last_event_id).
   * - `full: false` fetches /api/runs with conditional If-None-Match (0-byte 304 leaves state untouched).
   * - Concurrent calls coalesce into at most ONE trailing pass so overlapping requests never race or clobber state.
   */
  const connectedRef = useRef(true);
  const clearOfflineGraceTimer = useCallback(() => {
    if (offlineGraceTimerRef.current) {
      clearTimeout(offlineGraceTimerRef.current);
      offlineGraceTimerRef.current = null;
    }
  }, []);

  const applyConnectionSnapshot = useCallback(
    (snap: ConnectionHealthSnapshot) => {
      if (snap.shouldClearGrace) {
        clearOfflineGraceTimer();
      }
      if (snap.shouldStartGrace && !offlineGraceTimerRef.current) {
        // Grace period before flashing the Offline banner so transient Wi-Fi/5G/XHR
        // reconnects or LAN<->Tailscale failovers recover silently without layout jumps.
        offlineGraceTimerRef.current = setTimeout(() => {
          offlineGraceTimerRef.current = null;
          const next = connHealthRef.current.onGraceTimerElapsed();
          connectedRef.current = next.connected;
          setConnected(next.connected);
          setOfflineBannerVisible(next.offlineBannerVisible);
          setAuthFailed(next.authFailed);
        }, 4_500);
      }
      if (snap.showReconnectedToast) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showBriefHudRef.current("Reconnected", 1600);
      }
      connectedRef.current = snap.connected;
      setConnected(snap.connected);
      setOfflineBannerVisible(snap.offlineBannerVisible);
      setAuthFailed(snap.authFailed);
    },
    [clearOfflineGraceTimer],
  );

  const markConnectionOnline = useCallback(
    (source: "sse" | "http") => {
      const now = Date.now();
      const snap =
        source === "sse"
          ? connHealthRef.current.onSseUp(now)
          : connHealthRef.current.onHttpUp(now);
      applyConnectionSnapshot(snap);
    },
    [applyConnectionSnapshot],
  );

  const scheduleConnectionOffline = useCallback(
    (source: "sse" | "http" | "auth", immediate = false) => {
      const snap =
        source === "auth"
          ? connHealthRef.current.onAuthError()
          : source === "sse"
            ? connHealthRef.current.onSseDown()
            : connHealthRef.current.onHttpDown(immediate);
      applyConnectionSnapshot(snap);
    },
    [applyConnectionSnapshot],
  );

  useEffect(() => () => clearOfflineGraceTimer(), [clearOfflineGraceTimer]);

  const syncHost = useCallback(
    async (
      host: PairedHost,
      opts?: { full?: boolean; force?: boolean; openRun?: boolean },
    ): Promise<void> => {
      const full = opts?.full ?? false;
      const force = opts?.force ?? full;
      const openRun = opts?.openRun ?? false;
      const reqHostKey = hostKeyOf(host);

      if (syncInFlightRef.current) {
        const cur = syncPendingOptsRef.current;
        if (cur && hostKeyOf(cur.host) === reqHostKey) {
          syncPendingOptsRef.current = {
            host,
            full: Boolean(cur.full || full),
            force: Boolean(cur.force || force),
            openRun: Boolean(cur.openRun || openRun),
          };
        } else {
          syncPendingOptsRef.current = {
            host,
            full,
            force,
            openRun,
          };
        }
        return new Promise<void>((resolve) => {
          syncPendingWaitersRef.current.push(resolve);
        });
      }

      syncInFlightRef.current = true;
      inFlightHostKeyRef.current = reqHostKey;
      const gen = ++syncGenRef.current;
      const reqStartedAt = Date.now();

      try {
        if (full) {
          if (force) duetApi.clearRunsCache(host);
          const boot = await duetApi.bootstrap(host);
          if (gen !== syncGenRef.current || hostKeyOf(activeHostRef.current) !== reqHostKey) return;

          consecutivePollFailuresRef.current = 0;
          const freshRuns = boot.runs ?? [];
          lastRunsRefreshAtRef.current = Date.now();
          if (boot.runs_etag) {
            duetApi.primeRunsCache(host, boot.runs_etag, freshRuns);
          }
          if (typeof boot.boot_id === "number" && boot.boot_id > 0) {
            seenBootIdRef.current = boot.boot_id;
          }
          if (typeof boot.last_event_id === "number" && boot.last_event_id > lastEventIdRef.current) {
            lastEventIdRef.current = boot.last_event_id;
          }
          setProviders(boot.providers ?? []);
          if (boot.workflows) setWorkflows(boot.workflows);
          setDefaultProvider(boot.default_provider || "claude");
          markConnectionOnline("http");
          void syncHostTerminalsRef.current(host);
          const wantOpenDetail = Boolean(openRun && openRunIdRef.current);
          applyRunsSnapshot(host, freshRuns, reqStartedAt, wantOpenDetail);

          if (boot.sync_state) {
            applySyncStatePayload(boot.sync_state);
          } else {
            // Backwards-compatibility with older duet servers that don't embed sync_state in /api/bootstrap
            void duetApi
              .syncState(host)
              .then((sync) => {
                if (hostKeyOf(activeHostRef.current) === reqHostKey) {
                  applySyncStatePayload(sync);
                }
              })
              .catch(() => {});
          }
          if (typeof boot.queued_messages_json === "string") {
            applyRemoteQueuedMap(boot.queued_messages_json);
          }

          if (wantOpenDetail && openRunIdRef.current) {
            await loadRunDetail(openRunIdRef.current);
          }
        } else {
          const res = await duetApi.runsConditional(host, force);
          if (gen !== syncGenRef.current || hostKeyOf(activeHostRef.current) !== reqHostKey) return;

          consecutivePollFailuresRef.current = 0;
          lastRunsRefreshAtRef.current = Date.now();
          markConnectionOnline("http");
          if (force) void syncHostTerminalsRef.current(host);
          const wantOpenDetail = Boolean(openRun && openRunIdRef.current);
          if (!res.notModified && res.runs) {
            applyRunsSnapshot(host, res.runs, reqStartedAt, wantOpenDetail);
          }
          if (wantOpenDetail && openRunIdRef.current) {
            await loadRunDetail(openRunIdRef.current);
          }
        }
      } catch (err) {
        if (hostKeyOf(activeHostRef.current) === reqHostKey) {
          const errMsg = err instanceof Error ? err.message : String(err || "");
          if (/\b(401|403)\b|unauthorized|forbidden/i.test(errMsg)) {
            scheduleConnectionOffline("auth", true);
            return;
          }
          consecutivePollFailuresRef.current = full
            ? consecutivePollFailuresRef.current + 2
            : consecutivePollFailuresRef.current + 1;
          if (full || consecutivePollFailuresRef.current >= 2) {
            const fallback = await pickReachableUrl(host.urls, {
              currentUrl: host.activeUrl,
              expectedHostId: host.hostId,
              preferCurrentUrl: true,
            });
            if (
              fallback &&
              fallback.url !== host.activeUrl &&
              activeHostRef.current?.id === host.id &&
              activeHostRef.current?.activeUrl === host.activeUrl
            ) {
              consecutivePollFailuresRef.current = 0;
              const nextHosts = hostsRef.current.map((h) =>
                h.id === host.id
                  ? { ...h, activeUrl: fallback.url, hostId: h.hostId || fallback.hostId }
                  : h,
              );
              hostsRef.current = nextHosts;
              setHosts(nextHosts);
              persistHosts(nextHosts, host.id);
            } else {
              scheduleConnectionOffline("http", true);
            }
          }
        }
      } finally {
        syncInFlightRef.current = false;
        inFlightHostKeyRef.current = "";
        const nextOpts = syncPendingOptsRef.current;
        const waiters = syncPendingWaitersRef.current;
        syncPendingOptsRef.current = null;
        syncPendingWaitersRef.current = [];
        const currentActiveHost = activeHostRef.current;
        if (nextOpts && currentActiveHost) {
          const switchedHost = hostKeyOf(currentActiveHost) !== reqHostKey;
          const dispatchOpts = {
            full: Boolean(nextOpts.full || switchedHost),
            force: Boolean(nextOpts.force || switchedHost),
            openRun: Boolean(nextOpts.openRun),
          };
          void syncHostRef.current(currentActiveHost, dispatchOpts).finally(() => {
            for (const resolve of waiters) resolve();
          });
        } else {
          for (const resolve of waiters) resolve();
        }
      }
    },
    [applyRunsSnapshot, applySyncStatePayload, loadRunDetail, markConnectionOnline, scheduleConnectionOffline],
  );
  syncHostRef.current = syncHost;

  const scheduleCoalescedSync = useCallback(
    (
      host: PairedHost,
      opts: { full?: boolean; force?: boolean; openRun?: boolean } = { force: true },
      delayMs = 280,
    ) => {
      if (coalescedSyncTimerRef.current) clearTimeout(coalescedSyncTimerRef.current);
      coalescedSyncTimerRef.current = setTimeout(() => {
        coalescedSyncTimerRef.current = null;
        if (hostKeyOf(activeHostRef.current) === hostKeyOf(host)) {
          void syncHostRef.current(host, opts);
        }
      }, delayMs);
    },
    [],
  );

  const [streamEpoch, setStreamEpoch] = useState(0);
  const backgroundedAtRef = useRef(0);

  useEffect(() => {
    connectedRef.current = connected;
  }, [connected]);

  // Initial unified sync + push registration + decoupled background issues load when host changes
  useEffect(() => {
    if (!activeHost || !mobileActions) {
      clearOfflineGraceTimer();
      connHealthRef.current.reset(false);
      connectedRef.current = false;
      setConnected(false);
      setOfflineBannerVisible(false);
      setAuthFailed(false);
      return;
    }
    clearOfflineGraceTimer();
    connHealthRef.current.reset(true);
    connectedRef.current = true;
    setConnected(true);
    setOfflineBannerVisible(false);
    setAuthFailed(false);
    seenBootIdRef.current = 0;
    seenSyncVersionRef.current = -1;
    lastEventIdRef.current = 0;
    consecutivePollFailuresRef.current = 0;
    deletedRunIdsRef.current.clear();
    closedTerminalIdsRef.current.clear();
    lastLocalMutationAtRef.current = {};
    lastRunEventAtRef.current = {};
    lastRunsRefreshAtRef.current = 0;
    lastIssuesRefreshAtRef.current = 0;
    duetApi.clearRunsCache(activeHost);
    void syncHost(activeHost, { full: true, force: true, openRun: true });
    void registerPushForHost(activeHost);
  }, [activeHost, syncHost]);

  // Refresh when opening Overview or Drawer if stale (> 1.5s), and refresh issues lazily (> 60s)
  useEffect(() => {
    if (!activeHost || (!overviewOpen && !drawerOpen)) return;
    const now = Date.now();
    if (now - lastRunsRefreshAtRef.current > 1_500) {
      void syncHost(activeHost, { full: false, force: false, openRun: false });
    }
    if (drawerOpen && now - lastIssuesRefreshAtRef.current > 60_000) {
      void loadIssues(activeHost);
    }
  }, [activeHost, overviewOpen, drawerOpen, syncHost, loadIssues]);

  // Track AppState to suspend SSE only when truly backgrounded (keep alive during transient iOS "inactive")
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      appStateRef.current = nextState;
      const keepStreamAlive = nextState !== "background";
      setIsAppActive(keepStreamAlive);
      if (nextState === "background") {
        backgroundedAtRef.current = Date.now();
      } else if (nextState === "active") {
        const awayMs = backgroundedAtRef.current > 0 ? Date.now() - backgroundedAtRef.current : 0;
        backgroundedAtRef.current = 0;
        const host = activeHostRef.current;
        if (host && (!connectedRef.current || awayMs >= 1_500)) {
          const needFull = !connectedRef.current || awayMs >= 30_000;
          void syncHostRef.current(host, { full: needFull, force: needFull, openRun: true });
        }
      }
    });
    return () => sub.remove();
  }, []);

  // Lightweight foreground safety-net reconciliation (0-byte 304 when unchanged)
  useEffect(() => {
    if (!activeHost) return;
    const timer = setInterval(() => {
      if (appStateRef.current !== "active") return;
      const now = Date.now();
      const curOpenId = openRunIdRef.current;
      let openNeedsRefresh = false;
      if (curOpenId) {
        const cached = detailsMapRef.current[curOpenId];
        const listRun = runsRef.current.find((r) => r.id === curOpenId);
        const runStatus = listRun?.status ?? cached?.run.status;
        const hasPendingOpt = Boolean(cached?.steps.some((s) => s.step_id.startsWith("opt-")));
        const hasStaleStep =
          Boolean(cached) &&
          runStatus !== "running" &&
          runStatus !== "queued" &&
          cached.steps.some((s) => s.status === "running" || s.status === "pending");
        const isLive =
          runStatus === "running" ||
          runStatus === "queued" ||
          runStatus === "pending";
        const lastEvAt = lastRunEventAtRef.current[curOpenId] ?? 0;
        const silentMs = now - lastEvAt;
        const lastDetailAt = lastDetailFetchAtRef.current[curOpenId] ?? 0;
        const detailCooldownOk = now - lastDetailAt >= 4_500;
      const sseHealthy = connHealthRef.current.isSseHealthy;
      if (
        detailCooldownOk &&
        (!cached ||
          hasStaleStep ||
          (hasPendingOpt && silentMs > 2_000) ||
          (isLive && silentMs > (sseHealthy ? 8_000 : 3_500)) ||
          (!sseHealthy && silentMs > 4_000))
      ) {
        openNeedsRefresh = true;
      }
      }
      // Relax /api/runs polling to 30s when SSE is connected & healthy; fast-poll when SSE is degraded/offline
      const runsIntervalMs = connHealthRef.current.isSseHealthy ? 30_000 : 4_500;
      if (now - lastRunsRefreshAtRef.current >= runsIntervalMs) {
        void syncHost(activeHost, { full: false, force: false, openRun: openNeedsRefresh });
      } else if (openNeedsRefresh && curOpenId) {
        void loadRunDetail(curOpenId);
      }
    }, 3_000);
    return () => clearInterval(timer);
  }, [activeHost, loadRunDetail, syncHost]);

  // Live SSE stream subscription (pure event transport; suspended when backgrounded)
  useEffect(() => {
    if (!activeHost || !mobileActions) {
      clearOfflineGraceTimer();
      connHealthRef.current.reset(false);
      connectedRef.current = false;
      setConnected(false);
      setOfflineBannerVisible(false);
      setAuthFailed(false);
      return;
    }
    if (!isAppActive) {
      return;
    }

    let pendingDeltas: EventRecord[] = [];
    let deltaTimer: ReturnType<typeof setTimeout> | null = null;

    const flushPendingDeltas = () => {
      if (deltaTimer) {
        clearTimeout(deltaTimer);
        deltaTimer = null;
      }
      if (pendingDeltas.length === 0) return;
      const batch = pendingDeltas;
      pendingDeltas = [];
      const byRun = new Map<string, EventRecord[]>();
      for (const ev of batch) {
        if (!ev.run_id) continue;
        const list = byRun.get(ev.run_id);
        if (list) list.push(ev);
        else byRun.set(ev.run_id, [ev]);
      }
      if (byRun.size === 0) return;
      const patchOpts = { defaultProvider: defaultProviderRef.current };
      setDetailsMap((prev) => {
        let changed = false;
        const nextMap: Record<string, RunDetailResponse> = { ...prev };
        for (const [rid, evs] of byRun.entries()) {
          const cur = prev[rid];
          if (cur) {
            const res = applyBatchToDetail(cur, evs, patchOpts);
            if (res) {
              if (res.next !== cur) {
                nextMap[rid] = res.next;
                changed = true;
              }
              if (res.missingStep && rid === openRunIdRef.current) {
                queueMicrotask(() => {
                  if (rid === openRunIdRef.current) scheduleDetailRefresh(rid, 220);
                });
              }
            }
          }
          for (const [pid, parent] of Object.entries(prev)) {
            if (!parent.children?.length) continue;
            const ci = parent.children.findIndex((c) => c.run.id === rid);
            if (ci < 0) continue;
            const childRes = applyBatchToDetail(parent.children[ci], evs, patchOpts);
            if (!childRes || childRes.next === parent.children[ci]) continue;
            const curParent = nextMap[pid] ?? parent;
            const nextChildren = (curParent.children ?? []).map((c, idx) =>
              idx === ci ? childRes.next : c,
            );
            nextMap[pid] = { ...curParent, children: nextChildren };
            changed = true;
          }
        }
        return changed ? nextMap : prev;
      });
    };

    const unsubscribe = subscribeDuetStream(activeHost, {
      initialLastEventId: lastEventIdRef.current,
      onStatus: (ok) => {
        if (ok) {
          markConnectionOnline("sse");
        } else {
          scheduleConnectionOffline("sse", false);
        }
      },
      onReady: (info, isReconnect) => {
        const bootChanged =
          typeof info.boot_id === "number" &&
          info.boot_id > 0 &&
          seenBootIdRef.current > 0 &&
          info.boot_id !== seenBootIdRef.current;
        if (typeof info.boot_id === "number" && info.boot_id > 0) {
          seenBootIdRef.current = info.boot_id;
        }
        const syncVersionChanged =
          typeof info.sync_version === "number" &&
          seenSyncVersionRef.current >= 0 &&
          info.sync_version !== seenSyncVersionRef.current;
        if (typeof info.last_event_id === "number" && info.last_event_id > lastEventIdRef.current) {
          lastEventIdRef.current = info.last_event_id;
        }
        if (bootChanged) {
          showBriefHud("Host restarted — synced", 2200);
        }
        if (isReconnect || bootChanged || syncVersionChanged) {
          void syncHost(activeHost, {
            full: bootChanged || syncVersionChanged,
            force: true,
            openRun: true,
          });
        }
      },
      onAuthError: () => {
        scheduleConnectionOffline("auth", true);
        showBriefHudRef.current("Auth expired — tap machine to re-pair", 3200);
      },
      onDisconnect: () => {
        // Automatically probe LAN <-> Tailscale failover when network changes
        const now = Date.now();
        if (now - lastFailoverRef.current < 12_000 || activeHost.urls.length < 2) return;
        lastFailoverRef.current = now;
        void pickReachableUrl(activeHost.urls, {
          currentUrl: activeHost.activeUrl,
          expectedHostId: activeHost.hostId,
          preferCurrentUrl: true,
        }).then((best) => {
          if (
            best &&
            best.url !== activeHost.activeUrl &&
            activeHostRef.current?.id === activeHost.id &&
            activeHostRef.current?.activeUrl === activeHost.activeUrl
          ) {
            const nextHosts = hostsRef.current.map((h) =>
              h.id === activeHost.id
                ? { ...h, activeUrl: best.url, hostId: h.hostId || best.hostId }
                : h,
            );
            hostsRef.current = nextHosts;
            setHosts(nextHosts);
            persistHosts(nextHosts, activeHost.id);
          }
        });
      },
      onEvent: (ev) => {
        const now = Date.now();
        if (ev.id > lastEventIdRef.current) {
          lastEventIdRef.current = ev.id;
        }
        if (ev.run_id) {
          lastRunEventAtRef.current[ev.run_id] = now;
        }
        if (ev.kind === "sync_state") {
          try {
            const p = JSON.parse(ev.text) as Partial<SyncStatePayload>;
            applySyncStatePayload(p);
          } catch {}
          return;
        }
        if (ev.kind === "queued_updated" && ev.run_id) {
          applyRemoteQueuedForRun(ev.run_id, ev.text);
          return;
        }
        if (ev.kind === "run_deleted" && ev.run_id) {
          const delId = ev.run_id;
          deletedRunIdsRef.current.set(delId, now);
          lastLocalMutationAtRef.current[delId] = now;
          setRuns((prev) => prev.filter((r) => r.id !== delId));
          setQueuedMsgsByRun((prev) => {
            if (!(delId in prev)) return prev;
            const copy = { ...prev };
            delete copy[delId];
            queuedMsgsByRunRef.current = copy;
            return copy;
          });
          setDetailsMap((prev) => {
            if (!prev[delId]) return prev;
            const copy = { ...prev };
            delete copy[delId];
            return copy;
          });
          if (openRunIdRef.current === delId) {
            setOpenRunId(null);
          }
          return;
        }
        if (ev.kind === "run_synced" || ev.kind === "runs_imported") {
          // Always coalesce a single lightweight snapshot sync so external-sync changes
          // (status, title, settled/archived) stay fresh even for already-known runs.
          scheduleCoalescedSync(
            activeHost,
            { full: false, force: true, openRun: Boolean(ev.run_id && openRunIdRef.current === ev.run_id) },
            320,
          );
          if (ev.run_id && openRunIdRef.current === ev.run_id) {
            scheduleDetailRefresh(ev.run_id, 260);
          }
          return;
        }

        const isDelta =
          ev.kind === "chunk" ||
          ev.kind === "thought" ||
          ev.kind === "command" ||
          ev.kind === "tool" ||
          ev.kind === "tasks" ||
          ev.kind === "info" ||
          ev.kind === "log";

        if (isDelta) {
          if (!ev.run_id) return;
          // Only accumulate streaming deltas for openRunId and its live children (avoids heap growth)
          const openId = openRunIdRef.current;
          if (!openId) return;
          const isOpenOrChild =
            ev.run_id === openId ||
            Boolean(
              detailsMapRef.current[openId]?.children?.some(
                (c) => c.run.id === ev.run_id,
              ),
            );
          if (!isOpenOrChild) return;
          pendingDeltas.push(ev);
          if (!deltaTimer) {
            deltaTimer = setTimeout(flushPendingDeltas, 120);
          }
          return;
        }

        // Flush any buffered chunks before applying lifecycle state transitions
        flushPendingDeltas();

        const ts = ev.ts || now;
        if (ev.run_id) {
          lastLocalMutationAtRef.current[ev.run_id] = now;
        }
        let createdRunInstant: RunRecord | null = null;
        if (ev.kind === "run_created" && ev.text && ev.text.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(ev.text) as RunRecord;
            if (parsed && parsed.id) {
              deletedRunIdsRef.current.delete(parsed.id);
              lastLocalMutationAtRef.current[parsed.id] = now;
              createdRunInstant = parsed;
              setRuns((prev) => (prev.some((r) => r.id === parsed.id) ? prev : [parsed, ...prev]));
              setDetailsMap((prev) => {
                if (prev[parsed.id]) return prev;
                const initStep: StepRecord = {
                  run_id: parsed.id,
                  step_id: "main",
                  title: "Agent",
                  kind: "agent",
                  provider: defaultProviderRef.current,
                  model: "",
                  prompt: parsed.prompt,
                  status: "running",
                  approval_required: false,
                  approved: true,
                  output: "",
                  error: "",
                  started_at: parsed.created_at || ts,
                  finished_at: 0,
                  seq: 1,
                };
                const nextMap: Record<string, RunDetailResponse> = {
                  ...prev,
                  [parsed.id]: {
                    run: parsed,
                    steps: [initStep],
                    events: [ev],
                    children: [],
                    prompts: [],
                  },
                };
                return pruneDetailsMap(nextMap, [parsed.id, openRunIdRef.current]);
              });
            }
          } catch {}
        }

        if (ev.run_id) {
          pendingDeltas.push(ev);
          flushPendingDeltas();

          if (!createdRunInstant) {
            setRuns((prev) => {
              const idx = prev.findIndex((r) => r.id === ev.run_id);
              if (idx < 0) return prev;
              const cur = prev[idx];
              let upd: RunRecord | null = null;
              if (ev.kind === "steer" || ev.kind === "run_started" || ev.kind === "rate_limit_resumed") {
                upd = { ...cur, status: "running", archived: false, updated_at: ts };
              } else if (ev.kind === "run_completed") {
                upd = { ...cur, status: "completed", updated_at: ts, finished_at: ts };
              } else if (ev.kind === "run_failed") {
                upd = { ...cur, status: "failed", updated_at: ts, finished_at: ts };
              } else if (ev.kind === "run_cancelled") {
                upd = { ...cur, status: "cancelled", updated_at: ts, finished_at: ts };
              } else if (ev.kind === "rate_limited") {
                upd = { ...cur, status: "rate_limited", updated_at: ts };
              } else if (ev.kind === "approval_needed") {
                upd = { ...cur, status: "waiting_approval", updated_at: ts };
              } else if (ev.kind === "prompt_needed") {
                upd = { ...cur, status: "waiting_input", updated_at: ts };
              } else if (ev.kind === "prompt_answered" || ev.kind === "prompt_dismissed") {
                if (cur.status === "waiting_input") {
                  upd = { ...cur, status: "running", updated_at: ts };
                }
              } else if (ev.kind === "run_settled") {
                upd = { ...cur, archived: true, settled_at: ts, updated_at: ts };
              } else if (ev.kind === "run_restored") {
                upd = { ...cur, archived: false, settled_at: 0, vault_archived_at: 0, snoozed_until: 0, updated_at: ts };
              } else if (ev.kind === "run_snoozed") {
                const until = Number(ev.text) || ts + 3_600_000;
                upd = { ...cur, snoozed_until: until, updated_at: ts };
              } else if (ev.kind === "run_woke") {
                upd = { ...cur, snoozed_until: 0, woke_from_snooze: true, updated_at: ts };
              } else if (ev.kind === "run_vault_archived") {
                upd = { ...cur, archived: true, vault_archived_at: ts, updated_at: ts };
              } else if (ev.kind === "run_vault_unarchived") {
                upd = { ...cur, archived: false, settled_at: 0, vault_archived_at: 0, updated_at: ts };
              } else if (ev.kind === "workspace_moved" && ev.text) {
                upd = { ...cur, workspace: ev.text, updated_at: ts };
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
              const next = prev.slice();
              next[idx] = upd;
              return next;
            });
          }
        }

        const knownRun =
          Boolean(createdRunInstant) ||
          Boolean(ev.run_id && runsRef.current.some((r) => r.id === ev.run_id));
        if (!knownRun || ev.kind === "workspace_moved" || ev.kind === "run_promoted") {
          scheduleCoalescedSync(activeHost, { full: false, force: true, openRun: false }, 220);
        }
        if (ev.run_id && openRunIdRef.current === ev.run_id) {
          scheduleDetailRefresh(ev.run_id, 140);
        } else if (
          createdRunInstant?.parent_run_id &&
          openRunIdRef.current === createdRunInstant.parent_run_id
        ) {
          scheduleDetailRefresh(createdRunInstant.parent_run_id, 160);
        }
        if (
          ev.run_id &&
          ev.run_id !== openRunIdRef.current &&
          (ev.kind === "run_completed" ||
            ev.kind === "run_failed" ||
            ev.kind === "approval_needed" ||
            ev.kind === "prompt_needed" ||
            ev.kind === "rate_limited")
        ) {
          const rid = ev.run_id;
          setUnreadRunIds((prev) => (prev[rid] ? prev : { ...prev, [rid]: true }));
        }
        if (
          AppState.currentState !== "active" &&
          (ev.kind === "run_completed" ||
            ev.kind === "approval_needed" ||
            ev.kind === "prompt_needed" ||
            ev.kind === "rate_limited")
        ) {
          const runTitle = ev.run_id
            ? runsRef.current.find((r) => r.id === ev.run_id)?.title
            : undefined;
          void notifyLocalEvent(ev.kind, runTitle, ev.run_id);
        }
      },
    });

    return () => {
      flushPendingDeltas();
      if (deltaTimer) clearTimeout(deltaTimer);
      if (coalescedSyncTimerRef.current) {
        clearTimeout(coalescedSyncTimerRef.current);
        coalescedSyncTimerRef.current = null;
      }
      for (const t of Object.values(detailRefreshTimersRef.current)) {
        clearTimeout(t);
      }
      detailRefreshTimersRef.current = {};
      unsubscribe();
    };
  }, [
    activeHost,
    isAppActive,
    applySyncStatePayload,
    scheduleCoalescedSync,
    scheduleDetailRefresh,
    syncHost,
    streamEpoch,
    clearOfflineGraceTimer,
    markConnectionOnline,
    scheduleConnectionOffline,
  ]);

  const resetHostSessionState = useCallback(() => {
    if (syncStateSaveTimerRef.current) {
      clearTimeout(syncStateSaveTimerRef.current);
      syncStateSaveTimerRef.current = null;
    }
    readCursorsRef.current = {};
    seenSyncVersionRef.current = -1;
    setOpenRunId(null);
    setActiveTool(null);
    setActivePaneId(null);
    setWorkspacePanesByWs({});
    closedTerminalIdsRef.current.clear();
    setFileJump(null);
    setRuns([]);
    setQueuedMsgsByRun({});
    queuedMsgsByRunRef.current = {};
    serverQueuedSyncedRef.current = false;
    setIssues([]);
    setDetailsMap({});
    setWorkspaces(["home"]);
    workspacesRef.current = ["home"];
    setWorkspaceDirs({});
    workspaceDirsRef.current = {};
    setSelectedWsFilter(null);
    setDraftWorkspace("home");
    setRaceGroups({});
    setRaceScorecards({});
    setUnreadRunIds({});
    setTriageRun(null);
    setGuestShareRun(null);
    setDraftParentRun(null);
    clearOfflineGraceTimer();
    connHealthRef.current.reset(true);
    connectedRef.current = true;
    setConnected(true);
    setOfflineBannerVisible(false);
    setAuthFailed(false);
    duetApi.clearRunsCache();
    clearPrInspectCache();
  }, [clearOfflineGraceTimer]);

  const handleSelectHost = (host: PairedHost) => {
    activeHostIdRef.current = host.id;
    activeHostRef.current = host;
    setActiveHostId(host.id);
    resetHostSessionState();
    persistHosts(hostsRef.current, host.id);
  };

  const handleHostAdded = (host: PairedHost) => {
    const next = [host, ...hostsRef.current.filter((h) => h.id !== host.id)];
    hostsRef.current = next;
    activeHostIdRef.current = host.id;
    activeHostRef.current = host;
    setHosts(next);
    setActiveHostId(host.id);
    setConnectOpen(false);
    resetHostSessionState();
    persistHosts(next, host.id);
  };

  const handleRemoveHost = (hostId: string) => {
    const removingActive = activeHostIdRef.current === hostId;
    const next = hostsRef.current.filter((h) => h.id !== hostId);
    const nextActive = removingActive ? next[0]?.id ?? null : activeHostIdRef.current;
    hostsRef.current = next;
    activeHostIdRef.current = nextActive;
    activeHostRef.current = next.find((h) => h.id === nextActive) ?? null;
    setHosts(next);
    setActiveHostId(nextActive);
    if (removingActive || next.length === 0) {
      resetHostSessionState();
    }
    void deleteHostData(hostId).catch(() => {});
    persistHosts(next, nextActive);
  };

  const handleHostUrlUpdated = (hostId: string, url: string) => {
    const next = hostsRef.current.map((h) => (h.id === hostId ? { ...h, activeUrl: url } : h));
    hostsRef.current = next;
    setHosts(next);
    persistHosts(next, activeHostIdRef.current);
  };

  const handleOptimisticSteer = useCallback(
    (runId: string, prompt: string, provider?: string): string => {
      const ts = Date.now();
      lastLocalMutationAtRef.current[runId] = ts;
      const tempId = `opt-${ts}-${Math.random().toString(36).slice(2, 6)}`;
      const prevRunSnap =
        detailsMapRef.current[runId]?.run ?? runsRef.current.find((r) => r.id === runId);
      if (prevRunSnap) {
        optimisticSteerPrevRef.current[tempId] = {
          status: prevRunSnap.status,
          archived: prevRunSnap.archived,
          updated_at: prevRunSnap.updated_at,
        };
      }
      setDetailsMap((prev) => {
        const cur = prev[runId];
        if (!cur) return prev;
        const optStep: StepRecord = {
          run_id: runId,
          step_id: tempId,
          title: "Reply",
          kind: "agent",
          provider: provider || cur.steps[0]?.provider || defaultProviderRef.current,
          model: cur.steps[0]?.model || "",
          prompt,
          status: "running",
          approval_required: false,
          approved: true,
          output: "",
          error: "",
          started_at: ts,
          finished_at: 0,
          seq: cur.steps.length + 1,
        };
        return {
          ...prev,
          [runId]: {
            ...cur,
            run: { ...cur.run, status: "running", archived: false, updated_at: ts },
            steps: [...cur.steps, optStep],
          },
        };
      });
      setRuns((prev) =>
        prev.map((r) =>
          r.id === runId ? { ...r, status: "running", archived: false, updated_at: ts } : r,
        ),
      );
      return tempId;
    },
    [],
  );

  const handleRollbackOptimisticSteer = useCallback((runId: string, tempId: string) => {
    if (!tempId) return;
    const prevMeta = optimisticSteerPrevRef.current[tempId];
    delete optimisticSteerPrevRef.current[tempId];
    setDetailsMap((prev) => {
      const cur = prev[runId];
      if (!cur) return prev;
      return {
        ...prev,
        [runId]: {
          ...cur,
          run: prevMeta
            ? {
                ...cur.run,
                status: prevMeta.status,
                archived: prevMeta.archived,
                updated_at: prevMeta.updated_at,
              }
            : cur.run,
          steps: cur.steps.filter((s) => s.step_id !== tempId),
        },
      };
    });
    if (prevMeta) {
      setRuns((prev) =>
        prev.map((r) =>
          r.id === runId
            ? {
                ...r,
                status: prevMeta.status,
                archived: prevMeta.archived,
                updated_at: prevMeta.updated_at,
              }
            : r,
        ),
      );
    }
  }, []);

  const showBriefHud = useCallback((msg: string, ms = 1600) => {
    setWsHudAction(null);
    setWsHud(msg);
    if (wsHudTimerRef.current) clearTimeout(wsHudTimerRef.current);
    wsHudTimerRef.current = setTimeout(() => {
      setWsHud("");
      setWsHudAction(null);
    }, ms);
  }, []);
  showBriefHudRef.current = showBriefHud;

  const showActionHud = useCallback(
    (msg: string, ms: number, action: { label: string; onPress: () => void }) => {
      setWsHud(msg);
      setWsHudAction(action);
      if (wsHudTimerRef.current) clearTimeout(wsHudTimerRef.current);
      wsHudTimerRef.current = setTimeout(() => {
        setWsHud("");
        setWsHudAction(null);
      }, ms);
    },
    [],
  );

  const commitWorkspacesSync = useCallback(
    (nextWs: string[], nextDirs: Record<string, string>) => {
      workspacesRef.current = nextWs;
      workspaceDirsRef.current = nextDirs;
      setWorkspaces(nextWs);
      setWorkspaceDirs(nextDirs);
      const host = activeHostRef.current;
      if (!host) return;
      const reqHostKey = hostKeyOf(host);
      const nextVer = Math.max(0, seenSyncVersionRef.current) + 1;
      void duetApi
        .syncStateSave(host, {
          version: nextVer,
          workspaces_json: JSON.stringify(nextWs),
          workspace_dirs_json: JSON.stringify(nextDirs),
          active_workspace: activeStripWsRef.current || "home",
          read_cursors_json: JSON.stringify(readCursorsRef.current),
        })
        .then((res) => {
          if (hostKeyOf(activeHostRef.current) !== reqHostKey) return;
          if (typeof res?.version === "number" && res.version > seenSyncVersionRef.current) {
            seenSyncVersionRef.current = res.version;
          }
        })
        .catch(() => {});
    },
    [],
  );

  const openWorkspaceManager = useCallback(
    (tab: WorkspaceManagerTab = "manage", onSelect?: (ws: string) => void, focusWorkspace = "") => {
      wsManagerSelectRef.current = onSelect ?? null;
      setWsManagerTab(tab);
      setWsManagerFocusWs(focusWorkspace);
      setWsManagerOpen(true);
    },
    [],
  );

  const closeWorkspaceManager = useCallback(() => {
    setWsManagerOpen(false);
    setWsManagerFocusWs("");
    wsManagerSelectRef.current = null;
  }, []);

  const handleMobileAddOrSelectWorkspace = useCallback(
    (rawName: string, rawDir: string, existingWs?: string) => {
      const cb = wsManagerSelectRef.current;
      wsManagerSelectRef.current = null;
      const cleanName =
        existingWs || normalizeWorkspaceSlug(rawName) || `ws-${workspacesRef.current.length + 1}`;
      const cleanDir = rawDir.trim();
      const curList = workspacesRef.current;
      const nextList = curList.includes(cleanName) ? curList : [...curList, cleanName];
      const nextDirs =
        cleanDir && cleanName !== "home"
          ? { ...workspaceDirsRef.current, [cleanName]: cleanDir }
          : { ...workspaceDirsRef.current };
      commitWorkspacesSync(nextList, nextDirs);
      if (cb) {
        cb(cleanName);
      } else {
        setDraftWorkspace(cleanName);
        showBriefHud(`Workspace /${cleanName} ready`);
      }
    },
    [commitWorkspacesSync, showBriefHud],
  );

  const handleMobileRenameWorkspace = useCallback(
    (oldWs: string, rawNextName: string) => {
      const nextWs = normalizeWorkspaceSlug(rawNextName);
      if (!oldWs || oldWs === "home" || !nextWs || nextWs === "home" || nextWs === oldWs) return;
      if (workspacesRef.current.includes(nextWs)) {
        showBriefHud(`/${nextWs} already exists`);
        return;
      }
      const oldDir = workspaceDirsRef.current[oldWs] || "";
      const nextList = workspacesRef.current.map((w) => (w === oldWs ? nextWs : w));
      const nextDirs = { ...workspaceDirsRef.current };
      if (oldDir) nextDirs[nextWs] = oldDir;
      delete nextDirs[oldWs];
      commitWorkspacesSync(nextList, nextDirs);
      if (draftWorkspace === oldWs) setDraftWorkspace(nextWs);
      if (selectedWsFilter === oldWs) setSelectedWsFilter(nextWs);
      const host = activeHostRef.current;
      if (host) {
        for (const r of runsRef.current) {
          if ((r.workspace || "home") === oldWs) {
            void duetApi.moveWorkspace(host, r.id, nextWs, oldDir).catch(() => {});
          }
        }
      }
      setRuns((prev) =>
        prev.map((r) => ((r.workspace || "home") === oldWs ? { ...r, workspace: nextWs } : r)),
      );
      showBriefHud(`Renamed /${oldWs} → /${nextWs}`);
    },
    [commitWorkspacesSync, draftWorkspace, selectedWsFilter, showBriefHud],
  );

  const handleMobileSetWorkspaceDir = useCallback(
    (ws: string, dir: string) => {
      if (!ws || ws === "home") return;
      const nextDirs = { ...workspaceDirsRef.current, [ws]: dir.trim() };
      commitWorkspacesSync(workspacesRef.current, nextDirs);
      showBriefHud(`Updated /${ws} folder`);
    },
    [commitWorkspacesSync, showBriefHud],
  );

  const handleMobileMoveWorkspaceOrder = useCallback(
    (ws: string, delta: -1 | 1) => {
      if (!ws || ws === "home") return;
      const list = [...workspacesRef.current];
      const idx = list.indexOf(ws);
      const minIdx = list[0] === "home" ? 1 : 0;
      const nextIdx = idx + delta;
      if (idx < minIdx || nextIdx < minIdx || nextIdx >= list.length) return;
      const [moved] = list.splice(idx, 1);
      list.splice(nextIdx, 0, moved);
      commitWorkspacesSync(list, workspaceDirsRef.current);
    },
    [commitWorkspacesSync],
  );

  const handleMobileRemoveWorkspace = useCallback(
    (ws: string) => {
      if (!ws || ws === "home" || workspacesRef.current.length <= 1) return;
      const nextList = workspacesRef.current.filter((w) => w !== ws);
      const nextDirs = { ...workspaceDirsRef.current };
      delete nextDirs[ws];
      commitWorkspacesSync(nextList, nextDirs);
      if (draftWorkspace === ws) setDraftWorkspace("home");
      if (selectedWsFilter === ws) setSelectedWsFilter(null);
      showBriefHud(`Removed /${ws}`);
    },
    [commitWorkspacesSync, draftWorkspace, selectedWsFilter, showBriefHud],
  );

  const openThread = useCallback(
    async (run: RunRecord) => {
      void Haptics.selectionAsync();
      closeDrawer();
      if (activeHostRef.current?.id) {
        homeBoardBootedHostRef.current = activeHostRef.current.id;
      }
      setHomeBoardOpen(false);
      setDraftWorkspace(run.workspace || "home");
      setActivePaneId(null);
      setActiveTool(null);
      setOpenRunId(run.id);
      setUnreadRunIds((prev) => {
        if (!prev[run.id]) return prev;
        const next = { ...prev };
        delete next[run.id];
        return next;
      });
      const seenAt = Math.max(Date.now(), run.updated_at || 0);
      if ((readCursorsRef.current[run.id] || 0) < seenAt) {
        readCursorsRef.current[run.id] = seenAt;
        schedulePushReadCursors(activeHostRef.current);
      }
      // Always fetch fresh detail so switching back to a cached thread never shows stale turns/status
      if (!detailsMapRef.current[run.id]) {
        await loadRunDetail(run.id);
      } else {
        void loadRunDetail(run.id);
      }
    },
    [closeDrawer, loadRunDetail, schedulePushReadCursors],
  );

  const handleToggleUnread = useCallback(
    (runId: string) => {
      void Haptics.selectionAsync();
      setUnreadRunIds((prev) => {
        const next = { ...prev };
        if (next[runId]) {
          delete next[runId];
          readCursorsRef.current[runId] = Date.now();
        } else {
          next[runId] = true;
          readCursorsRef.current[runId] = 0;
        }
        schedulePushReadCursors(activeHostRef.current);
        return next;
      });
    },
    [schedulePushReadCursors],
  );

  const handleSnoozeRun = useCallback(
    async (runId: string, durationMins: number) => {
      if (!activeHost) return;
      try {
        await duetApi.snoozeRun(activeHost, runId, { duration_mins: durationMins });
        const now = Date.now();
        const until = now + durationMins * 60_000;
        lastLocalMutationAtRef.current[runId] = now;
        setRuns((prev) =>
          prev.map((r) => (r.id === runId ? { ...r, snoozed_until: until, updated_at: now } : r)),
        );
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showBriefHud(
          durationMins >= 60 ? `Snoozed for ${Math.round(durationMins / 60)}h` : `Snoozed ${durationMins}m`,
        );
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Snooze failed", 2000);
      }
    },
    [activeHost, showBriefHud],
  );

  const handleWakeRun = useCallback(
    async (runId: string) => {
      if (!activeHost) return;
      try {
        await duetApi.wakeRun(activeHost, runId);
        const now = Date.now();
        lastLocalMutationAtRef.current[runId] = now;
        setRuns((prev) =>
          prev.map((r) => (r.id === runId ? { ...r, snoozed_until: 0, updated_at: now } : r)),
        );
        void Haptics.selectionAsync();
        showBriefHud("Thread woken up");
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Wake failed", 2000);
      }
    },
    [activeHost, showBriefHud],
  );

  const handleReopenRun = useCallback(
    async (run: RunRecord) => {
      const host = activeHostRef.current;
      if (!host) return;
      try {
        await duetApi.unarchiveRun(host, run.id);
        const now = Date.now();
        lastLocalMutationAtRef.current[run.id] = now;
        const reopened: RunRecord = {
          ...run,
          archived: false,
          settled_at: 0,
          vault_archived_at: 0,
          updated_at: now,
        };
        setRuns((prev) => prev.map((r) => (r.id === run.id ? reopened : r)));
        void Haptics.selectionAsync();
        showBriefHud("Thread reopened", 1600);
        void openThread(reopened);
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Reopen failed", 2000);
      }
    },
    [openThread, showBriefHud],
  );

  const handleVaultArchiveRun = useCallback(
    async (runId: string): Promise<boolean> => {
      if (!activeHost) return false;
      try {
        await duetApi.vaultArchiveRun(activeHost, runId);
        const now = Date.now();
        lastLocalMutationAtRef.current[runId] = now;
        setRuns((prev) =>
          prev.map((r) =>
            r.id === runId ? { ...r, archived: true, vault_archived_at: now, updated_at: now } : r,
          ),
        );
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showBriefHud("Moved to Archive Vault");
        return true;
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Vault archive failed", 2000);
        return false;
      }
    },
    [activeHost, showBriefHud],
  );

  const handleVaultUnarchiveRun = useCallback(
    async (runId: string): Promise<boolean> => {
      const host = activeHostRef.current;
      if (!host) return false;
      try {
        await duetApi.vaultUnarchiveRun(host, runId);
        const now = Date.now();
        lastLocalMutationAtRef.current[runId] = now;
        void syncHost(host, { full: false, force: true, openRun: false });
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showBriefHud("Restored from Vault");
        return true;
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Restore failed", 2000);
        return false;
      }
    },
    [syncHost, showBriefHud],
  );

  const handleRegenerateTitle = useCallback(
    async (runId: string) => {
      if (!activeHost) return;
      showBriefHud("Regenerating title…", 1800);
      try {
        const res = await duetApi.regenerateTitle(activeHost, runId);
        if (res.ok && res.title) {
          const nextTitle = res.title;
          setRuns((prev) => prev.map((r) => (r.id === runId ? { ...r, title: nextTitle } : r)));
          setDetailsMap((prev) => {
            const cur = prev[runId];
            if (!cur) return prev;
            return { ...prev, [runId]: { ...cur, run: { ...cur.run, title: nextTitle } } };
          });
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showBriefHud("Title updated");
        }
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Title regen failed", 2000);
      }
    },
    [activeHost, showBriefHud],
  );

  const handleBulkTriageRuns = useCallback(
    async (ids: string[], action: DrawerBulkAction): Promise<boolean> => {
      const host = activeHostRef.current;
      if (!host || ids.length === 0) return false;
      try {
        await duetApi.bulkTriageRuns(host, {
          run_ids: ids,
          action,
          duration_mins: action === "snooze" ? 60 : undefined,
        });
        const now = Date.now();
        if (action === "delete") {
          for (const id of ids) {
            deletedRunIdsRef.current.set(id, now);
            lastLocalMutationAtRef.current[id] = now;
          }
          const delSet = new Set(ids);
          setRuns((prev) => prev.filter((r) => !delSet.has(r.id)));
          setDetailsMap((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const id of ids) {
              if (id in next) {
                delete next[id];
                changed = true;
              }
            }
            return changed ? next : prev;
          });
          if (openRunIdRef.current && delSet.has(openRunIdRef.current)) {
            setOpenRunId(null);
          }
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showBriefHud(`${action.replace("_", " ")} (${ids.length})`);
        void syncHost(host, { full: false, force: true, openRun: false });
        return true;
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Bulk action failed", 2200);
        return false;
      }
    },
    [syncHost, showBriefHud],
  );

  const moveRunToWorkspace = useCallback(
    async (run: RunRecord, targetWs: string) => {
      if (!activeHost) return;
      const fromWs = run.workspace || "home";
      if (!targetWs || targetWs === fromWs) return;
      const nextCwd = targetWs === "home" ? "." : workspaceDirsRef.current[targetWs] || "";
      const cwdChanged = Boolean(nextCwd && nextCwd !== run.cwd);
      const now = Date.now();
      lastLocalMutationAtRef.current[run.id] = now;

      // Optimistic local update across thread list and cached detail
      setRuns((prev) =>
        prev.map((r) =>
          r.id === run.id
            ? {
                ...r,
                workspace: targetWs,
                cwd: nextCwd || r.cwd,
                session_id: cwdChanged ? "" : r.session_id,
                updated_at: now,
              }
            : r,
        ),
      );
      setDetailsMap((prev) => {
        const cur = prev[run.id];
        if (!cur) return prev;
        return {
          ...prev,
          [run.id]: {
            ...cur,
            run: {
              ...cur.run,
              workspace: targetWs,
              cwd: nextCwd || cur.run.cwd,
              session_id: cwdChanged ? "" : cur.run.session_id,
              updated_at: now,
            },
          },
        };
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showBriefHud(`Moved to ${targetWs === "home" ? "Home" : `/${targetWs}`}`);

      try {
        await duetApi.moveWorkspace(activeHost, run.id, targetWs, nextCwd);
        if (openRunIdRef.current === run.id) {
          void loadRunDetail(run.id);
        }
      } catch (err) {
        showBriefHud(err instanceof Error ? err.message : "Failed moving session", 2400);
        void syncHost(activeHost, { full: false, force: true, openRun: openRunIdRef.current === run.id });
      }
    },
    [activeHost, showBriefHud, loadRunDetail, syncHost],
  );

  const openWorkspacePane = useCallback(
    (
      kind: WorkspacePaneKind,
      opts?: {
        ws?: string;
        title?: string;
        terminalId?: string;
        fileJump?: { dir: string; path: string; line: number };
        forceNew?: boolean;
      },
    ) => {
      const targetWs = opts?.ws || activeStripWsRef.current || draftWorkspaceRef.current || "home";
      setDraftWorkspace(targetWs);
      const existing = workspacePanesByWsRef.current[targetWs] ?? [];
      let chosen = !opts?.forceNew
        ? existing.find((p) =>
            opts?.terminalId ? p.terminalId === opts.terminalId : p.kind === kind,
          )
        : undefined;
      if (!chosen) {
        chosen = {
          id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind,
          workspace: targetWs,
          title: opts?.title || defaultPaneTitle(kind, targetWs),
          terminalId: opts?.terminalId,
          fileJump: opts?.fileJump,
        };
        setWorkspacePanesByWs((prev) => ({
          ...prev,
          [targetWs]: [...(prev[targetWs] ?? []), chosen!],
        }));
      } else if (opts?.fileJump || opts?.title) {
        const updated: WorkspacePaneItem = {
          ...chosen,
          title: opts.title || chosen.title,
          fileJump: opts.fileJump ?? chosen.fileJump,
        };
        chosen = updated;
        setWorkspacePanesByWs((prev) => ({
          ...prev,
          [targetWs]: (prev[targetWs] ?? []).map((p) => (p.id === updated.id ? updated : p)),
        }));
      }
      if (opts?.fileJump) setFileJump(opts.fileJump);
      else if (kind !== "files") setFileJump(null);
      setActivePaneId(chosen.id);
      setActiveTool(paneKindToToolId(kind));
    },
    [],
  );

  const performCloseWorkspacePane = useCallback(
    (pane: WorkspacePaneItem) => {
      setWorkspacePanesByWs((prev) => ({
        ...prev,
        [pane.workspace]: (prev[pane.workspace] ?? []).filter((p) => p.id !== pane.id),
      }));
      if (activePaneIdRef.current === pane.id) {
        setActivePaneId(null);
        setActiveTool(null);
      }
      if (pane.kind === "term" && pane.terminalId) {
        const termId = pane.terminalId;
        const host = activeHostRef.current;
        closedTerminalIdsRef.current.set(termId, Date.now());
        if (host) {
          void duetApi.deleteTerminal(host, termId).catch(() => {
            closedTerminalIdsRef.current.delete(termId);
            showBriefHud("Failed to close terminal", 2000);
          });
        }
      }
    },
    [showBriefHud],
  );

  const closeWorkspacePane = useCallback(
    (pane: WorkspacePaneItem) => {
      if (pane.kind === "term" && pane.terminalId) {
        Alert.alert(
          "Close Terminal?",
          `This will terminate the running shell session (${pane.title}).`,
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Close Terminal",
              style: "destructive",
              onPress: () => performCloseWorkspacePane(pane),
            },
          ],
        );
        return;
      }
      performCloseWorkspacePane(pane);
    },
    [performCloseWorkspacePane],
  );

  const selectWorkspacePane = useCallback((pane: WorkspacePaneItem) => {
    setHomeBoardOpen(false);
    setDraftWorkspace(pane.workspace);
    setFileJump(pane.fileJump ?? null);
    setActivePaneId(pane.id);
    setActiveTool(paneKindToToolId(pane.kind));
  }, []);

  const setToolClearingJump = useCallback(
    (tool: ToolId | null) => {
      if (!tool) {
        setFileJump(null);
        setActivePaneId(null);
        setActiveTool(null);
        return;
      }
      openWorkspacePane(toolIdToPaneKind(tool));
    },
    [openWorkspacePane],
  );

  const openTerminalPane = useCallback(
    (info: TerminalInfo, wsOverride?: string) => {
      const ws = wsOverride || activeStripWsRef.current || draftWorkspaceRef.current || "home";
      const shell = (info.shell || "shell").split("/").pop() || "shell";
      openWorkspacePane("term", {
        ws,
        terminalId: info.id,
        title: `${shell} · ${ws === "home" ? "Home" : ws}`,
      });
    },
    [openWorkspacePane],
  );

  const startBlankChat = useCallback(
    (ws?: string, parentRun: RunRecord | null = null) => {
      void Haptics.selectionAsync();
      if (parentRun) {
        setDraftWorkspace(parentRun.workspace || ws || "home");
        setDraftParentRun(parentRun);
      } else {
        setDraftParentRun(null);
        setDraftSideContext(null);
        if (ws) setDraftWorkspace(ws);
        else if (selectedWsFilterRef.current) setDraftWorkspace(selectedWsFilterRef.current);
      }
      setHomeBoardOpen(false);
      setOpenRunId(null);
      setToolClearingJump(null);
      closeDrawer();
    },
    [closeDrawer, setToolClearingJump],
  );

  const openFileFromThread = useCallback(
    (rawPath: string, line = 0) => {
      const trimmed = (rawPath || "").trim();
      if (!trimmed || trimmed.includes("\0") || trimmed.includes("\\")) {
        showBriefHud("Invalid file path", 1800);
        return;
      }
      const hasTraversal = (p: string) =>
        p.split("/").some((seg) => seg === ".." || /%2e%2e/i.test(seg));
      if (hasTraversal(trimmed)) {
        showBriefHud("Blocked path outside workspace", 2000);
        return;
      }

      const curOpenId = openRunIdRef.current;
      const curRun = curOpenId ? detailsMapRef.current[curOpenId]?.run : null;
      const wsFilter = selectedWsFilterRef.current;
      const dirs = workspaceDirsRef.current;
      const fallbackDir =
        curRun?.worktree_path || curRun?.cwd || (wsFilter ? dirs[wsFilter] : undefined) || ".";
      let targetDir = fallbackDir;
      let relPath = trimmed;

      if (trimmed.startsWith("/")) {
        const normAbs = trimmed.replace(/\/+/g, "/");
        const candidates = [curRun?.worktree_path, curRun?.cwd, ...Object.values(dirs)]
          .filter((d): d is string => Boolean(d && d.startsWith("/")))
          .map((d) => d.replace(/\/+/g, "/").replace(/\/+$/, ""))
          .sort((a, b) => b.length - a.length);
        const hit = candidates.find((root) => normAbs.startsWith(`${root}/`));
        if (!hit) {
          showBriefHud("Path is outside allowed workspaces", 2000);
          return;
        }
        targetDir = hit;
        relPath = normAbs.slice(hit.length + 1);
      }

      relPath = relPath.replace(/^\/+/, "");
      if (!relPath || hasTraversal(relPath)) {
        showBriefHud("Invalid file path", 1800);
        return;
      }

      const jump = { dir: targetDir, path: relPath, line };
      openWorkspacePane("files", {
        title: relPath.split("/").pop() || "Files",
        fileJump: jump,
      });
    },
    [showBriefHud, openWorkspacePane],
  );

  const handleRefreshThread = useCallback(async () => {
    const host = activeHostRef.current;
    if (!host) return;
    if (!connectedRef.current) {
      setStreamEpoch((v) => v + 1);
    }
    await syncHost(host, { full: false, force: true, openRun: true });
  }, [syncHost]);

  const startNewThread = async (payload: StartNewThreadPayload) => {
    if (!activeHost) return;
    const reqHostKey = hostKeyOf(activeHost);
    const ws = payload.workspace || "home";
    const mappedDir = (workspaceDirsRef.current[ws] || workspaceDirs[ws] || "").trim();
    const cwd = ws === "home" ? "." : mappedDir && mappedDir !== "." ? mappedDir : "";
    let finalPrompt = payload.prompt;
    if (draftParentRun && draftSideContext && draftSideContext.context.trim()) {
      const safeTitle = draftSideContext.parentTitle.replace(/"/g, "'");
      finalPrompt = `<side_chat parent="${safeTitle}">\n${draftSideContext.context}\n</side_chat>\n\n${finalPrompt}`;
    }

    const ts = Date.now();
    const tempRunId = `opt-run-${ts}-${Math.random().toString(36).slice(2, 6)}`;
    const tempStepId = `opt-${ts}-${Math.random().toString(36).slice(2, 6)}`;
    const prevOpenRunId = openRunIdRef.current;
    const chosenProvider = payload.provider || defaultProvider;
    const optRun: RunRecord = {
      id: tempRunId,
      workspace: ws,
      workflow_name: payload.workflow || "quick",
      title: "",
      prompt: finalPrompt,
      status: "running",
      cwd: cwd || ".",
      parent_run_id: payload.parentRunId ?? draftParentRun?.id ?? "",
      thread_kind: payload.threadKind ?? (draftParentRun ? "side" : "main"),
      effort: payload.effort ?? "",
      interaction_mode: payload.mode,
      verify_loop_max: payload.verifyLoopMax ?? 0,
      created_at: ts,
      updated_at: ts,
      finished_at: 0,
      error: "",
    };
    const optStep: StepRecord = {
      run_id: tempRunId,
      step_id: tempStepId,
      title: "Turn 1",
      kind: "agent",
      provider: chosenProvider,
      model: payload.model ?? "",
      prompt: finalPrompt,
      status: "running",
      approval_required: false,
      approved: true,
      output: "",
      error: "",
      started_at: ts,
      finished_at: 0,
      seq: 1,
    };
    const optDetail: RunDetailResponse = {
      run: optRun,
      steps: [optStep],
      events: [],
    };

    lastLocalMutationAtRef.current[tempRunId] = ts;
    setDetailsMap((prev) => ({ ...prev, [tempRunId]: optDetail }));
    setRuns((prev) => [optRun, ...prev]);
    setOpenRunId(tempRunId);
    setToolClearingJump(null);
    closeOverviewAnimated(0);
    closeDrawer();

    try {
      const created = await duetApi.createRun(activeHost, {
        workspace: ws,
        workflow: payload.workflow || "quick",
        prompt: finalPrompt,
        provider: chosenProvider,
        model: payload.model ?? "",
        effort: payload.effort ?? "",
        use_worktree: payload.useWorktree ?? false,
        cwd,
        parent_run_id: payload.parentRunId ?? draftParentRun?.id ?? "",
        thread_kind: payload.threadKind ?? (draftParentRun ? "side" : "main"),
        mode: payload.mode,
        verify_loop_max: payload.verifyLoopMax,
      });
      if (hostKeyOf(activeHostRef.current) !== reqHostKey) {
        delete lastLocalMutationAtRef.current[tempRunId];
        return;
      }
      const now = Date.now();
      delete lastLocalMutationAtRef.current[tempRunId];
      deletedRunIdsRef.current.delete(created.run.id);
      lastLocalMutationAtRef.current[created.run.id] = now;
      setDraftParentRun(null);
      setDraftSideContext(null);
      setDetailsMap((prev) => {
        const next: Record<string, RunDetailResponse> = { ...prev, [created.run.id]: created };
        delete next[tempRunId];
        return pruneDetailsMap(next, [created.run.id, openRunIdRef.current]);
      });
      setRuns((prev) => [
        created.run,
        ...prev.filter((r) => r.id !== created.run.id && r.id !== tempRunId),
      ]);
      setOpenRunId((cur) => (cur === tempRunId ? created.run.id : cur));
    } catch (err) {
      delete lastLocalMutationAtRef.current[tempRunId];
      if (hostKeyOf(activeHostRef.current) !== reqHostKey) return;
      setDetailsMap((prev) => {
        if (!(tempRunId in prev)) return prev;
        const next = { ...prev };
        delete next[tempRunId];
        return next;
      });
      setRuns((prev) => prev.filter((r) => r.id !== tempRunId));
      setOpenRunId((cur) => (cur === tempRunId ? prevOpenRunId : cur));
      throw err;
    }
  };

  const startRace = async (payload: StartRacePayload) => {
    if (!activeHost || payload.providers.length < 2) return;
    const reqHostKey = hostKeyOf(activeHost);
    const ws = payload.workspace || "home";
    const mappedDir = (workspaceDirsRef.current[ws] || workspaceDirs[ws] || "").trim();
    const cwd = ws === "home" ? "." : mappedDir && mappedDir !== "." ? mappedDir : "";
    const settled = await Promise.allSettled(
      payload.providers.map((prov) =>
        duetApi.createRun(activeHost, {
          workspace: ws,
          workflow: "quick",
          prompt: payload.prompt,
          provider: prov,
          cwd,
          mode: payload.mode,
          use_worktree: payload.useWorktree,
          verify_loop_max: payload.autoVerify ? 2 : 0,
        }),
      ),
    );
    if (hostKeyOf(activeHostRef.current) !== reqHostKey) return;
    const created = settled
      .filter((r): r is PromiseFulfilledResult<RunDetailResponse> => r.status === "fulfilled")
      .map((r) => r.value);
    if (created.length === 0) {
      const firstErr = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
      throw firstErr?.reason instanceof Error
        ? firstErr.reason
        : new Error("Failed starting race contenders");
    }
    const now = Date.now();
    for (const r of created) {
      deletedRunIdsRef.current.delete(r.run.id);
      lastLocalMutationAtRef.current[r.run.id] = now;
    }
    setDetailsMap((prev) => {
      const next = { ...prev };
      for (const r of created) next[r.run.id] = r;
      return pruneDetailsMap(next, created.map((r) => r.run.id));
    });
    setRuns((prev) => {
      const newIds = new Set(created.map((r) => r.run.id));
      return [...created.map((r) => r.run), ...prev.filter((r) => !newIds.has(r.id))];
    });
    if (created.length >= 2) {
      const gid = `race-${Date.now()}`;
      setRaceGroups((prev) => ({ ...prev, [gid]: created.map((r) => r.run.id) }));
    }
    if (created.length < payload.providers.length) {
      showBriefHud(`Started ${created.length}/${payload.providers.length} race contenders`, 2400);
    }
    setOpenRunId(created[0].run.id);
    setToolClearingJump(null);
    closeOverviewAnimated(0);
    closeDrawer();
  };

  const handleVerifyRace = async (gid: string) => {
    if (!activeHost || raceVerifying) return;
    const ids = raceGroups[gid];
    if (!ids?.length) return;
    setRaceVerifying(true);
    try {
      const res = await duetApi.raceScorecard(activeHost, ids, true);
      setRaceScorecards((prev) => ({ ...prev, [gid]: res.entries ?? [] }));
    } catch {
      // ignore
    } finally {
      setRaceVerifying(false);
    }
  };

  const handleAdoptRaceWinner = async (gid: string, winnerRunId: string) => {
    if (!activeHost || raceAdoptingId) return;
    const members = raceGroups[gid] ?? [];
    const losers = members.filter((id) => id !== winnerRunId);
    const wRun = detailsMap[winnerRunId]?.run ?? runs.find((r) => r.id === winnerRunId);
    const ws = wRun?.workspace || draftWorkspace || "home";
    const baseDir = ws === "home" ? "." : workspaceDirsRef.current[ws] || workspaceDirs[ws] || ".";
    setRaceAdoptingId(winnerRunId);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      const res = await duetApi.raceAdopt(activeHost, {
        winner_run_id: winnerRunId,
        loser_run_ids: losers,
        base_dir: baseDir,
        apply_changes: Boolean(wRun?.worktree_path),
      });
      if (res.ok) {
        const now = Date.now();
        const loserSet = new Set(losers);
        for (const id of losers) lastLocalMutationAtRef.current[id] = now;
        setRuns((prev) =>
          prev.map((r) => (loserSet.has(r.id) ? { ...r, archived: true, updated_at: now } : r)),
        );
        setRaceGroups((prev) => {
          const next = { ...prev };
          delete next[gid];
          return next;
        });
        void syncHost(activeHost, { full: false, force: true, openRun: true });
      }
    } finally {
      setRaceAdoptingId("");
    }
  };

  // Stable memoized callbacks passed to ThreadScreen so streaming chunks don't churn prop identities
  const startNewThreadRef = useRef(startNewThread);
  startNewThreadRef.current = startNewThread;
  const startRaceRef = useRef(startRace);
  startRaceRef.current = startRace;
  const handleVerifyRaceRef = useRef(handleVerifyRace);
  handleVerifyRaceRef.current = handleVerifyRace;
  const handleAdoptRaceWinnerRef = useRef(handleAdoptRaceWinner);
  handleAdoptRaceWinnerRef.current = handleAdoptRaceWinner;

  const handleStartSideChatCb = useCallback(
    (parentRun: RunRecord, turnContext?: string) => {
      const parentTitle = (
        (parentRun.title || "").trim() ||
        cleanSnippet(parentRun.prompt).slice(0, 64) ||
        "Parent thread"
      ).slice(0, 72);
      const det = detailsMapRef.current[parentRun.id];
      const latestStep = det?.steps
        ? [...det.steps].reverse().find((s) => (s.output || "").trim().length > 0)
        : null;
      const parts: string[] = [];
      const cleanParentPrompt = cleanSnippet(parentRun.prompt);
      if (cleanParentPrompt) parts.push(`Parent prompt: ${cleanParentPrompt.slice(0, 800)}`);
      if (turnContext && turnContext.trim()) {
        parts.push(`Selected turn excerpt:\n${turnContext.trim().slice(0, 3200)}`);
      } else if (latestStep?.output) {
        parts.push(`Latest response:\n${latestStep.output.trim().slice(0, 3200)}`);
      }
      setDraftSideContext({ parentTitle, context: parts.join("\n\n") });
      startBlankChat(parentRun.workspace, parentRun);
    },
    [startBlankChat],
  );

  const handleOverviewCompactModeChange = useCallback((compact: boolean) => {
    setOverviewCompactMode(compact);
    void SecureStore.setItemAsync("duet.overview.compact", compact ? "1" : "0").catch(() => {});
  }, []);

  const setHomeViewModeValue = useCallback(
    (next: HomeViewMode, announce = false) => {
      setHomeViewMode(next);
      homeViewModeRef.current = next;
      void SecureStore.setItemAsync(HOME_VIEW_MODE_STORAGE_KEY, next).catch(() => {});
      if (next === "board") {
        setDraftWorkspace("home");
        setToolClearingJump(null);
        setHomeBoardOpen(true);
      } else {
        setHomeBoardOpen(false);
        setToolClearingJump(null);
        setDraftWorkspace("home");
        setSelectedWsFilter(null);
        setDraftParentRun(null);
        setDraftSideContext(null);
        setOpenRunId(null);
      }
      if (announce) {
        showBriefHud(next === "board" ? "Home: Board" : "Home: Row", 1600);
      }
    },
    [setToolClearingJump, showBriefHud],
  );

  const goHome = useCallback(() => {
    Keyboard.dismiss();
    setToolClearingJump(null);
    setSelectedWsFilter(null);
    setDraftWorkspace("home");
    setDraftParentRun(null);
    setDraftSideContext(null);
    if (homeViewModeRef.current === "board") {
      setHomeBoardOpen(true);
    } else {
      setHomeBoardOpen(false);
      setOpenRunId(null);
    }
  }, [setToolClearingJump]);

  const openHomeBoard = useCallback(() => {
    setHomeViewModeValue("board", false);
    closeDrawer();
    if (overviewOpenRef.current) closeOverviewAnimated(0);
  }, [setHomeViewModeValue, closeDrawer, closeOverviewAnimated]);

  const toggleHomeViewMode = useCallback(() => {
    const next: HomeViewMode = homeViewModeRef.current === "board" ? "strip" : "board";
    setHomeViewModeValue(next, true);
  }, [setHomeViewModeValue]);

  const handleKanbanApproveRun = useCallback(
    async (run: RunRecord) => {
      // Never approve blindly: open the thread so the user sees the step/action before approving.
      if (drawerOpenRef.current) closeDrawer();
      setTabSwitcherOpen(false);
      await openThread(run);
    },
    [closeDrawer, openThread],
  );

  const handleKanbanWakeRun = useCallback(
    (run: RunRecord) => {
      void handleWakeRun(run.id);
    },
    [handleWakeRun],
  );

  const handleUndoSettleRun = useCallback(
    async (run: RunRecord) => {
      const host = activeHostRef.current;
      if (!host) return;
      try {
        await duetApi.unarchiveRun(host, run.id);
        const now = Date.now();
        lastLocalMutationAtRef.current[run.id] = now;
        setRuns((prev) =>
          prev.map((x) =>
            x.id === run.id ? { ...x, archived: false, settled_at: 0, updated_at: now } : x,
          ),
        );
        void Haptics.selectionAsync();
        showBriefHud("Settle undone", 1600);
      } catch (err) {
        showBriefHud(err instanceof Error ? err.message : "Undo failed", 2000);
      }
    },
    [showBriefHud],
  );

  const handleOverviewSettleRun = useCallback(
    (run: RunRecord) => {
      const host = activeHostRef.current;
      if (!host) return;
      void duetApi
        .settleRun(host, run.id, { note: "", cleanup_worktree: false, commit_message: "" })
        .then(() => {
          setRuns((prev) =>
            prev.map((x) => (x.id === run.id ? { ...x, archived: true, settled_at: Date.now() } : x)),
          );
          showActionHud("Thread settled (worktree kept)", 4000, {
            label: "Undo",
            onPress: () => {
              void handleUndoSettleRun(run);
            },
          });
        })
        .catch(() => showBriefHud("Settle failed", 2000));
    },
    [handleUndoSettleRun, showActionHud, showBriefHud],
  );

  const handleOverviewSnoozeRun = useCallback(
    (run: RunRecord) => {
      const host = activeHostRef.current;
      if (!host) return;
      void duetApi
        .snoozeRun(host, run.id, { duration_mins: 60 })
        .then(() => {
          const until = Date.now() + 60 * 60_000;
          setRuns((prev) => prev.map((x) => (x.id === run.id ? { ...x, snoozed_until: until } : x)));
          showBriefHud("Snoozed for 1 hour", 1600);
        })
        .catch(() => showBriefHud("Snooze failed", 2000));
    },
    [showBriefHud],
  );

  const handleOverviewSweepWorkspace = useCallback(
    (ws: string) => {
      const host = activeHostRef.current;
      if (!host) return;
      const now = Date.now();
      const finishedCount = runsRef.current.filter(
        (r) =>
          isRunActiveOnStage(r, now) &&
          (r.workspace || "home") === ws &&
          classifyMobileRunState(r) === "done",
      ).length;
      if (finishedCount <= 0) {
        showBriefHud("No finished threads to sweep", 1600);
        return;
      }
      const wsLabel = ws === "home" ? "Home" : `/${ws}`;
      Alert.alert(
        "Sweep Finished Threads?",
        `Settle ${finishedCount} finished thread${finishedCount === 1 ? "" : "s"} in ${wsLabel}? Git worktrees will be preserved.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: `Sweep ${finishedCount}`,
            onPress: () => {
              void duetApi
                .settleAll(host, ws)
                .then((res) => {
                  void syncHost(host, { full: true, force: true, openRun: false });
                  const n = typeof res?.settled_count === "number" ? res.settled_count : finishedCount;
                  showBriefHud(n > 0 ? `Settled ${n} finished` : "Settled finished threads", 1800);
                })
                .catch(() => showBriefHud("Sweep failed", 2000));
            },
          },
        ],
      );
    },
    [showBriefHud, syncHost],
  );

  // Cross-workspace background attention badge for ≡ drawer button (must be above early returns)
  const drawerBadge = useMemo(() => {
    const now = Math.max(Date.now(), nowTick);
    let approval = 0;
    let failed = 0;
    let unread = 0;
    for (const r of runs) {
      if (!isRunActiveOnStage(r, now)) continue;
      if (r.id === openRunId && !activeTool) continue;
      const st = classifyMobileRunState(r);
      if (st === "input" || st === "woke" || st === "limited") approval += 1;
      else if (st === "failed") failed += 1;
      if (unreadRunIds[r.id]) unread += 1;
    }
    if (approval > 0) return { count: approval, tone: "err" as const };
    if (failed > 0) return { count: failed, tone: "warn" as const };
    if (unread > 0) return { count: unread, tone: "accent" as const };
    return { count: 0, tone: "warn" as const };
  }, [runs, openRunId, activeTool, unreadRunIds, nowTick]);

  const activeDetail = openRunId ? detailsMap[openRunId] ?? null : null;
  const activeRunLiveSubCount = useMemo(() => {
    const id = activeDetail?.run.id;
    if (!id) return 0;
    let n = 0;
    for (const r of runs) {
      if (r.parent_run_id === id && r.thread_kind === "subagent" && isRunLiveStatus(r.status)) {
        n += 1;
      }
    }
    return n;
  }, [activeDetail?.run.id, runs]);
  const activeStripWs = homeBoardOpen
    ? "home"
    : activeDetail?.run.workspace || draftWorkspace || "home";
  activeStripWsRef.current = activeStripWs;
  const runsByWs = useMemo(() => {
    const now = Math.max(Date.now(), nowTick);
    const map = new Map<string, RunRecord[]>();
    for (const r of runs) {
      if (!isRunActiveOnStage(r, now)) continue;
      const ws = r.workspace || "home";
      const list = map.get(ws);
      if (list) list.push(r);
      else map.set(ws, [r]);
    }
    return map;
  }, [runs, nowTick]);

  const wsColumns = useMemo(
    () => runsByWs.get(activeStripWs) ?? EMPTY_RUNS,
    [runsByWs, activeStripWs],
  );

  const waitingTriage = useMemo(
    () =>
      computeNextWaitingRun(
        runs,
        openRunId,
        unreadRunIds,
        Math.max(Date.now(), nowTick),
      ),
    [runs, openRunId, unreadRunIds, nowTick],
  );
  const waitingTriageRef = useRef(waitingTriage);
  waitingTriageRef.current = waitingTriage;

  const openTabSwitcher = useCallback(() => {
    Keyboard.dismiss();
    setTabSwitcherOpen(true);
  }, []);

  const jumpNextWaiting = useCallback(() => {
    const next = waitingTriageRef.current.next;
    if (!next) {
      showBriefHud("All clear — nothing waiting", 1400);
      return;
    }
    const targetWs = next.workspace || "home";
    void openThread(next);
    if (targetWs !== activeStripWsRef.current) {
      showBriefHud(`→ ${targetWs === "home" ? "Home" : `/${targetWs}`}`, 1400);
    }
  }, [openThread, showBriefHud]);

  // Stable sheet & OverviewScreen callbacks (must be above early returns; read refs to avoid stale closures)
  const handleCloseToolsSheet = useCallback(() => setToolsOpen(false), []);
  const handleCloseTriageSheet = useCallback(() => setTriageRun(null), []);

  const handleDrawerRefresh = useCallback(() => {
    const host = activeHostRef.current;
    if (!host) return;
    void Haptics.selectionAsync();
    setRefreshing(true);
    if (!connectedRef.current) setStreamEpoch((e) => e + 1);
    void loadIssues(host);
    void syncHost(host, { full: true, force: true, openRun: true }).finally(() =>
      setRefreshing(false),
    );
  }, [loadIssues, syncHost]);

  const handleDrawerStartIssueConductor = useCallback(
    (workspace: string, prompt: string, provider: string) => {
      void startNewThreadRef
        .current({
          workspace,
          prompt,
          provider,
          mode: "conductor",
          verifyLoopMax: 3,
        })
        .catch((err) =>
          showBriefHud(err instanceof Error ? err.message : "Could not start thread", 2200),
        );
    },
    [showBriefHud],
  );

  const handleOverviewRefresh = useCallback(() => {
    const host = activeHostRef.current;
    if (!host) return;
    setRefreshing(true);
    if (!connectedRef.current) setStreamEpoch((v) => v + 1);
    void syncHost(host, { full: true, force: true, openRun: true }).finally(() =>
      setRefreshing(false),
    );
  }, [syncHost]);

  const handleOverviewSelectRun = useCallback(
    (run: RunRecord) => {
      void openThread(run);
      closeOverviewAnimated(0);
    },
    [openThread, closeOverviewAnimated],
  );

  const handleOverviewNewInWorkspace = useCallback(
    (ws: string) => {
      startBlankChat(ws);
      closeOverviewAnimated(0);
    },
    [startBlankChat, closeOverviewAnimated],
  );

  const handleOverviewOpenTool = useCallback(
    (ws: string, tool: "files" | "diff" | "terminal") => {
      setSelectedWsFilter(ws);
      openWorkspacePane(toolIdToPaneKind(tool), { ws });
      closeOverviewAnimated(0);
    },
    [openWorkspacePane, closeOverviewAnimated],
  );

  const handleOverviewSelectPane = useCallback(
    (pane: WorkspacePaneItem) => {
      selectWorkspacePane(pane);
      closeOverviewAnimated(0);
    },
    [selectWorkspacePane, closeOverviewAnimated],
  );

  const handleOverviewClose = useCallback(() => {
    closeOverviewAnimated(0);
  }, [closeOverviewAnimated]);

  const activeWsForTools =
    activeDetail?.run.workspace && activeDetail.run.workspace !== "home"
      ? activeDetail.run.workspace
      : selectedWsFilter && selectedWsFilter !== "home"
        ? selectedWsFilter
        : workspaces.find((w) => w !== "home");

  const openRunById = useCallback(
    (runId: string) => {
      if (!runId) return;
      setHomeBoardOpen(false);
      setOpenRunId(runId);
      setUnreadRunIds((prev) => {
        if (!prev[runId]) return prev;
        const copy = { ...prev };
        delete copy[runId];
        return copy;
      });
      setToolClearingJump(null);
      closeOverviewAnimated(0);
      closeDrawer();
      void loadRunDetail(runId);
    },
    [setToolClearingJump, closeOverviewAnimated, closeDrawer, loadRunDetail],
  );
  openRunByIdRef.current = openRunById;

  const sendToolSnippetToChat = useCallback(
    (snippet: string) => {
      setDraftAppendText(snippet);
      setToolClearingJump(null);
    },
    [setToolClearingJump],
  );

  const paletteActions = useMemo<PaletteActionItem[]>(
    () => [
      { id: "new", label: "+ New Chat", hint: "Start blank thread", onRun: () => startBlankChat() },
      {
        id: "home-board",
        label: homeViewMode === "board" ? "Home: Switch to Row" : "Home: Kanban Board",
        hint:
          homeViewMode === "board"
            ? "Return Home to row list view"
            : "Live status columns across all workspaces",
        onRun: () => toggleHomeViewMode(),
      },
      { id: "ov", label: "Workspace Overview", hint: "Spatial grid of all workspaces", onRun: () => openOverviewAnimated(0) },
      {
        id: "top-tab-strip",
        label: showTopTabStrip ? "Top Tab Strip: Hide" : "Top Tab Strip: Show",
        hint: showTopTabStrip
          ? "Reclaim top reading space (swipe bottom dock for tabs)"
          : "Show horizontal workspace tabs under the header",
        onRun: () => {
          setShowTopTabStrip((prev) => {
            const next = !prev;
            void SecureStore.setItemAsync("duet.mobile.topTabStrip", next ? "1" : "0").catch(
              () => {},
            );
            showBriefHud(next ? "Top tab strip shown" : "Top tab strip hidden", 1600);
            return next;
          });
        },
      },
      {
        id: "stage-hold-gesture",
        label: stageHoldEnabled
          ? "Hold-to-Switch Workspaces: Disable"
          : "Hold-to-Switch Workspaces: Enable",
        hint: "Hold 0.55s anywhere on screen to open workspace deck",
        onRun: () => {
          setStageHoldEnabled((prev) => {
            const next = !prev;
            void SecureStore.setItemAsync("duet.mobile.stageHoldGesture", next ? "1" : "0").catch(
              () => {},
            );
            showBriefHud(
              next ? "Stage-hold switcher enabled" : "Stage-hold switcher disabled",
              1600,
            );
            return next;
          });
        },
      },
      ...TOOL_ITEMS.map((t) => ({
        id: `tool:${t.id}`,
        label: t.title,
        hint: t.sub,
        onRun: () => setToolClearingJump(t.id),
      })),
      { id: "ctrl:settings", label: "Settings & Permissions", hint: "VCS, budgets, guard, broadcast", onRun: () => openControlsOn("controls") },
      { id: "ctrl:wf", label: "Workflows & Schedules", hint: "Needs You queue, DAGs, cron jobs", onRun: () => openControlsOn("workflows") },
      { id: "ctrl:imp", label: "Import, CLIs & MCP", hint: "T3/Claude/Codex import, updates, profiles", onRun: () => openControlsOn("connections") },
      { id: "ctrl:usage", label: "Usage & Analytics", hint: "5h/7d quotas, spend charts, pricing", onRun: () => openControlsOn("usage") },
      { id: "ctrl:diag", label: "Diagnostics & Storage", hint: "Host CPU/RAM, processes, vacuum", onRun: () => openControlsOn("diagnostics") },
      { id: "ctrl:vault", label: "Secrets Vault", hint: "0600 local secrets & 1Password op://", onRun: () => openControlsOn("vault") },
      { id: "connect", label: "Machines, QR & Themes", hint: "Switch host, pair device, 7 themes", onRun: () => setConnectOpen(true) },
      {
        id: "settle-all",
        label: "Settle All Active Threads",
        hint: activeWsForTools ? `Settle all in /${activeWsForTools}` : "Settle all active threads",
        onRun: () => {
          if (!activeHost) return;
          Alert.alert("Settle All Active Threads?", "Move all active threads in this workspace to Settled?", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Settle All",
              onPress: () => {
                void duetApi
                  .settleAll(activeHost, activeWsForTools || "")
                  .then((r) => {
                    showBriefHud(`Settled ${r.settled_count} thread(s)`, 2000);
                    void syncHost(activeHost, { full: false, force: true, openRun: true });
                  })
                  .catch((e) => showBriefHud(e instanceof Error ? e.message : "Settle all failed", 2200));
              },
            },
          ]);
        },
      },
    ],
    [activeHost, activeWsForTools, homeViewMode, openControlsOn, openOverviewAnimated, setToolClearingJump, showBriefHud, showTopTabStrip, stageHoldEnabled, startBlankChat, syncHost, toggleHomeViewMode],
  );

  // Auto-discover running host terminals and prune exited ones on connect / refresh (must stay above early returns)
  const syncHostTerminals = useCallback(async (host: PairedHost) => {
    const reqHostKey = hostKeyOf(host);
    try {
      const list = await duetApi.listTerminals(host);
      if (hostKeyOf(activeHostRef.current) !== reqHostKey || !Array.isArray(list)) return;
      const alive = list.filter((t) => !t.exited);
      const aliveIdSet = new Set(alive.map((t) => t.id));
      const now = Date.now();
      for (const [tid, closedAt] of closedTerminalIdsRef.current.entries()) {
        if (!aliveIdSet.has(tid) || now - closedAt > 30_000) {
          closedTerminalIdsRef.current.delete(tid);
        }
      }
      const ignoredTermIds =
        closedTerminalIdsRef.current.size > 0
          ? new Set(closedTerminalIdsRef.current.keys())
          : undefined;
      setWorkspacePanesByWs((prev) => {
        const res = reconcileHostTerminalPanes(
          prev,
          alive,
          workspaceDirsRef.current,
          ignoredTermIds,
        );
        if (res.prunedPaneIds.length > 0 && activePaneIdRef.current && res.prunedPaneIds.includes(activePaneIdRef.current)) {
          queueMicrotask(() => {
            if (activePaneIdRef.current && res.prunedPaneIds.includes(activePaneIdRef.current)) {
              setActivePaneId(null);
              if (activeToolRef.current === "terminal") setActiveTool(null);
            }
          });
        }
        return res.next;
      });
    } catch {
      // ignore transient terminal list failures
    }
  }, []);
  syncHostTerminalsRef.current = syncHostTerminals;

  useEffect(() => {
    if (!activeHost || !connected) return;
    void syncHostTerminals(activeHost);
  }, [activeHost, connected, syncHostTerminals]);

  const activeWsPanes = useMemo(
    () => workspacePanesByWs[activeStripWs] ?? [],
    [workspacePanesByWs, activeStripWs],
  );

  const activePane = useMemo(() => {
    if (!activePaneId) return null;
    for (const list of Object.values(workspacePanesByWs)) {
      const hit = list.find((p) => p.id === activePaneId);
      if (hit) return hit;
    }
    return null;
  }, [activePaneId, workspacePanesByWs]);

  const wsColumnsRef = useRef(wsColumns);
  wsColumnsRef.current = wsColumns;
  const activeWsPanesRef = useRef(activeWsPanes);
  activeWsPanesRef.current = activeWsPanes;
  const activePaneRef = useRef(activePane);
  activePaneRef.current = activePane;
  const winWidthRef = useRef(winWidth);
  winWidthRef.current = winWidth;

  const glideColumn = useCallback(
    (delta: -1 | 1, interactive = false) => {
      const stripItems: Array<
        { type: "run"; run: RunRecord } | { type: "pane"; pane: WorkspacePaneItem }
      > = [
        ...wsColumnsRef.current.map((run) => ({ type: "run" as const, run })),
        ...activeWsPanesRef.current.map((pane) => ({ type: "pane" as const, pane })),
      ];
      if (stripItems.length < 2) {
        snapStageBackX();
        return;
      }
      const curPane = activePaneRef.current;
      const curOpenId = openRunIdRef.current;
      const idx = curPane
        ? stripItems.findIndex((it) => it.type === "pane" && it.pane.id === curPane.id)
        : curOpenId
          ? stripItems.findIndex((it) => it.type === "run" && it.run.id === curOpenId)
          : -1;
      const nextIdx =
        idx < 0
          ? delta > 0
            ? 0
            : stripItems.length - 1
          : (idx + delta + stripItems.length) % stripItems.length;
      const target = stripItems[nextIdx];
      if (!target) {
        snapStageBackX();
        return;
      }
      const activateTarget = () => {
        if (target.type === "run") {
          setActivePaneId(null);
          setActiveTool(null);
          void openThread(target.run);
        } else {
          selectWorkspacePane(target.pane);
        }
      };
      const winW = winWidthRef.current;
      if (interactive) {
        Animated.timing(stageSlideX, {
          toValue: delta > 0 ? -Math.min(140, winW * 0.36) : Math.min(140, winW * 0.36),
          duration: 85,
          useNativeDriver: true,
        }).start(() => {
          activateTarget();
          triggerStageSlide("x", delta > 0 ? Math.min(120, winW * 0.3) : -Math.min(120, winW * 0.3));
        });
      } else {
        triggerStageSlide("x", delta > 0 ? 48 : -48);
        activateTarget();
      }
    },
    [openThread, selectWorkspacePane, snapStageBackX, stageSlideX, triggerStageSlide],
  );

  const selectWorkspaceDirect = useCallback(
    (nextWs: string, dirHint: -1 | 1 = 1) => {
      const wsList = workspacesRef.current;
      const nextIdx = wsList.indexOf(nextWs);
      if (nextIdx < 0) return;
      triggerStageSlide("y", dirHint > 0 ? 28 : -28);
      setDraftWorkspace(nextWs);
      setSelectedWsFilter(null);
      if (nextWs === "home" && homeViewModeRef.current === "board") {
        setToolClearingJump(null);
        setHomeBoardOpen(true);
      } else {
        setHomeBoardOpen(false);
        const nextRuns = runsRef.current.filter(
          (r) => isRunActiveOnStage(r) && (r.workspace || "home") === nextWs,
        );
        if (nextRuns[0]) {
          void openThread(nextRuns[0]);
        } else {
          setOpenRunId(null);
          setToolClearingJump(null);
        }
      }
      const arrow = dirHint > 0 ? "↓" : "↑";
      setWsHud(`${arrow} ${nextWs === "home" ? "Home" : `/${nextWs}`} (${nextIdx + 1}/${wsList.length})`);
      if (wsHudTimerRef.current) clearTimeout(wsHudTimerRef.current);
      wsHudTimerRef.current = setTimeout(() => setWsHud(""), 1050);
    },
    [openThread, setToolClearingJump, triggerStageSlide],
  );
  selectWorkspaceDirectRef.current = selectWorkspaceDirect;

  const glideWorkspace = useCallback(
    (delta: -1 | 1) => {
      const wsList = workspacesRef.current;
      if (wsList.length < 2) return;
      const curIdx = Math.max(0, wsList.indexOf(activeStripWsRef.current));
      const nextIdx = (curIdx + delta + wsList.length) % wsList.length;
      const nextWs = wsList[nextIdx];
      if (!nextWs) return;
      selectWorkspaceDirect(nextWs, delta);
    },
    [selectWorkspaceDirect],
  );

  // Interactive 1:1 horizontal column swipe + drawer drag on tool panes (Files, Diff/PRs, Terminal, Preview, Screen, Devices)
  const [toolSwipePeek, setToolSwipePeek] = useState<{
    dir: -1 | 1;
    label: string;
    ready: boolean;
  } | null>(null);
  const toolPeekAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(toolPeekAnim, {
      toValue: toolSwipePeek ? 1 : 0,
      useNativeDriver: true,
      damping: 22,
      stiffness: 360,
      mass: 0.55,
    }).start();
  }, [Boolean(toolSwipePeek), toolPeekAnim]);

  const toolSwipeModeRef = useRef<"none" | "drawer" | "column">("none");
  const toolDetentFiredRef = useRef(false);
  const glideColumnRef = useRef(glideColumn);
  glideColumnRef.current = glideColumn;
  const glideWorkspaceRef = useRef(glideWorkspace);
  glideWorkspaceRef.current = glideWorkspace;
  const updateStageDragXRef = useRef(updateStageDragX);
  updateStageDragXRef.current = updateStageDragX;
  const snapStageBackXRef = useRef(snapStageBackX);
  snapStageBackXRef.current = snapStageBackX;

  const toolNeighborLabelForDir = (delta: -1 | 1): string => {
    const cols = wsColumnsRef.current;
    const panes = activeWsPanesRef.current;
    const total = cols.length + panes.length;
    if (total < 2) return "";
    const curPane = activePaneRef.current;
    const curOpenId = openRunIdRef.current;
    const idx = curPane
      ? cols.length + panes.findIndex((p) => p.id === curPane.id)
      : curOpenId
        ? cols.findIndex((c) => c.id === curOpenId)
        : -1;
    const nextIdx =
      idx < 0 || idx >= total
        ? delta > 0
          ? 0
          : total - 1
        : (idx + delta + total) % total;
    if (nextIdx >= cols.length) {
      return panes[nextIdx - cols.length]?.title || "Pane";
    }
    const target = cols[nextIdx];
    if (!target) return "";
    return (target.title || "").trim() || cleanSnippet(target.prompt).slice(0, 26) || "Thread";
  };

  const toolHeaderPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        Math.abs(gs.dx) > 14 || Math.abs(gs.dy) > 16,
      onPanResponderGrant: () => {
        Keyboard.dismiss();
      },
      onPanResponderMove: (_evt, gs) => {
        if (Math.abs(gs.dx) > Math.abs(gs.dy) * 1.2) {
          const canGlide = wsColumnsRef.current.length + activeWsPanesRef.current.length >= 2;
          updateStageDragXRef.current(canGlide ? gs.dx * 0.72 : gs.dx * 0.22);
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        if (Math.abs(gs.dx) > Math.abs(gs.dy) * 1.15) {
          if (gs.dx < -32 || (gs.vx < -0.35 && gs.dx < -16)) {
            void Haptics.selectionAsync();
            glideColumnRef.current(1, true);
            return;
          }
          if (gs.dx > 32 || (gs.vx > 0.35 && gs.dx > 16)) {
            void Haptics.selectionAsync();
            glideColumnRef.current(-1, true);
            return;
          }
          snapStageBackXRef.current();
        } else {
          snapStageBackXRef.current();
          if (Math.abs(gs.dy) > 30) {
            if (gs.dy > 90) {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              openOverviewRef.current(0);
            } else if (gs.dy > 30) {
              void Haptics.selectionAsync();
              glideWorkspaceRef.current(-1);
            } else if (gs.dy < -30) {
              void Haptics.selectionAsync();
              glideWorkspaceRef.current(1);
            }
          }
        }
      },
      onPanResponderTerminate: () => {
        snapStageBackXRef.current();
      },
    }),
  ).current;

  const toolBackPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) => {
        if (isHorizontalSwipeLocked()) return false;
        const absX = Math.abs(gs.dx);
        const absY = Math.abs(gs.dy);
        if (gs.x0 < 36 && gs.dx > 12) {
          return absX > absY * 1.15;
        }
        return absX > 16 && absX > absY * 1.4;
      },
      onPanResponderGrant: (_evt, gs) => {
        Keyboard.dismiss();
        toolDetentFiredRef.current = false;
        if (gs.x0 < 36 && gs.dx >= 0) {
          toolSwipeModeRef.current = "drawer";
          startDrawerDragRef.current();
        } else {
          toolSwipeModeRef.current = "column";
        }
      },
      onPanResponderMove: (_evt, gs) => {
        if (toolSwipeModeRef.current === "none") {
          if (gs.x0 < 36 && gs.dx > 0) {
            toolSwipeModeRef.current = "drawer";
            startDrawerDragRef.current();
          } else {
            toolSwipeModeRef.current = "column";
          }
        }
        if (toolSwipeModeRef.current === "drawer") {
          const progress = Math.max(0, Math.min(1, gs.dx / drawerWidthRef.current));
          updateDrawerDragRef.current(progress);
          return;
        }
        const winW = winWidthRef.current;
        const canGlide = wsColumnsRef.current.length + activeWsPanesRef.current.length >= 2;
        const visualDx = canGlide
          ? Math.max(-winW * 0.45, Math.min(winW * 0.45, gs.dx * 0.85))
          : Math.max(-44, Math.min(44, gs.dx * 0.22));
        updateStageDragXRef.current(visualDx);

        if (canGlide && Math.abs(gs.dx) > 22) {
          const dir: -1 | 1 = gs.dx < 0 ? 1 : -1;
          const threshold = Math.min(92, winW * 0.22);
          const ready = Math.abs(gs.dx) >= threshold;
          if (ready && !toolDetentFiredRef.current) {
            toolDetentFiredRef.current = true;
            void Haptics.selectionAsync();
          } else if (!ready) {
            toolDetentFiredRef.current = false;
          }
          const lbl = toolNeighborLabelForDir(dir);
          setToolSwipePeek((prev) =>
            prev && prev.dir === dir && prev.label === lbl && prev.ready === ready
              ? prev
              : { dir, label: lbl, ready },
          );
        } else {
          setToolSwipePeek((prev) => (prev ? null : prev));
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        const mode = toolSwipeModeRef.current;
        toolSwipeModeRef.current = "none";
        toolDetentFiredRef.current = false;
        setToolSwipePeek(null);

        if (mode === "drawer") {
          const shouldOpen = gs.dx > drawerWidthRef.current * 0.22 || gs.vx > 0.38;
          if (shouldOpen) void Haptics.selectionAsync();
          finishDrawerDragRef.current(shouldOpen);
          return;
        }

        const winW = winWidthRef.current;
        const threshold = Math.min(92, winW * 0.22);
        const canGlide = wsColumnsRef.current.length + activeWsPanesRef.current.length >= 2;
        if (canGlide && (gs.dx <= -threshold || (gs.vx < -0.35 && gs.dx < -22))) {
          void Haptics.selectionAsync();
          glideColumnRef.current(1, true);
        } else if (canGlide && (gs.dx >= threshold || (gs.vx > 0.35 && gs.dx > 22))) {
          void Haptics.selectionAsync();
          glideColumnRef.current(-1, true);
        } else {
          snapStageBackXRef.current();
        }
      },
      onPanResponderTerminate: () => {
        const mode = toolSwipeModeRef.current;
        toolSwipeModeRef.current = "none";
        toolDetentFiredRef.current = false;
        setToolSwipePeek(null);
        if (mode === "drawer") {
          finishDrawerDragRef.current(false);
        } else {
          snapStageBackXRef.current();
        }
      },
    }),
  ).current;

  const activeRace = useMemo(() => {
    if (!openRunId) return null;
    for (const [gid, ids] of Object.entries(raceGroups)) {
      if (ids.includes(openRunId)) {
        return {
          gid,
          runIds: ids,
          entries: raceScorecards[gid] ?? [],
          verifying: raceVerifying,
          adoptingId: raceAdoptingId,
        };
      }
    }
    return null;
  }, [openRunId, raceGroups, raceScorecards, raceVerifying, raceAdoptingId]);

  const diffScreenRef = useRef<DiffScreenHandle | null>(null);

  const requestCloseActiveTool = useCallback(
    (paneToClose?: WorkspacePaneItem | null) => {
      const doClose = () => {
        if (paneToClose) closeWorkspacePane(paneToClose);
        else setToolClearingJump(null);
      };
      if (activeToolRef.current === "files" && filesScreenRef.current) {
        filesScreenRef.current.confirmClose(doClose);
        return;
      }
      doClose();
    },
    [closeWorkspacePane, setToolClearingJump],
  );

  // Track recent thread/pane history for double-tap Tabs Ping-Pong ("Alt-Tab")
  const navHistoryRef = useRef<NavHistoryTarget[]>([]);
  const currentNavTarget = useMemo<NavHistoryTarget | null>(() => {
    if (activePaneId && activeTool) {
      return {
        kind: "pane",
        paneId: activePaneId,
        workspace: activePane?.workspace || activeStripWs || "home",
      };
    }
    if (openRunId && !homeBoardOpen) {
      return { kind: "run", runId: openRunId };
    }
    return null;
  }, [activePaneId, activeTool, activePane?.workspace, activeStripWs, openRunId, homeBoardOpen]);
  const currentNavTargetRef = useRef<NavHistoryTarget | null>(currentNavTarget);
  currentNavTargetRef.current = currentNavTarget;

  useEffect(() => {
    if (currentNavTarget) {
      navHistoryRef.current = recordNavHistory(navHistoryRef.current, currentNavTarget);
    }
  }, [currentNavTarget]);

  // Android hardware back / predictive back gesture: unwind top-level overlays, then LIFO
  // nested overlays (Find bar -> Terminal drawer -> PR detail -> dirty FilesScreen prompt), then tool/board.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (wsDeckOpenRef.current) {
        closeWsDeck();
        return true;
      }
      if (drawerOpenRef.current) {
        closeDrawer();
        return true;
      }
      if (overviewOpenRef.current) {
        handleOverviewClose();
        return true;
      }
      if (backHandlerStackRef.current.dispatch()) {
        return true;
      }
      if (activeToolRef.current) {
        requestCloseActiveTool(null);
        return true;
      }
      if (homeBoardOpenRef.current) {
        setHomeBoardOpen(false);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [closeWsDeck, closeDrawer, handleOverviewClose, requestCloseActiveTool]);

  const canPingPong = useMemo(
    () =>
      Boolean(
        resolvePingPongTarget({
          history: navHistoryRef.current,
          current: currentNavTarget,
          runs,
          workspacePanesByWs,
        }),
      ),
    [currentNavTarget, runs, workspacePanesByWs],
  );

  const pingPongLastTarget = useCallback((): boolean => {
    const target = resolvePingPongTarget({
      history: navHistoryRef.current,
      current: currentNavTargetRef.current,
      runs: runsRef.current,
      workspacePanesByWs: workspacePanesByWsRef.current,
    });
    if (!target) {
      showBriefHud("No previous tab yet", 1100);
      return false;
    }
    if (target.kind === "run") {
      const r = runsRef.current.find((x) => x.id === target.runId);
      if (!r) return false;
      void openThread(r);
      showBriefHud(`⇄ ${compactThreadTitle(r, 28)}`, 1100);
      return true;
    }
    const pane = (workspacePanesByWsRef.current[target.workspace] ?? []).find(
      (p) => p.id === target.paneId,
    );
    if (!pane) return false;
    selectWorkspacePane(pane);
    showBriefHud(`⇄ ${pane.title}`, 1100);
    return true;
  }, [openThread, selectWorkspacePane, showBriefHud]);

  const mobileActions = useMemo<MobileActionsContextValue | null>(
    () =>
      activeHost
        ? {
            host: activeHost,
            openDrawer,
            closeDrawer,
            startDrawerDrag,
            updateDrawerDrag,
            finishDrawerDrag,
            updateStageDragX,
            snapStageBackX,
            openConnect: () => setConnectOpen(true),
            openPalette: () => setPaletteOpen(true),
            openOverview: () => openOverviewAnimated(0),
            openTabSwitcher,
            jumpNextWaiting,
            goHome,
            openHomeBoard,
            toggleHomeViewMode,
            openControls: openControlsOn,
            openSettings: () => openControlsOn("controls"),
            openWorkspaceManager,
            openToolsSheet: (mode: "new" | "drawer" = "new") => {
              setToolsSheetMode(mode);
              setToolsOpen(true);
            },
            openDiffTool: () => setToolClearingJump("diff"),
            openUsageControls: () => openControlsOn("usage"),
            selectTool: setToolClearingJump,
            openTerminalPane,
            openFile: openFileFromThread,
            startBlankChat: (ws?: string) => startBlankChat(ws),
            selectWorkspace: (ws: string) => {
              selectWorkspaceDirect(ws, 1);
              closeDrawer();
            },
            sweepWorkspace: handleOverviewSweepWorkspace,
            reopenRun: handleReopenRun,
            changeDraftWorkspace: setDraftWorkspace,
            clearDraftParent: () => {
              setDraftSideContext(null);
              setDraftParentRun(null);
            },
            consumedDraftAppend: () => setDraftAppendText(""),
            selectWsFilter: setSelectedWsFilter,
            refreshDrawer: handleDrawerRefresh,
            refreshThread: handleRefreshThread,
            syncAfterMutation: () => {
              const host = activeHostRef.current;
              if (host) return syncHost(host, { full: false, force: true, openRun: false });
            },
            hydrateRun: (id: string) => {
              if (!detailsMapRef.current[id]) void loadRunDetail(id);
            },
            loadFullHistory: (id: string) => loadRunDetail(id, { full: true }),
            selectWorkspacePane,
            closeWorkspacePane,
            openThread,
            openRunById,
            selectColumn: (r: RunRecord) => {
              void openThread(r);
            },
            glideColumn,
            glideWorkspace,
            openTriageRun: setTriageRun,
            openGuestShare: (runId: string, title: string) => setGuestShareRun({ id: runId, title }),
            startNewThread: (payload: StartNewThreadPayload) => startNewThreadRef.current(payload),
            startSideChat: handleStartSideChatCb,
            startRace: (payload: StartRacePayload) => startRaceRef.current(payload),
            verifyRace: (gid: string) => {
              void handleVerifyRaceRef.current(gid);
            },
            adoptRaceWinner: (gid: string, wid: string) => {
              void handleAdoptRaceWinnerRef.current(gid, wid);
            },
            settleRun: handleOverviewSettleRun,
            approveRun: handleKanbanApproveRun,
            pingPongLastTarget,
            toggleUnread: handleToggleUnread,
            snoozeRun: handleSnoozeRun,
            wakeRun: handleWakeRun,
            vaultArchiveRun: handleVaultArchiveRun,
            vaultUnarchiveRun: handleVaultUnarchiveRun,
            regenerateTitle: handleRegenerateTitle,
            bulkTriageRuns: handleBulkTriageRuns,
            moveRunToWorkspace,
            startIssueConductor: handleDrawerStartIssueConductor,
            optimisticSteer: handleOptimisticSteer,
            rollbackOptimisticSteer: handleRollbackOptimisticSteer,
            updateRunQueue: handleUpdateRunQueue,
            hydrateLocalQueuedFallback: handleHydrateLocalQueuedFallback,
            claimRunQueue: handleClaimRunQueue,
            showHud: showBriefHud,
          }
        : null,
    [
      activeHost, openDrawer, closeDrawer, startDrawerDrag, updateDrawerDrag, finishDrawerDrag,
      updateStageDragX, snapStageBackX, openOverviewAnimated, openTabSwitcher, jumpNextWaiting, goHome, openHomeBoard, toggleHomeViewMode, openControlsOn, setToolClearingJump, openTerminalPane,
      openFileFromThread, startBlankChat, selectWorkspaceDirect, handleOverviewSweepWorkspace, handleReopenRun, handleDrawerRefresh, handleRefreshThread,
      syncHost, loadRunDetail, selectWorkspacePane, closeWorkspacePane, openThread, openRunById,
      glideColumn, glideWorkspace, handleStartSideChatCb, handleOverviewSettleRun, handleKanbanApproveRun, pingPongLastTarget, handleToggleUnread,
      handleSnoozeRun, handleWakeRun, handleVaultArchiveRun, handleVaultUnarchiveRun,
      handleRegenerateTitle, handleBulkTriageRuns, moveRunToWorkspace,
      handleDrawerStartIssueConductor, handleOptimisticSteer, handleRollbackOptimisticSteer,
      handleUpdateRunQueue, handleHydrateLocalQueuedFallback, handleClaimRunQueue,
      openWorkspaceManager,
      showBriefHud,
    ],
  );

  if (booting) {
    return (
      <SafeAreaView
        style={[styles.safe, { backgroundColor: theme.bg, justifyContent: "center", alignItems: "center" }]}
      >
        <ActivityIndicator color={theme.accent} />
      </SafeAreaView>
    );
  }

  if (!activeHost || !mobileActions) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
        <StatusBar style={theme.mode === "light" ? "dark" : "light"} />
        <ConnectScreen
          hosts={hosts}
          activeHostId={activeHostId}
          connected={connected}
          pendingDeepLink={pendingDeepLink}
          onClearPendingDeepLink={() => setPendingDeepLink(null)}
          onSelectHost={handleSelectHost}
          onHostAdded={handleHostAdded}
          onRemoveHost={handleRemoveHost}
          onHostUrlUpdated={handleHostUrlUpdated}
        />
      </SafeAreaView>
    );
  }

  rightEdgeSpawnCallbackRef.current = (choice) => {
    const ws = activeStripWsRef.current || draftWorkspace || "home";
    if (choice === "chat") {
      startBlankChat(ws);
    } else if (choice === "side") {
      const parent = openRunIdRef.current ? detailsMapRef.current[openRunIdRef.current]?.run ?? null : null;
      startBlankChat(ws, parent);
    } else if (choice === "term") {
      openWorkspacePane("term", { ws, forceNew: false });
    } else if (choice === "files") {
      openWorkspacePane("files", { ws });
    } else if (choice === "diff") {
      openWorkspacePane("diff", { ws });
    }
  };

  return (
    <BackHandlerStackContext.Provider value={backHandlerStackRef.current}>
    <MobileActionsContext.Provider value={mobileActions}>
    <SafeAreaView
      style={[styles.safe, { backgroundColor: theme.bg }]}
      edges={["top"]}
    >
      <StatusBar style={theme.mode === "light" ? "dark" : "light"} />

      {/* Slim Offline / Auth Expired Banner (1-tap Re-pair or Reconnect) */}
      {!connected && offlineBannerVisible && activeHost && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            authFailed
              ? `Session expired for ${activeHost.name}. Tap to re-pair.`
              : reconnecting
                ? `Reconnecting to ${activeHost.name}`
                : `Offline from ${activeHost.name}. Tap to retry connection.`
          }
          style={({ pressed }) => [
            {
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingHorizontal: 14,
              paddingVertical: 7,
              backgroundColor: authFailed ? theme.errBg : theme.warnBg,
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: authFailed ? theme.err : theme.warn,
            },
            pressStyle(pressed, 0.99),
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            if (authFailed) {
              setConnectOpen(true);
              return;
            }
            if (reconnecting) return;
            setReconnecting(true);
            setStreamEpoch((v) => v + 1);
            void syncHost(activeHost, { full: true, force: true, openRun: true }).finally(() =>
              setReconnecting(false),
            );
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <PulseDot color={authFailed ? theme.err : theme.warn} size={7} active={!authFailed} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: theme.text }} numberOfLines={1}>
              {authFailed
                ? "Session expired · Re-pair"
                : reconnecting
                  ? `Reconnecting to ${activeHost.name}…`
                  : `Offline · ${activeHost.name}`}
            </Text>
          </View>
          <Text style={{ fontSize: 11.5, fontWeight: "700", color: authFailed ? theme.err : theme.warn }}>
            {authFailed ? "Re-pair ›" : reconnecting ? "…" : "Retry ↻"}
          </Text>
        </Pressable>
      )}

      {/* Clear Tappable Waiting Approval Queue Banner ("N Waiting -> Jump Next") */}
      {waitingTriage.waiting.length > 0 && !overviewOpen && !drawerOpen && !wsDeckOpen && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${waitingTriage.waiting.length} waiting threads. Tap to jump to next waiting thread.`}
          style={({ pressed }) => [
            {
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingHorizontal: 14,
              paddingVertical: 7,
              backgroundColor: theme.warnBg,
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: theme.warn,
            },
            pressStyle(pressed, 0.985),
          ]}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            jumpNextWaiting();
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1, minWidth: 0 }}>
            <PulseDot color={theme.warn} size={6.5} active />
            <Text style={{ fontSize: 12, fontWeight: "700", color: theme.warn }} numberOfLines={1}>
              {waitingTriage.waiting.length} Waiting
            </Text>
            {waitingTriage.next && (
              <Text style={{ fontSize: 12, color: theme.textSoft, flex: 1 }} numberOfLines={1}>
                · {compactThreadTitle(waitingTriage.next, 30)}
              </Text>
            )}
          </View>
          <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.warn }}>
            Jump Next →
          </Text>
        </Pressable>
      )}

      {/* Main Stage (stays mounted underneath Overview for continuous 60fps interactive cross-zoom) */}
      <View
        style={[styles.safe, { backgroundColor: theme.bg }]}
        onTouchStart={handleStageTouchStart}
        onTouchMove={handleStageTouchMove}
        onTouchEnd={handleStageTouchEnd}
        onTouchCancel={handleStageTouchEnd}
        {...multiTouchPan.panHandlers}
      >
      <Animated.View
        style={[
          styles.safe,
          {
            opacity: stageZoomOpacity,
            transform: [{ scale: stageZoomScale }],
          },
        ]}
        pointerEvents={wsDeckOpen ? "none" : "auto"}
      >
      {activeTool ? (
        <Animated.View
          style={[
            styles.safe,
            {
              backgroundColor: theme.bg,
              transform: [{ translateX: stageSlideX }, { translateY: stageSlideY }, { scale: stageHoldScale }],
            },
          ]}
          {...toolBackPan.panHandlers}
        >
          <View
            style={[styles.toolHeader, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}
            {...toolHeaderPan.panHandlers}
          >
            <Pressable
              hitSlop={10}
              style={({ pressed }) => [styles.backChatPill, pressStyle(pressed, 0.92)]}
              accessibilityRole="button"
              accessibilityLabel="Open Navigation Drawer"
              onPress={() => {
                void Haptics.selectionAsync();
                openDrawer();
              }}
            >
              <Text style={[styles.backChatTxt, { color: theme.text }]}>≡</Text>
            </Pressable>
            <Pressable
              style={styles.paneHeadTitleWrap}
              onPress={() => {
                void Haptics.selectionAsync();
                openTabSwitcher();
              }}
            >
              <Text style={[styles.paneHeadKind, { color: theme.accent, borderColor: theme.border }]}>
                {activePane?.kind || (activeTool === "terminal" ? "term" : activeTool)}
              </Text>
              <Text style={[styles.paneHeadTitle, { color: theme.text }]} numberOfLines={1}>
                {activePane?.title || defaultPaneTitle(toolIdToPaneKind(activeTool!), activeStripWs)} ▾
              </Text>
            </Pressable>
            <Pressable
              hitSlop={6}
              style={({ pressed }) => [
                styles.paneMiniBtn,
                { borderColor: theme.border, backgroundColor: theme.bgCard },
                pressStyle(pressed, 0.92),
              ]}
              accessibilityRole="button"
              accessibilityLabel="Open Spatial Overview"
              onPress={() => {
                void Haptics.selectionAsync();
                openOverviewAnimated(0);
              }}
            >
              <OverviewBarsIcon color={theme.textSoft} height={10} />
            </Pressable>
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Close tool pane"
              style={[styles.paneMiniBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
              onPress={() => {
                void Haptics.selectionAsync();
                requestCloseActiveTool(activePane ?? null);
              }}
            >
              <Text style={[styles.paneMiniTxt, { color: theme.textMuted }]}>×</Text>
            </Pressable>
          </View>

          <View style={{ flex: 1 }}>
            {activeTool === "files" && (
              <FilesScreen
                ref={filesScreenRef}
                key={`${activeHost.id}-${activePane?.id || "files"}`}
                host={activeHost}
                workspaces={workspaces}
                workspaceDirs={workspaceDirs}
                initialWorkspace={activePane?.workspace || activeWsForTools}
                initialDir={activePane?.fileJump?.dir || fileJump?.dir}
                initialPath={activePane?.fileJump?.path || fileJump?.path}
                initialLine={activePane?.fileJump?.line || fileJump?.line}
                embedded={true}
                onQuoteToChat={sendToolSnippetToChat}
              />
            )}
            {activeTool === "diff" && (
              <DiffScreen
                ref={diffScreenRef}
                key={`${activeHost.id}-${activePane?.id || "diff"}`}
                host={activeHost}
                workspaces={workspaces}
                workspaceDirs={workspaceDirs}
                initialWorkspace={activePane?.workspace || activeWsForTools}
                embedded={true}
                onOpenRun={openRunById}
                onFixInThread={(ws, prompt) => {
                  void startNewThread({
                    workspace: ws,
                    prompt,
                    provider: defaultProvider,
                    mode: "default",
                    verifyLoopMax: 2,
                  }).catch((err) =>
                    showBriefHud(err instanceof Error ? err.message : "Could not start thread", 2200),
                  );
                }}
              />
            )}
            {activeTool === "screen" && (
              <ComputerUseScreen
                key={activeHost.id}
                host={activeHost}
                onDrivePrompt={(prompt) => {
                  void startNewThread({
                    workspace: activePane?.workspace || activeWsForTools || "home",
                    prompt,
                    provider: defaultProvider,
                    mode: "default",
                    verifyLoopMax: 0,
                  }).catch((err) =>
                    showBriefHud(err instanceof Error ? err.message : "Could not start thread", 2200),
                  );
                }}
              />
            )}
            {activeTool === "terminal" && (
              <TerminalScreen
                key={`${activeHost.id}-${activePane?.id || "term"}`}
                host={activeHost}
                workspaces={workspaces}
                workspaceDirs={workspaceDirs}
                initialWorkspace={activePane?.workspace || activeWsForTools || draftWorkspace || "home"}
                initialTerminalId={activePane?.terminalId}
                embedded={true}
                onTerminalReady={(info) => {
                  closedTerminalIdsRef.current.delete(info.id);
                  if (!activePane || activePane.terminalId === info.id) return;
                  const shell = (info.shell || "shell").split("/").pop() || "shell";
                  const ws = activePane.workspace;
                  setWorkspacePanesByWs((prev) => ({
                    ...prev,
                    [ws]: (prev[ws] ?? []).map((p) =>
                      p.id === activePane.id
                        ? { ...p, terminalId: info.id, title: `${shell} · ${ws === "home" ? "Home" : ws}` }
                        : p,
                    ),
                  }));
                }}
                onTerminalClosed={(termId) => {
                  closedTerminalIdsRef.current.set(termId, Date.now());
                  setWorkspacePanesByWs((prev) => {
                    let changed = false;
                    const next: Record<string, WorkspacePaneItem[]> = {};
                    for (const [ws, list] of Object.entries(prev)) {
                      const kept = list.filter(
                        (p) => !(p.kind === "term" && p.terminalId === termId),
                      );
                      if (kept.length !== list.length) changed = true;
                      if (kept.length > 0) next[ws] = kept;
                    }
                    return changed ? next : prev;
                  });
                  if (activePane && activePane.terminalId === termId) {
                    setActivePaneId(null);
                    setActiveTool(null);
                  }
                }}
                onSendToChat={sendToolSnippetToChat}
              />
            )}
            {activeTool === "preview" && (
              <PreviewScreen
                key={activeHost.id}
                host={activeHost}
                onSendToChat={sendToolSnippetToChat}
              />
            )}
            {activeTool === "devices" && (
              <DeviceScreen
                key={activeHost.id}
                host={activeHost}
                onSendToChat={sendToolSnippetToChat}
              />
            )}
            {toolSwipePeek && (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.toolSwipePeekWrap,
                  toolSwipePeek.dir < 0 ? { left: 16 } : { right: 16 },
                  {
                    opacity: toolPeekAnim,
                    transform: [
                      {
                        scale: toolPeekAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.88, 1],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <View
                  style={[
                    styles.toolSwipePeekPill,
                    {
                      backgroundColor: toolSwipePeek.ready ? theme.accent : theme.bgElevated,
                      borderColor: toolSwipePeek.ready ? theme.accent : theme.borderStrong,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.toolSwipePeekTxt,
                      { color: toolSwipePeek.ready ? theme.accentText : theme.text },
                    ]}
                    numberOfLines={1}
                  >
                    {toolSwipePeek.dir < 0
                      ? `‹ ${toolSwipePeek.label}`
                      : `${toolSwipePeek.label} ›`}
                  </Text>
                </View>
              </Animated.View>
            )}
          </View>
          {(() => {
            const toolAdjTabs = computeAdjacentTabLabels({
              wsColumns,
              activeWsPanes,
              openRunId,
              activePaneId,
            });
            return (
              <MobileBottomDock
                visible={true}
                hideOnKeyboard
                surface="tool"
                bottomInset={insets.bottom}
                activeWorkspace={activeStripWs}
                tabBadgeText={
                  computeActiveTabPosition({
                    wsColumns,
                    activeWsPanes,
                    openRunId,
                    activePaneId,
                  }).badgeText
                }
                hasSiblingActivity={wsColumns.some(
                  (c) => isRunLiveStatus(c.status) || c.status === "rate_limited",
                )}
                waitingCount={waitingTriage.waiting.length}
                hasRun={false}
                canGlide={wsColumns.length + activeWsPanes.length >= 2}
                prevTabLabel={toolAdjTabs.prevLabel}
                nextTabLabel={toolAdjTabs.nextLabel}
                onGlideTab={(delta) => glideColumn(delta, true)}
                onDockDragX={updateStageDragX}
                onDockDragCancel={snapStageBackX}
                onOpenTabSwitcher={openTabSwitcher}
                canPingPong={canPingPong}
                onPingPongLast={pingPongLastTarget}
                onOpenOverview={() => openOverviewAnimated(0)}
                onJumpNextWaiting={jumpNextWaiting}
                onGoHome={goHome}
                onToggleHomeViewMode={toggleHomeViewMode}
                onQuickTerminal={() => setToolClearingJump("terminal")}
                onNewThread={() => startBlankChat(activeStripWs)}
                onOpenNewMenu={() => {
                  setToolsSheetMode("new");
                  setToolsOpen(true);
                }}
                onOpenTools={() => {
                  setToolsSheetMode("drawer");
                  setToolsOpen(true);
                }}
                onOpenPalette={() => setPaletteOpen(true)}
                onOpenDrawer={openDrawer}
              />
            );
          })()}
        </Animated.View>
      ) : homeBoardOpen ? (
        <Animated.View
          style={[
            styles.safe,
            {
              backgroundColor: theme.bg,
              transform: [{ translateX: stageSlideX }, { translateY: stageSlideY }, { scale: stageHoldScale }],
            },
          ]}
        >
          <View style={{ flex: 1 }}>
            <HomeKanbanScreen
              runs={runs}
              detailsMap={detailsMap}
              workspaces={workspaces}
              unreadRunIds={unreadRunIds}
              nowTick={nowTick}
              refreshing={refreshing}
              drawerBadgeCount={drawerBadge.count}
              drawerBadgeTone={drawerBadge.tone}
              initialColumn={homeBoardColRef.current}
              onActiveColumnChange={(col) => {
                homeBoardColRef.current = col;
                setBoardDockHidden(false);
              }}
              onRefresh={handleOverviewRefresh}
              onOpenRun={(run) => {
                void openThread(run);
              }}
              onApproveRun={handleKanbanApproveRun}
              onSettleRun={handleOverviewSettleRun}
              onSnoozeRun={handleOverviewSnoozeRun}
              onWakeRun={handleKanbanWakeRun}
              onReopenRun={(run) => {
                void handleReopenRun(run);
              }}
              onNewThread={(ws) => startBlankChat(ws)}
              scrollLocked={wsDeckOpen}
              onSuppressStageHold={suppressStageSingleHold}
              dockScrollHidden={boardDockHidden}
              onDockScrollHiddenChange={setBoardDockHidden}
            />
          </View>
          <MobileBottomDock
            visible={true}
            hideOnKeyboard
            scrollCollapsed={boardDockHidden}
            surface="board"
            bottomInset={insets.bottom}
            activeWorkspace={activeStripWs}
            tabBadgeText={
              computeActiveTabPosition({
                wsColumns,
                activeWsPanes,
                openRunId,
                activePaneId,
              }).badgeText
            }
            hasSiblingActivity={wsColumns.some(
              (c) => isRunLiveStatus(c.status) || c.status === "rate_limited",
            )}
            waitingCount={waitingTriage.waiting.length}
            hasRun={false}
            canGlide={false}
            onRevealDock={() => setBoardDockHidden(false)}
            onOpenTabSwitcher={openTabSwitcher}
            canPingPong={canPingPong}
            onPingPongLast={pingPongLastTarget}
            onOpenOverview={() => openOverviewAnimated(0)}
            onJumpNextWaiting={jumpNextWaiting}
            onGoHome={goHome}
            onToggleHomeViewMode={toggleHomeViewMode}
            onQuickTerminal={() => setToolClearingJump("terminal")}
            onNewThread={() => startBlankChat(activeStripWs)}
            onOpenNewMenu={() => {
              setToolsSheetMode("new");
              setToolsOpen(true);
            }}
            onOpenTools={() => {
              setToolsSheetMode("drawer");
              setToolsOpen(true);
            }}
            onOpenPalette={() => setPaletteOpen(true)}
            onOpenDrawer={openDrawer}
          />
        </Animated.View>
      ) : (
        <Animated.View
          style={[
            styles.safe,
            {
              backgroundColor: theme.bg,
              transform: [{ translateX: stageSlideX }, { translateY: stageSlideY }, { scale: stageHoldScale }],
            },
          ]}
        >
        <ThreadScreen
          key={activeHost.id}
          connected={connected}
          detail={activeDetail}
          allRuns={runs}
          detailsMap={detailsMap}
          draftParentRun={draftParentRun}
          providers={providers}
          workflows={workflows}
          defaultProvider={defaultProvider}
          workspaces={workspaces}
          workspaceDirs={workspaceDirs}
          activeWorkspace={activeStripWs}
          wsColumns={wsColumns}
          activeWsPanes={activeWsPanes}
          draftWorkspace={draftWorkspace}
          issues={issues}
          activeRace={activeRace}
          drawerWidth={drawerWidth}
          scrollLocked={wsDeckOpen}
          hydratingThread={Boolean(openRunId && !activeDetail)}
          drawerBadgeCount={drawerBadge.count}
          drawerBadgeTone={drawerBadge.tone}
          draftAppendText={draftAppendText}
          isUnread={Boolean(openRunId && unreadRunIds[openRunId])}
          queuedMsgs={openRunId ? queuedMsgsByRun[openRunId] : undefined}
          queuedMsgsByRun={queuedMsgsByRun}
          waitingCount={waitingTriage.waiting.length}
          homeViewMode={homeViewMode}
          showTopTabStrip={showTopTabStrip}
          canPingPong={canPingPong}
          unreadRunIds={unreadRunIds}
          quickActionsRef={threadQuickActionsRef}
        />
        </Animated.View>
      )}
      </Animated.View>
      </View>

      {/* Subtle Right-Edge Pull-to-Spawn Gesture Zone (pull left -> New Chat; slide up/down -> Side / Term / Files / Diff).
          Automatically unmounts while keyboard is visible so it never intercepts right-edge composer/send taps. */}
      {!overviewOpen && !drawerOpen && !wsDeckOpen && !homeBoardOpen && !tabSwitcherOpen && (
        <RightEdgeGestureStrip
          panHandlers={rightEdgeSpawnPan.panHandlers}
          initialKeyboardOpen={keyboardOpenRef.current}
        />
      )}

      {/* Floating Magnetic Right-Edge Spawn HUD */}
      {edgeSpawnOpen && (
        <View pointerEvents="none" style={[styles.edgeSpawnHud, { backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}>
          {MOBILE_EDGE_SPAWN.map((opt, idx) => {
            const on = edgeSpawnIdx === idx;
            return (
              <View
                key={opt.id}
                style={[
                  styles.edgeSpawnRow,
                  on && { backgroundColor: theme.accent },
                ]}
              >
                <Text style={[styles.edgeSpawnTxt, { color: on ? theme.accentText : theme.textMuted }]}>
                  {opt.label}
                </Text>
              </View>
            );
          })}
        </View>
      )}

      {/* Continuous Real-Time Cross-Zoom Workspace Overview Overlay (pre-warmed for zero mount hitch) */}
      {(overviewMounted || overviewOpen) && (
        <Animated.View
          pointerEvents={overviewOpen ? "auto" : "none"}
          style={[
            StyleSheet.absoluteFill,
            {
              zIndex: 25,
              backgroundColor: theme.bg,
              opacity: overviewLayerOpacity,
              transform: [{ scale: overviewLayerScale }],
            },
          ]}
        >
          <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
            <OverviewScreen
              key={activeHost.id}
              isVisible={overviewOpen || overviewPeeking}
              workspaces={workspaces}
              runs={runs}
              activeRunId={openRunId}
              unreadRunIds={unreadRunIds}
              nowTick={nowTick}
              workspacePanesByWs={workspacePanesByWs}
              activePaneId={activePaneId}
              compactMode={overviewCompactMode}
              onCompactModeChange={handleOverviewCompactModeChange}
              refreshing={refreshing}
              onRefresh={handleOverviewRefresh}
              onSelectRun={handleOverviewSelectRun}
              onSelectPane={handleOverviewSelectPane}
              onSettleRun={handleOverviewSettleRun}
              onSnoozeRun={handleOverviewSnoozeRun}
              onSweepWorkspace={handleOverviewSweepWorkspace}
              onNewInWorkspace={handleOverviewNewInWorkspace}
              onOpenToolForWorkspace={handleOverviewOpenTool}
              onOpenHomeBoard={openHomeBoard}
              onClose={handleOverviewClose}
              onPinchOutProgress={handleOverviewPinchOutProgress}
              onPinchOutEnd={handleOverviewPinchOutEnd}
            />
          </SafeAreaView>
        </Animated.View>
      )}

      {/* 1-Finger Hold / Scrub Floating Workspace Switcher Deck */}
      {wsDeckOpen && (
        <View
          style={[StyleSheet.absoluteFill, { zIndex: 42, justifyContent: "center", alignItems: "center" }]}
          pointerEvents={wsDeckPinned ? "auto" : "none"}
        >
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: "rgba(0,0,0,0.44)",
                opacity: wsDeckAnim,
              },
            ]}
          >
            {wsDeckPinned && (
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={closeWsDeck}
                accessibilityRole="button"
                accessibilityLabel="Close workspace switcher"
              />
            )}
          </Animated.View>
          <Animated.View
            style={{
              width: Math.min(308, winWidth - 42),
              maxHeight: "70%",
              borderRadius: 20,
              borderWidth: 1,
              borderColor: theme.borderStrong,
              backgroundColor: theme.bgCard,
              padding: 12,
              gap: 8,
              opacity: wsDeckAnim,
              transform: [
                {
                  scale: wsDeckAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.92, 1],
                  }),
                },
              ],
              shadowColor: "#000",
              shadowOpacity: 0.4,
              shadowRadius: 22,
              shadowOffset: { width: 0, height: 10 },
              elevation: 16,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 }}>
              <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.8, color: theme.textMuted }}>
                WORKSPACES
              </Text>
              <Text style={{ fontSize: 11, color: theme.accent, fontWeight: "600" }}>
                {wsDeckPinned ? "Tap to switch" : "Slide ↑↓ · Release"}
              </Text>
            </View>
            <ScrollView
              ref={wsDeckScrollRef}
              style={{ flexGrow: 0 }}
              showsVerticalScrollIndicator={false}
            >
              <View style={{ position: "relative", gap: DECK_ROW_GAP }}>
                {/* Smooth spring-gliding highlight bar behind workspace rows */}
                <Animated.View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: 0,
                    height: DECK_ROW_H,
                    borderRadius: 13,
                    borderWidth: 1.5,
                    borderColor: theme.accent,
                    backgroundColor: theme.accentBg,
                    transform: [{ translateY: deckIndicatorY }],
                  }}
                />
                {workspaces.map((ws, idx) => {
                  const isCur = ws === activeStripWs;
                  const isHover = (wsDeckHover ?? activeStripWs) === ws;
                  const wsRuns = runsByWs.get(ws) ?? EMPTY_RUNS;
                  const hasWarnInWs = wsRuns.some((r) => computeRunStatusTone(r) === "warn");
                  const hasErrInWs = wsRuns.some((r) => computeRunStatusTone(r) === "err");
                  const hasWorkingInWs = wsRuns.some((r) => computeRunStatusTone(r) === "accent");
                  const latestRun = wsRuns[0];
                  const previewLine = latestRun
                    ? (latestRun.title || "").trim() || cleanSnippet(latestRun.prompt).slice(0, 40) || "Active thread"
                    : "Ready for new chat";
                  return (
                    <Pressable
                      key={`deck-${ws}`}
                      style={({ pressed }) => [
                        {
                          height: DECK_ROW_H,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 10,
                          paddingHorizontal: 12,
                          borderRadius: 13,
                          borderWidth: 1,
                          borderColor: isHover ? "transparent" : theme.border,
                          backgroundColor: "transparent",
                        },
                        wsDeckPinned && pressStyle(pressed, 0.97),
                      ]}
                      onPress={() => {
                        if (!wsDeckPinned) return;
                        const curIdx = workspaces.indexOf(activeStripWs);
                        const dirHint: -1 | 1 = idx >= curIdx ? 1 : -1;
                        closeWsDeck();
                        if (ws !== activeStripWs) {
                          void Haptics.selectionAsync();
                          selectWorkspaceDirect(ws, dirHint);
                        }
                      }}
                    >
                      <PulseDot
                        color={
                          hasErrInWs
                            ? theme.err
                            : hasWarnInWs
                              ? theme.warn
                              : hasWorkingInWs
                                ? theme.accent
                                : isHover || isCur
                                  ? theme.accent
                                  : theme.textDim
                        }
                        size={9}
                        active={hasWarnInWs || hasWorkingInWs}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={{
                            fontSize: 14.5,
                            fontWeight: isHover ? "700" : "600",
                            color: isHover ? theme.accent : theme.text,
                          }}
                          numberOfLines={1}
                        >
                          {ws === "home" ? "Home" : `/${ws}`}
                        </Text>
                        <Text
                          style={{
                            fontSize: 11.5,
                            color: isHover ? theme.textSoft : theme.textMuted,
                            marginTop: 1,
                          }}
                          numberOfLines={1}
                        >
                          {previewLine}
                        </Text>
                      </View>
                      <View
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 999,
                          backgroundColor: isCur ? theme.accentBg : theme.bgCard,
                          borderWidth: 1,
                          borderColor: isCur ? theme.accent : theme.border,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 10.5,
                            fontWeight: "600",
                            color: isCur ? theme.accent : theme.textMuted,
                            fontFamily: MONO_FONT,
                          }}
                        >
                          {isCur ? "current" : `${wsRuns.length}`}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
            <Text style={{ fontSize: 10.5, color: theme.textDim, textAlign: "center" }}>
              {wsDeckPinned ? "Tap outside to close" : "Release on a workspace to switch · Lift to pin"}
            </Text>
          </Animated.View>
        </View>
      )}

      {/* Animated Floating Workspace Switch, Status & Undo HUD Toast */}
      {Boolean(wsHudLabelRef.current) && (
        <Animated.View
          pointerEvents={wsHud && wsHudAction ? "box-none" : "none"}
          style={[
            styles.wsHudWrap,
            {
              top: insets.top + 18,
              opacity: wsHudAnim,
              transform: [
                {
                  translateY: wsHudAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-14, 0],
                  }),
                },
                {
                  scale: wsHudAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.92, 1],
                  }),
                },
              ],
            },
          ]}
        >
          <View
            style={[
              styles.wsHudPill,
              {
                backgroundColor: theme.bgElevated,
                borderColor: wsHudAction ? theme.ok : theme.accent,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              },
            ]}
          >
            <StatusDot color={wsHudAction ? theme.ok : theme.accent} size={6} />
            <Text style={[styles.wsHudTxt, { color: theme.text }]}>
              {wsHud || wsHudLabelRef.current}
            </Text>
            {wsHud && wsHudAction && (
              <Pressable
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={wsHudAction.label}
                style={({ pressed }) => [
                  {
                    paddingHorizontal: 9,
                    paddingVertical: 3,
                    borderRadius: 999,
                    backgroundColor: theme.okBg,
                    borderWidth: 1,
                    borderColor: theme.ok,
                  },
                  pressStyle(pressed, 0.92),
                ]}
                onPress={() => {
                  const fn = wsHudAction.onPress;
                  if (wsHudTimerRef.current) {
                    clearTimeout(wsHudTimerRef.current);
                    wsHudTimerRef.current = null;
                  }
                  setWsHud("");
                  setWsHudAction(null);
                  fn();
                }}
              >
                <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.ok }}>
                  {wsHudAction.label}
                </Text>
              </Pressable>
            )}
          </View>
        </Animated.View>
      )}

      {/* Slide-Out Navigation Drawer (Swipe Right from Left Edge or Tap ≡) */}
      <NavigationDrawer
        key={activeHost.id}
        drawerOpen={drawerOpen}
        drawerAnim={drawerAnim}
        drawerWidth={drawerWidth}
        connected={connected}
        activeWorkspace={activeStripWs}
        runs={runs}
        openRunId={openRunId}
        activeTool={activeTool}
        workspaces={workspaces}
        selectedWsFilter={selectedWsFilter}
        unreadRunIds={unreadRunIds}
        workspacePanesByWs={workspacePanesByWs}
        activePaneId={activePaneId}
        issues={issues}
        defaultProvider={defaultProvider}
        nowTick={nowTick}
        refreshing={refreshing}
        homeViewMode={homeViewMode}
      />

      {/* Thumb-Friendly Tab, Workspace & Sub-Things Switcher Sheet */}
      <MobileTabSwitcherSheet
        visible={tabSwitcherOpen}
        workspaces={workspaces}
        activeWorkspace={activeStripWs}
        runs={runs}
        workspacePanesByWs={workspacePanesByWs}
        unreadRunIds={unreadRunIds}
        openRunId={openRunId}
        activePaneId={activePaneId}
        activeRun={activeDetail?.run ?? null}
        nowTick={nowTick}
        onClose={() => setTabSwitcherOpen(false)}
        onSelectRun={(r) => {
          void openThread(r);
        }}
        onSelectPane={selectWorkspacePane}
        onClosePane={closeWorkspacePane}
        onSettleRun={handleOverviewSettleRun}
        onUndoSettleRun={(r) => {
          void handleUndoSettleRun(r);
        }}
        onApproveRun={handleKanbanApproveRun}
        onSnoozeRun={handleOverviewSnoozeRun}
        onOpenTriageRun={(r) => setTriageRun(r)}
        onNewThread={(ws) => startBlankChat(ws)}
        onNewSideChat={handleStartSideChatCb}
        onOpenTool={(ws, tool) => {
          setSelectedWsFilter(ws);
          openWorkspacePane(toolIdToPaneKind(tool), { ws });
        }}
        onOpenWorkspaceManager={() => openWorkspaceManager("open")}
        onOpenOverview={() => openOverviewAnimated(0)}
        canPingPong={canPingPong}
        onPingPongLast={pingPongLastTarget}
      />

      {/* Expandable New / Tools Sheet (Tap + for New, Drawer Tools for full Tools) */}
      <WorkspaceToolsSheet
        visible={toolsOpen}
        mode={toolsSheetMode}
        activeWsForTools={activeWsForTools}
        activeRun={activeDetail?.run ?? null}
        liveSubCount={activeRunLiveSubCount}
        connected={connected}
        onToggleInlineTerminal={
          !activeTool && !homeBoardOpen && activeDetail?.run
            ? () => threadQuickActionsRef.current?.toggleTerm()
            : undefined
        }
        onOpenThreadInfo={
          !activeTool && !homeBoardOpen && activeDetail?.run
            ? () => threadQuickActionsRef.current?.openInfo()
            : undefined
        }
        onClose={handleCloseToolsSheet}
      />

      <WorkspaceManagerSheet
        visible={wsManagerOpen}
        host={activeHost}
        initialTab={wsManagerTab}
        focusWorkspace={wsManagerFocusWs}
        selectMode={Boolean(wsManagerSelectRef.current)}
        workspaces={workspaces}
        workspaceDirs={workspaceDirs}
        onClose={closeWorkspaceManager}
        onAddOrSelectWorkspace={handleMobileAddOrSelectWorkspace}
        onRenameWorkspace={handleMobileRenameWorkspace}
        onSetWorkspaceDir={handleMobileSetWorkspaceDir}
        onMoveWorkspaceOrder={handleMobileMoveWorkspaceOrder}
        onRemoveWorkspace={handleMobileRemoveWorkspace}
      />

      {/* Permissions, Schedules & Quick Broadcast Modal */}
      <Modal
        visible={controlsOpen}
        animationType="slide"
        presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
        onRequestClose={() => {
          if (controlsDismissRef.current) controlsDismissRef.current();
          else setControlsOpen(false);
        }}
      >
        <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
          <ControlsModal
            key={activeHost.id}
            host={activeHost}
            connected={connected}
            workspace={activeWsForTools || "home"}
            activeRuns={runs}
            initialTab={controlsTab}
            homeViewMode={homeViewMode}
            onSetHomeViewMode={(mode) => setHomeViewModeValue(mode, false)}
            showTopTabStrip={showTopTabStrip}
            onToggleTopTabStrip={(next) => {
              setShowTopTabStrip(next);
              void SecureStore.setItemAsync("duet.mobile.topTabStrip", next ? "1" : "0").catch(
                () => {},
              );
            }}
            stageHoldEnabled={stageHoldEnabled}
            onToggleStageHold={(next) => {
              setStageHoldEnabled(next);
              void SecureStore.setItemAsync("duet.mobile.stageHoldGesture", next ? "1" : "0").catch(
                () => {},
              );
            }}
            onOpenConnect={() => setConnectOpen(true)}
            onClose={() => setControlsOpen(false)}
            requestCloseRef={controlsDismissRef}
            onBroadcastDone={(count) => {
              setWsHud(`Broadcast sent to ${count} thread${count === 1 ? "" : "s"}`);
              if (wsHudTimerRef.current) clearTimeout(wsHudTimerRef.current);
              wsHudTimerRef.current = setTimeout(() => setWsHud(""), 2200);
              void syncHost(activeHost, { full: false, force: true, openRun: true });
            }}
            onRunTriggered={(runId) => {
              setHomeBoardOpen(false);
              setOpenRunId(runId);
              setToolClearingJump(null);
              void syncHost(activeHost, { full: false, force: true, openRun: false });
              void loadRunDetail(runId);
            }}
            onImported={() => {
              void syncHost(activeHost, { full: false, force: true, openRun: false });
            }}
          />
        </SafeAreaView>
      </Modal>

      {/* Quick Thread Triage Action Sheet (Swipe-down to dismiss) */}
      <ThreadTriageSheet
        run={triageRun}
        workspaces={workspaces}
        isUnread={Boolean(triageRun && unreadRunIds[triageRun.id])}
        onClose={handleCloseTriageSheet}
      />

      {/* Guest Thread Share Modal */}
      {guestShareRun && (
        <GuestShareModal
          key={`${activeHost.id}:${guestShareRun.id}`}
          visible={Boolean(guestShareRun)}
          host={activeHost}
          runId={guestShareRun.id}
          runTitle={guestShareRun.title}
          onClose={() => setGuestShareRun(null)}
        />
      )}

      {/* Command Palette (Quick Jump, Recent MRU, Tools & FTS Search) */}
      <CommandPaletteModal
        visible={paletteOpen}
        host={activeHost}
        runs={runs}
        recentRunIds={recentRunIds}
        workspaces={workspaces}
        actions={paletteActions}
        onSelectRun={(r) => openRunById(r.id)}
        onSelectWorkspace={(ws) => {
          const curIdx = workspacesRef.current.indexOf(activeStripWsRef.current);
          const nextIdx = workspacesRef.current.indexOf(ws);
          const dirHint: -1 | 1 = nextIdx >= curIdx ? 1 : -1;
          selectWorkspaceDirect(ws, dirHint);
        }}
        onClose={() => setPaletteOpen(false)}
      />

      {/* Host Switcher & Theme Modal */}
      <Modal
        visible={connectOpen}
        animationType="slide"
        presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
        onRequestClose={() => setConnectOpen(false)}
      >
        <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
          <ConnectScreen
            hosts={hosts}
            activeHostId={activeHostId}
            connected={connected}
            pendingDeepLink={pendingDeepLink}
            onClearPendingDeepLink={() => setPendingDeepLink(null)}
            onSelectHost={handleSelectHost}
            onHostAdded={handleHostAdded}
            onRemoveHost={handleRemoveHost}
            onHostUrlUpdated={handleHostUrlUpdated}
            onClose={() => setConnectOpen(false)}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
    </MobileActionsContext.Provider>
    </BackHandlerStackContext.Provider>
  );
}

interface RootErrorBoundaryState {
  hasError: boolean;
  errorMsg: string;
  resetKey: number;
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RootErrorBoundaryState
> {
  state: RootErrorBoundaryState = { hasError: false, errorMsg: "", resetKey: 0 };

  static getDerivedStateFromError(error: Error): Partial<RootErrorBoundaryState> {
    return {
      hasError: true,
      errorMsg: error?.message || "An unexpected error occurred.",
    };
  }

  componentDidCatch(_error: Error, _info: React.ErrorInfo) {
    // Error captured by boundary UI
  }

  handleReset = () => {
    this.setState((prev) => ({
      hasError: false,
      errorMsg: "",
      resetKey: prev.resetKey + 1,
    }));
  };

  render() {
    if (this.state.hasError) {
      return (
        <SafeAreaView
          style={{
            flex: 1,
            backgroundColor: "#09090b",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            gap: 14,
          }}
        >
          <Text style={{ color: "#f1f1f3", fontSize: 18, fontWeight: "700" }}>
            Something went wrong
          </Text>
          <Text
            style={{
              color: "#a1a1aa",
              fontSize: 13,
              textAlign: "center",
              fontFamily: MONO_FONT,
            }}
            numberOfLines={6}
          >
            {this.state.errorMsg}
          </Text>
          <Pressable
            onPress={this.handleReset}
            style={{
              backgroundColor: "#f4f4f5",
              paddingHorizontal: 18,
              paddingVertical: 10,
              borderRadius: 10,
              marginTop: 4,
            }}
          >
            <Text style={{ color: "#09090b", fontSize: 14, fontWeight: "700" }}>
              Reset &amp; Retry
            </Text>
          </Pressable>
        </SafeAreaView>
      );
    }
    return <React.Fragment key={this.state.resetKey}>{this.props.children}</React.Fragment>;
  }
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <RootErrorBoundary>
          <DuetMobileInner />
        </RootErrorBoundary>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  toolHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backChatPill: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  backChatTxt: { fontSize: 21, fontWeight: "500", lineHeight: 22 },
  wsHudWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 30,
  },
  wsHudPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  wsHudTxt: { fontSize: 12.5, fontWeight: "700" },
  paneHeadTitleWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  paneHeadKind: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: "700",
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  paneHeadTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  paneStepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  paneMiniBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  paneMiniTxt: {
    fontSize: 14,
    fontWeight: "600",
  },
  rightEdgeZone: {
    position: "absolute",
    top: 96,
    bottom: 136,
    right: 0,
    width: 22,
    zIndex: 20,
  },
  edgeSpawnHud: {
    position: "absolute",
    right: 14,
    top: "36%",
    zIndex: 50,
    borderRadius: 14,
    borderWidth: 1,
    padding: 6,
    gap: 4,
    shadowColor: "#000",
    shadowOpacity: 0.34,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  edgeSpawnRow: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
  },
  edgeSpawnTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  toolSwipePeekWrap: {
    position: "absolute",
    top: "42%",
    zIndex: 35,
  },
  toolSwipePeekPill: {
    maxWidth: 210,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  toolSwipePeekTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
});
