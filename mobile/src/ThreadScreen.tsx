import { formatFriendlyToolSummary } from "@duet/core/activity";
import { isPromptPending, partitionResolvedPromptsByStep } from "@duet/core/prompts";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type AuthImageSource, duetApi } from "./api";
import { useBackHandler } from "./backHandlerStack";
import {
  HORIZONTAL_SWIPE_LOCK_PROPS,
  isHorizontalSwipeLocked,
  type MarkdownTableData,
} from "./MarkdownView";
import type { MobileHtmlFullscreenPayload } from "./MobileHtmlRenderCard";
import {
  computeRunStatusTone,
  formatRunStatusLabel,
  isRunSettled,
  runStatusToneColor,
} from "./runFilters";
import {
  getCachedDetailPrs,
  isMobileToolApprovalPrompt,
  MemoizedTurnList,
  MobilePromptCard,
  parseUserTextAndImages,
  TurnRow,
  type HtmlRenderCardItem,
  type TurnActionTarget,
} from "./ThreadTurnList";
import {
  computeNextShowJumpBottom,
  computeNextStripAutoHidden,
  toggleRunStepBookmark,
  type PersistedBookmarksMap,
} from "./threadUtils";
import { loadBookmarksMap, saveBookmarksMap } from "./localFileStorage";
import { ThreadComposer, type ThreadComposerHandle } from "./ThreadComposer";
import {
  ThreadOverflowSheets,
  type ThreadOverflowSheetsHandle,
} from "./ThreadOverflowSheets";
import {
  getTtsState,
  speakMessage,
  stopTts,
  subscribeTts,
  type MobileTtsState,
} from "./tts";
import {
  type PrReference,
  extractPrReferences,
  parsePrUrl,
  prCacheKey,
} from "./prUtils";
import type { QueuedFollowUpItem } from "./composerState";
import {
  ThreadInfoModal,
  type MobileThreadInfoPrItem,
  type MobileThreadInfoSideChatItem,
  type MobileThreadInfoSubagentItem,
} from "./ThreadInfoModal";
import { TerminalScreen } from "./TerminalScreen";
import {
  BlackboardMemoryModal,
  ContextUsageModal,
  DelegateSubagentModal,
  EditBranchModal,
  HandoffRemoteModal,
  RenameThreadModal,
  SettleSheetModal,
  SnoozeOptionsModal,
  TurnOutlineModal,
} from "./ThreadExtrasModals";
import { loadSnippets, saveSnippets } from "./snippets";
import { MONO_FONT, useTheme } from "./theme";
import { MobileBottomDock } from "./MobileBottomDock";
import {
  buildChildIndex,
  buildHomeHubData,
  compactThreadTitle,
  computeActiveTabPosition,
  computeAdjacentTabLabels,
  computeNextDockAutoHidden,
  isParentBarVisible,
  isRunLiveStatus,
  resolveTerminalDrawerDrag,
  subagentDisplayName,
} from "./mobileNavHelpers";
import {
  ThreadActionsContext,
  useMobileActions,
  type ThreadActionsContextValue,
  type ThreadMode,
} from "./MobileContexts";
import { ChipPill, confirmStartIssueConductor, contrastOnFill, OverviewBarsIcon, pressStyle, PulseDot, SheetHeader, SheetModal, ShimmerText, SkeletonThread, StatusDot, ThinkingBar } from "./ui";
import {
  importSourceLabel,
  isT3SyncedRun,
  type EventRecord,
  type IssueSummary,
  type PromptSnippet,
  type ProviderStatus,
  type RaceEntryResult,
  type RunDetailResponse,
  type RunPromptRecord,
  type RunRecord,
  type StepRecord,
  type WorkflowFileInfo,
  type WorkspacePaneItem,
} from "./types";

interface ThreadScreenProps {
  connected: boolean;
  detail: RunDetailResponse | null;
  allRuns?: RunRecord[];
  detailsMap?: Record<string, RunDetailResponse>;
  draftParentRun?: RunRecord | null;
  providers: ProviderStatus[];
  workflows: WorkflowFileInfo[];
  defaultProvider: string;
  workspaces: string[];
  workspaceDirs?: Record<string, string>;
  activeWorkspace: string;
  wsColumns: RunRecord[];
  activeWsPanes?: WorkspacePaneItem[];
  draftWorkspace: string;
  issues?: IssueSummary[];
  activeRace?: {
    gid: string;
    runIds: string[];
    entries: RaceEntryResult[];
    verifying: boolean;
    adoptingId: string;
  } | null;
  drawerWidth?: number;
  scrollLocked?: boolean;
  hydratingThread?: boolean;
  drawerBadgeCount?: number;
  drawerBadgeTone?: "warn" | "err" | "accent";
  draftAppendText?: string;
  isUnread?: boolean;
  queuedMsgs?: QueuedFollowUpItem[];
  queuedMsgsByRun?: Record<string, QueuedFollowUpItem[]>;
  waitingCount?: number;
  homeViewMode?: "strip" | "board";
  showTopTabStrip?: boolean;
  canPingPong?: boolean;
  unreadRunIds?: Record<string, boolean>;
  quickActionsRef?: React.MutableRefObject<{
    toggleTerm: () => void;
    openInfo: () => void;
  } | null>;
}

const EMPTY_QUEUED_MSGS: QueuedFollowUpItem[] = [];
const EMPTY_BOOL_MAP: Record<string, boolean> = {};

export const ThreadScreen = memo(function ThreadScreen({
  connected,
  detail,
  allRuns = [],
  detailsMap = {},
  draftParentRun = null,
  providers,
  workflows,
  defaultProvider,
  workspaces,
  workspaceDirs = {},
  activeWorkspace,
  wsColumns,
  activeWsPanes = [],
  draftWorkspace,
  issues = [],
  activeRace = null,
  drawerWidth = 300,
  scrollLocked = false,
  hydratingThread = false,
  drawerBadgeCount = 0,
  drawerBadgeTone = "warn",
  draftAppendText,
  isUnread = false,
  queuedMsgs = EMPTY_QUEUED_MSGS,
  queuedMsgsByRun,
  waitingCount = 0,
  homeViewMode = "strip",
  showTopTabStrip = false,
  canPingPong = false,
  unreadRunIds = EMPTY_BOOL_MAP,
  quickActionsRef,
}: ThreadScreenProps) {
  const { theme } = useTheme();
  const actions = useMobileActions();
  const {
    host,
    selectWorkspacePane: onSelectPane,
    changeDraftWorkspace: onChangeDraftWorkspace,
    selectColumn: onSelectColumn,
    startNewThread: onStartNewThread,
    startSideChat: onStartSideChat,
    clearDraftParent: onClearDraftParent,
    verifyRace: onVerifyRace,
    adoptRaceWinner: onAdoptRaceWinner,
    openDrawer: onOpenDrawer,
    openOverview: onOpenOverview,
    openTabSwitcher: onOpenTabSwitcher,
    jumpNextWaiting: onJumpNextWaiting,
    goHome: onGoHome,
    toggleHomeViewMode: onToggleHomeViewMode,
    openPalette: onOpenPalette,
    startBlankChat: onNewChat,
    openToolsSheet: onOpenTools,
    selectTool: onSelectTool,
    openTerminalPane: onOpenTerminalPane,
    openRunById: onOpenRunById,
    openDiffTool: onOpenDiff,
    optimisticSteer: onOptimisticSteer,
    rollbackOptimisticSteer: onRollbackOptimisticSteer,
    refreshThread: onRefresh,
    hydrateRun: onHydrateRun,
    loadFullHistory: onLoadFullHistory,
    openFile: onOpenFile,
  } = actions;
  const onBack = onNewChat;
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const winWidthRef = useRef(winWidth);
  winWidthRef.current = winWidth;
  const winHeightRef = useRef(winHeight);
  winHeightRef.current = winHeight;
  const [syncing, setSyncing] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState(
    detail?.steps[0]?.provider || defaultProvider || "",
  );
  const [selectedModel, setSelectedModel] = useState(detail?.steps[0]?.model || "");
  const [selectedEffort, setSelectedEffort] = useState<string>(detail?.run.effort || "");
  const needsInitialPinRef = useRef(false);
  const [selectedMode, setSelectedMode] = useState<ThreadMode>(
    draftWorkspace === "home" ? "conductor" : "default",
  );
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoInitialPr, setInfoInitialPr] = useState<PrReference | null>(null);
  const [termDrawerOpen, setTermDrawerOpen] = useState(false);
  const [termDrawerExpanded, setTermDrawerExpanded] = useState(false);
  const [termDrawerGen, setTermDrawerGen] = useState(0);
  const termDrawerIdByThreadRef = useRef<Record<string, string>>({});
  const termExpandedRef = useRef(termDrawerExpanded);
  termExpandedRef.current = termDrawerExpanded;
  const termTargetHeight = Math.max(
    210,
    Math.round(winHeight * (termDrawerExpanded ? 0.68 : 0.42)),
  );
  const termHeightAnim = useRef(new Animated.Value(termTargetHeight)).current;
  const termBaseHeightRef = useRef(termTargetHeight);
  const termDragDetentRef = useRef(false);

  useEffect(() => {
    if (!termDrawerOpen) return;
    Animated.spring(termHeightAnim, {
      toValue: termTargetHeight,
      useNativeDriver: false,
      damping: 24,
      stiffness: 320,
      mass: 0.65,
    }).start();
  }, [termDrawerOpen, termTargetHeight, termHeightAnim]);

  const termHandlePan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gs) =>
        Math.abs(gs.dy) > 6 && Math.abs(gs.dy) > Math.abs(gs.dx) * 1.15,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const h = Math.max(
          210,
          Math.round(winHeightRef.current * (termExpandedRef.current ? 0.68 : 0.42)),
        );
        termBaseHeightRef.current = h;
        termDragDetentRef.current = false;
      },
      onPanResponderMove: (_evt, gs) => {
        const maxH = Math.round(winHeightRef.current * 0.84);
        const nextH = Math.max(120, Math.min(maxH, termBaseHeightRef.current - gs.dy));
        termHeightAnim.setValue(nextH);
        const act = resolveTerminalDrawerDrag({
          dy: gs.dy,
          vy: gs.vy,
          expanded: termExpandedRef.current,
        });
        const crossed = act !== "none";
        if (crossed && !termDragDetentRef.current) {
          termDragDetentRef.current = true;
          void Haptics.selectionAsync();
        } else if (!crossed && termDragDetentRef.current) {
          termDragDetentRef.current = false;
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        const act = resolveTerminalDrawerDrag({
          dy: gs.dy,
          vy: gs.vy,
          expanded: termExpandedRef.current,
        });
        termDragDetentRef.current = false;
        if (act === "dismiss") {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setTermDrawerOpen(false);
        } else if (act === "expand") {
          setTermDrawerExpanded(true);
        } else if (act === "collapse") {
          setTermDrawerExpanded(false);
        } else {
          const h = Math.max(
            210,
            Math.round(winHeightRef.current * (termExpandedRef.current ? 0.68 : 0.42)),
          );
          Animated.spring(termHeightAnim, {
            toValue: h,
            useNativeDriver: false,
            damping: 24,
            stiffness: 320,
            mass: 0.65,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        termDragDetentRef.current = false;
        const h = Math.max(
          210,
          Math.round(winHeightRef.current * (termExpandedRef.current ? 0.68 : 0.42)),
        );
        Animated.spring(termHeightAnim, {
          toValue: h,
          useNativeDriver: false,
          damping: 24,
          stiffness: 320,
          mass: 0.65,
        }).start();
      },
    }),
  ).current;

  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [delegateModalOpen, setDelegateModalOpen] = useState(false);
  const [boardModalOpen, setBoardModalOpen] = useState(false);
  const [contextModalOpen, setContextModalOpen] = useState(false);
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [handoffModalOpen, setHandoffModalOpen] = useState(false);
  const [outlineModalOpen, setOutlineModalOpen] = useState(false);
  const [snoozeModalOpen, setSnoozeModalOpen] = useState(false);
  const [editBranchTarget, setEditBranchTarget] = useState<{
    step: StepRecord;
    prevStepId: string;
    userText: string;
  } | null>(null);
  const [bookmarksByRun, setBookmarksByRun] = useState<PersistedBookmarksMap>({});
  const [stripAutoHidden, setStripAutoHidden] = useState(false);
  const stripAutoHiddenRef = useRef(false);
  stripAutoHiddenRef.current = stripAutoHidden;
  const stripAnim = useRef(new Animated.Value(1)).current;
  const stripToggleAtRef = useRef(0);
  const [dockScrollHidden, setDockScrollHidden] = useState(false);
  const dockScrollHiddenRef = useRef(false);
  dockScrollHiddenRef.current = dockScrollHidden;
  const dockToggleAtRef = useRef(0);
  const lastScrollYRef = useRef(0);
  const lastContentHeightRef = useRef(0);
  const scrollEndRafRef = useRef<number | null>(null);
  const kbMeasureRafRef = useRef<number | null>(null);
  const kbScrollGraceUntilRef = useRef(0);
  const findAutoJumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoJumpedQueryRef = useRef("");
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findMatchIdx, setFindMatchIdx] = useState(0);
  const [contextSheetOpen, setContextSheetOpen] = useState(false);

  // LIFO Android Back unwind: Context sheet, Terminal drawer & Find bar dismiss cleanly before exiting thread
  useBackHandler(() => {
    setContextSheetOpen(false);
    return true;
  }, contextSheetOpen);

  useBackHandler(() => {
    setTermDrawerOpen(false);
    return true;
  }, termDrawerOpen);

  useBackHandler(() => {
    setFindOpen(false);
    return true;
  }, findOpen);
  const [savedSnippets, setSavedSnippets] = useState<PromptSnippet[]>([]);
  const [loadingFullHistory, setLoadingFullHistory] = useState(false);
  const [actionErr, setActionErr] = useState("");
  const [expandedChildren, setExpandedChildren] = useState<Record<string, boolean>>({});
  const [showEarlierSubagents, setShowEarlierSubagents] = useState(false);
  const [childSteers, setChildSteers] = useState<Record<string, string>>({});
  const [childSteerBusy, setChildSteerBusy] = useState<string>("");
  const [loopBusy, setLoopBusy] = useState(false);
  const [loopMax, setLoopMax] = useState<number>(detail?.run.verify_loop_max ?? 0);
  const [tts, setTts] = useState<MobileTtsState>(() => getTtsState());
  const scrollRef = useRef<FlatList<StepRecord>>(null);
  const composerRef = useRef<ThreadComposerHandle>(null);
  const overflowSheetsRef = useRef<ThreadOverflowSheetsHandle>(null);

  useEffect(() => {
    const unsub = subscribeTts(setTts);
    return () => {
      unsub();
      stopTts();
    };
  }, []);

  const handleSpeakTurn = useCallback((stepId: string, text: string) => {
    void Haptics.selectionAsync();
    speakMessage(stepId, text);
  }, []);

  const handleImplementPlan = useCallback(
    async (planContent: string) => {
      const targetRunId = detail?.run.id;
      if (!targetRunId) return;
      const snippet = (planContent || "").trim().slice(0, 240);
      const note = snippet
        ? `Implement the proposed plan step-by-step and verify all checks/tests pass.\n\nPlan reference:\n${snippet}${planContent.length > 240 ? "…" : ""}`
        : `Implement the proposed plan step-by-step and verify all checks/tests pass.`;
      const tempId = onOptimisticSteer?.(targetRunId, note, selectedProvider || defaultProvider) ?? "";
      try {
        await duetApi.steerRun(host, targetRunId, {
          note,
          provider: selectedProvider || defaultProvider || "",
          model: selectedModel.trim() || undefined,
          effort: selectedEffort || undefined,
          mode: selectedMode,
        });
        onRefresh();
      } catch (e) {
        if (tempId) onRollbackOptimisticSteer?.(targetRunId, tempId);
        setActionErr(e instanceof Error ? e.message : "Could not implement plan");
      }
    },
    [
      detail?.run.id,
      host,
      selectedProvider,
      defaultProvider,
      selectedModel,
      selectedEffort,
      selectedMode,
      onOptimisticSteer,
      onRollbackOptimisticSteer,
      onRefresh,
    ],
  );

  const handleSubmitInlinePrompt = useCallback(
    async (formattedText: string) => {
      const targetRunId = detail?.run.id;
      const note = (formattedText || "").trim();
      if (!targetRunId || !note) return;
      const tempId = onOptimisticSteer?.(targetRunId, note, selectedProvider || defaultProvider) ?? "";
      try {
        await duetApi.steerRun(host, targetRunId, {
          note,
          provider: selectedProvider || defaultProvider || "",
          model: selectedModel.trim() || undefined,
          effort: selectedEffort || undefined,
          mode: selectedMode,
        });
        onRefresh();
      } catch (e) {
        if (tempId) onRollbackOptimisticSteer?.(targetRunId, tempId);
        setActionErr(e instanceof Error ? e.message : "Failed sending prompt answers");
        throw e;
      }
    },
    [
      detail?.run.id,
      host,
      selectedProvider,
      defaultProvider,
      selectedModel,
      selectedEffort,
      selectedMode,
      onOptimisticSteer,
      onRollbackOptimisticSteer,
      onRefresh,
    ],
  );

  useEffect(() => {
    void loadSnippets().then(setSavedSnippets);
    void loadBookmarksMap()
      .then((parsed) => {
        if (Object.keys(parsed).length > 0) setBookmarksByRun(parsed);
      })
      .catch(() => {});
  }, []);

  const wrapRef = useRef<React.ComponentRef<typeof View>>(null);
  const isNearBottomRef = useRef(true);
  const userDraggingRef = useRef(false);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const jumpAnim = useRef(new Animated.Value(0)).current;
  const peekAnim = useRef(new Animated.Value(0)).current;
  const stripScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const colPillLayoutsRef = useRef<Record<string, { x: number; width: number }>>({});
  const [visibleTurnCount, setVisibleTurnCount] = useState(12);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const keyboardVisibleRef = useRef(false);
  keyboardVisibleRef.current = keyboardVisible;
  const [androidKbPad, setAndroidKbPad] = useState(0);
  const [swipePeek, setSwipePeek] = useState<{ dir: -1 | 1; label: string; ready: boolean } | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevPendingPromptsRef = useRef(0);
  const jumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedSnippetsRef = useRef<PromptSnippet[]>(savedSnippets);
  savedSnippetsRef.current = savedSnippets;

  useEffect(() => {
    return () => {
      if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current);
      if (findAutoJumpTimerRef.current) clearTimeout(findAutoJumpTimerRef.current);
      if (scrollEndRafRef.current !== null) cancelAnimationFrame(scrollEndRafRef.current);
      if (kbMeasureRafRef.current !== null) cancelAnimationFrame(kbMeasureRafRef.current);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const visibleSteps = useMemo(() => {
    const steps = detail?.steps ?? [];
    return steps.length > visibleTurnCount ? steps.slice(steps.length - visibleTurnCount) : steps;
  }, [detail?.steps, visibleTurnCount]);

  const prevActiveTasksRef = useRef<Array<{ text: string; status: string }>>([]);
  const activeTasks = useMemo(() => {
    const shareTasks = (next: Array<{ text: string; status: string }>) => {
      const prev = prevActiveTasksRef.current;
      if (
        prev.length === next.length &&
        prev.every((t, i) => t.text === next[i].text && t.status === next[i].status)
      ) {
        return prev;
      }
      prevActiveTasksRef.current = next;
      return next;
    };
    const runStatus = detail?.run?.status;
    if (runStatus === "cancelled" || runStatus === "failed" || runStatus === "rejected") {
      return shareTasks([]);
    }
    const stoppedStepIds = new Set<string>();
    for (const s of detail?.steps ?? []) {
      if (s.status === "cancelled" || s.status === "failed" || s.status === "rejected") {
        stoppedStepIds.add(s.step_id);
      }
    }
    const evs = detail?.events ?? [];
    for (let i = evs.length - 1; i >= 0; i--) {
      const ev = evs[i];
      if (
        ev.kind === "run_cancelled" ||
        ev.kind === "step_cancelled" ||
        ev.kind === "run_failed" ||
        ev.kind === "step_failed"
      ) {
        return shareTasks([]);
      }
      if (ev.kind === "tasks") {
        if (ev.step_id && stoppedStepIds.has(ev.step_id)) {
          return shareTasks([]);
        }
        if (!ev.text) return shareTasks([]);
        try {
          const parsed = JSON.parse(ev.text) as unknown;
          const arr = Array.isArray(parsed)
            ? parsed
            : parsed && typeof parsed === "object" && Array.isArray((parsed as { steps?: unknown }).steps)
              ? ((parsed as { steps: unknown[] }).steps)
              : parsed && typeof parsed === "object" && Array.isArray((parsed as { todos?: unknown }).todos)
                ? ((parsed as { todos: unknown[] }).todos)
                : [];
          const next = arr
            .filter(
              (t): t is { text?: string; title?: string; content?: string; activeForm?: string; status?: string } =>
                Boolean(t && typeof t === "object"),
            )
            .map((t) => ({
              text: String(t.text ?? t.title ?? t.content ?? t.activeForm ?? "").trim(),
              status: String(t.status ?? "pending").toLowerCase(),
            }))
            .filter((t) => t.text.length > 0);
          return shareTasks(next);
        } catch {
          return shareTasks([]);
        }
      }
    }
    return shareTasks([]);
  }, [detail?.events, detail?.run?.status, detail?.steps]);


  // Bulletproof keyboard handling across iOS (KeyboardAvoidingView + insets.top) and
  // Android (Expo Go / edge-to-edge exact screenY overlap detection — zero double padding).
  useEffect(() => {
    const showEv = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEv = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const subShow = Keyboard.addListener(showEv, (e) => {
      setKeyboardVisible(true);
      if (Platform.OS === "android") {
        const kbTop = e.endCoordinates?.screenY ?? 0;
        const kbH = e.endCoordinates?.height ?? 0;
        if (kbMeasureRafRef.current !== null) {
          cancelAnimationFrame(kbMeasureRafRef.current);
        }
        kbMeasureRafRef.current = requestAnimationFrame(() => {
          kbMeasureRafRef.current = null;
          wrapRef.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
            if (!h) return;
            const bottomEdge = y + h;
            let overlap = 0;
            if (kbTop > 0 && bottomEdge > kbTop + 2) {
              overlap = bottomEdge - kbTop;
            } else if (kbTop === 0 && kbH > 0) {
              const winH = winHeightRef.current;
              if (h > winH - kbH + 40) overlap = kbH;
            }
            const nextPad = Math.max(0, Math.round(overlap));
            setAndroidKbPad((prev) => (Math.abs(prev - nextPad) <= 2 ? prev : nextPad));
          });
        });
      }
      if (isNearBottomRef.current) {
        kbScrollGraceUntilRef.current = Date.now() + 280;
        if (scrollEndRafRef.current !== null) {
          cancelAnimationFrame(scrollEndRafRef.current);
        }
        scrollEndRafRef.current = requestAnimationFrame(() => {
          scrollEndRafRef.current = null;
          if (isNearBottomRef.current && !userDraggingRef.current) {
            scrollRef.current?.scrollToEnd({ animated: true });
          }
        });
      }
    });

    const subHide = Keyboard.addListener(hideEv, () => {
      setKeyboardVisible(false);
      if (kbMeasureRafRef.current !== null) {
        cancelAnimationFrame(kbMeasureRafRef.current);
        kbMeasureRafRef.current = null;
      }
      if (Platform.OS === "android") {
        setAndroidKbPad(0);
      }
    });

    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  const run = detail?.run ?? null;
  const isRunning = run?.status === "running" || run?.status === "pending";
  const isBusy =
    isRunning || run?.status === "waiting_approval" || run?.status === "waiting_input";
  const headerStatus = !connected
    ? { label: "Reconnecting…", color: theme.warn, pulse: true }
    : !run
      ? { label: "", color: theme.ok, pulse: false }
      : run.status === "waiting_approval"
        ? { label: "Needs approval", color: theme.err, pulse: true }
        : run.status === "waiting_input"
          ? { label: "Needs input", color: theme.warn, pulse: true }
          : run.status === "running" || run.status === "pending"
            ? { label: "Working…", color: theme.accent, pulse: true }
            : run.status === "rate_limited"
              ? { label: "Rate limited", color: theme.warn, pulse: true }
              : run.status === "failed"
                ? { label: "Failed", color: theme.err, pulse: false }
                : run.status === "cancelled"
                  ? { label: "Stopped", color: theme.textMuted, pulse: false }
                  : { label: "Done", color: theme.ok, pulse: false };
  const isT3Synced = Boolean(run && isT3SyncedRun(run.external_ref));
  const sourceLabel = run ? importSourceLabel(run.external_ref, run.workflow_name) : "";
  const title = useMemo(
    () =>
      run
        ? (run.title || "").trim() || parseUserTextAndImages(run.prompt).text.slice(0, 48) || "Thread"
        : draftWorkspace === "home"
          ? "Home"
          : `/${draftWorkspace}`,
    [run?.title, run?.prompt, run, draftWorkspace],
  );
  const wsColumnLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const c of wsColumns) {
      labels[c.id] =
        (c.title || "").trim() || parseUserTextAndImages(c.prompt).text.slice(0, 22) || "Thread";
    }
    return labels;
  }, [wsColumns]);
  const [toolAnswerBusy, setToolAnswerBusy] = useState(false);
  const detailsMapRef = useRef(detailsMap);
  detailsMapRef.current = detailsMap;

  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;
  const wsColumnsRef = useRef(wsColumns);
  wsColumnsRef.current = wsColumns;
  const activeWsPanesRef = useRef(activeWsPanes);
  activeWsPanesRef.current = activeWsPanes;
  const runRef = useRef(run);
  runRef.current = run;
  const runIdRef = useRef(run?.id ?? null);
  runIdRef.current = run?.id ?? null;
  const syncingRef = useRef(syncing);
  syncingRef.current = syncing;
  const loopBusyRef = useRef(loopBusy);
  loopBusyRef.current = loopBusy;
  const loopMaxRef = useRef(loopMax);
  loopMaxRef.current = loopMax;
  const verifyLoopMaxRef = useRef(detail?.run.verify_loop_max ?? 0);
  verifyLoopMaxRef.current = detail?.run.verify_loop_max ?? 0;
  const scrollLockedRef = useRef(scrollLocked);
  scrollLockedRef.current = scrollLocked;

  const headerPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        Math.abs(gs.dx) > 14 || Math.abs(gs.dy) > 16,
      onPanResponderGrant: () => {
        if (keyboardVisibleRef.current) Keyboard.dismiss();
      },
      onPanResponderMove: (_evt, gs) => {
        if (Math.abs(gs.dx) > Math.abs(gs.dy) * 1.2) {
          const canGlide = wsColumnsRef.current.length + activeWsPanesRef.current.length >= 2;
          actionsRef.current.updateStageDragX(canGlide ? gs.dx * 0.72 : gs.dx * 0.22);
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        if (Math.abs(gs.dx) > Math.abs(gs.dy) * 1.15) {
          if (gs.dx < -32 || (gs.vx < -0.35 && gs.dx < -16)) {
            void Haptics.selectionAsync();
            actionsRef.current.glideColumn(1, true);
            return;
          }
          if (gs.dx > 32 || (gs.vx > 0.35 && gs.dx > 16)) {
            void Haptics.selectionAsync();
            actionsRef.current.glideColumn(-1, true);
            return;
          }
          actionsRef.current.snapStageBackX();
        } else {
          actionsRef.current.snapStageBackX();
          if (Math.abs(gs.dy) > 30) {
            if (gs.dy > 90) {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              actionsRef.current.openOverview();
            } else if (gs.dy > 30) {
              void Haptics.selectionAsync();
              actionsRef.current.glideWorkspace(-1);
            } else if (gs.dy < -30) {
              void Haptics.selectionAsync();
              actionsRef.current.glideWorkspace(1);
            }
          }
        }
      },
      onPanResponderTerminate: () => {
        actionsRef.current.snapStageBackX();
      },
    }),
  ).current;

  // Smooth spring animation for Jump-to-Bottom pill
  useEffect(() => {
    Animated.spring(jumpAnim, {
      toValue: showJumpBottom ? 1 : 0,
      useNativeDriver: true,
      damping: 22,
      stiffness: 340,
      mass: 0.6,
    }).start();
  }, [showJumpBottom, jumpAnim]);

  // Smooth spring pop for horizontal Swipe Neighbor Peek pill
  useEffect(() => {
    Animated.spring(peekAnim, {
      toValue: swipePeek ? 1 : 0,
      useNativeDriver: true,
      damping: 22,
      stiffness: 360,
      mass: 0.55,
    }).start();
  }, [Boolean(swipePeek), peekAnim]);

  // Silky height + opacity glide for auto-hiding workspace column strip
  useEffect(() => {
    Animated.timing(stripAnim, {
      toValue: stripAutoHidden ? 0 : 1,
      duration: 185,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [stripAutoHidden, stripAnim]);

  // Auto-center active thread pill inside horizontal workspace column strip
  useEffect(() => {
    const curId = detail?.run?.id;
    if (!curId || wsColumns.length <= 1) return;
    const t = setTimeout(() => {
      const layout = colPillLayoutsRef.current[curId];
      if (!layout) return;
      const winW = winWidthRef.current;
      const targetX = Math.max(0, layout.x + layout.width / 2 - winW / 2);
      stripScrollRef.current?.scrollTo({ x: targetX, animated: true });
    }, 45);
    return () => clearTimeout(t);
  }, [detail?.run?.id, wsColumns.length]);

  // Interactive 1:1 horizontal gesture on the chat body:
  // - Left-edge swipe right (x0 < 36) -> smoothly drags slide-out Drawer 1:1
  // - Mid-screen horizontal swipe -> live 1:1 finger tracking + neighbor peek + velocity-aware column glide
  const swipeModeRef = useRef<"none" | "drawer" | "column">("none");
  const detentFiredRef = useRef(false);

  const neighborLabelForDir = (delta: -1 | 1): string => {
    const cols = wsColumnsRef.current;
    const panes = activeWsPanesRef.current;
    const total = cols.length + panes.length;
    if (total < 2) return "";
    const curId = runIdRef.current;
    const idx = curId ? cols.findIndex((c) => c.id === curId) : -1;
    const nextIdx =
      idx < 0
        ? delta > 0
          ? 0
          : total - 1
        : (idx + delta + total) % total;
    if (nextIdx >= cols.length) {
      const p = panes[nextIdx - cols.length];
      return p ? p.title : "";
    }
    const target = cols[nextIdx];
    if (!target) return "";
    return (target.title || "").trim() || parseUserTextAndImages(target.prompt).text.slice(0, 26) || "Thread";
  };

  const edgePan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) => {
        if (scrollLockedRef.current || isHorizontalSwipeLocked()) return false;
        const absX = Math.abs(gs.dx);
        const absY = Math.abs(gs.dy);
        const fromLeftEdge = gs.x0 < 36 && gs.dx > 12;
        if (fromLeftEdge) {
          return absX > absY * 1.15;
        }
        return absX > 22 && absX > absY * 1.65;
      },
      onPanResponderGrant: (_evt, gs) => {
        if (keyboardVisibleRef.current) Keyboard.dismiss();
        detentFiredRef.current = false;
        if (gs.x0 < 36 && gs.dx >= 0) {
          swipeModeRef.current = "drawer";
          actionsRef.current.startDrawerDrag();
        } else {
          swipeModeRef.current = "column";
        }
      },
      onPanResponderMove: (_evt, gs) => {
        if (swipeModeRef.current === "none") {
          if (gs.x0 < 36 && gs.dx > 0) {
            swipeModeRef.current = "drawer";
            actionsRef.current.startDrawerDrag();
          } else {
            swipeModeRef.current = "column";
          }
        }
        if (swipeModeRef.current === "drawer") {
          const progress = Math.max(0, Math.min(1, gs.dx / drawerWidthRef.current));
          actionsRef.current.updateDrawerDrag(progress);
          return;
        }
        const winW = winWidthRef.current;
        const canGlide = wsColumnsRef.current.length + activeWsPanesRef.current.length >= 2;
        const visualDx = canGlide
          ? Math.max(-winW * 0.45, Math.min(winW * 0.45, gs.dx * 0.85))
          : Math.max(-44, Math.min(44, gs.dx * 0.22));
        actionsRef.current.updateStageDragX(visualDx);

        if (canGlide && Math.abs(gs.dx) > 22) {
          const dir: -1 | 1 = gs.dx < 0 ? 1 : -1;
          const threshold = Math.min(92, winW * 0.22);
          const ready = Math.abs(gs.dx) >= threshold;
          if (ready && !detentFiredRef.current) {
            detentFiredRef.current = true;
            void Haptics.selectionAsync();
          } else if (!ready) {
            detentFiredRef.current = false;
          }
          const lbl = neighborLabelForDir(dir);
          setSwipePeek((prev) =>
            prev && prev.dir === dir && prev.label === lbl && prev.ready === ready
              ? prev
              : { dir, label: lbl, ready },
          );
        } else {
          setSwipePeek((prev) => (prev ? null : prev));
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        const mode = swipeModeRef.current;
        swipeModeRef.current = "none";
        detentFiredRef.current = false;
        setSwipePeek(null);

        if (mode === "drawer") {
          const shouldOpen = gs.dx > drawerWidthRef.current * 0.22 || gs.vx > 0.38;
          if (shouldOpen) void Haptics.selectionAsync();
          actionsRef.current.finishDrawerDrag(shouldOpen);
          return;
        }

        const winW = winWidthRef.current;
        const threshold = Math.min(92, winW * 0.22);
        const canGlide = wsColumnsRef.current.length + activeWsPanesRef.current.length >= 2;
        if (canGlide && (gs.dx <= -threshold || (gs.vx < -0.35 && gs.dx < -22))) {
          void Haptics.selectionAsync();
          actionsRef.current.glideColumn(1, true);
        } else if (canGlide && (gs.dx >= threshold || (gs.vx > 0.35 && gs.dx > 22))) {
          void Haptics.selectionAsync();
          actionsRef.current.glideColumn(-1, true);
        } else {
          actionsRef.current.snapStageBackX();
        }
      },
      onPanResponderTerminate: () => {
        const mode = swipeModeRef.current;
        swipeModeRef.current = "none";
        detentFiredRef.current = false;
        setSwipePeek(null);
        if (mode === "drawer") {
          actionsRef.current.finishDrawerDrag(false);
        } else {
          actionsRef.current.snapStageBackX();
        }
      },
    }),
  ).current;

  useEffect(() => {
    setLoopMax(detail?.run.verify_loop_max ?? 0);
    setSelectedModel("");
    setSelectedEffort("");
    setFindOpen(false);
    setFindQuery("");
    if (detail?.steps[0]?.provider) {
      setSelectedProvider(detail.steps[0].provider);
    } else if (!selectedProvider && defaultProvider) {
      setSelectedProvider(defaultProvider);
    }
  }, [detail?.run.id, detail?.run.verify_loop_max, defaultProvider]);

  // Snap to latest message when opening/switching threads
  useEffect(() => {
    isNearBottomRef.current = true;
    userDraggingRef.current = false;
    needsInitialPinRef.current = Boolean(detail?.run.id);
    lastScrollYRef.current = 0;
    lastContentHeightRef.current = 0;
    stripAutoHiddenRef.current = false;
    setStripAutoHidden(false);
    dockScrollHiddenRef.current = false;
    setDockScrollHidden(false);
    setShowJumpBottom(false);
    setVisibleTurnCount(12);
    if (detail?.run.id) {
      const t = setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: false });
      }, 60);
      return () => clearTimeout(t);
    }
  }, [detail?.run.id]);

  const toggleVerifyLoop = useCallback(async () => {
    if (loopBusyRef.current) return;
    const nextMax = loopMaxRef.current > 0 ? 0 : 3;
    setLoopMax(nextMax);
    void Haptics.selectionAsync();
    const curRun = runRef.current;
    if (!curRun) return;
    setLoopBusy(true);
    try {
      await duetApi.setRunLoop(host, curRun.id, nextMax);
      onRefresh();
    } catch (err) {
      setLoopMax(verifyLoopMaxRef.current);
      setActionErr(err instanceof Error ? err.message : "Failed to toggle verify loop");
    } finally {
      setLoopBusy(false);
    }
  }, [host, onRefresh]);

  const steerChildAgent = async (childId: string) => {
    const note = (childSteers[childId] || "").trim();
    if (!note || childSteerBusy) return;
    setChildSteerBusy(childId);
    try {
      await duetApi.steerRun(host, childId, { note });
      setChildSteers((p) => ({ ...p, [childId]: "" }));
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Failed to steer subagent");
    } finally {
      setChildSteerBusy("");
    }
  };

  // Haptic pulse when a new interactive prompt arrives needing user input
  useEffect(() => {
    const pendingCount = (detail?.prompts ?? []).filter((p) => isPromptPending(p)).length;
    if (pendingCount > prevPendingPromptsRef.current) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
    prevPendingPromptsRef.current = pendingCount;
  }, [detail?.prompts]);

  const scrollComposerToBottom = useCallback(() => {
    if (!isNearBottomRef.current) return;
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, []);

  const openHtmlPreview = useCallback((payload: MobileHtmlFullscreenPayload) => {
    overflowSheetsRef.current?.openHtmlPreview(payload);
  }, []);

  const stepsRef = useRef<StepRecord[]>([]);
  stepsRef.current = detail?.steps ?? [];

  const stepStructureSig = useMemo(() => {
    const steps = detail?.steps ?? [];
    if (steps.length === 0) return "";
    return steps.map((s) => `${s.step_id}:${s.started_at || 0}:${s.finished_at || 0}`).join("|");
  }, [detail?.steps]);

  const prCacheRunIdRef = useRef<string>("");
  const stepPrCacheByIdRef = useRef<Map<string, { len: number; refs: PrReference[] }>>(new Map());
  const eventPrCacheRef = useRef<WeakMap<EventRecord, PrReference[]>>(new WeakMap());
  const currentRunIdForPr = run?.id ?? "";

  const getStepPrRefs = useCallback((stepId: string, output: string): PrReference[] => {
    const outLen = output.length;
    const cache = stepPrCacheByIdRef.current;
    const cached = cache.get(stepId);
    if (cached && cached.len === outLen) {
      return cached.refs;
    }
    if (cached && outLen > cached.len) {
      const delta = output.slice(Math.max(0, cached.len - 80));
      let refs: PrReference[];
      if (
        delta.includes("/pull/") ||
        delta.includes("merge_requests") ||
        delta.includes("github.com/") ||
        delta.includes("gh pr ") ||
        delta.includes("#")
      ) {
        refs =
          output.includes("/pull/") || output.includes("merge_requests") || output.includes("gh pr ")
            ? extractPrReferences(output)
            : cached.refs;
      } else {
        refs = cached.refs;
      }
      cached.len = outLen;
      cached.refs = refs;
      return refs;
    }
    const refs =
      outLen > 0 &&
      (output.includes("/pull/") || output.includes("merge_requests") || output.includes("gh pr "))
        ? extractPrReferences(output)
        : [];
    cache.set(stepId, { len: outLen, refs });
    return refs;
  }, []);

  const stepPrSig = useMemo(() => {
    if (prCacheRunIdRef.current !== currentRunIdForPr) {
      prCacheRunIdRef.current = currentRunIdForPr;
      stepPrCacheByIdRef.current.clear();
    }
    const steps = detail?.steps ?? [];
    if (steps.length === 0) return "";
    const parts: string[] = [];
    for (const s of steps) {
      const out = s.output || "";
      if (!out) continue;
      const refs = getStepPrRefs(s.step_id, out);
      if (refs.length > 0) {
        parts.push(`${s.step_id}:${refs.map((r) => prCacheKey(r)).join(",")}`);
      }
    }
    return parts.join("|");
  }, [detail?.steps, currentRunIdForPr, getStepPrRefs]);

  const prevActivityByStepRef = useRef<Record<string, EventRecord[]>>({});
  const activityByStep = useMemo(() => {
    const raw: Record<string, EventRecord[]> = {};
    for (const ev of detail?.events ?? []) {
      if (
        ev.kind === "thought" ||
        ev.kind === "command" ||
        ev.kind === "tool" ||
        (ev.kind === "info" && ev.text && !ev.text.startsWith("POST "))
      ) {
        (raw[ev.step_id] ??= []).push(ev);
      }
    }
    const prev = prevActivityByStepRef.current;
    const prevKeys = Object.keys(prev);
    const nextKeys = Object.keys(raw);
    let anyChanged = prevKeys.length !== nextKeys.length;
    const out: Record<string, EventRecord[]> = {};
    for (const k of nextKeys) {
      const nextList = raw[k];
      const prevList = prev[k];
      if (
        prevList &&
        prevList.length === nextList.length &&
        (nextList.length === 0 ||
          (prevList[prevList.length - 1]?.id === nextList[nextList.length - 1]?.id &&
            prevList[prevList.length - 1]?.ts === nextList[nextList.length - 1]?.ts &&
            prevList[prevList.length - 1]?.text === nextList[nextList.length - 1]?.text))
      ) {
        out[k] = prevList;
      } else {
        out[k] = nextList;
        anyChanged = true;
      }
    }
    if (!anyChanged) return prev;
    prevActivityByStepRef.current = out;
    return out;
  }, [detail?.events]);

  const prevHtmlRendersByStepRef = useRef<Record<string, HtmlRenderCardItem[]>>({});
  const htmlRendersByStep = useMemo(() => {
    const byStep: Record<string, HtmlRenderCardItem[]> = {};
    const steps = stepsRef.current;
    if (steps.length > 0) {
      const stepIds = new Set(steps.map((s) => s.step_id));
      const seen = new Set<string>();
      for (const ev of detail?.events ?? []) {
        if (ev.kind !== "html_render") continue;
        let titleText = "Interactive HTML";
        let url = "";
        let height: number | undefined;
        try {
          const p = JSON.parse(ev.text) as { title?: string; url?: string; height?: number };
          if (p.title) titleText = p.title;
          if (p.url) url = p.url;
          if (typeof p.height === "number" && Number.isFinite(p.height) && p.height > 0) {
            height = p.height;
          }
        } catch {
          continue;
        }
        if (!url) continue;
        let targetStepId = ev.step_id && stepIds.has(ev.step_id) ? ev.step_id : "";
        if (!targetStepId) {
          // Attach unmatched/legacy html_render events to the turn active at ev.ts so old visuals never pin to the bottom
          let matched = steps[0].step_id;
          if (ev.ts > 0) {
            for (const s of steps) {
              if (s.started_at > 0 && s.started_at <= ev.ts + 2000) {
                matched = s.step_id;
              }
            }
          }
          targetStepId = matched;
        }
        const dedupeKey = `${targetStepId}|${url}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        (byStep[targetStepId] ??= []).push({
          id: `hr-${ev.id}`,
          title: titleText,
          url,
          height,
        });
      }
    }
    // Structural sharing so streaming events don't allocate new objects/arrays and invalidate renderTurnItem
    const prev = prevHtmlRendersByStepRef.current;
    const prevKeys = Object.keys(prev);
    const nextKeys = Object.keys(byStep);
    let anyChanged = prevKeys.length !== nextKeys.length;
    const shared: Record<string, HtmlRenderCardItem[]> = {};
    for (const k of nextKeys) {
      const nextList = byStep[k];
      const prevList = prev[k];
      if (
        prevList &&
        prevList.length === nextList.length &&
        prevList.every(
          (item, i) =>
            item.id === nextList[i].id &&
            item.url === nextList[i].url &&
            item.title === nextList[i].title &&
            item.height === nextList[i].height,
        )
      ) {
        shared[k] = prevList;
      } else {
        shared[k] = nextList;
        anyChanged = true;
      }
    }
    if (!anyChanged) return prev;
    prevHtmlRendersByStepRef.current = shared;
    return shared;
  }, [detail?.events, stepStructureSig]);

  const EMPTY_PRS: PrReference[] = useMemo(() => [], []);
  const prevPrsByStepRef = useRef<Record<string, PrReference[]>>({});

  const prsByStep = useMemo(() => {
    const byStep: Record<string, PrReference[]> = {};
    const all: PrReference[] = [];
    const seen = new Set<string>();
    const steps = stepsRef.current;
    const stepIds = new Set(steps.map((s) => s.step_id));
    const fallbackSid = steps.length > 0 ? steps[steps.length - 1].step_id : "";
    const push = (sid: string, ref: PrReference) => {
      const k = prCacheKey(ref);
      if (seen.has(k)) return;
      seen.add(k);
      all.push(ref);
      const targetSid = sid && stepIds.has(sid) ? sid : fallbackSid;
      if (targetSid) {
        if (!byStep[targetSid]) byStep[targetSid] = [];
        byStep[targetSid].push(ref);
      }
    };
    for (const ev of detail?.events ?? []) {
      if (!ev.text) continue;
      if (ev.kind === "pr_opened" || ev.kind === "pr_linked") {
        let ref: PrReference | null = null;
        try {
          const p = JSON.parse(ev.text) as { url?: string; title?: string; draft?: boolean };
          if (p?.url) {
            const parsed = parsePrUrl(p.url);
            if (parsed) ref = { ...parsed, titleHint: p.title || undefined, draftHint: Boolean(p.draft) };
          }
        } catch {}
        if (!ref) ref = parsePrUrl(ev.text);
        if (ref) push(ev.step_id || "", ref);
      } else if (ev.kind === "command" || ev.kind === "tool" || ev.kind === "info") {
        let evRefs = eventPrCacheRef.current.get(ev);
        if (evRefs === undefined) {
          evRefs =
            ev.text.includes("/pull/") ||
            ev.text.includes("merge_requests") ||
            ev.text.includes("gh pr ")
              ? extractPrReferences(ev.text)
              : EMPTY_PRS;
          eventPrCacheRef.current.set(ev, evRefs);
        }
        for (const r of evRefs) push(ev.step_id || "", r);
      }
    }
    if (stepPrSig) {
      for (const st of steps) {
        if (st.output) {
          for (const r of getStepPrRefs(st.step_id, st.output)) push(st.step_id, r);
        }
      }
    }
    // Structurally share unchanged per-step arrays so memoized TurnRows preserve prop identity
    const prevByStep = prevPrsByStepRef.current;
    const sharedByStep: Record<string, PrReference[]> = {};
    for (const [sid, list] of Object.entries(byStep)) {
      const prevList = prevByStep[sid];
      if (
        prevList &&
        prevList.length === list.length &&
        prevList.every(
          (p, i) =>
            p.url === list[i].url &&
            p.titleHint === list[i].titleHint &&
            p.draftHint === list[i].draftHint,
        )
      ) {
        sharedByStep[sid] = prevList;
      } else {
        sharedByStep[sid] = list;
      }
    }
    prevPrsByStepRef.current = sharedByStep;
    return { byStep: sharedByStep, all };
  }, [detail?.events, stepStructureSig, stepPrSig, EMPTY_PRS, getStepPrRefs]);

  // Pre-index allRuns by parent_run_id in O(R) instead of O(R^2)
  const runsByParent = useMemo(() => {
    const sides = new Map<string, RunRecord[]>();
    const subs = new Map<string, RunRecord[]>();
    for (const r of allRuns) {
      if (!r.parent_run_id) continue;
      if (r.thread_kind === "side" && !isRunSettled(r)) {
        const list = sides.get(r.parent_run_id);
        if (list) list.push(r);
        else sides.set(r.parent_run_id, [r]);
      } else if (r.thread_kind === "subagent") {
        const list = subs.get(r.parent_run_id);
        if (list) list.push(r);
        else subs.set(r.parent_run_id, [r]);
      }
    }
    return { sides, subs };
  }, [allRuns]);

  const sideChatsForRun = useMemo<MobileThreadInfoSideChatItem[]>(() => {
    if (!run) return [];
    const directSides = runsByParent.sides.get(run.id) ?? [];
    if (directSides.length === 0) return [];
    const mapSource = infoOpen ? detailsMap : detailsMapRef.current;
    const out: MobileThreadInfoSideChatItem[] = [];
    for (const r of directSides) {
      const d = mapSource[r.id];
      const prs = getCachedDetailPrs(d);
      const subIds = new Set<string>();
      let liveSubs = 0;
      for (const sr of runsByParent.subs.get(r.id) ?? []) {
        subIds.add(sr.id);
        if (sr.status === "running" || sr.status === "pending" || sr.status === "waiting_approval") {
          liveSubs += 1;
        }
      }
      for (const ch of d?.children ?? []) {
        if (ch.run.thread_kind === "subagent" && !subIds.has(ch.run.id)) {
          subIds.add(ch.run.id);
          if (ch.run.status === "running" || ch.run.status === "pending") liveSubs += 1;
        }
      }
      out.push({
        run: r,
        title: (r.title || "").trim() || parseUserTextAndImages(r.prompt).text.slice(0, 52) || "Side chat",
        prCount: prs.length,
        subagentCount: subIds.size,
        liveSubagents: liveSubs,
      });
    }
    return out;
  }, [run, runsByParent, infoOpen ? detailsMap : null]);

  const subagentsForRun = useMemo<MobileThreadInfoSubagentItem[]>(() => {
    if (!run) return [];
    const mapSource = infoOpen ? detailsMap : detailsMapRef.current;
    const out: MobileThreadInfoSubagentItem[] = [];
    const seen = new Set<string>();
    for (const ch of detail?.children ?? []) {
      seen.add(ch.run.id);
      out.push({ run: ch.run, steps: ch.steps, events: ch.events });
    }
    for (const r of runsByParent.subs.get(run.id) ?? []) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        const d = mapSource[r.id];
        out.push({ run: d?.run ?? r, steps: d?.steps, events: d?.events });
      }
    }
    return out;
  }, [run, detail?.children, runsByParent, infoOpen ? detailsMap : null]);

  const hasLiveSubagents = useMemo(
    () =>
      subagentsForRun.some(
        (s) =>
          s.run.status === "running" ||
          s.run.status === "pending" ||
          s.run.status === "waiting_approval" ||
          s.run.status === "waiting_input",
      ),
    [subagentsForRun],
  );

  const allInfoPrs = useMemo<MobileThreadInfoPrItem[]>(() => {
    const out: MobileThreadInfoPrItem[] = [];
    const seen = new Set<string>();
    const push = (pr: PrReference, sourceLabel?: string) => {
      const k = prCacheKey(pr);
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ pr, sourceLabel });
    };
    for (const p of prsByStep.all) push(p);
    if (infoOpen) {
      for (const sc of sideChatsForRun) {
        for (const p of getCachedDetailPrs(detailsMap[sc.run.id])) {
          push(p, sc.title);
        }
      }
    }
    return out;
  }, [prsByStep.all, sideChatsForRun, infoOpen, infoOpen ? detailsMap : null]);

  const liveSubCount = useMemo(
    () => subagentsForRun.filter((s) => isRunLiveStatus(s.run.status)).length,
    [subagentsForRun],
  );
  const subTotalCount = subagentsForRun.length + sideChatsForRun.length + allInfoPrs.length;

  const tabPos = useMemo(
    () =>
      computeActiveTabPosition({
        wsColumns,
        activeWsPanes,
        openRunId: run?.id ?? null,
        activePaneId: null,
      }),
    [wsColumns, activeWsPanes, run?.id],
  );

  const adjTabs = useMemo(
    () =>
      computeAdjacentTabLabels({
        wsColumns,
        activeWsPanes,
        openRunId: run?.id ?? null,
        activePaneId: null,
      }),
    [wsColumns, activeWsPanes, run?.id],
  );

  const hasSiblingActivity = useMemo(
    () =>
      wsColumns.some(
        (c) =>
          c.id !== run?.id &&
          (isRunLiveStatus(c.status) || c.status === "rate_limited"),
      ),
    [wsColumns, run?.id],
  );

  const bottomDockVisible = !keyboardVisible && !termDrawerOpen;

  const parentRunForCurrent = useMemo(
    () => (run?.parent_run_id ? allRuns.find((r) => r.id === run.parent_run_id) ?? null : null),
    [run?.parent_run_id, allRuns],
  );

  const sideChatsForRunRef = useRef(sideChatsForRun);
  sideChatsForRunRef.current = sideChatsForRun;

  const openThreadInfoSheet = useCallback(
    (initialPr: PrReference | null = null) => {
      Keyboard.dismiss();
      void Haptics.selectionAsync();
      setInfoInitialPr(initialPr);
      setInfoOpen(true);
      if (onHydrateRun) {
        for (const sc of sideChatsForRunRef.current) {
          if (!detailsMapRef.current[sc.run.id]) onHydrateRun(sc.run.id);
        }
      }
    },
    [onHydrateRun],
  );

  const bookmarkedSteps = useMemo<Record<string, boolean>>(() => {
    const rid = run?.id;
    if (!rid) return {};
    const list = bookmarksByRun[rid];
    if (!list || list.length === 0) return {};
    const map: Record<string, boolean> = {};
    for (const sid of list) map[sid] = true;
    return map;
  }, [bookmarksByRun, run?.id]);

  const handleToggleBookmark = useCallback((stepId: string) => {
    const rid = runIdRef.current;
    if (!rid) return;
    void Haptics.selectionAsync();
    setBookmarksByRun((prev) => {
      const next = toggleRunStepBookmark(prev, rid, stepId);
      void saveBookmarksMap(next);
      return next;
    });
  }, []);

  const handleQuoteAssistant = useCallback((text: string) => {
    const clean = (text || "").trim().split("\n").slice(0, 6).map((l) => `> ${l}`).join("\n");
    if (!clean) return;
    void Haptics.selectionAsync();
    composerRef.current?.appendQuote(clean);
  }, []);

  const handleSaveSnippet = useCallback((userText: string) => {
    const trimmed = (userText || "").trim();
    if (!trimmed) return;
    const baseName = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 18) || `snip-${Date.now() % 1000}`;
    const next: PromptSnippet[] = [
      { id: `sn-${Date.now()}`, name: baseName, prompt: trimmed },
      ...savedSnippetsRef.current.filter((x) => x.name !== baseName),
    ];
    setSavedSnippets(next);
    void saveSnippets(next);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Alert.alert("Snippet Saved", `Saved as /${baseName}`);
  }, []);

  const handleExportMarkdown = useCallback(async () => {
    const curRun = runRef.current;
    if (!curRun) return;
    try {
      const res = await duetApi.exportRun(host, curRun.id);
      await Share.share({ title: res.filename || "thread.md", message: res.markdown || "" });
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : "Export failed");
    }
  }, [host]);

  const handleForkThread = useCallback(async () => {
    const curRun = runRef.current;
    if (!curRun) return;
    try {
      const res = await duetApi.forkRun(host, curRun.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onRefresh();
      if (res.run?.id) onOpenRunById?.(res.run.id);
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : "Fork failed");
    }
  }, [host, onRefresh, onOpenRunById]);

  const handleRunVerify = useCallback(async () => {
    const curRun = runRef.current;
    const cwd = curRun?.worktree_path || curRun?.cwd || ".";
    setActionErr("");
    try {
      const res = await duetApi.projectsVerify(host, cwd);
      Alert.alert(
        res.ok ? `✓ Verify Passed (${Math.round(res.duration_ms / 1000)}s)` : `✗ Verify Failed (exit ${res.exit_code})`,
        `$ ${res.command}\n\n${(res.output || "").slice(-1200) || "(no output)"}`,
      );
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : "Verify failed");
    }
  }, [host]);

  const handleTogglePin = useCallback(async () => {
    const curRun = runRef.current;
    if (!curRun) return;
    try {
      await duetApi.updateRunMeta(host, curRun.id, { pinned: !curRun.pinned });
      void Haptics.selectionAsync();
      onRefresh();
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : "Could not update pin");
    }
  }, [host, onRefresh]);

  const handleDeleteSingleRun = useCallback(() => {
    const curRun = runRef.current;
    if (!curRun) return;
    Alert.alert(
      "Delete Thread?",
      "Permanently delete this thread and its history from the host?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void duetApi
              .deleteRun(host, curRun.id)
              .then(() => {
                onRefresh();
                onBack();
              })
              .catch((e) => setActionErr(e instanceof Error ? e.message : "Delete failed"));
          },
        },
      ],
    );
  }, [host, onRefresh, onBack]);

  const handleSync = useCallback(async () => {
    const curRun = runRef.current;
    if (!curRun || syncingRef.current) return;
    setSyncing(true);
    void Haptics.selectionAsync();
    try {
      await duetApi.syncRun(host, curRun.id);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }, [host, onRefresh]);

  const [copiedKey, setCopiedKey] = useState("");
  const copySnippet = useCallback((key: string, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    void Clipboard.setStringAsync(clean);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopiedKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedKey((cur) => (cur === key ? "" : cur));
    }, 1300);
  }, []);

  const handleToggleExpandStep = useCallback((stepId: string) => {
    void Haptics.selectionAsync();
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedSteps((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
  }, []);

  const handlePreviewImage = useCallback((source: AuthImageSource, name: string) => {
    overflowSheetsRef.current?.openLightbox(source, name);
  }, []);

  const handleExpandCode = useCallback((lang: string, code: string) => {
    overflowSheetsRef.current?.openCodeViewer(lang, code);
  }, []);

  const handleOpenTurnActions = useCallback((target: TurnActionTarget) => {
    overflowSheetsRef.current?.openTurnActions(target);
  }, []);

  const handleExpandTable = useCallback((table: MarkdownTableData) => {
    overflowSheetsRef.current?.openTableViewer(table);
  }, []);

  const handleRunCodeCommand = useCallback(
    (cmd: string) => {
      const clean = (cmd || "").trim();
      if (!clean) return;
      const preview = clean.length > 180 ? `${clean.slice(0, 180)}…` : clean;
      Alert.alert("Run in Terminal?", preview, [
        { text: "Cancel", style: "cancel" },
        {
          text: "Run",
          onPress: () => {
            void (async () => {
              try {
                const key = runIdRef.current || draftWorkspace;
                const curRun = runRef.current;
                const cwd =
                  curRun?.worktree_path ||
                  curRun?.cwd ||
                  (draftWorkspace && draftWorkspace !== "home"
                    ? workspaceDirs[draftWorkspace] || "."
                    : ".");
                let termId = termDrawerIdByThreadRef.current[key];
                const reusedCached = Boolean(termId);
                if (!termId) {
                  const created = await duetApi.createTerminal(host, cwd);
                  termId = created.id;
                  termDrawerIdByThreadRef.current[key] = termId;
                }
                try {
                  await duetApi.terminalInput(host, termId, `${clean}\n`);
                  if (!reusedCached) {
                    setTermDrawerGen((n) => n + 1);
                  }
                  setTermDrawerOpen(true);
                } catch (inputErr) {
                  if (!reusedCached) throw inputErr;
                  delete termDrawerIdByThreadRef.current[key];
                  const created = await duetApi.createTerminal(host, cwd);
                  termId = created.id;
                  termDrawerIdByThreadRef.current[key] = termId;
                  setTermDrawerGen((n) => n + 1);
                  setTermDrawerOpen(true);
                  await duetApi.terminalInput(host, termId, `${clean}\n`);
                }
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              } catch (e) {
                setActionErr(e instanceof Error ? e.message : "Failed running command in terminal");
              }
            })();
          },
        },
      ]);
    },
    [draftWorkspace, workspaceDirs, host],
  );

  const threadActions = useMemo<ThreadActionsContextValue>(
    () => ({
      changeProvider: setSelectedProvider,
      changeModel: setSelectedModel,
      changeEffort: setSelectedEffort,
      changeMode: setSelectedMode,
      setLoopMax,
      toggleVerifyLoop,
      startSideChatForCurrent: () => {
        if (runRef.current) onStartSideChat(runRef.current);
      },
      runVerify: handleRunVerify,
      forkThread: handleForkThread,
      exportMarkdown: handleExportMarkdown,
      togglePin: handleTogglePin,
      deleteRun: handleDeleteSingleRun,
      syncRun: handleSync,
      closeMenu: () => setMenuOpen(false),
      openSnoozeModal: () => setSnoozeModalOpen(true),
      openRenameModal: () => setRenameModalOpen(true),
      openFind: () => setFindOpen(true),
      openOutlineModal: () => setOutlineModalOpen(true),
      openDelegateModal: () => setDelegateModalOpen(true),
      openBoardModal: () => setBoardModalOpen(true),
      openContextModal: () => setContextModalOpen(true),
      openHandoffModal: () => setHandoffModalOpen(true),
      openSettleModal: () => setSettleModalOpen(true),
      scrollToBottom: scrollComposerToBottom,
      setActionErr,
    }),
    [
      toggleVerifyLoop,
      onStartSideChat,
      handleRunVerify,
      handleForkThread,
      handleExportMarkdown,
      handleTogglePin,
      handleDeleteSingleRun,
      handleSync,
      scrollComposerToBottom,
    ],
  );

  const nextWaitingCol = useMemo(
    () =>
      wsColumns.find(
        (c) =>
          c.id !== run?.id &&
          (c.status === "waiting_approval" || c.status === "waiting_input" || c.status === "rate_limited"),
      ) ?? null,
    [wsColumns, run?.id],
  );

  const nextWaitingColRef = useRef(nextWaitingCol);
  nextWaitingColRef.current = nextWaitingCol;

  const inFlightApprovalsRef = useRef<Set<string>>(new Set());
  const [approvingStepId, setApprovingStepId] = useState<string>("");
  const handleApprove = useCallback(
    async (stepId: string, approve: boolean, jumpNext = false) => {
      const targetRunId = runIdRef.current;
      if (!targetRunId) return;
      const key = `${targetRunId}:${stepId}`;
      if (inFlightApprovalsRef.current.has(key)) return;
      inFlightApprovalsRef.current.add(key);
      setApprovingStepId(stepId);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      try {
        if (approve) await duetApi.approveStep(host, targetRunId, stepId);
        else await duetApi.rejectStep(host, targetRunId, stepId);
        onRefresh();
        if (jumpNext && nextWaitingColRef.current) {
          onSelectColumn(nextWaitingColRef.current);
        }
      } catch (err) {
        setActionErr(err instanceof Error ? err.message : "Action failed");
      } finally {
        inFlightApprovalsRef.current.delete(key);
        setApprovingStepId((prev) => (prev === stepId ? "" : prev));
      }
    },
    [host, onRefresh, onSelectColumn],
  );

  const inFlightRetriesRef = useRef<Set<string>>(new Set());
  const [retryingStepId, setRetryingStepId] = useState<string>("");
  const handleRetry = useCallback(
    async (stepId: string) => {
      const targetRunId = runIdRef.current;
      if (!targetRunId) return;
      const key = `${targetRunId}:${stepId}`;
      if (inFlightRetriesRef.current.has(key)) return;
      inFlightRetriesRef.current.add(key);
      setRetryingStepId(stepId);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      try {
        await duetApi.retryStep(host, targetRunId, stepId);
        onRefresh();
      } catch (err) {
        setActionErr(err instanceof Error ? err.message : "Retry failed");
      } finally {
        inFlightRetriesRef.current.delete(key);
        setRetryingStepId((prev) => (prev === stepId ? "" : prev));
      }
    },
    [host, onRefresh],
  );

  const EMPTY_ACTS = useMemo<EventRecord[]>(() => [], []);
  const EMPTY_APPROVALS = useMemo<RunPromptRecord[]>(() => [], []);
  const EMPTY_PROMPTS = useMemo<RunPromptRecord[]>(() => [], []);
  const EMPTY_HTML_RENDERS = useMemo<HtmlRenderCardItem[]>(() => [], []);
  const prevApprovalsByStepRef = useRef<Record<string, RunPromptRecord[]>>({});
  const prevPromptsByStepRef = useRef<Record<string, RunPromptRecord[]>>({});
  const hasEarlierStepsForPrompts = Boolean(detail?.has_earlier_steps);

  const resolvedPromptsPartition = useMemo(() => {
    const part = partitionResolvedPromptsByStep(detail?.prompts, stepsRef.current, {
      hasEarlierSteps: hasEarlierStepsForPrompts,
    });
    const shareMap = (
      nextMap: Record<string, RunPromptRecord[]>,
      prevMap: Record<string, RunPromptRecord[]>,
    ): Record<string, RunPromptRecord[]> => {
      const shared: Record<string, RunPromptRecord[]> = {};
      for (const [sid, list] of Object.entries(nextMap)) {
        const prevList = prevMap[sid];
        if (
          prevList &&
          prevList.length === list.length &&
          prevList.every(
            (p, i) =>
              p.id === list[i].id &&
              p.status === list[i].status &&
              p.spec_json === list[i].spec_json &&
              p.response_json === list[i].response_json,
          )
        ) {
          shared[sid] = prevList;
        } else {
          shared[sid] = list;
        }
      }
      return shared;
    };
    const approvalsByStep = shareMap(part.approvalsByStep, prevApprovalsByStepRef.current);
    const promptsByStep = shareMap(part.promptsByStep, prevPromptsByStepRef.current);
    prevApprovalsByStepRef.current = approvalsByStep;
    prevPromptsByStepRef.current = promptsByStep;
    return {
      approvalsByStep,
      promptsByStep,
      orphanPrompts: part.orphanPrompts,
    };
  }, [detail?.prompts, stepStructureSig, hasEarlierStepsForPrompts]);

  const resolvedApprovalsByStep = resolvedPromptsPartition.approvalsByStep;
  const resolvedPromptsByStep = resolvedPromptsPartition.promptsByStep;
  const orphanResolvedPrompts = resolvedPromptsPartition.orphanPrompts;

  const pendingToolApproval = useMemo(() => {
    const toolPrm = (detail?.prompts ?? []).find(
      (p) => isPromptPending(p) && isMobileToolApprovalPrompt(p),
    );
    if (!toolPrm) return null;
    let opts: string[] = ["Allow once", "Deny"];
    try {
      const spec = JSON.parse(toolPrm.spec_json || "{}");
      if (Array.isArray(spec?.questions?.[0]?.options)) {
        opts = spec.questions[0].options.map((o: unknown) =>
          typeof o === "string"
            ? o
            : String((o as { label?: string; value?: string })?.label ?? (o as { value?: string })?.value ?? ""),
        ).filter(Boolean);
      }
    } catch {}
    const allowThreadOpt = opts.find((o) => o.toLowerCase().includes("for thread"));
    const toolTitle = toolPrm.title ?? "";
    const isDangerous = toolTitle.includes("Dangerous") || toolTitle.includes("⚠");
    return { toolPrm, allowThreadOpt, isDangerous };
  }, [detail?.prompts]);

  const pendingNonToolPrompts = useMemo(
    () => (detail?.prompts ?? []).filter((prm) => isPromptPending(prm) && !isMobileToolApprovalPrompt(prm)),
    [detail?.prompts],
  );
  const hasPendingNonToolPrompt = Boolean(
    detail && run && !pendingToolApproval && pendingNonToolPrompts.length > 0,
  );

  const hiddenTurnCount = Math.max(0, (detail?.steps.length ?? 0) - visibleTurnCount);
  const runIdForRender = run?.id ?? "";
  const runDirForRender = run?.worktree_path || run?.cwd || ".";
  const runPromptForRender = run?.prompt ?? "";
  const runWorkflowNameForRender = run?.workflow_name ?? "";
  const hasEarlierStepsForRender = Boolean(detail?.has_earlier_steps);
  const hasNextWaitingCol = Boolean(nextWaitingCol);

  // Track initial step_ids per runId so opening/scrolling historical threads never flickers,
  // while newly appended user/optimistic turns slide in smoothly.
  const initialStepsTrackerRef = useRef<{
    runId: string;
    seeded: boolean;
    initialIds: Set<string>;
    initialCount: number;
    seededAt: number;
  }>({ runId: "", seeded: false, initialIds: new Set<string>(), initialCount: 0, seededAt: 0 });

  const allStepsForTracker = detail?.steps ?? [];
  if (initialStepsTrackerRef.current.runId !== runIdForRender) {
    initialStepsTrackerRef.current = {
      runId: runIdForRender,
      seeded: false,
      initialIds: new Set<string>(),
      initialCount: 0,
      seededAt: Date.now(),
    };
  }
  if (runIdForRender && !initialStepsTrackerRef.current.seeded && allStepsForTracker.length > 0) {
    const tracker = initialStepsTrackerRef.current;
    for (const s of allStepsForTracker) {
      if (!s.step_id.startsWith("opt-")) {
        tracker.initialIds.add(s.step_id);
      }
    }
    tracker.initialCount = allStepsForTracker.length;
    tracker.seededAt = Date.now();
    tracker.seeded = true;
  }

  // After a newly appended turn renders once, mark its step_id as seen so virtualized
  // scroll unmount/remount never replays the entrance animation.
  useEffect(() => {
    const tracker = initialStepsTrackerRef.current;
    if (!runIdForRender || tracker.runId !== runIdForRender || !tracker.seeded) return;
    for (const s of allStepsForTracker) {
      tracker.initialIds.add(s.step_id);
    }
  }, [runIdForRender, allStepsForTracker]);

  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!findOpen || !q) return [] as Array<{ stepId: string; inActivityOnly: boolean }>;
    const out: Array<{ stepId: string; inActivityOnly: boolean }> = [];
    for (const st of detail?.steps ?? []) {
      const inMain =
        (st.prompt || "").toLowerCase().includes(q) ||
        (st.output || "").toLowerCase().includes(q);
      if (inMain) {
        out.push({ stepId: st.step_id, inActivityOnly: false });
        continue;
      }
      const evs = activityByStep[st.step_id];
      if (evs && evs.some((ev) => (ev.text || "").toLowerCase().includes(q))) {
        out.push({ stepId: st.step_id, inActivityOnly: true });
      }
    }
    return out;
  }, [findOpen, findQuery, detail?.steps, activityByStep]);

  const jumpToStepById = useCallback(
    (stepId: string, expandActivity = false) => {
      const allSteps = stepsRef.current;
      const absIdx = allSteps.findIndex((st) => st.step_id === stepId);
      if (absIdx < 0) return;
      if (expandActivity) {
        setExpandedSteps((prev) => (prev[stepId] ? prev : { ...prev, [stepId]: true }));
      }
      const neededVisible = allSteps.length - absIdx;
      const nextVisible = neededVisible > visibleTurnCount ? neededVisible + 2 : visibleTurnCount;
      if (nextVisible > visibleTurnCount) {
        setVisibleTurnCount(nextVisible);
      }
      if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current);
      jumpTimerRef.current = setTimeout(() => {
        jumpTimerRef.current = null;
        const hiddenAfter = Math.max(0, allSteps.length - nextVisible);
        const localIdx = Math.max(0, absIdx - hiddenAfter);
        try {
          scrollRef.current?.scrollToIndex({ index: localIdx, animated: true, viewPosition: 0.2 });
        } catch {
          scrollRef.current?.scrollToEnd({ animated: true });
        }
      }, 80);
    },
    [visibleTurnCount],
  );

  // Auto-jump to the first match once per distinct Find query
  useEffect(() => {
    if (findAutoJumpTimerRef.current) {
      clearTimeout(findAutoJumpTimerRef.current);
      findAutoJumpTimerRef.current = null;
    }
    const q = findQuery.trim().toLowerCase();
    if (!findOpen || !q) {
      lastAutoJumpedQueryRef.current = "";
      return;
    }
    if (findMatches.length === 0 || lastAutoJumpedQueryRef.current === q) return;
    const first = findMatches[0];
    findAutoJumpTimerRef.current = setTimeout(() => {
      findAutoJumpTimerRef.current = null;
      lastAutoJumpedQueryRef.current = q;
      jumpToStepById(first.stepId, first.inActivityOnly);
    }, 160);
  }, [findOpen, findQuery, findMatches, jumpToStepById]);

  const findMatchesSet = useMemo(() => new Set(findMatches.map((m) => m.stepId)), [findMatches]);
  const activeFindStepId =
    findOpen && findMatches.length > 0
      ? findMatches[findMatchIdx % findMatches.length].stepId
      : "";
  const activeFindQuery = findOpen ? findQuery.trim() : "";

  const handleEditBranchTurn = useCallback(
    (st: StepRecord, prevStepId: string, txt: string) => {
      setEditBranchTarget({ step: st, prevStepId, userText: txt });
    },
    [],
  );

  const handleEditBranchFromSheet = useCallback(
    (target: TurnActionTarget) => {
      setEditBranchTarget({
        step: target.step,
        prevStepId: target.prevStepId,
        userText: target.text,
      });
    },
    [],
  );

  const handleBranchSideFromTurn = useMemo(
    () =>
      runIdForRender && onStartSideChat
        ? (turnOut: string) => {
            if (runRef.current) onStartSideChat(runRef.current, turnOut);
          }
        : undefined,
    [runIdForRender, onStartSideChat],
  );

  const handleRewindCheckpoint = useMemo(
    () =>
      runIdForRender
        ? (opId: string) => {
            const curRun = runRef.current;
            if (!curRun) return;
            Alert.alert(
              "Rewind to Turn Checkpoint?",
              `Revert repository changes back to checkpoint ${opId.slice(0, 10)}?`,
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Rewind",
                  style: "destructive",
                  onPress: () => {
                    void duetApi
                      .rewindRun(host, curRun.id, opId)
                      .then(() => onRefresh())
                      .catch((e) => setActionErr(e instanceof Error ? e.message : "Rewind failed"));
                  },
                },
              ],
            );
          }
        : undefined,
    [runIdForRender, host, onRefresh],
  );

  const renderTurnItem = useCallback(
    ({ item: step, index: localIdx }: { item: StepRecord; index: number }) => {
      if (!runIdForRender) return null;
      const absIdx = hiddenTurnCount + localIdx;
      const prevStepId = absIdx > 0 ? stepsRef.current[absIdx - 1]?.step_id || "" : "";
      const tracker = initialStepsTrackerRef.current;
      const shouldAnimateEntrance =
        step.step_id.startsWith("opt-") ||
        (tracker.runId === runIdForRender &&
          tracker.seeded &&
          !tracker.initialIds.has(step.step_id) &&
          (absIdx >= tracker.initialCount ||
            (step.started_at > 0 && step.started_at >= tracker.seededAt - 2000)));
      return (
        <TurnRow
          runId={runIdForRender}
          runDir={runDirForRender}
          step={step}
          prevStepId={prevStepId}
          animateEntrance={shouldAnimateEntrance}
          fallbackPrompt={!hasEarlierStepsForRender && absIdx === 0 ? runPromptForRender : ""}
          isFirstStepOfRun={!hasEarlierStepsForRender && absIdx === 0}
          workflowName={runWorkflowNameForRender}
          acts={activityByStep[step.step_id] ?? EMPTY_ACTS}
          approvals={resolvedApprovalsByStep[step.step_id] ?? EMPTY_APPROVALS}
          prompts={resolvedPromptsByStep[step.step_id] ?? EMPTY_PROMPTS}
          htmlRenders={htmlRendersByStep[step.step_id] ?? EMPTY_HTML_RENDERS}
          prs={prsByStep.byStep[step.step_id] ?? EMPTY_PRS}
          expanded={Boolean(expandedSteps[step.step_id])}
          copiedUser={copiedKey === `u:${step.step_id}`}
          copiedAssistant={copiedKey === `a:${step.step_id}`}
          speakingAssistant={tts.speaking && tts.activeId === step.step_id}
          ttsSupported={tts.supported}
          hasNextWaiting={hasNextWaitingCol}
          host={host}
          onToggleExpand={handleToggleExpandStep}
          onCopy={copySnippet}
          onSpeak={handleSpeakTurn}
          onImplementPlan={handleImplementPlan}
          onSubmitInlinePrompt={handleSubmitInlinePrompt}
          onApprove={handleApprove}
          approving={approvingStepId === step.step_id}
          onRetry={handleRetry}
          retrying={retryingStepId === step.step_id}
          onOpenFile={onOpenFile}
          onOpenThread={onOpenRunById}
          onPreviewImage={handlePreviewImage}
          onOpenHtmlPreview={openHtmlPreview}
          onOpenPr={openThreadInfoSheet}
          onExpandCode={handleExpandCode}
          onExpandTable={handleExpandTable}
          onRunCommand={handleRunCodeCommand}
          onOpenTurnActions={handleOpenTurnActions}
          bookmarked={Boolean(bookmarkedSteps[step.step_id])}
          isFindMatch={findMatchesSet.has(step.step_id)}
          isActiveFindMatch={activeFindStepId === step.step_id}
          highlightQuery={activeFindQuery}
          onToggleBookmark={handleToggleBookmark}
          onQuoteAssistant={handleQuoteAssistant}
          onEditBranch={handleEditBranchTurn}
          onSaveSnippet={handleSaveSnippet}
          onBranchSideFromTurn={handleBranchSideFromTurn}
          onRewindCheckpoint={handleRewindCheckpoint}
          onOpenDiff={onOpenDiff}
        />
      );
    },
    [
      runIdForRender,
      runDirForRender,
      runPromptForRender,
      runWorkflowNameForRender,
      hasEarlierStepsForRender,
      hiddenTurnCount,
      activityByStep,
      EMPTY_ACTS,
      resolvedApprovalsByStep,
      EMPTY_APPROVALS,
      resolvedPromptsByStep,
      EMPTY_PROMPTS,
      htmlRendersByStep,
      EMPTY_HTML_RENDERS,
      prsByStep.byStep,
      EMPTY_PRS,
      expandedSteps,
      copiedKey,
      tts.speaking,
      tts.activeId,
      tts.supported,
      hasNextWaitingCol,
      host,
      handleToggleExpandStep,
      copySnippet,
      handleSpeakTurn,
      handleImplementPlan,
      handleSubmitInlinePrompt,
      handleApprove,
      approvingStepId,
      handleRetry,
      retryingStepId,
      onOpenFile,
      onOpenRunById,
      handlePreviewImage,
      openHtmlPreview,
      openThreadInfoSheet,
      handleExpandCode,
      handleExpandTable,
      handleRunCodeCommand,
      handleOpenTurnActions,
      bookmarkedSteps,
      findMatchesSet,
      activeFindStepId,
      activeFindQuery,
      handleToggleBookmark,
      handleQuoteAssistant,
      handleEditBranchTurn,
      handleSaveSnippet,
      handleBranchSideFromTurn,
      handleRewindCheckpoint,
      onOpenDiff,
    ],
  );

  const handlePullRefresh = useCallback(() => {
    void Haptics.selectionAsync();
    setPullRefreshing(true);
    void (async () => {
      try {
        if (run && sourceLabel) {
          await duetApi.syncRun(host, run.id).catch(() => {});
        }
        await onRefresh();
      } finally {
        setPullRefreshing(false);
      }
    })();
  }, [run, sourceLabel, host, onRefresh]);

  const handleListScroll = useCallback(
    (e: {
      nativeEvent: {
        contentOffset: { y: number };
        contentSize: { height: number };
        layoutMeasurement: { height: number };
      };
    }) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      const y = contentOffset.y;
      const distFromBottom = contentSize.height - (y + layoutMeasurement.height);
      isNearBottomRef.current = distFromBottom < 96;
      const canScroll = contentSize.height > layoutMeasurement.height + 120;
      setShowJumpBottom((prev) =>
        computeNextShowJumpBottom(prev, distFromBottom, contentSize.height, layoutMeasurement.height),
      );

      // Smoothly auto-hide secondary workspace column strip while actively reading down
      const dy = y - lastScrollYRef.current;
      lastScrollYRef.current = y;
      const now = Date.now();
      const nextStrip = computeNextStripAutoHidden({
        prevHidden: stripAutoHiddenRef.current,
        y,
        dy,
        canScroll,
        userDragging: userDraggingRef.current,
        keyboardVisible: keyboardVisibleRef.current,
        now,
        lastToggleAt: stripToggleAtRef.current,
      });
      if (nextStrip.toggled) {
        stripToggleAtRef.current = now;
        stripAutoHiddenRef.current = nextStrip.hidden;
        setStripAutoHidden(nextStrip.hidden);
      }
      const nextDock = computeNextDockAutoHidden({
        prevHidden: dockScrollHiddenRef.current,
        y,
        dy,
        distFromBottom,
        canScroll,
        userDragging: userDraggingRef.current,
        keyboardVisible: keyboardVisibleRef.current,
        now,
        lastToggleAt: dockToggleAtRef.current,
      });
      if (nextDock.toggled) {
        dockToggleAtRef.current = now;
        dockScrollHiddenRef.current = nextDock.hidden;
        setDockScrollHidden(nextDock.hidden);
      }
    },
    [],
  );

  const handleScrollBeginDrag = useCallback(() => {
    userDraggingRef.current = true;
  }, []);

  const handleScrollEndDrag = useCallback(() => {
    userDraggingRef.current = false;
  }, []);

  const handleListContentSizeChange = useCallback((_w: number, h: number) => {
    if (needsInitialPinRef.current) {
      needsInitialPinRef.current = false;
      lastContentHeightRef.current = h;
      scrollRef.current?.scrollToEnd({ animated: false });
      return;
    }
    if (Math.abs(h - lastContentHeightRef.current) < 2) return;
    lastContentHeightRef.current = h;
    // Stay pinned to bottom when near bottom, unless the user is actively dragging upward
    // or an animated keyboard-open scroll is already in flight.
    if (
      isNearBottomRef.current &&
      !userDraggingRef.current &&
      Date.now() >= kbScrollGraceUntilRef.current
    ) {
      if (scrollEndRafRef.current !== null) return;
      scrollEndRafRef.current = requestAnimationFrame(() => {
        scrollEndRafRef.current = null;
        if (isNearBottomRef.current && !userDraggingRef.current) {
          scrollRef.current?.scrollToEnd({ animated: false });
        }
      });
    }
  }, []);

  const detailStepsCount = detail?.steps?.length ?? 0;
  const detailHasEarlierSteps = Boolean(detail?.has_earlier_steps);
  const detailTotalSteps = detail?.total_steps ?? detailStepsCount;
  const detailLatestStepStartedAt =
    detailStepsCount > 1 ? detail?.steps?.[detailStepsCount - 1]?.started_at ?? 0 : 0;
  const detailChildren = detail?.children;
  const detailPrompts = detail?.prompts;
  const runIdForLists = run?.id ?? "";

  const listHeaderEl = useMemo(() => {
    if (!runIdForLists) return undefined;
    if (detailStepsCount > visibleTurnCount) {
      return (
        <Pressable
          style={[
            styles.loadEarlierBtn,
            { borderColor: theme.border, backgroundColor: theme.bgCard },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            isNearBottomRef.current = false;
            setVisibleTurnCount((c) => c + 12);
          }}
        >
          <Text style={[styles.loadEarlierTxt, { color: theme.textSoft }]}>
            Load earlier turns ({detailStepsCount - visibleTurnCount} hidden)
          </Text>
        </Pressable>
      );
    }
    if (detailHasEarlierSteps && onLoadFullHistory) {
      return (
        <Pressable
          style={[
            styles.loadEarlierBtn,
            { borderColor: theme.border, backgroundColor: theme.bgCard },
          ]}
          disabled={loadingFullHistory}
          onPress={() => {
            void Haptics.selectionAsync();
            isNearBottomRef.current = false;
            setLoadingFullHistory(true);
            void onLoadFullHistory(runIdForLists)
              .then(() => {
                setVisibleTurnCount((c) => Math.max(c, detailTotalSteps + 20));
              })
              .finally(() => setLoadingFullHistory(false));
          }}
        >
          <Text style={[styles.loadEarlierTxt, { color: theme.textSoft }]}>
            {loadingFullHistory
              ? "Loading full history…"
              : `Load earlier turns (${Math.max(1, detailTotalSteps - detailStepsCount)} older on host)`}
          </Text>
        </Pressable>
      );
    }
    return undefined;
  }, [
    runIdForLists,
    detailStepsCount,
    detailHasEarlierSteps,
    detailTotalSteps,
    visibleTurnCount,
    onLoadFullHistory,
    loadingFullHistory,
    theme.border,
    theme.bgCard,
    theme.textSoft,
  ]);

  const listFooterEl = useMemo(() => {
    if (!runIdForLists) return <></>;
    const tasks = activeTasks;
    const doneCnt = tasks.filter(
      (t) => t.status === "done" || t.status === "completed" || t.status === "skipped",
    ).length;
    const allChildren = detailChildren ?? [];
    const cutoff = detailLatestStepStartedAt > 0 ? detailLatestStepStartedAt : 0;
    const currentChildren = allChildren.filter((c) => {
      const st = c.run?.status;
      const live =
        st === "running" ||
        st === "pending" ||
        st === "waiting_approval" ||
        st === "waiting_input";
      return live || cutoff === 0 || !c.run?.created_at || c.run.created_at + 2000 >= cutoff;
    });
    const earlierChildren = allChildren.filter((c) => !currentChildren.includes(c));
    const visibleChildren = showEarlierSubagents
      ? [...currentChildren, ...earlierChildren]
      : currentChildren;

    return (
      <>
        {/* Live Tasks Progress Card */}
        {tasks.length > 0 && doneCnt < tasks.length && (() => {
          const hasActiveTask =
            isRunning &&
            tasks.some((t) => t.status === "in_progress" || t.status === "running");
          return (
          <View style={[styles.promptCard, { borderColor: theme.border, backgroundColor: theme.bgCard, gap: 7 }]}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                {hasActiveTask ? <PulseDot color={theme.accent} size={6} active /> : null}
                <Text style={[styles.promptTitle, { color: theme.text, fontSize: 13 }]}>
                  Tasks {doneCnt}/{tasks.length}
                </Text>
              </View>
              <Text style={{ fontSize: 11, fontFamily: MONO_FONT, color: theme.textMuted }}>
                {Math.round((doneCnt / tasks.length) * 100)}%
              </Text>
            </View>
            {tasks.map((t, i) => {
              const isDone = t.status === "done" || t.status === "completed";
              const isRunningTask =
                isRunning && (t.status === "in_progress" || t.status === "running");
              if (isRunningTask) {
                return (
                  <View key={`task-${i}`} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <PulseDot color={theme.accent} size={6} active />
                    <ShimmerText
                      style={{
                        flex: 1,
                        fontSize: 12.5,
                        color: theme.text,
                        fontWeight: "600",
                      }}
                    >
                      {t.text}
                    </ShimmerText>
                  </View>
                );
              }
              return (
                <Text
                  key={`task-${i}`}
                  style={{
                    fontSize: 12.5,
                    color: isDone ? theme.textMuted : theme.textSoft,
                    fontWeight: "400",
                    textDecorationLine: isDone ? "line-through" : "none",
                  }}
                >
                  {isDone ? "✓ " : "○ "}
                  {t.text}
                </Text>
              );
            })}
          </View>
          );
        })()}

        {/* Live Inspectable Subagents */}
        {allChildren.length > 0 && (
          <View style={{ gap: 8, marginVertical: 4 }}>
            {visibleChildren.map((child) => {
              const cid = child.run.id;
              const cRun = child.run;
              const cRunning = cRun.status === "running" || cRun.status === "pending";
              const isOpen = expandedChildren[cid] ?? false;
              const cActs = (child.events ?? []).filter(
                (e) => e.kind === "thought" || e.kind === "command" || e.kind === "tool",
              );
              const lastOut =
                (child.steps ?? [])
                  .map((s) => s.output || "")
                  .filter(Boolean)
                  .join("\n")
                  .trim() || "";
              const cTone = computeRunStatusTone(cRun);
              const dotCol = runStatusToneColor(cTone, theme);
              return (
                <View
                  key={cid}
                  style={[
                    styles.subCard,
                    {
                      borderColor: cRunning ? theme.accent : theme.border,
                      backgroundColor: theme.bgCard,
                    },
                  ]}
                >
                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <Pressable
                      style={[styles.subHead, { flex: 1, minWidth: 0 }]}
                      onPress={() => onSelectColumn(cRun)}
                    >
                      <StatusDot color={dotCol} size={7} />
                      <Text
                        style={[styles.subTitle, { color: theme.accent }]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                      >
                        {cRun.role || cRun.title || "Subagent"}
                      </Text>
                      <Text
                        style={[styles.subMeta, { color: theme.textMuted }]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                      >
                        {child.steps[0]?.provider || ""} · {formatRunStatusLabel(cRun.status)} ↗
                      </Text>
                    </Pressable>
                    <Pressable
                      style={{ paddingHorizontal: 10, paddingVertical: 8 }}
                      onPress={() =>
                        setExpandedChildren((prev) => ({ ...prev, [cid]: !isOpen }))
                      }
                    >
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                        {isOpen ? "▾" : "▸"}
                      </Text>
                    </Pressable>
                  </View>
                  {isOpen && (
                    <View style={styles.subBody}>
                      {cActs.length > 0 && (
                        <View style={[styles.activityDrawer, { borderLeftColor: theme.borderStrong }]}>
                          {cActs.slice(-4).map((ev) => (
                            <Text
                              key={ev.id}
                              style={[
                                styles.activityLine,
                                { color: ev.kind === "thought" ? theme.textMuted : theme.textSoft },
                              ]}
                              numberOfLines={2}
                            >
                              {ev.kind === "command" ? "$ " : ev.kind === "tool" ? "› " : ""}
                              {ev.kind === "tool"
                                ? formatFriendlyToolSummary(ev.text.trim())
                                : ev.text.trim()}
                            </Text>
                          ))}
                        </View>
                      )}
                      {lastOut ? (
                        <Text
                          style={[styles.subOutput, { color: theme.textSoft }]}
                          numberOfLines={10}
                        >
                          {lastOut}
                        </Text>
                      ) : null}
                      <View style={styles.subSteerRow}>
                        <TextInput
                          style={[
                            styles.subSteerInput,
                            {
                              borderColor: theme.border,
                              backgroundColor: theme.bgInput,
                              color: theme.text,
                            },
                          ]}
                          placeholder="Steer subagent…"
                          placeholderTextColor={theme.textDim}
                          value={childSteers[cid] || ""}
                          onChangeText={(txt) =>
                            setChildSteers((prev) => ({ ...prev, [cid]: txt }))
                          }
                        />
                        <Pressable
                          style={[
                            styles.subSteerBtn,
                            {
                              backgroundColor: theme.accent,
                              opacity: (childSteers[cid] || "").trim() ? 1 : 0.4,
                            },
                          ]}
                          disabled={!(childSteers[cid] || "").trim() || childSteerBusy === cid}
                          onPress={() => void steerChildAgent(cid)}
                        >
                          <Text style={[styles.subSteerBtnTxt, { color: theme.accentText }]}>
                            {childSteerBusy === cid ? "…" : "Steer"}
                          </Text>
                        </Pressable>
                        <Pressable
                          style={[styles.subStopBtn, { borderColor: theme.borderStrong }]}
                          onPress={() =>
                            void duetApi
                              .promoteRun(host, cid, run?.workspace || "", run?.cwd || "")
                              .then((res) => {
                                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                                onRefresh();
                                if (res.run?.id) onOpenRunById?.(res.run.id);
                              })
                              .catch((err) =>
                                setActionErr(err instanceof Error ? err.message : "Failed promoting subagent"),
                              )
                          }
                        >
                          <Text style={{ fontSize: 11, fontWeight: "600", color: theme.accent }}>
                            Promote
                          </Text>
                        </Pressable>
                        {cRunning && (
                          <Pressable
                            style={[styles.subStopBtn, { borderColor: theme.err }]}
                            onPress={() =>
                              void duetApi
                                .cancelRun(host, cid)
                                .then(() => onRefresh())
                                .catch((err) =>
                                  setActionErr(err instanceof Error ? err.message : "Failed stopping subagent"),
                                )
                            }
                          >
                            <Text style={{ fontSize: 11, fontWeight: "600", color: theme.err }}>
                              Stop
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
            {earlierChildren.length > 0 && (
              <Pressable
                style={{
                  alignSelf: "flex-start",
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: theme.border,
                }}
                onPress={() => setShowEarlierSubagents((v) => !v)}
              >
                <Text style={{ fontSize: 11, color: theme.textMuted }}>
                  {showEarlierSubagents
                    ? `Hide ${earlierChildren.length} earlier ${earlierChildren.length === 1 ? "subagent" : "subagents"} ▾`
                    : `${earlierChildren.length} earlier ${earlierChildren.length === 1 ? "subagent" : "subagents"} ▸`}
                </Text>
              </Pressable>
            )}
          </View>
        )}

        {/* Orphan resolved prompt cards not bound to a specific step */}
        {orphanResolvedPrompts.map((prm) => (
          <MobilePromptCard
            key={prm.id}
            prompt={prm}
            hostUrl={host.activeUrl}
          />
        ))}

        {/* Interactive Multi-Type Prompt Cards (pending non-tool prompts; tool approvals use sticky banner above composer) */}
        {pendingNonToolPrompts.map((prm) => {
          const isT3Synced = prm.id.startsWith("t3prm_");
          return (
            <MobilePromptCard
              key={prm.id}
              prompt={prm}
              hostUrl={host.activeUrl}
              helperNote={
                isT3Synced
                  ? "Answer in T3 Code to resume there, or reply here to continue in Duet."
                  : undefined
              }
              onSubmit={async (ans, formattedText) => {
                try {
                  await duetApi.answerPrompt(host, runIdForLists, prm.id, JSON.stringify({ answers: ans }));
                  if (isT3Synced && !prm.is_secret && formattedText && formattedText !== "[Secret submitted securely]") {
                    await duetApi.steerRun(host, runIdForLists, {
                      note: formattedText,
                      provider: selectedProvider || defaultProvider || "",
                      model: selectedModel.trim() || undefined,
                      effort: selectedEffort || undefined,
                      mode: selectedMode,
                    });
                  }
                  onRefresh();
                } catch (err) {
                  setActionErr(err instanceof Error ? err.message : "Failed submitting answer");
                  throw err;
                }
              }}
              onDismiss={
                isT3Synced
                  ? undefined
                  : async () => {
                      try {
                        await duetApi.dismissPrompt(host, runIdForLists, prm.id);
                        onRefresh();
                      } catch (err) {
                        setActionErr(err instanceof Error ? err.message : "Failed dismissing prompt");
                        throw err;
                      }
                    }
              }
            />
          );
        })}
        {keyboardVisible && (
          <Pressable
            style={{ flexGrow: 1, minHeight: 24 }}
            onPress={() => Keyboard.dismiss()}
          />
        )}
      </>
    );
  }, [
    runIdForLists,
    detailChildren,
    detailPrompts,
    pendingNonToolPrompts,
    orphanResolvedPrompts,
    detailLatestStepStartedAt,
    activeTasks,
    isRunning,
    showEarlierSubagents,
    expandedChildren,
    childSteers,
    childSteerBusy,
    host,
    selectedProvider,
    defaultProvider,
    selectedModel,
    selectedEffort,
    selectedMode,
    keyboardVisible,
    onRefresh,
    onSelectColumn,
    theme,
  ]);

  const homeHubData = useMemo(
    () =>
      !run
        ? buildHomeHubData({
            runs: allRuns,
            selectedWorkspace: draftWorkspace || "home",
            unreadRunIds,
          })
        : { wsRuns: [], fallbackRuns: [], wsActiveCounts: {} },
    [run, allRuns, draftWorkspace, unreadRunIds],
  );

  useEffect(() => {
    if (!quickActionsRef) return;
    quickActionsRef.current = {
      toggleTerm: () => {
        Keyboard.dismiss();
        setTermDrawerOpen((v) => !v);
      },
      openInfo: () => {
        openThreadInfoSheet(null);
      },
    };
    return () => {
      quickActionsRef.current = null;
    };
  }, [quickActionsRef, openThreadInfoSheet]);

  const homeHubChildIndex = useMemo(
    () => (!run ? buildChildIndex(allRuns) : new Map()),
    [run, allRuns],
  );

  const hasParentStrip = Boolean(
    isParentBarVisible(run, parentRunForCurrent) && run && parentRunForCurrent,
  );
  const hasRaceStrip = Boolean(activeRace && run);
  const hasSubThingsStrip = Boolean(
    run && (subagentsForRun.length > 0 || sideChatsForRun.length > 0 || allInfoPrs.length > 0),
  );
  const workflowSteps = useMemo(
    () =>
      run && run.workflow_name && run.workflow_name !== "quick" && (detail?.steps?.length ?? 0) > 1
        ? (detail?.steps ?? [])
        : [],
    [run, detail?.steps],
  );
  const hasWorkflowStrip = workflowSteps.length > 1;
  const hasWorktreeChip = Boolean(run?.worktree_branch);
  const hasVerifyBadge = Boolean(run && loopMax > 0);
  const liveSubagentCount = useMemo(
    () => subagentsForRun.filter((s) => isRunLiveStatus(s.run.status)).length,
    [subagentsForRun],
  );
  const completedWorkflowSteps = useMemo(
    () => workflowSteps.filter((st) => st.status === "completed").length,
    [workflowSteps],
  );
  const activeContextStripCount =
    (hasParentStrip ? 1 : 0) +
    (hasRaceStrip ? 1 : 0) +
    (hasSubThingsStrip ? 1 : 0) +
    (hasWorkflowStrip ? 1 : 0) +
    (hasWorktreeChip ? 1 : 0) +
    (hasVerifyBadge ? 1 : 0);
  const showContextStatusBar = Boolean(run && activeContextStripCount > 0);

  return (
    <View
      ref={wrapRef}
      style={[
        styles.wrap,
        {
          backgroundColor: theme.bg,
          paddingBottom: Platform.OS === "android" ? androidKbPad : 0,
        },
      ]}
    >
    <KeyboardAvoidingView
      style={styles.wrap}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + (!connected ? 38 : 0) : 0}
    >
      {/* Slim Chat-First Header: Drawer ≡ · Title (Swipe L/R to Glide Columns) · Info · Overview · + · ··· */}
      <View
        style={[styles.header, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}
        {...headerPan.panHandlers}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            drawerBadgeCount > 0
              ? `Open navigation drawer (${drawerBadgeCount} notifications)`
              : "Open navigation drawer"
          }
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenDrawer();
          }}
          style={({ pressed }) => [styles.backBtn, pressStyle(pressed, 0.92)]}
          hitSlop={10}
        >
          <Text style={[styles.drawerGlyph, { color: theme.text }]}>≡</Text>
          {drawerBadgeCount > 0 && (
            <View style={styles.drawerAlertBadge} pointerEvents="none">
              <PulseDot
                color={
                  drawerBadgeTone === "err"
                    ? theme.err
                    : drawerBadgeTone === "warn"
                      ? theme.warn
                      : theme.accent
                }
                size={7}
                active={drawerBadgeTone !== "accent"}
              />
            </View>
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${title}, open tab and workspace switcher`}
          style={styles.headerMid}
          onPress={() => {
            if (keyboardVisible) {
              Keyboard.dismiss();
              return;
            }
            void Haptics.selectionAsync();
            onOpenTabSwitcher();
          }}
        >
          <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
            {title}
          </Text>
          <View style={styles.headerMetaRow}>
            <PulseDot
              color={headerStatus.color}
              size={6}
              active={headerStatus.pulse}
            />
            <Text style={[styles.headerWs, { color: theme.textMuted }]} numberOfLines={1}>
              {run
                ? `${run.workspace === "home" ? "Home" : `/${run.workspace}`}${
                    run.workflow_name &&
                    run.workflow_name !== "quick" &&
                    run.workflow_name !== "import" &&
                    run.workflow_name !== "imported"
                      ? ` · ⑂ ${run.workflow_name}`
                      : ""
                  }${headerStatus.label ? ` · ${headerStatus.label}` : ""} ▾`
                : connected
                  ? `${host.name}${tabPos.total > 0 ? ` · ${tabPos.total} tabs ▾` : ""}`
                  : `${host.name} · Reconnecting…`}
            </Text>
            {sourceLabel ? (
              <Pressable
                style={({ pressed }) => [
                  styles.syncPill,
                  { borderColor: theme.border, backgroundColor: theme.bgCard },
                  pressStyle(pressed, 0.95),
                ]}
                accessibilityRole="button"
                accessibilityLabel={syncing ? `Syncing ${sourceLabel} thread` : `Sync ${sourceLabel} thread`}
                onPress={() => void handleSync()}
              >
                <StatusDot color={isRunning ? theme.warn : theme.ok} size={5} />
                <Text style={[styles.syncTxt, { color: theme.textSoft }]} numberOfLines={1}>
                  {syncing ? "Syncing…" : `${sourceLabel} ↻`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </Pressable>

        <View style={styles.headerRight}>
          <Pressable
            style={({ pressed }) => [
              styles.hdrIconBtn,
              { borderColor: theme.border, backgroundColor: theme.bgCard },
              pressStyle(pressed, 0.92),
            ]}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Switch to Home List"
            onPress={() => {
              void Haptics.selectionAsync();
              Keyboard.dismiss();
              onOpenOverview();
            }}
          >
            <OverviewBarsIcon color={theme.textSoft} height={10} />
          </Pressable>
          {run && (
            <Pressable
              style={({ pressed }) => [styles.moreBtn, pressStyle(pressed, 0.9)]}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Thread actions"
              onPress={() => {
                void Haptics.selectionAsync();
                setMenuOpen(true);
              }}
            >
              <Text style={[styles.moreGlyph, { color: theme.textMuted }]}>···</Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Live Thinking / Streaming Progress Shimmer */}
      {isRunning && <ThinkingBar color={theme.accent} trackColor={theme.border} />}

      {/* Horizontal Workspace Column Strip (optional — hidden by default now that the bottom dock supports direct swipe & switcher) */}
      {showTopTabStrip && wsColumns.length + activeWsPanes.length > 1 && (
        <Animated.View
          pointerEvents={stripAutoHidden ? "none" : "auto"}
          style={[
            styles.stripColBar,
            {
              flexDirection: "row",
              alignItems: "center",
              borderBottomColor: theme.border,
              backgroundColor: theme.bg,
              overflow: "hidden",
              opacity: stripAnim,
              maxHeight: stripAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, 42],
              }),
              paddingVertical: stripAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, 6],
              }),
              borderBottomWidth: stripAnim.interpolate({
                inputRange: [0, 0.2, 1],
                outputRange: [0, StyleSheet.hairlineWidth, StyleSheet.hairlineWidth],
              }),
            },
          ]}
        >
          <ScrollView
            ref={stripScrollRef}
            horizontal
            style={{ flex: 1, minWidth: 0 }}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.stripColContent}
            {...HORIZONTAL_SWIPE_LOCK_PROPS}
          >
            {wsColumns.map((colRun) => {
              const active = run?.id === colRun.id;
              const tone = computeRunStatusTone(colRun);
              const colLive = tone === "accent" || tone === "warn";
              const colDot =
                tone === "warn"
                  ? theme.warn
                  : tone === "err"
                    ? theme.err
                    : tone === "accent"
                      ? theme.accent
                      : theme.ok;
              const colLabel = wsColumnLabels[colRun.id] || "Thread";
              const colSubCount =
                (runsByParent.subs.get(colRun.id)?.length ?? 0) +
                (runsByParent.sides.get(colRun.id)?.length ?? 0);
              return (
                <Pressable
                  key={colRun.id}
                  onLayout={(e) => {
                    const { x, width } = e.nativeEvent.layout;
                    colPillLayoutsRef.current[colRun.id] = { x, width };
                  }}
                  style={({ pressed }) => [
                    styles.stripColPill,
                    { borderColor: active ? theme.accent : theme.border },
                    active && { backgroundColor: theme.accentBg },
                    pressStyle(pressed, 0.95),
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectColumn(colRun);
                  }}
                >
                  <PulseDot color={colDot} size={6} active={colLive} />
                  <Text
                    style={[
                      styles.stripColTxt,
                      { color: active ? theme.text : theme.textMuted },
                    ]}
                    numberOfLines={1}
                  >
                    {colLabel}
                  </Text>
                  {colSubCount > 0 && (
                    <Text
                      style={{
                        fontSize: 9.5,
                        fontWeight: "700",
                        fontFamily: MONO_FONT,
                        color: active ? theme.accent : theme.textDim,
                      }}
                    >
                      ↳{colSubCount}
                    </Text>
                  )}
                </Pressable>
              );
            })}
            {activeWsPanes.map((pane) => (
              <Pressable
                key={pane.id}
                style={({ pressed }) => [
                  styles.stripColPill,
                  { borderColor: theme.border },
                  pressStyle(pressed, 0.95),
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelectPane?.(pane);
                }}
              >
                <Text
                  style={{ fontSize: 9, fontWeight: "700", color: theme.ok, textTransform: "uppercase" }}
                >
                  {pane.kind}
                </Text>
                <Text
                  style={[styles.stripColTxt, { color: theme.textMuted }]}
                  numberOfLines={1}
                >
                  {pane.title}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <View style={[styles.stripColPinnedRight, { borderLeftColor: theme.border, backgroundColor: theme.bg }]}>
            <Pressable
              style={({ pressed }) => [
                styles.stripColAdd,
                { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                pressStyle(pressed, 0.92),
              ]}
              hitSlop={6}
              accessibilityLabel="New thread"
              onPress={() => {
                void Haptics.selectionAsync();
                onNewChat();
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "700", color: theme.accent }}>+</Text>
            </Pressable>
          </View>
        </Animated.View>
      )}

      {/* Consolidated Single Contextual Status Bar (replaces stacked race/parent/subagent/workflow/worktree/verify strips) */}
      {showContextStatusBar && run && (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.border,
            backgroundColor: theme.bgCard,
            minHeight: 36,
          }}
        >
          {hasParentStrip && parentRunForCurrent && (
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Return to parent thread"
              style={({ pressed }) => [
                {
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRightWidth: StyleSheet.hairlineWidth,
                  borderRightColor: theme.border,
                  backgroundColor: theme.accentBg,
                },
                pressStyle(pressed, 0.95),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onSelectColumn(parentRunForCurrent);
              }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.accent }}>
                ← Parent
              </Text>
              <Text
                style={{
                  fontSize: 9.5,
                  fontWeight: "700",
                  fontFamily: MONO_FONT,
                  color: theme.accent,
                }}
              >
                {run.thread_kind === "subagent" ? "SUB" : "SIDE"}
              </Text>
            </Pressable>
          )}

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1, minWidth: 0 }}
            contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 5, alignItems: "center", gap: 6 }}
            {...HORIZONTAL_SWIPE_LOCK_PROPS}
          >
            {hasRaceStrip && activeRace && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setContextSheetOpen(true);
                }}
                style={({ pressed }) => [
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: theme.accentBorder,
                    backgroundColor: theme.accentBg,
                  },
                  pressStyle(pressed, 0.95),
                ]}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                  Race · {activeRace.runIds.length}
                </Text>
              </Pressable>
            )}

            {subagentsForRun.length > 0 && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setContextSheetOpen(true);
                }}
                style={({ pressed }) => [
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 5,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: liveSubagentCount > 0 ? theme.accent : theme.borderStrong,
                    backgroundColor: liveSubagentCount > 0 ? theme.accentBg : theme.bgElevated,
                  },
                  pressStyle(pressed, 0.95),
                ]}
              >
                {liveSubagentCount > 0 ? (
                  <PulseDot color={theme.accent} size={6} active />
                ) : (
                  <StatusDot color={theme.ok} size={6} />
                )}
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color: liveSubagentCount > 0 ? theme.accent : theme.textSoft,
                  }}
                >
                  {liveSubagentCount > 0
                    ? `${liveSubagentCount}/${subagentsForRun.length} sub`
                    : `${subagentsForRun.length} sub`}
                </Text>
              </Pressable>
            )}

            {sideChatsForRun.length > 0 && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setContextSheetOpen(true);
                }}
                style={({ pressed }) => [
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: "rgba(192, 132, 252, 0.38)",
                    backgroundColor: "rgba(192, 132, 252, 0.10)",
                  },
                  pressStyle(pressed, 0.95),
                ]}
              >
                <Text style={{ fontSize: 10.5, fontWeight: "700", color: "#c084fc" }}>
                  ⑂ {sideChatsForRun.length} side
                </Text>
              </Pressable>
            )}

            {allInfoPrs.length > 0 && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (allInfoPrs.length === 1 && activeContextStripCount === 1) {
                    openThreadInfoSheet(allInfoPrs[0].pr);
                  } else {
                    setContextSheetOpen(true);
                  }
                }}
                style={({ pressed }) => [
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: theme.borderStrong,
                    backgroundColor: theme.bgElevated,
                  },
                  pressStyle(pressed, 0.95),
                ]}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", fontFamily: MONO_FONT, color: theme.ok }}>
                  #{allInfoPrs[0].pr.number}
                  {allInfoPrs.length > 1 ? ` +${allInfoPrs.length - 1}` : ""}
                </Text>
              </Pressable>
            )}

            {hasWorkflowStrip && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setContextSheetOpen(true);
                }}
                style={({ pressed }) => [
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bgElevated,
                  },
                  pressStyle(pressed, 0.95),
                ]}
              >
                <StatusDot color={theme.accent} size={5} />
                <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textSoft }}>
                  Steps {completedWorkflowSteps}/{workflowSteps.length}
                </Text>
              </Pressable>
            )}

            {hasWorktreeChip && run.worktree_branch && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setContextSheetOpen(true);
                }}
                style={({ pressed }) => [
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bgElevated,
                  },
                  pressStyle(pressed, 0.95),
                ]}
              >
                <Text style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: theme.textMuted }} numberOfLines={1}>
                  ⎇ {run.worktree_branch.slice(0, 18)}
                </Text>
              </Pressable>
            )}

            {hasVerifyBadge && (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setContextSheetOpen(true);
                }}
                style={({ pressed }) => [
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: theme.ok,
                    backgroundColor: theme.okBg,
                  },
                  pressStyle(pressed, 0.95),
                ]}
              >
                <Text style={{ fontSize: 10.5, fontWeight: "700", color: theme.ok }}>
                  ✓ Verify ×{loopMax}
                </Text>
              </Pressable>
            )}

            {hasParentStrip && activeContextStripCount === 1 && parentRunForCurrent && (
              <Text style={{ fontSize: 11.5, color: theme.textSoft }} numberOfLines={1}>
                {(parentRunForCurrent.title || "").trim() ||
                  parseUserTextAndImages(parentRunForCurrent.prompt).text.slice(0, 38) ||
                  "Parent Thread"}
              </Text>
            )}
          </ScrollView>

          {(activeContextStripCount > 1 || hasRaceStrip || hasSubThingsStrip || hasWorkflowStrip) && (
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Expand thread context details"
              onPress={() => {
                void Haptics.selectionAsync();
                setContextSheetOpen(true);
              }}
              style={({ pressed }) => [
                {
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderLeftWidth: StyleSheet.hairlineWidth,
                  borderLeftColor: theme.border,
                  backgroundColor: theme.bgCard,
                },
                pressStyle(pressed, 0.92),
              ]}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                {activeContextStripCount > 1 ? `${activeContextStripCount} ▾` : "▾"}
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {/* In-Thread Find Bar */}
      {findOpen && run && (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.border,
            backgroundColor: theme.bgCard,
          }}
        >
          <TextInput
            style={{
              flex: 1,
              backgroundColor: theme.bgInput,
              borderWidth: 1,
              borderColor: theme.borderStrong,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 5,
              color: theme.text,
              fontSize: 13,
            }}
            value={findQuery}
            onChangeText={(t) => {
              setFindQuery(t);
              setFindMatchIdx(0);
            }}
            placeholder="Find in thread…"
            placeholderTextColor={theme.textDim}
            autoFocus
          />
          <Text style={{ fontSize: 11, color: theme.textMuted, minWidth: 36, textAlign: "center" }}>
            {findMatches.length > 0 ? `${(findMatchIdx % findMatches.length) + 1}/${findMatches.length}` : "0"}
          </Text>
          {(
            [
              { delta: -1, glyph: "↑" },
              { delta: 1, glyph: "↓" },
            ] as const
          ).map((nav) => (
            <Pressable
              key={nav.glyph}
              onPress={() => {
                if (findMatches.length === 0) return;
                const next = (findMatchIdx + nav.delta + findMatches.length) % findMatches.length;
                setFindMatchIdx(next);
                const hit = findMatches[next];
                jumpToStepById(hit.stepId, hit.inActivityOnly);
              }}
              style={[styles.toolBtn, { borderColor: theme.border }]}
            >
              <Text style={{ color: theme.textSoft, fontSize: 12 }}>{nav.glyph}</Text>
            </Pressable>
          ))}
          <Pressable
            onPress={() => {
              setFindOpen(false);
              setFindQuery("");
            }}
            hitSlop={6}
          >
            <Text style={{ color: theme.textMuted, fontSize: 14, paddingHorizontal: 4 }}>✕</Text>
          </Pressable>
        </View>
      )}

      {actionErr ? (
        <Pressable style={[styles.errBanner, { backgroundColor: theme.errBg }]} onPress={() => setActionErr("")}>
          <Text style={[styles.errText, { color: theme.err }]}>{actionErr}</Text>
        </Pressable>
      ) : null}

      {/* Blank New Chat Canvas OR Hydrating Skeleton OR Live Conversation Stream */}
      <View style={styles.streamStage} {...edgePan.panHandlers}>
      {hydratingThread && (!detail || !run) ? (
        <SkeletonThread />
      ) : !detail || !run ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.blankContent}
          scrollEnabled={!scrollLocked}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onScrollBeginDrag={() => {
            if (keyboardVisibleRef.current) Keyboard.dismiss();
          }}
        >
          <Pressable
            disabled={!keyboardVisible}
            onPress={() => Keyboard.dismiss()}
            style={{ flexGrow: 1, gap: 16 }}
          >
          <ScrollView
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={styles.blankWsRow}
            {...HORIZONTAL_SWIPE_LOCK_PROPS}
          >
            {workspaces.map((ws) => {
              const cnt = homeHubData.wsActiveCounts[ws] ?? 0;
              const baseLabel = ws === "home" ? "Home" : `/${ws}`;
              return (
                <ChipPill
                  key={ws}
                  label={cnt > 0 ? `${baseLabel} ${cnt}` : baseLabel}
                  active={draftWorkspace === ws}
                  haptic
                  onPress={() => {
                    onChangeDraftWorkspace(ws);
                    if (ws === "home") setSelectedMode("conductor");
                  }}
                  onLongPress={() => {
                    actions.openWorkspaceManager(
                      "manage",
                      (pickedWs) => {
                        onChangeDraftWorkspace(pickedWs);
                        if (pickedWs === "home") setSelectedMode("conductor");
                      },
                      ws === "home" ? "" : ws,
                    );
                  }}
                />
              );
            })}
            <ChipPill
              label="+ Workspace"
              active={false}
              haptic
              onPress={() => {
                actions.openWorkspaceManager("open", (newWs) => {
                  onChangeDraftWorkspace(newWs);
                  if (newWs === "home") setSelectedMode("conductor");
                });
              }}
            />
          </ScrollView>

          <View style={styles.blankHero}>
            {draftParentRun && (
              <View style={[styles.sideDraftPill, { borderColor: theme.accent, backgroundColor: theme.accentBg }]}>
                <Text style={[styles.sideDraftTxt, { color: theme.accent }]} numberOfLines={1}>
                  Side chat of {(draftParentRun.title || "").trim() || parseUserTextAndImages(draftParentRun.prompt).text.slice(0, 34) || "Thread"}
                </Text>
                {onClearDraftParent && (
                  <Pressable hitSlop={8} onPress={onClearDraftParent}>
                    <Text style={[styles.sideDraftTxt, { color: theme.textMuted }]}>×</Text>
                  </Pressable>
                )}
              </View>
            )}
            <View style={styles.blankHeroTitleRow}>
              <Text style={[styles.blankTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                {draftParentRun
                  ? "New Side Chat"
                  : draftWorkspace === "home"
                    ? "Home Conductor"
                    : `Chat in /${draftWorkspace}`}
              </Text>
            </View>
            <Text style={[styles.blankSub, { color: theme.textMuted }]}>
              {homeHubData.wsRuns.length > 0
                ? `${homeHubData.wsRuns.length} active ${homeHubData.wsRuns.length === 1 ? "thread" : "threads"} in ${draftWorkspace === "home" ? "Home" : `/${draftWorkspace}`} — tap to jump in or start a new one below.`
                : "Start a new thread below, swipe horizontally to glide tabs, or pull up the bottom bar for your workspace switcher."}
            </Text>
          </View>

          {/* Live Hub: Active threads in selected workspace (or Jump Back In across other workspaces) */}
          {!draftParentRun && (homeHubData.wsRuns.length > 0 || homeHubData.fallbackRuns.length > 0) && (() => {
            const isFallback = homeHubData.wsRuns.length === 0;
            const list = isFallback ? homeHubData.fallbackRuns : homeHubData.wsRuns.slice(0, 6);
            const totalInWs = homeHubData.wsRuns.length;
            const wsName = draftWorkspace === "home" ? "Home" : `/${draftWorkspace}`;
            return (
              <View style={[styles.hubCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
                <View style={styles.hubCardHead}>
                  <Text style={[styles.hubCardTitle, { color: theme.textMuted }]}>
                    {isFallback ? "JUMP BACK IN" : `ACTIVE IN ${wsName.toUpperCase()} (${totalInWs})`}
                  </Text>
                  {!isFallback && totalInWs > 6 && (
                    <Pressable
                      hitSlop={8}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onOpenTabSwitcher();
                      }}
                    >
                      <Text style={[styles.hubMoreTxt, { color: theme.accent }]}>
                        See all {totalInWs} →
                      </Text>
                    </Pressable>
                  )}
                </View>
                {list.map((r, idx) => {
                  const tone = computeRunStatusTone(r);
                  const dotColor = runStatusToneColor(tone, theme);
                  const isLive = isRunLiveStatus(r.status);
                  const isRunUnread = Boolean(unreadRunIds[r.id]);
                  const ch = homeHubChildIndex.get(r.id);
                  const subCount = ch?.subs.length ?? 0;
                  const sideCount = ch?.sides.length ?? 0;
                  const subSummary =
                    subCount > 0 || sideCount > 0
                      ? [
                          subCount > 0 ? `${subCount} sub` : "",
                          sideCount > 0 ? `${sideCount} side` : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : "";
                  const rWs = r.workspace || "home";
                  return (
                    <Pressable
                      key={r.id}
                      style={({ pressed }) => [
                        styles.hubRow,
                        idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                        pressStyle(pressed, 0.985),
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        Keyboard.dismiss();
                        onSelectColumn(r);
                      }}
                      onLongPress={() => {
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                        Keyboard.dismiss();
                        actions.openTriageRun(r);
                      }}
                    >
                      {isLive ? (
                        <PulseDot color={dotColor} size={7.5} active />
                      ) : (
                        <StatusDot color={dotColor} size={7.5} />
                      )}
                      <View style={{ flex: 1, minWidth: 0, gap: 1.5 }}>
                        <Text
                          style={[
                            styles.hubRowTitle,
                            { color: theme.text, fontWeight: isRunUnread ? "700" : "600" },
                          ]}
                          numberOfLines={1}
                        >
                          {r.pinned ? "★ " : ""}
                          {compactThreadTitle(r, 46)}
                        </Text>
                        <Text style={[styles.hubRowMeta, { color: theme.textMuted }]} numberOfLines={1}>
                          {isFallback ? `${rWs === "home" ? "Home" : `/${rWs}`} · ` : ""}
                          {formatRunStatusLabel(r.status)}
                          {subSummary ? ` · ${subSummary}` : ""}
                        </Text>
                      </View>
                      {isRunUnread && (
                        <View style={[styles.hubUnreadDot, { backgroundColor: theme.accent }]} />
                      )}
                      <Text style={{ fontSize: 12, color: theme.textDim }}>›</Text>
                    </Pressable>
                  );
                })}
              </View>
            );
          })()}

          <View style={styles.quickStarters}>
            {[
              "Check git status and summarize recent changes",
              "Run tests and fix any failing checks",
              "Review current diff for bugs and edge cases",
            ].map((starter) => (
              <Pressable
                key={starter}
                style={[styles.starterPill, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                onPress={() => composerRef.current?.setReply(starter)}
              >
                <Text style={[styles.starterTxt, { color: theme.textSoft }]}>{starter}</Text>
              </Pressable>
            ))}
          </View>

          {issues.length > 0 && (
            <View style={[styles.blankIssues, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
              <Text style={[styles.blankIssuesTitle, { color: theme.textMuted }]}>
                OPEN ISSUES ({issues.length})
              </Text>
              {issues.slice(0, 3).map((iss) => {
                const refKey = iss.key || `#${iss.number}`;
                return (
                  <Pressable
                    key={`${iss.source || "gh"}-${refKey}`}
                    style={[styles.blankIssueRow, { borderTopColor: theme.border }]}
                    onPress={() =>
                      confirmStartIssueConductor(iss, (prompt) =>
                        void onStartNewThread({
                          workspace: iss.workspace || "home",
                          prompt,
                          provider: selectedProvider || defaultProvider,
                          mode: "conductor",
                          verifyLoopMax: 3,
                        }),
                      )
                    }
                  >
                    <Text style={[styles.blankIssueKey, { color: theme.accent }]}>{refKey}</Text>
                    <Text style={[styles.blankIssueTxt, { color: theme.text }]} numberOfLines={1}>
                      {iss.title}
                    </Text>
                    <Text style={{ fontSize: 11, fontWeight: "600", color: theme.accent }}>→</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          </Pressable>
        </ScrollView>
      ) : (
      <MemoizedTurnList
        listRef={scrollRef}
        scrollLocked={scrollLocked}
        keyboardVisibleRef={keyboardVisibleRef}
        data={visibleSteps}
        renderItem={renderTurnItem}
        refreshing={pullRefreshing}
        onPullRefresh={handlePullRefresh}
        tintColor={theme.accent}
        onScroll={handleListScroll}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollEnd={handleScrollEndDrag}
        onContentSizeChange={handleListContentSizeChange}
        listHeader={listHeaderEl}
        listFooter={listFooterEl}
      />
      )}

      {/* Floating Jump-to-Bottom Button (smooth spring slide+fade; replaced by floating Input Needed pill when prompt awaits response) */}
      {Boolean(detail && run) && !hasPendingNonToolPrompt && (
        <Animated.View
          pointerEvents={showJumpBottom ? "auto" : "none"}
          style={[
            styles.jumpBottomWrap,
            {
              opacity: jumpAnim,
              transform: [
                {
                  translateY: jumpAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [16, 0],
                  }),
                },
                {
                  scale: jumpAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.88, 1],
                  }),
                },
              ],
            },
          ]}
        >
          <Pressable
            style={({ pressed }) => [
              styles.jumpBottomBtn,
              {
                backgroundColor: theme.bgElevated,
                borderColor: theme.borderStrong,
              },
              pressStyle(pressed, 0.94),
            ]}
            hitSlop={10}
            onPress={() => {
              void Haptics.selectionAsync();
              isNearBottomRef.current = true;
              setShowJumpBottom(false);
              scrollRef.current?.scrollToEnd({ animated: true });
            }}
          >
            {isRunning && <PulseDot color={theme.accent} size={6} active />}
            <Text style={[styles.jumpBottomArrow, { color: theme.accent }]}>↓</Text>
            <Text style={[styles.jumpBottomTxt, { color: theme.text }]}>
              {isRunning ? "Streaming" : "Latest"}
            </Text>
          </Pressable>
        </Animated.View>
      )}

      {/* Floating "Input needed" jump pill overlaid inside streamStage (zero layout shift on scroll) */}
      {hasPendingNonToolPrompt && (() => {
        const firstPrompt = pendingNonToolPrompts[0];
        const count = pendingNonToolPrompts.length;
        const preview = (firstPrompt?.title || "").trim();
        const label =
          count > 1
            ? `${count} inputs needed`
            : preview
              ? `Input needed · ${preview}`
              : "Input needed";
        return (
          <Animated.View
            pointerEvents={showJumpBottom ? "auto" : "none"}
            style={[
              styles.inputNeededPillWrap,
              {
                opacity: jumpAnim,
                transform: [
                  {
                    translateY: jumpAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [16, 0],
                    }),
                  },
                  {
                    scale: jumpAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.94, 1],
                    }),
                  },
                ],
              },
            ]}
          >
            <Pressable
              style={({ pressed }) => [
                styles.inputNeededPill,
                {
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.accent,
                },
                pressStyle(pressed, 0.96),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                isNearBottomRef.current = true;
                setShowJumpBottom(false);
                scrollRef.current?.scrollToEnd({ animated: true });
              }}
            >
              <PulseDot color={theme.accent} size={7} active />
              <Text
                style={[styles.inputNeededPillTxt, { color: theme.text }]}
                numberOfLines={1}
              >
                {label}
              </Text>
              <Text style={[styles.inputNeededPillCta, { color: theme.accent }]}>
                Answer ↓
              </Text>
            </Pressable>
          </Animated.View>
        );
      })()}

      {/* Live Swipe Neighbor Peek Pill (spring pop-in) */}
      {swipePeek && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.swipePeekWrap,
            swipePeek.dir > 0 ? styles.swipePeekRight : styles.swipePeekLeft,
            {
              opacity: peekAnim,
              transform: [
                {
                  scale: peekAnim.interpolate({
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
              styles.swipePeekPill,
              {
                backgroundColor: swipePeek.ready ? theme.accent : theme.bgElevated,
                borderColor: swipePeek.ready ? theme.accent : theme.borderStrong,
              },
            ]}
          >
            <Text
              style={[
                styles.swipePeekTxt,
                { color: swipePeek.ready ? theme.accentText : theme.text },
              ]}
              numberOfLines={1}
            >
              {swipePeek.dir < 0 ? `‹ ${swipePeek.label}` : `${swipePeek.label} ›`}
            </Text>
          </View>
        </Animated.View>
      )}
      </View>

      {/* Sticky 1-Tap Live Tool Approval Banner (from duet hook-approve) */}
      {pendingToolApproval && run && (() => {
        const { toolPrm, allowThreadOpt, isDangerous } = pendingToolApproval;
        const answerTool = async (choice: string) => {
          if (toolAnswerBusy) return;
          setToolAnswerBusy(true);
          void Haptics.notificationAsync(
            choice === "Deny"
              ? Haptics.NotificationFeedbackType.Warning
              : Haptics.NotificationFeedbackType.Success,
          );
          try {
            await duetApi.answerPrompt(
              host,
              run.id,
              toolPrm.id,
              JSON.stringify({ answers: { decision: choice } }),
            );
            onRefresh();
          } catch (err) {
            setActionErr(err instanceof Error ? err.message : "Failed responding to tool approval");
          } finally {
            setToolAnswerBusy(false);
          }
        };
        return (
          <View
            style={[
              styles.toolApproveBar,
              {
                backgroundColor: isDangerous ? theme.errBg : theme.warnBg,
                borderTopColor: isDangerous ? theme.err : theme.warn,
              },
            ]}
          >
            <View style={{ gap: 2 }}>
              <Text style={[styles.toolApproveTitle, { color: theme.text }]} numberOfLines={1}>
                {toolPrm.title}
              </Text>
              {toolPrm.description ? (
                <Text style={[styles.toolApproveDesc, { color: theme.textSoft }]} numberOfLines={2}>
                  {toolPrm.description}
                </Text>
              ) : null}
            </View>
            <View style={styles.toolApproveBtns}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Allow once"
                style={[styles.toolApproveBtn, { backgroundColor: theme.ok, opacity: toolAnswerBusy ? 0.5 : 1 }]}
                disabled={toolAnswerBusy}
                onPress={() => void answerTool("Allow once")}
              >
                <Text style={[styles.toolApproveBtnTxt, { color: contrastOnFill(theme.ok) }]}>Allow once</Text>
              </Pressable>
              {allowThreadOpt ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Allow for this thread"
                  style={[styles.toolApproveBtn, { backgroundColor: theme.accent, opacity: toolAnswerBusy ? 0.5 : 1 }]}
                  disabled={toolAnswerBusy}
                  onPress={() => void answerTool(allowThreadOpt)}
                >
                  <Text style={[styles.toolApproveBtnTxt, { color: theme.accentText }]}>
                    Allow thread
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Deny"
                style={[styles.toolApproveBtn, { backgroundColor: theme.err, opacity: toolAnswerBusy ? 0.5 : 1 }]}
                disabled={toolAnswerBusy}
                onPress={() => void answerTool("Deny")}
              >
                <Text style={[styles.toolApproveBtnTxt, { color: contrastOnFill(theme.err) }]}>Deny</Text>
              </Pressable>
            </View>
          </View>
        );
      })()}

      <ThreadActionsContext.Provider value={threadActions}>
      {/* Bottom Unified Composer + Provider/Workflow/Race Picker Sheet */}
      <ThreadComposer
        ref={composerRef}
        runId={run?.id ?? ""}
        runStatus={run?.status ?? ""}
        runCwd={run?.cwd ?? ""}
        runWorktreePath={run?.worktree_path ?? ""}
        hasSteps={(detail?.steps.length ?? 0) > 0}
        lastStepId={detail?.steps[detail.steps.length - 1]?.step_id ?? ""}
        lastStepFinishedAt={detail?.steps[detail.steps.length - 1]?.finished_at ?? 0}
        lastStepHasOutput={Boolean(detail?.steps[detail.steps.length - 1]?.output?.trim())}
        isBusy={isBusy}
        isRunning={isRunning}
        isT3Synced={isT3Synced}
        draftWorkspace={draftWorkspace}
        draftDir={
          draftWorkspace && draftWorkspace !== "home" ? workspaceDirs[draftWorkspace] || "." : "."
        }
        providers={providers}
        workflows={workflows}
        defaultProvider={defaultProvider}
        selectedProvider={selectedProvider}
        selectedModel={selectedModel}
        selectedEffort={selectedEffort}
        selectedMode={selectedMode}
        loopMax={loopMax}
        loopBusy={loopBusy}
        savedSnippets={savedSnippets}
        tts={tts}
        keyboardVisible={keyboardVisible}
        bottomInset={bottomDockVisible || termDrawerOpen ? 0 : insets.bottom}
        draftAppendText={draftAppendText}
        queuedMsgs={queuedMsgs}
        queuedMsgsByRun={queuedMsgsByRun}
      />

      {/* Thumb-Zone Bottom Action Dock (swipe left/right to glide tabs, swipe up for switcher, auto-collapses while reading) */}
      <MobileBottomDock
        visible={bottomDockVisible}
        scrollCollapsed={dockScrollHidden}
        surface={run ? "thread" : "blank"}
        bottomInset={insets.bottom}
        activeWorkspace={run ? activeWorkspace : draftWorkspace || "home"}
        tabBadgeText={tabPos.badgeText}
        hasSiblingActivity={hasSiblingActivity}
        waitingCount={waitingCount}
        hasRun={Boolean(run)}
        liveSubCount={liveSubCount}
        canGlide={wsColumns.length + activeWsPanes.length >= 2}
        prevTabLabel={adjTabs.prevLabel}
        nextTabLabel={adjTabs.nextLabel}
        onGlideTab={(delta) => actionsRef.current.glideColumn(delta, true)}
        onDockDragX={(dx) => actionsRef.current.updateStageDragX(dx)}
        onDockDragCancel={() => actionsRef.current.snapStageBackX()}
        onRevealDock={() => {
          dockToggleAtRef.current = Date.now();
          dockScrollHiddenRef.current = false;
          setDockScrollHidden(false);
        }}
        onOpenTabSwitcher={onOpenTabSwitcher}
        canPingPong={canPingPong}
        onPingPongLast={() => {
          actionsRef.current.pingPongLastTarget();
        }}
        onOpenOverview={onOpenOverview}
        onJumpNextWaiting={onJumpNextWaiting}
        onGoHome={onGoHome}
        onToggleHomeViewMode={onToggleHomeViewMode}
        onQuickTerminal={() => {
          Keyboard.dismiss();
          setTermDrawerOpen((v) => !v);
        }}
        onNewThread={onNewChat}
        onOpenNewMenu={() => onOpenTools("new")}
        onOpenTools={() => onOpenTools("drawer")}
        onOpenPalette={onOpenPalette}
        onOpenDrawer={onOpenDrawer}
      />

      {/* Collapsible T3 Code-Style Bottom Terminal Drawer with draggable resize/dismiss handle */}
      {termDrawerOpen && (
        <Animated.View
          style={{
            height: termHeightAnim,
            borderTopWidth: 1,
            borderTopColor: theme.borderStrong,
            backgroundColor: theme.bg,
            paddingBottom: insets.bottom,
          }}
        >
          <View
            style={[
              styles.termDragHandleBar,
              { backgroundColor: theme.bgCard, borderBottomColor: theme.border },
            ]}
            {...termHandlePan.panHandlers}
          >
            <Pressable
              style={styles.termDragHandleHit}
              hitSlop={{ top: 6, bottom: 6, left: 40, right: 40 }}
              accessibilityLabel={
                termDrawerExpanded
                  ? "Drag down to collapse or close terminal, or tap to resize"
                  : "Drag up to expand terminal, drag down to close, or tap to resize"
              }
              onPress={() => {
                void Haptics.selectionAsync();
                setTermDrawerExpanded((v) => !v);
              }}
            >
              <View style={[styles.termDragPill, { backgroundColor: theme.textDim }]} />
            </Pressable>
          </View>
          <View style={{ flex: 1 }}>
          <TerminalScreen
            key={`drawer-${host.id}-${run?.id || draftWorkspace}-${termDrawerGen}`}
            host={host}
            workspaces={workspaces}
            workspaceDirs={workspaceDirs}
            initialWorkspace={run?.workspace || draftWorkspace || activeWorkspace || "home"}
            initialCwd={run?.worktree_path || run?.cwd || undefined}
            initialTerminalId={termDrawerIdByThreadRef.current[run?.id || draftWorkspace]}
            embedded={true}
            mode="drawer"
            drawerExpanded={termDrawerExpanded}
            onToggleExpandDrawer={() => setTermDrawerExpanded((v) => !v)}
            onCloseDrawer={() => setTermDrawerOpen(false)}
            onPopOutToPane={(info) => {
              setTermDrawerOpen(false);
              onOpenTerminalPane(
                info,
                run?.workspace || draftWorkspace || activeWorkspace || "home",
              );
            }}
            onTerminalReady={(info) => {
              termDrawerIdByThreadRef.current[run?.id || draftWorkspace] = info.id;
            }}
            onTerminalClosed={(termId) => {
              const k = run?.id || draftWorkspace;
              if (termDrawerIdByThreadRef.current[k] === termId) {
                delete termDrawerIdByThreadRef.current[k];
              }
              setTermDrawerOpen(false);
            }}
            onSendToChat={(snippet) => {
              composerRef.current?.appendQuote(snippet);
              setTermDrawerOpen(false);
            }}
          />
          </View>
        </Animated.View>
      )}

      {/* HTML Preview Modal, Fullscreen Code Viewer, Turn Action Sheet, Overflow Sheet & Zoomable Lightbox */}
      <ThreadOverflowSheets
        ref={overflowSheetsRef}
        run={run}
        title={title}
        stepCount={detail?.steps?.length ?? 0}
        menuOpen={menuOpen}
        workspaces={workspaces}
        isUnread={isUnread}
        ttsSupported={tts.supported}
        onCopyTurn={copySnippet}
        onSpeakTurn={handleSpeakTurn}
        onToggleBookmark={handleToggleBookmark}
        onQuoteAssistant={handleQuoteAssistant}
        onEditBranch={handleEditBranchFromSheet}
        onSaveSnippet={handleSaveSnippet}
        onBranchSideFromTurn={handleBranchSideFromTurn}
        onRunCommand={handleRunCodeCommand}
        onOpenFile={onOpenFile}
        onOpenThread={onOpenRunById}
      />
      </ThreadActionsContext.Provider>

      {/* Mobile Thread Info & PR Inspector Sheet */}
      {run && (
        <ThreadInfoModal
          visible={infoOpen}
          host={host}
          dir={run.worktree_path || run.cwd || "."}
          threadTitle={title}
          isSideChat={run.thread_kind === "side"}
          isSubagent={run.thread_kind === "subagent"}
          parentRun={parentRunForCurrent}
          branch={run.worktree_branch || ""}
          turnCount={detail?.total_steps || detail?.steps.length || 0}
          prs={allInfoPrs}
          sideChats={sideChatsForRun}
          subagents={subagentsForRun}
          initialPr={infoInitialPr}
          onClose={() => {
            setInfoOpen(false);
            setInfoInitialPr(null);
          }}
          onSelectRun={(target) => onSelectColumn(target)}
          onNewSideChat={onStartSideChat ? () => onStartSideChat(run) : undefined}
          onOpenDiff={onOpenDiff}
          onOpenTool={onSelectTool}
          onFixCi={(prompt) => {
            composerRef.current?.setReplyAndFocus(prompt, 180);
          }}
        />
      )}
      {/* Full Parity Thread Extras Modals */}
      <SettleSheetModal
        visible={settleModalOpen}
        host={host}
        run={run}
        onClose={() => setSettleModalOpen(false)}
        onSettled={() => {
          onRefresh();
          onBack();
        }}
      />
      <DelegateSubagentModal
        visible={delegateModalOpen}
        host={host}
        parentRun={run}
        providers={providers}
        defaultProvider={selectedProvider || defaultProvider}
        onClose={() => setDelegateModalOpen(false)}
        onDelegated={(cid) => {
          onRefresh();
          if (cid) onOpenRunById?.(cid);
        }}
      />
      <BlackboardMemoryModal
        visible={boardModalOpen}
        host={host}
        runId={run?.id ?? null}
        workspace={run?.workspace || draftWorkspace || "home"}
        dir={run?.worktree_path || run?.cwd || "."}
        onClose={() => setBoardModalOpen(false)}
      />
      <ContextUsageModal
        visible={contextModalOpen}
        host={host}
        run={run}
        onClose={() => setContextModalOpen(false)}
        onCompacted={() => onRefresh()}
      />
      <EditBranchModal
        visible={Boolean(editBranchTarget)}
        host={host}
        run={run}
        step={editBranchTarget?.step ?? null}
        prevStepId={editBranchTarget?.prevStepId ?? ""}
        initialPrompt={editBranchTarget?.userText ?? ""}
        onClose={() => setEditBranchTarget(null)}
        onBranched={(newRunId) => {
          onRefresh();
          if (newRunId) onOpenRunById?.(newRunId);
        }}
      />
      <RenameThreadModal
        visible={renameModalOpen}
        host={host}
        run={run}
        onClose={() => setRenameModalOpen(false)}
        onRenamed={() => onRefresh()}
      />
      <HandoffRemoteModal
        visible={handoffModalOpen}
        host={host}
        run={run}
        onClose={() => setHandoffModalOpen(false)}
      />
      <TurnOutlineModal
        visible={outlineModalOpen}
        steps={detail?.steps ?? []}
        runPrompt={runPromptForRender}
        hasEarlierSteps={hasEarlierStepsForRender}
        workflowName={runWorkflowNameForRender}
        bookmarkedIds={bookmarkedSteps}
        onToggleBookmark={handleToggleBookmark}
        onJumpToStep={jumpToStepById}
        onRewindStep={(st) => {
          if (!run) return;
          Alert.alert(
            "Rewind to Checkpoint?",
            `Rewind repository changes to checkpoint ${st.op_id?.slice(0, 10) || ""}?`,
            [
              { text: "Cancel", style: "cancel" },
              {
                text: "Rewind",
                style: "destructive",
                onPress: () => {
                  void duetApi
                    .rewindRun(host, run.id, st.op_id || "")
                    .then(() => onRefresh())
                    .catch((e) => setActionErr(e instanceof Error ? e.message : "Rewind failed"));
                },
              },
            ],
          );
        }}
        onClose={() => setOutlineModalOpen(false)}
      />
      <SnoozeOptionsModal
        visible={snoozeModalOpen}
        host={host}
        run={run}
        onClose={() => setSnoozeModalOpen(false)}
        onSnoozed={() => onRefresh()}
      />

      {/* Consolidated Thread Context Sheet (expands Race Arena, Parent, Subagents/Side/PRs, Workflow, Worktree & Verify) */}
      <SheetModal visible={contextSheetOpen && Boolean(run)} onClose={() => setContextSheetOpen(false)}>
        <SheetHeader
          title="Thread Context"
          subtitle={run ? `${run.workspace === "home" ? "Home" : `/${run.workspace}`}${headerStatus.label ? ` · ${headerStatus.label}` : ""}` : undefined}
          onClose={() => setContextSheetOpen(false)}
        />
        {run && (
          <ScrollView style={{ marginTop: 10 }} contentContainerStyle={{ gap: 14, paddingBottom: 14 }}>
            {hasParentStrip && parentRunForCurrent && (
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                  PARENT THREAD ({run.thread_kind === "subagent" ? "SUBAGENT" : "SIDE CHAT"})
                </Text>
                <Pressable
                  style={({ pressed }) => [
                    {
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: 11,
                      borderWidth: 1,
                      borderColor: theme.accentBorder,
                      backgroundColor: theme.accentBg,
                    },
                    pressStyle(pressed, 0.97),
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setContextSheetOpen(false);
                    onSelectColumn(parentRunForCurrent);
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: "600", color: theme.text, flex: 1 }} numberOfLines={1}>
                    ← {(parentRunForCurrent.title || "").trim() || parseUserTextAndImages(parentRunForCurrent.prompt).text.slice(0, 48) || "Parent Thread"}
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: theme.accent }}>Open</Text>
                </Pressable>
              </View>
            )}

            {hasRaceStrip && activeRace && (
              <View style={{ gap: 8 }}>
                <View style={styles.raceBarTop}>
                  <Text style={[styles.raceBarTitle, { color: theme.accent }]}>RACE ARENA</Text>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    {onVerifyRace && (
                      <Pressable
                        style={[styles.raceMiniBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                        disabled={activeRace.verifying}
                        onPress={() => onVerifyRace(activeRace.gid)}
                      >
                        <Text style={[styles.raceMiniTxt, { color: theme.textSoft }]}>
                          {activeRace.verifying ? "Verifying…" : "↻ Verify All"}
                        </Text>
                      </Pressable>
                    )}
                    {onAdoptRaceWinner && (
                      <Pressable
                        style={[styles.raceMiniBtn, { borderColor: theme.accent, backgroundColor: theme.accent }]}
                        disabled={Boolean(activeRace.adoptingId)}
                        onPress={() => {
                          setContextSheetOpen(false);
                          onAdoptRaceWinner(activeRace.gid, run.id);
                        }}
                      >
                        <Text style={[styles.raceMiniTxt, { color: theme.accentText, fontWeight: "700" }]}>
                          {activeRace.adoptingId === run.id ? "Adopting…" : "Adopt This"}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {activeRace.runIds.map((rid) => {
                    const entry = activeRace.entries.find((e) => e.run_id === rid);
                    const colRun = wsColumns.find((c) => c.id === rid);
                    const isCur = run.id === rid;
                    const label = entry?.model || entry?.provider || colRun?.title?.slice(0, 18) || rid.slice(0, 6);
                    return (
                      <Pressable
                        key={rid}
                        style={[
                          styles.raceChip,
                          {
                            borderColor: isCur ? theme.accent : theme.border,
                            backgroundColor: isCur ? theme.accentBg : theme.bgElevated,
                          },
                        ]}
                        onPress={() => {
                          setContextSheetOpen(false);
                          if (colRun) onSelectColumn(colRun);
                          else onOpenRunById?.(rid);
                        }}
                      >
                        <Text style={[styles.raceChipTxt, { color: isCur ? theme.text : theme.textSoft }]}>
                          {label}
                        </Text>
                        {entry && (entry.additions > 0 || entry.deletions > 0) ? (
                          <Text style={{ fontFamily: MONO_FONT, fontSize: 10, color: theme.ok }}>
                            +{entry.additions} -{entry.deletions}
                          </Text>
                        ) : null}
                        {entry?.verify_ran ? (
                          <Text style={{ fontSize: 10, fontWeight: "700", color: entry.verify_ok ? theme.ok : theme.err }}>
                            {entry.verify_ok ? "✓" : "✗"}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {hasSubThingsStrip && (
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                    SUBAGENTS, SIDE CHATS &amp; PRS
                  </Text>
                  {onStartSideChat && run.thread_kind !== "side" && run.thread_kind !== "subagent" && (
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setContextSheetOpen(false);
                        onStartSideChat(run);
                      }}
                      style={{
                        paddingHorizontal: 9,
                        paddingVertical: 4,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: theme.accentBorder,
                        backgroundColor: theme.accentBg,
                      }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>+ Side</Text>
                    </Pressable>
                  )}
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {subagentsForRun
                    .slice()
                    .sort((a, b) => {
                      const aLive = isRunLiveStatus(a.run.status) ? 0 : 1;
                      const bLive = isRunLiveStatus(b.run.status) ? 0 : 1;
                      if (aLive !== bLive) return aLive - bLive;
                      return (b.run.updated_at || b.run.created_at || 0) - (a.run.updated_at || a.run.created_at || 0);
                    })
                    .slice(0, 12)
                    .map((sub) => {
                      const live = isRunLiveStatus(sub.run.status);
                      const subCol = runStatusToneColor(computeRunStatusTone(sub.run), theme);
                      return (
                        <Pressable
                          key={`ctx-sub-${sub.run.id}`}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setContextSheetOpen(false);
                            onSelectColumn(sub.run);
                          }}
                          style={({ pressed }) => [
                            {
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 5,
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                              borderRadius: 999,
                              borderWidth: 1,
                              borderColor: live ? theme.accent : theme.borderStrong,
                              backgroundColor: live ? theme.accentBg : theme.bgElevated,
                            },
                            pressStyle(pressed, 0.95),
                          ]}
                        >
                          {live ? (
                            <PulseDot color={subCol} size={6} active />
                          ) : (
                            <StatusDot color={subCol} size={6} />
                          )}
                          <Text style={{ fontSize: 10, fontWeight: "700", fontFamily: MONO_FONT, color: live ? theme.accent : theme.textMuted }}>
                            sub
                          </Text>
                          <Text style={{ fontSize: 12, color: theme.text, fontWeight: live ? "600" : "400", maxWidth: 160 }} numberOfLines={1}>
                            {subagentDisplayName(sub.run)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  {sideChatsForRun.map((sc) => (
                    <Pressable
                      key={`ctx-side-${sc.run.id}`}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setContextSheetOpen(false);
                        onSelectColumn(sc.run);
                      }}
                      style={({ pressed }) => [
                        {
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 5,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: "rgba(192, 132, 252, 0.38)",
                          backgroundColor: "rgba(192, 132, 252, 0.10)",
                        },
                        pressStyle(pressed, 0.95),
                      ]}
                    >
                      <StatusDot color={runStatusToneColor(computeRunStatusTone(sc.run), theme)} size={6} />
                      <Text style={{ fontSize: 10.5, fontWeight: "700", color: "#c084fc" }}>⑂</Text>
                      <Text style={{ fontSize: 12, color: theme.text, maxWidth: 160 }} numberOfLines={1}>
                        {sc.title}
                      </Text>
                    </Pressable>
                  ))}
                  {allInfoPrs.map((item) => (
                    <Pressable
                      key={`ctx-pr-${prCacheKey(item.pr)}`}
                      onPress={() => {
                        setContextSheetOpen(false);
                        openThreadInfoSheet(item.pr);
                      }}
                      style={({ pressed }) => [
                        {
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: theme.borderStrong,
                          backgroundColor: theme.bgElevated,
                        },
                        pressStyle(pressed, 0.95),
                      ]}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: "700", fontFamily: MONO_FONT, color: theme.ok }}>
                        PR #{item.pr.number}
                      </Text>
                    </Pressable>
                  ))}
                  {subagentsForRun.length > 12 && (
                    <Pressable
                      onPress={() => {
                        setContextSheetOpen(false);
                        openThreadInfoSheet(null);
                      }}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.bgElevated,
                      }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.textMuted }}>
                        +{subagentsForRun.length - 12} more in Info
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            )}

            {hasWorkflowStrip && (
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                  WORKFLOW PIPELINE ({completedWorkflowSteps}/{workflowSteps.length})
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {workflowSteps.map((st, idx) => {
                    const stColor =
                      st.status === "completed"
                        ? theme.ok
                        : st.status === "failed"
                          ? theme.err
                          : st.status === "running" || st.status === "waiting_approval"
                            ? theme.warn
                            : theme.textMuted;
                    return (
                      <Pressable
                        key={st.step_id}
                        onPress={() => {
                          setContextSheetOpen(false);
                          jumpToStepById(st.step_id);
                        }}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 5,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: theme.border,
                          backgroundColor: theme.bgElevated,
                        }}
                      >
                        <StatusDot color={stColor} size={6} />
                        <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.textSoft }}>
                          {idx + 1}. {st.title || st.step_id}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {(hasWorktreeChip || hasVerifyBadge) && (
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                  ENVIRONMENT &amp; VERIFY
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {hasWorktreeChip && run.worktree_branch && (
                    <View
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 9,
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.bgElevated,
                      }}
                    >
                      <Text style={{ fontSize: 11.5, fontFamily: MONO_FONT, color: theme.textSoft }}>
                        ⎇ Worktree: {run.worktree_branch}
                      </Text>
                    </View>
                  )}
                  {hasVerifyBadge && (
                    <View
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 9,
                        borderWidth: 1,
                        borderColor: theme.ok,
                        backgroundColor: theme.okBg,
                      }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.ok }}>
                        ✓ Verify Loop ×{loopMax}
                      </Text>
                    </View>
                  )}
                </View>
              </View>
            )}
          </ScrollView>
        )}
      </SheetModal>
    </KeyboardAvoidingView>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { width: 28, height: 30, alignItems: "center", justifyContent: "center", position: "relative" },
  drawerAlertBadge: { position: "absolute", top: 3, right: 1 },
  headerMid: { flex: 1, minWidth: 0, overflow: "hidden" },
  headerTitle: { fontSize: 14, fontWeight: "500" },
  headerMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 1,
    minWidth: 0,
    overflow: "hidden",
  },
  headerWs: { fontSize: 11, fontFamily: MONO_FONT, flexShrink: 1, minWidth: 0 },
  syncPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 0,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "55%",
    overflow: "hidden",
  },
  syncTxt: { fontSize: 10.5, fontWeight: "500", flexShrink: 1 },
  moreBtn: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  moreGlyph: { fontSize: 18, fontWeight: "700", letterSpacing: 1 },
  errBanner: { paddingHorizontal: 14, paddingVertical: 8 },
  errText: { fontSize: 12.5 },
  streamStage: { flex: 1, position: "relative" },
  scroll: { flex: 1 },
  loadEarlierBtn: {
    alignSelf: "center",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 4,
  },
  loadEarlierTxt: { fontSize: 12, fontWeight: "600" },
  jumpBottomWrap: {
    position: "absolute",
    bottom: 12,
    alignSelf: "center",
    zIndex: 12,
  },
  jumpBottomBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  jumpBottomArrow: { fontSize: 13.5, fontWeight: "700", lineHeight: 15 },
  jumpBottomTxt: { fontSize: 12, fontWeight: "600" },
  inputNeededPillWrap: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 10,
    zIndex: 13,
  },
  inputNeededPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  inputNeededPillTxt: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
  },
  inputNeededPillCta: {
    fontSize: 12,
    fontWeight: "700",
  },
  swipePeekWrap: {
    position: "absolute",
    top: "44%",
    zIndex: 14,
  },
  swipePeekLeft: { left: 12 },
  swipePeekRight: { right: 12 },
  swipePeekPill: {
    maxWidth: 190,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  swipePeekTxt: { fontSize: 12, fontWeight: "600" },
  activityDrawer: {
    borderLeftWidth: 2,
    paddingLeft: 10,
    paddingVertical: 3,
    gap: 4,
  },
  activityLine: { fontSize: 12, fontFamily: MONO_FONT, lineHeight: 17 },
  copyChipBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  copyChipTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  toolBtn: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  promptCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
    marginVertical: 6,
  },
  promptTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  subCard: {
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
  },
  subHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  subTitle: { fontSize: 13, fontWeight: "600", flex: 1, flexShrink: 1 },
  subMeta: { fontSize: 11, fontFamily: MONO_FONT, flexShrink: 1, maxWidth: "45%" },
  subBody: { paddingHorizontal: 11, paddingBottom: 10, gap: 8 },
  subOutput: { fontSize: 12.5, lineHeight: 18 },
  subSteerRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  subSteerInput: {
    flex: 1,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    fontSize: 12.5,
  },
  subSteerBtn: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  subSteerBtnTxt: { fontSize: 11.5, fontWeight: "600" },
  subStopBtn: {
    height: 32,
    paddingHorizontal: 9,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  drawerGlyph: { fontSize: 22, lineHeight: 24, fontWeight: "400" },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 },
  hdrIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  hdrIconTxt: {
    fontSize: 15,
    lineHeight: 16,
    fontWeight: "600",
    textAlign: "center",
    includeFontPadding: false,
  },
  blankContent: { padding: 16, gap: 14, flexGrow: 1 },
  blankWsRow: { gap: 6 },
  blankHero: { paddingTop: 12, gap: 6 },
  blankHeroTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  termDragHandleBar: {
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  termDragHandleHit: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  termDragPill: {
    width: 36,
    height: 4,
    borderRadius: 999,
    opacity: 0.65,
  },
  hubCard: {
    borderRadius: 13,
    borderWidth: 1,
    overflow: "hidden",
  },
  hubCardHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 6,
  },
  hubCardTitle: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  hubMoreTxt: { fontSize: 11.5, fontWeight: "600" },
  hubRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  hubRowTitle: { fontSize: 13.5 },
  hubRowMeta: { fontSize: 11.5 },
  hubUnreadDot: { width: 6, height: 6, borderRadius: 3 },
  blankTitle: { fontSize: 22, fontWeight: "700", letterSpacing: -0.3 },
  blankSub: { fontSize: 13.5, lineHeight: 19 },
  quickStarters: { gap: 8, marginTop: 6 },
  starterPill: {
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  starterTxt: { fontSize: 13, fontWeight: "500" },
  blankIssues: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
    marginTop: 6,
  },
  blankIssuesTitle: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  blankIssueRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  blankIssueKey: { fontSize: 11.5, fontFamily: MONO_FONT, fontWeight: "700" },
  blankIssueTxt: { flex: 1, fontSize: 13, fontWeight: "500" },
  stripColBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
  },
  stripColContent: {
    paddingHorizontal: 12,
    gap: 6,
    alignItems: "center",
  },
  stripColPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    maxWidth: 165,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  stripColTxt: { fontSize: 11, fontWeight: "500" },
  stripColAdd: {
    width: 26,
    height: 24,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  stripColPinnedRight: {
    paddingHorizontal: 8,
    borderLeftWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
    alignItems: "center",
  },
  raceBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  raceBarTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  raceBarTitle: { fontSize: 12, fontWeight: "700" },
  raceMiniBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  raceMiniTxt: { fontSize: 11, fontWeight: "600" },
  raceChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  raceChipTxt: { fontSize: 11, fontWeight: "600" },
  toolApproveBar: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderTopWidth: 1,
    gap: 8,
  },
  toolApproveTitle: { fontSize: 13, fontWeight: "700" },
  toolApproveDesc: { fontSize: 11.5, fontFamily: MONO_FONT },
  toolApproveBtns: {
    flexDirection: "row",
    gap: 7,
  },
  toolApproveBtn: {
    flex: 1,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  toolApproveBtnTxt: { fontSize: 12, fontWeight: "700" },
  sideDraftPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
  },
  sideDraftTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
});
