import * as Haptics from "expo-haptics";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  AppState,
  Dimensions,
  Keyboard,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { duetApi, subscribeDuetStream } from "./api";
import { ComputerUseScreen } from "./ComputerUseScreen";
import { ConnectScreen } from "./ConnectScreen";
import { ControlsModal, type ControlsTab } from "./ControlsModal";
import { DiffScreen } from "./DiffScreen";
import { FilesScreen } from "./FilesScreen";
import { GuestShareModal } from "./GuestShareModal";
import { loadPairedHosts, pickReachableUrl, savePairedHosts } from "./hosts";
import { notifyLocalEvent, registerPushForHost } from "./notifications";
import { OverviewScreen } from "./OverviewScreen";
import { TerminalScreen } from "./TerminalScreen";
import { ThemeProvider, useTheme } from "./theme";
import { ThreadScreen } from "./ThreadScreen";
import { pressStyle, PulseDot, SheetModal } from "./ui";
import {
  importSourceLabel,
  type EventRecord,
  type IssueSummary,
  type PairedHost,
  type ProviderStatus,
  type RaceEntryResult,
  type RunDetailResponse,
  type RunRecord,
  type RunSearchHit,
  type StepRecord,
  type WorkflowFileInfo,
} from "./types";

type ToolId = "files" | "diff" | "screen" | "terminal";

const DRAWER_WIDTH = Math.min(320, Math.round(Dimensions.get("window").width * 0.84));
const DECK_ROW_H = 54;
const DECK_ROW_GAP = 6;
const DECK_ROW_PITCH = DECK_ROW_H + DECK_ROW_GAP;

function formatAgo(ms: number): string {
  if (!ms || ms <= 0) return "";
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

function cleanSnippet(raw: string): string {
  return (raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[Attached (?:image|file):[^\]]+\]\([^)]+\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function DuetMobileInner() {
  const { theme } = useTheme();
  const [booting, setBooting] = useState(true);
  const [hosts, setHosts] = useState<PairedHost[]>([]);
  const [activeHostId, setActiveHostId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  // Chat-first state: null openRunId = full-screen blank New Chat ready to type
  const [activeTool, setActiveTool] = useState<ToolId | null>(null);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [overviewMounted, setOverviewMounted] = useState(false);
  const [overviewPeeking, setOverviewPeeking] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [controlsTab, setControlsTab] = useState<ControlsTab>("controls");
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
    const s1 = Keyboard.addListener("keyboardDidShow", () => {
      keyboardOpenRef.current = true;
    });
    const s2 = Keyboard.addListener("keyboardDidHide", () => {
      keyboardOpenRef.current = false;
    });
    return () => {
      s1.remove();
      s2.remove();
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

  const triggerStageSlide = (axis: "x" | "y", fromPx: number) => {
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
  };

  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowFileInfo[]>([]);
  const [defaultProvider, setDefaultProvider] = useState("claude");
  const [raceGroups, setRaceGroups] = useState<Record<string, string[]>>({});
  const [raceScorecards, setRaceScorecards] = useState<Record<string, RaceEntryResult[]>>({});
  const [raceVerifying, setRaceVerifying] = useState(false);
  const [raceAdoptingId, setRaceAdoptingId] = useState("");
  const [wsHud, setWsHud] = useState<string>("");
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
  const [drawerDrag, setDrawerDrag] = useState<{
    run: RunRecord;
    sourceWs: string;
    title: string;
  } | null>(null);
  const [drawerHoverWs, setDrawerHoverWs] = useState<string | null>(null);
  const drawerDragRef = useRef<{ run: RunRecord; sourceWs: string; title: string } | null>(null);
  const drawerHoverWsRef = useRef<string | null>(null);
  const drawerPanClaimedRef = useRef(false);
  const drawerSuppressPressRef = useRef(false);
  const drawerPendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drawerPendingStartRef = useRef<{ x: number; y: number } | null>(null);
  const drawerPanelRef = useRef<React.ComponentRef<typeof View>>(null);
  const drawerPanelRectRef = useRef({ x: 0, y: 0, width: DRAWER_WIDTH });
  const drawerDropChipRefs = useRef<Record<string, React.ComponentRef<typeof View> | null>>({});
  const drawerDropChipRectsRef = useRef<
    Record<string, { x: number; y: number; width: number; height: number }>
  >({});
  const drawerDragPos = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const moveRunToWorkspaceRef = useRef<(run: RunRecord, targetWs: string) => Promise<void>>(
    async () => {},
  );
  const workspacesRef = useRef<string[]>(["home"]);
  const [workspaces, setWorkspaces] = useState<string[]>(["home"]);
  workspacesRef.current = workspaces;
  const [workspaceDirs, setWorkspaceDirs] = useState<Record<string, string>>({});
  const [selectedWsFilter, setSelectedWsFilter] = useState<string | null>(null);
  const [draftWorkspace, setDraftWorkspace] = useState("home");
  const [threadBucket, setThreadBucket] = useState<"active" | "snoozed" | "settled" | "vault">("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [ftsHits, setFtsHits] = useState<Record<string, RunSearchHit>>({});
  const [vaultRuns, setVaultRuns] = useState<RunRecord[]>([]);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [unreadRunIds, setUnreadRunIds] = useState<Record<string, boolean>>({});
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkSelected, setBulkSelected] = useState<Record<string, boolean>>({});
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [triageRun, setTriageRun] = useState<RunRecord | null>(null);
  const [guestShareRun, setGuestShareRun] = useState<{ id: string; title: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [issues, setIssues] = useState<IssueSummary[]>([]);
  const [issuesExpanded, setIssuesExpanded] = useState(false);
  const [expandedChildrenByParent, setExpandedChildrenByParent] = useState<Record<string, boolean>>({});
  const [showAllSubsByParent, setShowAllSubsByParent] = useState<Record<string, boolean>>({});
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

  const clearDrawerPendingHold = useCallback(() => {
    if (drawerPendingTimerRef.current) {
      clearTimeout(drawerPendingTimerRef.current);
      drawerPendingTimerRef.current = null;
    }
    drawerPendingStartRef.current = null;
  }, []);

  const measureDrawerDropTargets = useCallback(() => {
    drawerPanelRef.current?.measureInWindow((x, y, width) => {
      drawerPanelRectRef.current = { x, y, width: width || DRAWER_WIDTH };
    });
    for (const ws of workspacesRef.current) {
      const node = drawerDropChipRefs.current[ws];
      if (!node) continue;
      node.measureInWindow((x, y, width, height) => {
        if (width > 0 && height > 0) {
          drawerDropChipRectsRef.current[ws] = { x, y, width, height };
        }
      });
    }
  }, []);

  const updateDrawerDragPoint = useCallback(
    (pageX: number, pageY: number) => {
      const pr = drawerPanelRectRef.current;
      const pillW = Math.min(220, Math.max(150, pr.width - 28));
      const lx = Math.max(8, Math.min(pr.width - pillW - 8, pageX - pr.x - pillW / 2));
      const ly = Math.max(12, pageY - pr.y - 46);
      drawerDragPos.setValue({ x: lx, y: ly });

      let hit: string | null = null;
      const rects = drawerDropChipRectsRef.current;
      for (const ws of workspacesRef.current) {
        const r = rects[ws];
        if (!r) continue;
        if (pageX >= r.x - 6 && pageX <= r.x + r.width + 6 && pageY >= r.y - 8 && pageY <= r.y + r.height + 8) {
          hit = ws;
          break;
        }
      }
      if (hit !== drawerHoverWsRef.current) {
        drawerHoverWsRef.current = hit;
        setDrawerHoverWs(hit);
        if (hit && drawerDragRef.current && hit !== drawerDragRef.current.sourceWs) {
          void Haptics.selectionAsync();
        }
      }
    },
    [drawerDragPos],
  );

  const endDrawerDrag = useCallback(
    (commit: boolean) => {
      clearDrawerPendingHold();
      const cur = drawerDragRef.current;
      const targetWs = drawerHoverWsRef.current;
      drawerDragRef.current = null;
      drawerHoverWsRef.current = null;
      drawerPanClaimedRef.current = false;
      drawerDropChipRectsRef.current = {};
      setDrawerDrag(null);
      setDrawerHoverWs(null);
      if (cur) {
        drawerSuppressPressRef.current = true;
        setTimeout(() => {
          drawerSuppressPressRef.current = false;
        }, 220);
      }
      if (commit && cur && targetWs && targetWs !== cur.sourceWs) {
        void moveRunToWorkspaceRef.current(cur.run, targetWs);
      }
    },
    [clearDrawerPendingHold],
  );

  useEffect(() => {
    if (!drawerOpen) {
      endDrawerDrag(false);
    }
    return () => {
      clearDrawerPendingHold();
    };
  }, [drawerOpen, endDrawerDrag, clearDrawerPendingHold]);

  const beginDrawerDrag = useCallback(
    (run: RunRecord, title: string, pageX: number, pageY: number) => {
      if (workspacesRef.current.length < 2 || drawerDragRef.current) return;
      clearDrawerPendingHold();
      const sourceWs = run.workspace || "home";
      const next = { run, sourceWs, title };
      drawerDragRef.current = next;
      drawerHoverWsRef.current = null;
      drawerPanClaimedRef.current = false;
      drawerDropChipRectsRef.current = {};
      setDrawerDrag(next);
      setDrawerHoverWs(null);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      measureDrawerDropTargets();
      const pr = drawerPanelRectRef.current;
      const pillW = Math.min(220, Math.max(150, pr.width - 28));
      drawerDragPos.setValue({
        x: Math.max(8, Math.min(pr.width - pillW - 8, pageX - pr.x - pillW / 2)),
        y: Math.max(12, pageY - pr.y - 46),
      });
      setTimeout(() => measureDrawerDropTargets(), 32);
    },
    [clearDrawerPendingHold, measureDrawerDropTargets, drawerDragPos],
  );

  // Swipe left on drawer to dismiss smoothly, OR track a lifted thread row onto workspace drop targets
  const drawerPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponderCapture: () => Boolean(drawerDragRef.current),
      onMoveShouldSetPanResponderCapture: (evt, gs) => {
        if (drawerDragRef.current) return true;
        if (drawerPendingStartRef.current) {
          const dx = evt.nativeEvent.pageX - drawerPendingStartRef.current.x;
          const dy = evt.nativeEvent.pageY - drawerPendingStartRef.current.y;
          if (Math.hypot(dx, dy) > 10 || Math.hypot(gs.dx, gs.dy) > 10) {
            clearDrawerPendingHold();
          }
        }
        return false;
      },
      onMoveShouldSetPanResponder: (_evt, gs) => {
        if (drawerDragRef.current) return true;
        return gs.dx < -12 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.25;
      },
      onPanResponderGrant: (evt) => {
        if (!drawerDragRef.current) return;
        drawerPanClaimedRef.current = true;
        measureDrawerDropTargets();
        updateDrawerDragPoint(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
      },
      onPanResponderMove: (evt, gs) => {
        if (drawerDragRef.current) {
          if (Object.keys(drawerDropChipRectsRef.current).length < workspacesRef.current.length) {
            measureDrawerDropTargets();
          }
          updateDrawerDragPoint(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
          return;
        }
        if (gs.dx < 0) {
          drawerAnim.setValue(Math.max(0, 1 + gs.dx / DRAWER_WIDTH));
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        if (drawerDragRef.current) {
          endDrawerDrag(true);
          return;
        }
        if (gs.dx < -DRAWER_WIDTH * 0.22 || gs.vx < -0.45) {
          closeDrawer();
        } else {
          openDrawer();
        }
      },
      onPanResponderTerminate: () => {
        if (drawerDragRef.current) {
          endDrawerDrag(false);
          return;
        }
        openDrawer();
      },
    }),
  ).current;

  // Swipe right from left edge inside a tool view to return straight to Chat
  const toolBackPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (evt, gs) =>
        evt.nativeEvent.pageX < 34 && gs.dx > 18 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.4,
      onPanResponderRelease: (_evt, gs) => {
        if (gs.dx > 48) {
          void Haptics.selectionAsync();
          setActiveTool(null);
        }
      },
    }),
  ).current;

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

  const clearSingleHoldTimer = () => {
    if (singleHoldTimerRef.current) {
      clearTimeout(singleHoldTimerRef.current);
      singleHoldTimerRef.current = null;
    }
    singleHoldStartRef.current = null;
  };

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
    if (workspacesRef.current.length < 2) return;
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
        if (multiModeRef.current === "pending") {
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
    if (drawerOpenRef.current || overviewOpenRef.current || wsDeckPinnedRef.current || keyboardOpenRef.current) {
      return;
    }
    const touches = evt.nativeEvent.touches;
    if (!touches || touches.length !== 1) {
      clearSingleHoldTimer();
      return;
    }
    if (workspacesRef.current.length < 2 || multiModeRef.current !== "none") return;
    const t = touches[0];
    const winH = Dimensions.get("window").height;
    // Keep top header buttons and bottom composer/input area free for normal controls & cursor dragging
    if (t.pageY < 58 || t.pageY > winH - 116) return;
    clearSingleHoldTimer();
    singlePanCapturedRef.current = false;
    singleHoldStartRef.current = { x: t.pageX, y: t.pageY };
    const anchorY = t.pageY;
    singleHoldTimerRef.current = setTimeout(() => {
      if (singleHoldStartRef.current && multiModeRef.current === "none" && !drawerOpenRef.current && !overviewOpenRef.current) {
        enterWsScrub(anchorY, true);
      }
    }, 270);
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
        if (drawerOpenRef.current || overviewOpenRef.current || wsDeckPinnedRef.current) return false;
        const touches = evt.nativeEvent.touches;
        if (touches && touches.length === 2) {
          beginTwoFinger(touches);
          return true;
        }
        return false;
      },
      onMoveShouldSetPanResponderCapture: (evt) => {
        if (drawerOpenRef.current || overviewOpenRef.current || wsDeckPinnedRef.current) return false;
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
      setHosts(saved.hosts);
      setActiveHostId(saved.activeId);
      setBooting(false);
    })();
  }, []);

  const detailReqSeqRef = useRef<Record<string, number>>({});
  const lastRunEventAtRef = useRef<Record<string, number>>({});
  const lastRunsRefreshAtRef = useRef<number>(0);
  const reconcileInFlightRef = useRef(false);
  const appStateRef = useRef<string>(AppState.currentState || "active");
  const activeHostRef = useRef<PairedHost | null>(null);
  activeHostRef.current = activeHost;

  const loadRunDetail = useCallback(
    async (runId: string) => {
      if (!activeHost) return;
      const nextSeq = (detailReqSeqRef.current[runId] ?? 0) + 1;
      detailReqSeqRef.current[runId] = nextSeq;
      const reqStartedAt = Date.now();
      try {
        const d = await duetApi.runDetail(activeHost, runId);
        // Ignore stale out-of-order response if a newer detail request was launched
        if (detailReqSeqRef.current[runId] !== nextSeq) return;
        const sseAdvancedDuringFetch = (lastRunEventAtRef.current[runId] ?? 0) > reqStartedAt;
        setDetailsMap((prev) => {
          const cur = prev[runId];
          let nextDetail = d;
          if (cur) {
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
          // Keep at most 4 detailed threads in mobile memory (always keeping openRunId + newly loaded)
          const keys = Object.keys(next);
          if (keys.length > 4) {
            for (const k of keys) {
              if (k !== runId && k !== openRunIdRef.current) {
                delete next[k];
                if (Object.keys(next).length <= 4) break;
              }
            }
          }
          return next;
        });
        // Keep runs list in sync with freshly fetched detail so Drawer/Overview/Strip reflect exact status
        setRuns((prev) => {
          const idx = prev.findIndex((r) => r.id === runId);
          if (idx < 0) return [d.run, ...prev];
          const cur = prev[idx];
          if (
            cur.status === d.run.status &&
            cur.updated_at === d.run.updated_at &&
            cur.title === d.run.title &&
            cur.archived === d.run.archived &&
            cur.workspace === d.run.workspace
          ) {
            return prev;
          }
          const next = prev.slice();
          next[idx] = d.run;
          return next;
        });
      } catch {}
    },
    [activeHost],
  );

  const syncDetailsFromRunsList = useCallback(
    (freshRuns: RunRecord[]) => {
      const byId = new Map<string, RunRecord>();
      for (const r of freshRuns) byId.set(r.id, r);
      let openNeedsDetailReload = false;
      const curOpenId = openRunIdRef.current;
      if (curOpenId) {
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

  const reconcileRuns = useCallback(
    async (host: PairedHost, force = false) => {
      if (reconcileInFlightRef.current && !force) return;
      reconcileInFlightRef.current = true;
      try {
        const freshRuns = await duetApi.runs(host, force);
        lastRunsRefreshAtRef.current = Date.now();
        setRuns(freshRuns);
        setConnected(true);
        syncDetailsFromRunsList(freshRuns);
      } catch {
        // Leave connection state to SSE/fetchHostData failover
      } finally {
        reconcileInFlightRef.current = false;
      }
    },
    [syncDetailsFromRunsList],
  );

  const fetchHostData = useCallback(
    async (host: PairedHost) => {
      duetApi.clearRunsCache(host);
      try {
        const [boot, sync, iss, wfList] = await Promise.all([
          duetApi.bootstrap(host),
          duetApi.syncState(host).catch(() => null),
          duetApi.issuesList(host).catch(() => null),
          duetApi.workflows(host).catch(() => null),
        ]);
        const freshRuns = boot.runs ?? [];
        lastRunsRefreshAtRef.current = Date.now();
        setProviders(boot.providers ?? []);
        setWorkflows(wfList ?? boot.workflows ?? []);
        setDefaultProvider(boot.default_provider || "claude");
        setRuns(freshRuns);
        if (iss?.items) setIssues(iss.items);
        setConnected(true);
        syncDetailsFromRunsList(freshRuns);

        if (sync?.workspaces_json) {
          try {
            const wsList = JSON.parse(sync.workspaces_json) as string[];
            const dirs = sync.workspace_dirs_json
              ? (JSON.parse(sync.workspace_dirs_json) as Record<string, string>)
              : {};
            if (Array.isArray(wsList) && wsList.length > 0) {
              setWorkspaces(wsList);
              setWorkspaceDirs(dirs);
            }
          } catch {}
        }
      } catch {
        const fallback = await pickReachableUrl(host.urls);
        if (fallback && fallback.url !== host.activeUrl) {
          setHosts((prev) => {
            const next = prev.map((h) => (h.id === host.id ? { ...h, activeUrl: fallback.url } : h));
            void savePairedHosts(next, host.id);
            return next;
          });
        } else {
          setConnected(false);
        }
      }
    },
    [syncDetailsFromRunsList],
  );

  const [streamEpoch, setStreamEpoch] = useState(0);
  const connectedRef = useRef(false);
  const backgroundedAtRef = useRef(0);
  const seenBootIdRef = useRef(0);

  useEffect(() => {
    connectedRef.current = connected;
  }, [connected]);

  // Immediately refresh runs when opening Expanded View (Overview) or Drawer so statuses are always fresh
  useEffect(() => {
    if (!activeHost || (!overviewOpen && !drawerOpen)) return;
    if (Date.now() - lastRunsRefreshAtRef.current > 1_200) {
      void reconcileRuns(activeHost);
    }
  }, [activeHost, overviewOpen, drawerOpen, reconcileRuns]);

  // Re-sync immediately when returning from phone sleep / background and revive stale XHR SSE sockets
  useEffect(() => {
    if (!activeHost) return;
    const sub = AppState.addEventListener("change", (nextState) => {
      appStateRef.current = nextState;
      if (nextState === "background" || nextState === "inactive") {
        backgroundedAtRef.current = Date.now();
      } else if (nextState === "active") {
        const awayMs = backgroundedAtRef.current > 0 ? Date.now() - backgroundedAtRef.current : 0;
        backgroundedAtRef.current = 0;
        void fetchHostData(activeHost);
        if (openRunIdRef.current) {
          void loadRunDetail(openRunIdRef.current);
        }
        if (!connectedRef.current || awayMs > 3000) {
          setStreamEpoch((v) => v + 1);
        }
      }
    });
    return () => sub.remove();
  }, [activeHost, fetchHostData, loadRunDetail]);

  // Lightweight foreground reconciliation so chats never get stuck if an SSE event or relay burst is missed
  useEffect(() => {
    if (!activeHost) return;
    const timer = setInterval(() => {
      if (appStateRef.current !== "active") return;
      const now = Date.now();
      const curOpenId = openRunIdRef.current;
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
          runStatus === "pending" ||
          runStatus === "waiting_approval" ||
          runStatus === "waiting_input";
        const lastEvAt = lastRunEventAtRef.current[curOpenId] ?? 0;
        const silentMs = now - lastEvAt;
        if (
          !cached ||
          hasStaleStep ||
          (hasPendingOpt && silentMs > 2_000) ||
          (isLive && silentMs > 3_500) ||
          (!connectedRef.current && silentMs > 4_000)
        ) {
          void loadRunDetail(curOpenId);
        }
      }
      const anyRunActive = runsRef.current.some(
        (r) =>
          r.status === "running" ||
          r.status === "queued" ||
          r.status === "pending" ||
          r.status === "waiting_approval" ||
          r.status === "waiting_input" ||
          r.status === "rate_limited",
      );
      const runsIntervalMs =
        !connectedRef.current || anyRunActive || overviewOpenRef.current || drawerOpenRef.current
          ? 4_500
          : 10_000;
      if (now - lastRunsRefreshAtRef.current >= runsIntervalMs) {
        void reconcileRuns(activeHost);
      }
    }, 3_000);
    return () => clearInterval(timer);
  }, [activeHost, loadRunDetail, reconcileRuns]);

  useEffect(() => {
    if (!activeHost) {
      setConnected(false);
      return;
    }
    void fetchHostData(activeHost);
    void registerPushForHost(activeHost);

    let pendingDeltas: EventRecord[] = [];
    let deltaTimer: ReturnType<typeof setTimeout> | null = null;
    let lastSyncFetchAt = 0;

    const applyBatchToDetail = <T extends { run: RunRecord; steps: StepRecord[]; events: EventRecord[] }>(
      cur: T,
      evs: EventRecord[],
    ): T | null => {
      let nextRun = cur.run;
      let nextSteps = cur.steps;
      let nextEvents = cur.events;
      let eventsCopied = false;
      let stepsCopied = false;

      for (const ev of evs) {
        const ts = ev.ts || Date.now();
        const isChunk = ev.kind === "chunk";
        if (!isChunk && !nextEvents.some((e) => e.id === ev.id)) {
          if (!eventsCopied) {
            nextEvents = nextEvents.slice();
            eventsCopied = true;
          }
          nextEvents.push(ev);
          if (nextEvents.length > 450) {
            nextEvents = nextEvents.slice(-350);
          }
        }
        if (isChunk && ev.step_id) {
          if (!stepsCopied) {
            nextSteps = nextSteps.slice();
            stepsCopied = true;
          }
          const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
          if (si >= 0) {
            nextSteps[si] = { ...nextSteps[si], output: nextSteps[si].output + ev.text };
          }
        } else if (ev.kind === "steer" && ev.step_id) {
          if (!stepsCopied) {
            nextSteps = nextSteps.slice();
            stepsCopied = true;
          }
          const optIdx = nextSteps.findIndex((s) => s.step_id.startsWith("opt-") && s.prompt === ev.text);
          if (optIdx >= 0) {
            nextSteps[optIdx] = { ...nextSteps[optIdx], step_id: ev.step_id, started_at: ts, status: "running" };
          } else if (!nextSteps.some((s) => s.step_id === ev.step_id)) {
            nextSteps.push({
              run_id: ev.run_id,
              step_id: ev.step_id,
              title: "Reply",
              kind: "agent",
              provider: nextSteps[0]?.provider || defaultProviderRef.current,
              model: nextSteps[0]?.model || "",
              prompt: ev.text,
              status: "running",
              approval_required: false,
              approved: true,
              output: "",
              error: "",
              started_at: ts,
              finished_at: 0,
              seq: nextSteps.length + 1,
            });
          }
          nextRun = { ...nextRun, status: "running", archived: false, updated_at: ts };
        } else if (ev.kind === "step_started" && ev.step_id) {
          if (!stepsCopied) {
            nextSteps = nextSteps.slice();
            stepsCopied = true;
          }
          const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
          if (si >= 0) {
            nextSteps[si] = { ...nextSteps[si], status: "running", started_at: nextSteps[si].started_at || ts };
          }
          if (nextRun.status !== "running") {
            nextRun = { ...nextRun, status: "running", updated_at: ts };
          }
        } else if (ev.kind === "step_completed" && ev.step_id) {
          if (!stepsCopied) {
            nextSteps = nextSteps.slice();
            stepsCopied = true;
          }
          const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
          if (si >= 0) {
            nextSteps[si] = { ...nextSteps[si], status: "completed", finished_at: ts };
          }
        } else if (ev.kind === "step_failed" && ev.step_id) {
          if (!stepsCopied) {
            nextSteps = nextSteps.slice();
            stepsCopied = true;
          }
          const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
          if (si >= 0) {
            nextSteps[si] = { ...nextSteps[si], status: "failed", error: ev.text || nextSteps[si].error, finished_at: ts };
          }
        } else if (ev.kind === "step_cancelled" && ev.step_id) {
          if (!stepsCopied) {
            nextSteps = nextSteps.slice();
            stepsCopied = true;
          }
          const si = nextSteps.findIndex((s) => s.step_id === ev.step_id);
          if (si >= 0) {
            nextSteps[si] = { ...nextSteps[si], status: "cancelled", finished_at: ts };
          }
        } else if (ev.kind === "run_started" || ev.kind === "rate_limit_resumed") {
          nextRun = { ...nextRun, status: "running", updated_at: ts };
        } else if (ev.kind === "run_completed") {
          nextRun = { ...nextRun, status: "completed", updated_at: ts, finished_at: ts };
        } else if (ev.kind === "run_failed") {
          nextRun = { ...nextRun, status: "failed", updated_at: ts, finished_at: ts };
        } else if (ev.kind === "run_cancelled") {
          nextRun = { ...nextRun, status: "cancelled", updated_at: ts, finished_at: ts };
        } else if (ev.kind === "rate_limited") {
          nextRun = { ...nextRun, status: "rate_limited", updated_at: ts };
        } else if (ev.kind === "approval_needed") {
          nextRun = { ...nextRun, status: "waiting_approval", updated_at: ts };
        } else if (ev.kind === "prompt_needed") {
          nextRun = { ...nextRun, status: "waiting_input", updated_at: ts };
        } else if (ev.kind === "run_settled") {
          nextRun = { ...nextRun, archived: true, settled_at: ts, updated_at: ts };
        } else if (ev.kind === "run_restored") {
          nextRun = { ...nextRun, archived: false, updated_at: ts };
        } else if (ev.kind === "workspace_moved" && ev.text) {
          nextRun = { ...nextRun, workspace: ev.text, updated_at: ts };
        } else if (ev.kind === "run_updated" && ev.text) {
          let nextTitle = nextRun.title;
          let nextPinned = nextRun.pinned;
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
          nextRun = { ...nextRun, title: nextTitle, pinned: nextPinned, updated_at: ts };
        }
      }

      if (nextEvents === cur.events && nextRun === cur.run && nextSteps === cur.steps) {
        return null;
      }
      return { ...cur, run: nextRun, steps: nextSteps, events: nextEvents };
    };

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
      const missingStepRuns = new Set<string>();
      setDetailsMap((prev) => {
        let changed = false;
        const nextMap: Record<string, RunDetailResponse> = { ...prev };
        for (const [rid, evs] of byRun.entries()) {
          const cur = prev[rid];
          if (cur) {
            const patched = applyBatchToDetail(cur, evs);
            if (patched) {
              nextMap[rid] = patched;
              changed = true;
            }
            const stepsNow = patched ? patched.steps : cur.steps;
            for (const ev of evs) {
              if (
                ev.step_id &&
                (ev.kind === "chunk" ||
                  ev.kind === "step_started" ||
                  ev.kind === "step_completed" ||
                  ev.kind === "step_failed") &&
                !stepsNow.some((s) => s.step_id === ev.step_id)
              ) {
                missingStepRuns.add(rid);
                break;
              }
            }
          }
          for (const [pid, parent] of Object.entries(prev)) {
            if (!parent.children?.length) continue;
            const ci = parent.children.findIndex((c) => c.run.id === rid);
            if (ci < 0) continue;
            const patchedChild = applyBatchToDetail(parent.children[ci], evs);
            if (!patchedChild) continue;
            const curParent = nextMap[pid] ?? parent;
            const nextChildren = (curParent.children ?? []).map((c, idx) => (idx === ci ? patchedChild : c));
            nextMap[pid] = { ...curParent, children: nextChildren };
            changed = true;
          }
        }
        return changed ? nextMap : prev;
      });
      if (missingStepRuns.size > 0) {
        for (const rid of missingStepRuns) {
          if (rid === openRunIdRef.current) {
            const now = Date.now();
            if (now - lastSyncFetchAt > 400) {
              lastSyncFetchAt = now;
              void loadRunDetail(rid);
            }
          }
        }
      }
    };

    const unsubscribe = subscribeDuetStream(activeHost, {
      onStatus: (ok) => setConnected(ok),
      onReady: (info, isReconnect) => {
        const bootChanged =
          typeof info.boot_id === "number" &&
          info.boot_id > 0 &&
          seenBootIdRef.current > 0 &&
          info.boot_id !== seenBootIdRef.current;
        if (typeof info.boot_id === "number" && info.boot_id > 0) {
          seenBootIdRef.current = info.boot_id;
        }
        if (isReconnect || bootChanged) {
          duetApi.clearRunsCache(activeHost);
          void fetchHostData(activeHost);
          if (openRunIdRef.current) {
            void loadRunDetail(openRunIdRef.current);
          }
        }
      },
      onDisconnect: () => {
        // Automatically probe LAN <-> Tailscale failover when network changes
        const now = Date.now();
        if (now - lastFailoverRef.current < 12_000 || activeHost.urls.length < 2) return;
        lastFailoverRef.current = now;
        void pickReachableUrl(activeHost.urls).then((best) => {
          if (best && best.url !== activeHost.activeUrl) {
            setHosts((prev) => {
              const next = prev.map((h) =>
                h.id === activeHost.id ? { ...h, activeUrl: best.url } : h,
              );
              void savePairedHosts(next, activeHost.id);
              return next;
            });
          }
        });
      },
      onEvent: (ev) => {
        if (ev.run_id) {
          lastRunEventAtRef.current[ev.run_id] = Date.now();
        }
        if (ev.kind === "sync_state") {
          try {
            const p = JSON.parse(ev.text) as {
              workspaces_json?: string;
              workspace_dirs_json?: string;
            };
            if (p.workspaces_json) setWorkspaces(JSON.parse(p.workspaces_json));
            if (p.workspace_dirs_json) setWorkspaceDirs(JSON.parse(p.workspace_dirs_json));
          } catch {}
          return;
        }
        if (ev.kind === "run_deleted" && ev.run_id) {
          const delId = ev.run_id;
          setRuns((prev) => prev.filter((r) => r.id !== delId));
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
          const known = Boolean(ev.run_id && runsRef.current.some((r) => r.id === ev.run_id));
          if (!known || ev.kind === "runs_imported") {
            void duetApi
              .runs(activeHost)
              .then((all) => setRuns(all))
              .catch(() => {});
          }
          if (ev.run_id && openRunIdRef.current === ev.run_id) {
            const now = Date.now();
            if (now - lastSyncFetchAt > 900) {
              lastSyncFetchAt = now;
              void loadRunDetail(ev.run_id);
            }
          }
          return;
        }

        const isDelta =
          ev.kind === "chunk" ||
          ev.kind === "thought" ||
          ev.kind === "command" ||
          ev.kind === "tool" ||
          ev.kind === "info" ||
          ev.kind === "log";

        if (isDelta) {
          if (!ev.run_id) return;
          // Ignore deltas for runs not currently held in detailsMap (avoids wasted work)
          const tracked =
            Boolean(detailsMapRef.current[ev.run_id]) ||
            (openRunIdRef.current &&
              Boolean(
                detailsMapRef.current[openRunIdRef.current]?.children?.some(
                  (c) => c.run.id === ev.run_id,
                ),
              ));
          if (!tracked) return;
          pendingDeltas.push(ev);
          if (!deltaTimer) {
            deltaTimer = setTimeout(flushPendingDeltas, 120);
          }
          return;
        }

        // Flush any buffered chunks before applying lifecycle state transitions
        flushPendingDeltas();

        const ts = ev.ts || Date.now();
        let createdRunInstant: RunRecord | null = null;
        if (ev.kind === "run_created" && ev.text && ev.text.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(ev.text) as RunRecord;
            if (parsed && parsed.id) {
              createdRunInstant = parsed;
              setRuns((prev) => (prev.some((r) => r.id === parsed.id) ? prev : [parsed, ...prev]));
              setDetailsMap((prev) => {
                if (prev[parsed.id]) return prev;
                const initStep: StepRecord = {
                  run_id: parsed.id,
                  step_id: "respond",
                  title: "Respond",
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
              } else if (ev.kind === "run_settled") {
                upd = { ...cur, archived: true, settled_at: ts, updated_at: ts };
              } else if (ev.kind === "run_restored") {
                upd = { ...cur, archived: false, updated_at: ts };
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
          void duetApi
            .runs(activeHost)
            .then((all) => setRuns(all))
            .catch(() => {});
        }
        if (ev.run_id && openRunIdRef.current === ev.run_id) {
          void loadRunDetail(ev.run_id);
        } else if (
          createdRunInstant?.parent_run_id &&
          openRunIdRef.current === createdRunInstant.parent_run_id
        ) {
          void loadRunDetail(createdRunInstant.parent_run_id);
        } else if (
          (ev.kind === "prompt_answered" || ev.kind === "prompt_dismissed" || ev.kind === "subagent") &&
          ev.run_id &&
          openRunIdRef.current === ev.run_id
        ) {
          void loadRunDetail(ev.run_id);
        }
        if (
          ev.kind === "run_completed" ||
          ev.kind === "approval_needed" ||
          ev.kind === "rate_limited"
        ) {
          void notifyLocalEvent(ev.kind, ev.text);
        }
      },
    });

    return () => {
      if (deltaTimer) clearTimeout(deltaTimer);
      unsubscribe();
    };
  }, [activeHost, fetchHostData, loadRunDetail, streamEpoch]);

  const handleSelectHost = (host: PairedHost) => {
    setActiveHostId(host.id);
    setOpenRunId(null);
    setActiveTool(null);
    setDetailsMap({});
    void savePairedHosts(hosts, host.id);
  };

  const handleHostAdded = (host: PairedHost) => {
    setHosts((prev) => {
      const filtered = prev.filter((h) => h.id !== host.id);
      const next = [host, ...filtered];
      void savePairedHosts(next, host.id);
      return next;
    });
    setActiveHostId(host.id);
  };

  const handleRemoveHost = (hostId: string) => {
    setHosts((prev) => {
      const next = prev.filter((h) => h.id !== hostId);
      const nextActive = activeHostId === hostId ? next[0]?.id ?? null : activeHostId;
      setActiveHostId(nextActive);
      void savePairedHosts(next, nextActive);
      return next;
    });
  };

  const handleHostUrlUpdated = (hostId: string, url: string) => {
    setHosts((prev) => {
      const next = prev.map((h) => (h.id === hostId ? { ...h, activeUrl: url } : h));
      void savePairedHosts(next, activeHostId);
      return next;
    });
  };

  const handleOptimisticSteer = useCallback(
    (runId: string, prompt: string, provider?: string): string => {
      const ts = Date.now();
      const tempId = `opt-${ts}-${Math.random().toString(36).slice(2, 6)}`;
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
    setDetailsMap((prev) => {
      const cur = prev[runId];
      if (!cur) return prev;
      return {
        ...prev,
        [runId]: {
          ...cur,
          steps: cur.steps.filter((s) => s.step_id !== tempId),
        },
      };
    });
  }, []);

  const showBriefHud = useCallback((msg: string, ms = 1600) => {
    setWsHud(msg);
    if (wsHudTimerRef.current) clearTimeout(wsHudTimerRef.current);
    wsHudTimerRef.current = setTimeout(() => setWsHud(""), ms);
  }, []);

  const openThread = async (run: RunRecord) => {
    void Haptics.selectionAsync();
    closeDrawer();
    setActiveTool(null);
    setOpenRunId(run.id);
    setUnreadRunIds((prev) => {
      if (!prev[run.id]) return prev;
      const next = { ...prev };
      delete next[run.id];
      return next;
    });
    // Always fetch fresh detail so switching back to a cached thread never shows stale turns/status
    if (!detailsMap[run.id]) {
      await loadRunDetail(run.id);
    } else {
      void loadRunDetail(run.id);
    }
  };

  const handleToggleUnread = useCallback((runId: string) => {
    void Haptics.selectionAsync();
    setUnreadRunIds((prev) => {
      const next = { ...prev };
      if (next[runId]) delete next[runId];
      else next[runId] = true;
      return next;
    });
  }, []);

  const loadVaultArchived = useCallback(async () => {
    if (!activeHost) return;
    setVaultLoading(true);
    try {
      const res = await duetApi.vaultArchivedList(activeHost, searchQuery.trim());
      setVaultRuns(res.runs ?? []);
    } catch {
      setVaultRuns([]);
    } finally {
      setVaultLoading(false);
    }
  }, [activeHost, searchQuery]);

  useEffect(() => {
    if (drawerOpen && threadBucket === "vault") {
      void loadVaultArchived();
    }
  }, [drawerOpen, threadBucket, loadVaultArchived]);

  // Debounced FTS5 full-text search across thread messages & tool outputs
  useEffect(() => {
    if (!activeHost || !drawerOpen) return;
    const q = searchQuery.trim();
    if (q.length < 2) {
      setFtsHits({});
      return;
    }
    const timer = setTimeout(() => {
      void duetApi
        .searchRuns(activeHost, q)
        .then((hits) => {
          const map: Record<string, RunSearchHit> = {};
          for (const h of hits ?? []) {
            if (h?.run?.id) map[h.run.id] = h;
          }
          setFtsHits(map);
        })
        .catch(() => {});
    }, 240);
    return () => clearTimeout(timer);
  }, [activeHost, drawerOpen, searchQuery]);

  const handleSnoozeRun = useCallback(
    async (runId: string, durationMins: number) => {
      if (!activeHost) return;
      try {
        await duetApi.snoozeRun(activeHost, runId, { duration_mins: durationMins });
        const until = Date.now() + durationMins * 60_000;
        setRuns((prev) => prev.map((r) => (r.id === runId ? { ...r, snoozed_until: until } : r)));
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
        setRuns((prev) => prev.map((r) => (r.id === runId ? { ...r, snoozed_until: 0 } : r)));
        void Haptics.selectionAsync();
        showBriefHud("Thread woken up");
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Wake failed", 2000);
      }
    },
    [activeHost, showBriefHud],
  );

  const handleVaultArchiveRun = useCallback(
    async (runId: string) => {
      if (!activeHost) return;
      try {
        await duetApi.vaultArchiveRun(activeHost, runId);
        setRuns((prev) =>
          prev.map((r) =>
            r.id === runId ? { ...r, archived: true, vault_archived_at: Date.now() } : r,
          ),
        );
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showBriefHud("Moved to Archive Vault");
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Vault archive failed", 2000);
      }
    },
    [activeHost, showBriefHud],
  );

  const handleVaultUnarchiveRun = useCallback(
    async (runId: string) => {
      if (!activeHost) return;
      try {
        await duetApi.vaultUnarchiveRun(activeHost, runId);
        setVaultRuns((prev) => prev.filter((r) => r.id !== runId));
        void fetchHostData(activeHost);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showBriefHud("Restored from Vault");
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Restore failed", 2000);
      }
    },
    [activeHost, fetchHostData, showBriefHud],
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

  const handleBulkAction = useCallback(
    async (action: "settle" | "reopen" | "snooze" | "wake" | "vault_archive" | "delete") => {
      if (!activeHost) return;
      const ids = Object.keys(bulkSelected).filter((k) => bulkSelected[k]);
      if (ids.length === 0) return;
      if (action === "delete" && !confirmBulkDelete) {
        setConfirmBulkDelete(true);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        return;
      }
      setConfirmBulkDelete(false);
      try {
        await duetApi.bulkTriageRuns(activeHost, {
          run_ids: ids,
          action,
          duration_mins: action === "snooze" ? 60 : undefined,
        });
        setBulkSelected({});
        setBulkMode(false);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showBriefHud(`${action.replace("_", " ")} (${ids.length})`);
        void fetchHostData(activeHost);
      } catch (e) {
        showBriefHud(e instanceof Error ? e.message : "Bulk action failed", 2200);
      }
    },
    [activeHost, bulkSelected, confirmBulkDelete, fetchHostData, showBriefHud],
  );

  const moveRunToWorkspace = useCallback(
    async (run: RunRecord, targetWs: string) => {
      if (!activeHost) return;
      const fromWs = run.workspace || "home";
      if (!targetWs || targetWs === fromWs) return;
      const nextCwd = targetWs === "home" ? "." : workspaceDirs[targetWs] || "";
      const cwdChanged = Boolean(nextCwd && nextCwd !== run.cwd);
      const now = Date.now();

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
        void fetchHostData(activeHost);
        if (openRunIdRef.current === run.id) {
          void loadRunDetail(run.id);
        }
      }
    },
    [activeHost, workspaceDirs, showBriefHud, loadRunDetail, fetchHostData],
  );
  moveRunToWorkspaceRef.current = moveRunToWorkspace;

  const startBlankChat = (ws?: string, parentRun: RunRecord | null = null) => {
    void Haptics.selectionAsync();
    if (parentRun) {
      setDraftWorkspace(parentRun.workspace || ws || "home");
      setDraftParentRun(parentRun);
    } else {
      setDraftParentRun(null);
      if (ws) setDraftWorkspace(ws);
      else if (selectedWsFilter) setDraftWorkspace(selectedWsFilter);
    }
    setOpenRunId(null);
    setActiveTool(null);
    closeDrawer();
  };

  const openFileFromThread = (rawPath: string, line = 0) => {
    const curRun = openRunId ? detailsMap[openRunId]?.run : null;
    const fallbackDir =
      curRun?.cwd || (selectedWsFilter ? workspaceDirs[selectedWsFilter] : undefined) || ".";
    let targetDir = fallbackDir;
    let relPath = rawPath;

    if (rawPath.startsWith("/")) {
      const candidates = [fallbackDir, ...Object.values(workspaceDirs)]
        .filter((d) => d && d.startsWith("/"))
        .map((d) => d.replace(/\/+$/, ""))
        .sort((a, b) => b.length - a.length);
      const hit = candidates.find((root) => rawPath.startsWith(`${root}/`));
      if (hit) {
        targetDir = hit;
        relPath = rawPath.slice(hit.length + 1);
      } else {
        const idx = rawPath.lastIndexOf("/");
        if (idx > 0) {
          targetDir = rawPath.slice(0, idx);
          relPath = rawPath.slice(idx + 1);
        }
      }
    }

    setFileJump({ dir: targetDir, path: relPath, line });
    setActiveTool("files");
  };

  const startNewThread = async (payload: {
    workspace: string;
    workflow?: string;
    prompt: string;
    provider: string;
    mode: "default" | "plan" | "auto" | "conductor";
    verifyLoopMax: number;
    parentRunId?: string;
    threadKind?: string;
  }) => {
    if (!activeHost) return;
    const ws = payload.workspace || "home";
    const cwd = ws === "home" ? "." : workspaceDirs[ws] || ".";
    const created = await duetApi.createRun(activeHost, {
      workspace: ws,
      workflow: payload.workflow || "quick",
      prompt: payload.prompt,
      provider: payload.provider || defaultProvider,
      cwd,
      parent_run_id: payload.parentRunId ?? draftParentRun?.id ?? "",
      thread_kind: payload.threadKind ?? (draftParentRun ? "side" : "main"),
      mode: payload.mode,
      verify_loop_max: payload.verifyLoopMax,
    });
    setDraftParentRun(null);
    setDetailsMap((prev) => ({ ...prev, [created.run.id]: created }));
    setRuns((prev) => [created.run, ...prev.filter((r) => r.id !== created.run.id)]);
    setOpenRunId(created.run.id);
    setActiveTool(null);
    setOverviewOpen(false);
    closeDrawer();
  };

  const startRace = async (payload: {
    workspace: string;
    prompt: string;
    providers: string[];
    useWorktree: boolean;
    autoVerify: boolean;
    mode: "default" | "plan" | "auto" | "conductor";
  }) => {
    if (!activeHost || payload.providers.length < 2) return;
    const ws = payload.workspace || "home";
    const cwd = ws === "home" ? "." : workspaceDirs[ws] || ".";
    const created = await Promise.all(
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
    setDetailsMap((prev) => {
      const next = { ...prev };
      for (const r of created) next[r.run.id] = r;
      return next;
    });
    setRuns((prev) => {
      const newIds = new Set(created.map((r) => r.run.id));
      return [...created.map((r) => r.run), ...prev.filter((r) => !newIds.has(r.id))];
    });
    const gid = `race-${Date.now()}`;
    setRaceGroups((prev) => ({ ...prev, [gid]: created.map((r) => r.run.id) }));
    if (created[0]) setOpenRunId(created[0].run.id);
    setActiveTool(null);
    setOverviewOpen(false);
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
    const baseDir = ws === "home" ? "." : workspaceDirs[ws] || ".";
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
        const loserSet = new Set(losers);
        setRuns((prev) => prev.map((r) => (loserSet.has(r.id) ? { ...r, archived: true } : r)));
        setRaceGroups((prev) => {
          const next = { ...prev };
          delete next[gid];
          return next;
        });
        void fetchHostData(activeHost);
      }
    } finally {
      setRaceAdoptingId("");
    }
  };

  const childrenByParent = useMemo(() => {
    const sides = new Map<string, RunRecord[]>();
    const subs = new Map<string, RunRecord[]>();
    for (const r of runs) {
      if (r.archived || !r.parent_run_id) continue;
      if (r.thread_kind === "subagent") {
        const arr = subs.get(r.parent_run_id) ?? [];
        arr.push(r);
        subs.set(r.parent_run_id, arr);
      } else if (r.thread_kind === "side") {
        const arr = sides.get(r.parent_run_id) ?? [];
        arr.push(r);
        sides.set(r.parent_run_id, arr);
      }
    }
    return { sides, subs };
  }, [runs]);

  const filteredRuns = useMemo(() => {
    if (threadBucket === "vault") return vaultRuns;
    const now = Date.now();
    const q = searchQuery.trim().toLowerCase();
    const isSnoozed = (r: RunRecord) => Boolean(r.snoozed_until && r.snoozed_until > now);
    const inBucket = (r: RunRecord) => {
      if (r.thread_kind === "subagent") return false;
      if (r.vault_archived_at && r.vault_archived_at > 0) return false;
      if (threadBucket === "snoozed") return !r.archived && isSnoozed(r);
      if (threadBucket === "active") return !r.archived && !isSnoozed(r);
      if (threadBucket === "settled") return Boolean(r.archived);
      return true;
    };
    const visibleIds = new Set(
      runs
        .filter((r) => {
          if (!inBucket(r)) return false;
          if (selectedWsFilter && (r.workspace || "main") !== selectedWsFilter) return false;
          return true;
        })
        .map((r) => r.id),
    );
    return runs.filter((r) => {
      if (!inBucket(r)) return false;
      if (selectedWsFilter && (r.workspace || "main") !== selectedWsFilter) return false;
      // Nest non-archived side chats under their parent when not searching
      if (!q && r.thread_kind === "side" && r.parent_run_id && visibleIds.has(r.parent_run_id)) {
        return false;
      }
      if (!q) return true;
      return (
        Boolean(ftsHits[r.id]) ||
        (r.title || "").toLowerCase().includes(q) ||
        (r.prompt || "").toLowerCase().includes(q) ||
        (r.workspace || "").toLowerCase().includes(q)
      );
    });
  }, [runs, vaultRuns, threadBucket, selectedWsFilter, searchQuery, ftsHits]);

  const activeCounts = useMemo(() => {
    const now = Date.now();
    let working = 0;
    let snoozed = 0;
    let settled = 0;
    for (const r of runs) {
      if (r.thread_kind === "subagent") continue;
      if (r.vault_archived_at && r.vault_archived_at > 0) continue;
      if (r.archived) settled += 1;
      else if (r.snoozed_until && r.snoozed_until > now) snoozed += 1;
      else working += 1;
    }
    return { working, snoozed, settled };
  }, [runs]);

  // Cross-workspace background attention badge for ≡ drawer button (must be above early returns)
  const drawerBadge = useMemo(() => {
    let approval = 0;
    let failed = 0;
    let unread = 0;
    for (const r of runs) {
      if (r.archived || r.thread_kind === "subagent") continue;
      if (r.id === openRunId && !activeTool) continue;
      if (r.status === "waiting_approval") approval += 1;
      else if (r.status === "failed") failed += 1;
      if (unreadRunIds[r.id]) unread += 1;
    }
    if (approval > 0) return { count: approval, tone: "err" as const };
    if (failed > 0) return { count: failed, tone: "warn" as const };
    if (unread > 0) return { count: unread, tone: "accent" as const };
    return { count: 0, tone: "warn" as const };
  }, [runs, openRunId, activeTool, unreadRunIds]);

  if (booting) {
    return (
      <SafeAreaView
        style={[styles.safe, { backgroundColor: theme.bg, justifyContent: "center", alignItems: "center" }]}
      >
        <ActivityIndicator color={theme.accent} />
      </SafeAreaView>
    );
  }

  if (!activeHost) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
        <StatusBar style={theme.mode === "light" ? "dark" : "light"} />
        <ConnectScreen
          hosts={hosts}
          activeHostId={activeHostId}
          connected={connected}
          onSelectHost={handleSelectHost}
          onHostAdded={handleHostAdded}
          onRemoveHost={handleRemoveHost}
          onHostUrlUpdated={handleHostUrlUpdated}
        />
      </SafeAreaView>
    );
  }

  const activeDetail = openRunId ? detailsMap[openRunId] ?? null : null;
  const activeStripWs = activeDetail?.run.workspace || draftWorkspace || "home";
  activeStripWsRef.current = activeStripWs;
  const wsColumns = runs.filter(
    (r) => !r.archived && r.thread_kind !== "subagent" && (r.workspace || "home") === activeStripWs,
  );

  const glideColumn = (delta: -1 | 1, interactive = false) => {
    if (wsColumns.length < 2) {
      snapStageBackX();
      return;
    }
    const idx = openRunId ? wsColumns.findIndex((r) => r.id === openRunId) : -1;
    const nextIdx =
      idx < 0
        ? delta > 0
          ? 0
          : wsColumns.length - 1
        : (idx + delta + wsColumns.length) % wsColumns.length;
    const target = wsColumns[nextIdx];
    if (!target) {
      snapStageBackX();
      return;
    }
    const winW = Dimensions.get("window").width;
    if (interactive) {
      Animated.timing(stageSlideX, {
        toValue: delta > 0 ? -Math.min(140, winW * 0.36) : Math.min(140, winW * 0.36),
        duration: 85,
        useNativeDriver: true,
      }).start(() => {
        void openThread(target);
        triggerStageSlide("x", delta > 0 ? Math.min(120, winW * 0.3) : -Math.min(120, winW * 0.3));
      });
    } else {
      triggerStageSlide("x", delta > 0 ? 48 : -48);
      void openThread(target);
    }
  };

  const selectWorkspaceDirect = (nextWs: string, dirHint: -1 | 1 = 1) => {
    const nextIdx = workspaces.indexOf(nextWs);
    if (nextIdx < 0) return;
    triggerStageSlide("y", dirHint > 0 ? 28 : -28);
    setDraftWorkspace(nextWs);
    setSelectedWsFilter(null);
    const nextRuns = runs.filter(
      (r) => !r.archived && r.thread_kind !== "subagent" && (r.workspace || "home") === nextWs,
    );
    if (nextRuns[0]) {
      void openThread(nextRuns[0]);
    } else {
      setOpenRunId(null);
      setActiveTool(null);
    }
    const arrow = dirHint > 0 ? "↓" : "↑";
    setWsHud(`${arrow} ${nextWs === "home" ? "Home" : `/${nextWs}`} (${nextIdx + 1}/${workspaces.length})`);
    if (wsHudTimerRef.current) clearTimeout(wsHudTimerRef.current);
    wsHudTimerRef.current = setTimeout(() => setWsHud(""), 1050);
  };
  selectWorkspaceDirectRef.current = selectWorkspaceDirect;

  const glideWorkspace = (delta: -1 | 1) => {
    if (workspaces.length < 2) return;
    const curIdx = Math.max(0, workspaces.indexOf(activeStripWs));
    const nextIdx = (curIdx + delta + workspaces.length) % workspaces.length;
    const nextWs = workspaces[nextIdx];
    if (!nextWs) return;
    selectWorkspaceDirect(nextWs, delta);
  };

  let activeRace: {
    gid: string;
    runIds: string[];
    entries: RaceEntryResult[];
    verifying: boolean;
    adoptingId: string;
  } | null = null;
  if (openRunId) {
    for (const [gid, ids] of Object.entries(raceGroups)) {
      if (ids.includes(openRunId)) {
        activeRace = {
          gid,
          runIds: ids,
          entries: raceScorecards[gid] ?? [],
          verifying: raceVerifying,
          adoptingId: raceAdoptingId,
        };
        break;
      }
    }
  }

  const activeWsForTools =
    activeDetail?.run.workspace && activeDetail.run.workspace !== "home"
      ? activeDetail.run.workspace
      : selectedWsFilter && selectedWsFilter !== "home"
        ? selectedWsFilter
        : workspaces.find((w) => w !== "home");

  const toolItems: Array<{ id: ToolId; title: string; short: string; sub: string; badge: string }> = [
    { id: "files", title: "Files", short: "Files", sub: "Browse & read repo code", badge: "CODE" },
    { id: "diff", title: "Diff & Radar", short: "Diff", sub: "Git changes, AI Audit, Merge Queue", badge: "GIT" },
    { id: "terminal", title: "Live Shell", short: "Shell", sub: "Interactive PTY terminal", badge: "PTY" },
    { id: "screen", title: "Desktop Screen", short: "Screen", sub: "View & drive desktop windows", badge: "LIVE" },
  ];

  const drawerTranslateX = drawerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-DRAWER_WIDTH - 12, 0],
  });
  const backdropOpacity = drawerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.56],
  });

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: theme.bg }]}
      edges={activeTool ? ["top", "bottom"] : ["top"]}
    >
      <StatusBar style={theme.mode === "light" ? "dark" : "light"} />

      {/* Slim Offline / Reconnecting Banner (1-tap reconnect when network drops) */}
      {!connected && activeHost && (
        <Pressable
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
            pressStyle(pressed, 0.99),
          ]}
          onPress={() => {
            if (reconnecting) return;
            void Haptics.selectionAsync();
            setReconnecting(true);
            setStreamEpoch((v) => v + 1);
            void fetchHostData(activeHost).finally(() => setReconnecting(false));
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <PulseDot color={theme.warn} size={7} active />
            <Text style={{ fontSize: 12, fontWeight: "600", color: theme.text }} numberOfLines={1}>
              {reconnecting ? `Reconnecting to ${activeHost.name}…` : `Offline · ${activeHost.name}`}
            </Text>
          </View>
          <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.warn }}>
            {reconnecting ? "…" : "Retry ↻"}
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
              borderRadius: 16,
              overflow: "hidden",
              transform: [{ translateY: stageSlideY }, { scale: stageHoldScale }],
            },
          ]}
          {...toolBackPan.panHandlers}
        >
          <View style={[styles.toolHeader, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}>
            <Pressable
              style={[styles.backChatPill, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setActiveTool(null);
              }}
            >
              <Text style={[styles.backChatTxt, { color: theme.text }]}>‹ Chat</Text>
            </Pressable>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.toolSwitchRow}
            >
              {toolItems.map((t) => {
                const on = activeTool === t.id;
                return (
                  <Pressable
                    key={t.id}
                    style={[
                      styles.toolSwitchPill,
                      { borderColor: on ? theme.accent : theme.border },
                      on && { backgroundColor: theme.accentBg },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setActiveTool(t.id);
                    }}
                  >
                    <Text style={[styles.toolSwitchTxt, { color: on ? theme.accent : theme.textMuted }]}>
                      {t.title}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <View style={{ flex: 1 }}>
            {activeTool === "files" && (
              <FilesScreen
                host={activeHost}
                workspaces={workspaces}
                workspaceDirs={workspaceDirs}
                initialDir={fileJump?.dir}
                initialPath={fileJump?.path}
                initialLine={fileJump?.line}
              />
            )}
            {activeTool === "diff" && (
              <DiffScreen
                host={activeHost}
                workspaces={workspaces}
                workspaceDirs={workspaceDirs}
                initialWorkspace={activeWsForTools}
                onFixInThread={(ws, prompt) => {
                  void startNewThread({
                    workspace: ws,
                    prompt,
                    provider: defaultProvider,
                    mode: "default",
                    verifyLoopMax: 2,
                  });
                }}
              />
            )}
            {activeTool === "screen" && (
              <ComputerUseScreen
                host={activeHost}
                onDrivePrompt={(prompt) => {
                  void startNewThread({
                    workspace: activeWsForTools || "home",
                    prompt,
                    provider: defaultProvider,
                    mode: "default",
                    verifyLoopMax: 0,
                  });
                }}
              />
            )}
            {activeTool === "terminal" && (
              <TerminalScreen
                host={activeHost}
                workspaces={workspaces}
                workspaceDirs={workspaceDirs}
                initialWorkspace={activeWsForTools || draftWorkspace || "home"}
              />
            )}
          </View>
        </Animated.View>
      ) : (
        <Animated.View
          style={[
            styles.safe,
            {
              backgroundColor: theme.bg,
              borderRadius: 16,
              overflow: "hidden",
              transform: [{ translateX: stageSlideX }, { translateY: stageSlideY }, { scale: stageHoldScale }],
            },
          ]}
        >
        <ThreadScreen
          host={activeHost}
          connected={connected}
          detail={activeDetail}
          allRuns={runs}
          detailsMap={detailsMap}
          draftParentRun={draftParentRun}
          providers={providers}
          workflows={workflows}
          defaultProvider={defaultProvider}
          workspaces={workspaces}
          activeWorkspace={activeStripWs}
          wsColumns={wsColumns}
          draftWorkspace={draftWorkspace}
          issues={issues}
          activeRace={activeRace}
          onChangeDraftWorkspace={setDraftWorkspace}
          onSelectColumn={(r) => void openThread(r)}
          onGlideColumn={glideColumn}
          onGlideWorkspace={glideWorkspace}
          onDragStageX={updateStageDragX}
          onSnapStageBackX={snapStageBackX}
          onDragDrawerStart={startDrawerDrag}
          onDragDrawerProgress={updateDrawerDrag}
          onDragDrawerEnd={finishDrawerDrag}
          drawerWidth={DRAWER_WIDTH}
          scrollLocked={wsDeckOpen}
          hydratingThread={Boolean(openRunId && !activeDetail)}
          drawerBadgeCount={drawerBadge.count}
          drawerBadgeTone={drawerBadge.tone}
          onStartNewThread={startNewThread}
          onStartSideChat={(parentRun) => startBlankChat(parentRun.workspace, parentRun)}
          onClearDraftParent={() => setDraftParentRun(null)}
          onStartRace={startRace}
          onVerifyRace={(gid) => void handleVerifyRace(gid)}
          onAdoptRaceWinner={(gid, wid) => void handleAdoptRaceWinner(gid, wid)}
          onOpenDrawer={openDrawer}
          onOpenOverview={() => openOverviewAnimated(0)}
          onNewChat={() => startBlankChat()}
          onOpenTools={() => setToolsOpen(true)}
          onOpenDiff={() => setActiveTool("diff")}
          onOpenUsage={() => openControlsOn("usage")}
          onSnoozeRun={handleSnoozeRun}
          onWakeRun={handleWakeRun}
          onVaultArchiveRun={handleVaultArchiveRun}
          onRegenerateTitle={handleRegenerateTitle}
          onToggleUnread={handleToggleUnread}
          isUnread={Boolean(openRunId && unreadRunIds[openRunId])}
          onOpenGuestShare={(runId, title) => setGuestShareRun({ id: runId, title })}
          onBack={() => startBlankChat()}
          onOptimisticSteer={handleOptimisticSteer}
          onRollbackOptimisticSteer={handleRollbackOptimisticSteer}
          onRefresh={async () => {
            if (!activeHost) return;
            if (!connectedRef.current) {
              setStreamEpoch((v) => v + 1);
            }
            const tasks: Promise<unknown>[] = [reconcileRuns(activeHost, true)];
            if (openRunId) {
              tasks.push(loadRunDetail(openRunId));
            }
            await Promise.all(tasks);
          }}
          onHydrateRun={(id) => {
            if (!detailsMap[id]) void loadRunDetail(id);
          }}
          onMoveRunToWorkspace={moveRunToWorkspace}
          onOpenFile={openFileFromThread}
        />
        </Animated.View>
      )}
      </Animated.View>
      </View>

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
              isVisible={overviewOpen || overviewPeeking}
              workspaces={workspaces}
              runs={runs}
              activeRunId={openRunId}
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                if (!connectedRef.current) setStreamEpoch((v) => v + 1);
                const tasks: Promise<unknown>[] = [fetchHostData(activeHost)];
                if (openRunIdRef.current) tasks.push(loadRunDetail(openRunIdRef.current));
                void Promise.all(tasks).finally(() => setRefreshing(false));
              }}
              onSelectRun={(run) => {
                void openThread(run);
                closeOverviewAnimated(0);
              }}
              onNewInWorkspace={(ws) => {
                startBlankChat(ws);
                closeOverviewAnimated(0);
              }}
              onOpenToolForWorkspace={(ws, tool) => {
                setSelectedWsFilter(ws);
                setActiveTool(tool);
                closeOverviewAnimated(0);
              }}
              onMoveRunToWorkspace={moveRunToWorkspace}
              onClose={() => closeOverviewAnimated(0)}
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
            {wsDeckPinned && <Pressable style={StyleSheet.absoluteFill} onPress={closeWsDeck} />}
          </Animated.View>
          <Animated.View
            style={{
              width: Math.min(308, Dimensions.get("window").width - 42),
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
                  const wsRuns = runs.filter(
                    (r) => !r.archived && r.thread_kind !== "subagent" && (r.workspace || "home") === ws,
                  );
                  const runningInWs = wsRuns.some((r) => r.status === "running");
                  const approvalInWs = wsRuns.some((r) => r.status === "waiting_approval");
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
                          approvalInWs
                            ? theme.err
                            : isHover
                              ? theme.accent
                              : runningInWs
                                ? theme.warn
                                : isCur
                                  ? theme.accent
                                  : theme.textDim
                        }
                        size={9}
                        active={approvalInWs || runningInWs}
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
                            fontFamily: "monospace",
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

      {/* Animated Floating Workspace Switch & Status HUD Toast */}
      {Boolean(wsHudLabelRef.current) && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.wsHudWrap,
            {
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
                borderColor: theme.accent,
                flexDirection: "row",
                alignItems: "center",
                gap: 7,
              },
            ]}
          >
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.accent }} />
            <Text style={[styles.wsHudTxt, { color: theme.text }]}>
              {wsHud || wsHudLabelRef.current}
            </Text>
          </View>
        </Animated.View>
      )}

      {/* Slide-Out Navigation Drawer (Swipe Right from Left Edge or Tap ≡) */}
      {drawerOpen && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: "#000", opacity: backdropOpacity },
            ]}
          >
            <Pressable style={StyleSheet.absoluteFill} onPress={closeDrawer} />
          </Animated.View>

          <Animated.View
            style={[
              styles.drawerPanel,
              {
                width: DRAWER_WIDTH,
                backgroundColor: theme.bg,
                borderRightColor: theme.borderStrong,
                transform: [{ translateX: drawerTranslateX }],
              },
            ]}
            {...drawerPan.panHandlers}
          >
            <View
              ref={drawerPanelRef}
              style={styles.safe}
              onLayout={() => {
                drawerPanelRef.current?.measureInWindow((x, y, width) => {
                  drawerPanelRectRef.current = { x, y, width: width || DRAWER_WIDTH };
                });
              }}
            >
            <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
              {/* Drawer Header: Machine Switcher + New Chat */}
              <View style={[styles.drawerHead, { borderBottomColor: theme.border }]}>
                <Pressable
                  style={[styles.hostPill, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    closeDrawer();
                    setConnectOpen(true);
                  }}
                >
                  <View style={[styles.hostDot, { backgroundColor: connected ? theme.ok : theme.warn }]} />
                  <Text style={[styles.hostName, { color: theme.text }]} numberOfLines={1}>
                    {activeHost.name}
                  </Text>
                  <Text style={[styles.hostCaret, { color: theme.textMuted }]}>▾</Text>
                </Pressable>
                <Pressable
                  style={[styles.newBtn, { backgroundColor: theme.bgElevated, borderColor: theme.border, borderWidth: 1 }]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    closeDrawer();
                    openControlsOn("usage");
                  }}
                >
                  <Text style={[styles.newBtnTxt, { color: theme.text }]}>Usage</Text>
                </Pressable>
                <Pressable
                  style={[styles.newBtn, { backgroundColor: theme.accent }]}
                  onPress={() => startBlankChat()}
                >
                  <Text style={[styles.newBtnTxt, { color: theme.accentText }]}>+ Chat</Text>
                </Pressable>
              </View>

              {/* FTS5 Search + Select Mode */}
              <View style={styles.filterBlock}>
                <TextInput
                  style={[
                    styles.searchInput,
                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                  ]}
                  placeholder="Search threads & messages…"
                  placeholderTextColor={theme.textDim}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
                {threadBucket !== "vault" && (
                  <Pressable
                    style={[
                      styles.bucketBtn,
                      {
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: bulkMode ? theme.accent : theme.border,
                        backgroundColor: bulkMode ? theme.accentBg : theme.bgCard,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setBulkMode((v) => !v);
                      setBulkSelected({});
                      setConfirmBulkDelete(false);
                    }}
                  >
                    <Text style={[styles.bucketTxt, { color: bulkMode ? theme.accent : theme.textMuted }]}>
                      {bulkMode ? "Done" : "Select"}
                    </Text>
                  </Pressable>
                )}
              </View>

              {/* Bucket Tabs: Active / Snoozed / Settled / Vault */}
              <View style={{ paddingHorizontal: 12, paddingBottom: 6 }}>
                <View style={[styles.bucketSeg, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  {(
                    [
                      { id: "active", label: `Active ${activeCounts.working}` },
                      { id: "snoozed", label: `Snooze${activeCounts.snoozed ? ` ${activeCounts.snoozed}` : ""}` },
                      { id: "settled", label: `✓ ${activeCounts.settled}` },
                      { id: "vault", label: "Vault" },
                    ] as const
                  ).map((b) => {
                    const on = threadBucket === b.id;
                    return (
                      <Pressable
                        key={b.id}
                        style={[
                          styles.bucketBtn,
                          { flex: 1, alignItems: "center" },
                          on && { backgroundColor: theme.bgElevated },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setThreadBucket(b.id);
                          setBulkSelected({});
                        }}
                      >
                        <Text
                          style={[styles.bucketTxt, { color: on ? theme.text : theme.textMuted }]}
                          numberOfLines={1}
                        >
                          {b.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Workspace Chips (expands into full wrap drop-target grid while dragging a session) */}
              {drawerDrag ? (
                <View style={[styles.drawerDropZone, { borderColor: theme.borderStrong, backgroundColor: theme.bgCard }]}>
                  <Text style={[styles.drawerDropTitle, { color: theme.accent }]}>
                    {drawerHoverWs && drawerHoverWs !== drawerDrag.sourceWs
                      ? `Release to move to ${drawerHoverWs === "home" ? "Home" : `/${drawerHoverWs}`}`
                      : "Drop onto a workspace"}
                  </Text>
                  <View style={styles.drawerDropGrid}>
                    {workspaces.map((ws) => {
                      const isSource = ws === drawerDrag.sourceWs;
                      const isHover = drawerHoverWs === ws && !isSource;
                      return (
                        <View
                          key={`drop-${ws}`}
                          ref={(el) => {
                            drawerDropChipRefs.current[ws] = el;
                          }}
                          onLayout={() => {
                            drawerDropChipRefs.current[ws]?.measureInWindow((x, y, width, height) => {
                              if (width > 0 && height > 0) {
                                drawerDropChipRectsRef.current[ws] = { x, y, width, height };
                              }
                            });
                          }}
                          style={[
                            styles.drawerDropChip,
                            {
                              borderColor: isHover ? theme.accent : theme.borderStrong,
                              backgroundColor: isHover
                                ? theme.accent
                                : isSource
                                  ? theme.bg
                                  : theme.bgElevated,
                              opacity: isSource ? 0.45 : 1,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.drawerDropChipTxt,
                              { color: isHover ? theme.accentText : theme.text },
                            ]}
                          >
                            {ws === "home" ? "Home" : `/${ws}`}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ flexGrow: 0 }}
                  contentContainerStyle={styles.wsStrip}
                >
                  <Pressable
                    style={[
                      styles.wsChip,
                      { borderColor: !selectedWsFilter ? theme.borderStrong : theme.border },
                      !selectedWsFilter && { backgroundColor: theme.bgElevated },
                    ]}
                    onPress={() => setSelectedWsFilter(null)}
                  >
                    <Text style={[styles.wsChipTxt, { color: !selectedWsFilter ? theme.text : theme.textMuted }]}>
                      All
                    </Text>
                  </Pressable>
                  {workspaces.map((ws) => {
                    const active = selectedWsFilter === ws;
                    return (
                      <Pressable
                        key={ws}
                        style={[
                          styles.wsChip,
                          { borderColor: active ? theme.borderStrong : theme.border },
                          active && { backgroundColor: theme.bgElevated },
                        ]}
                        onPress={() => setSelectedWsFilter(active ? null : ws)}
                      >
                        <Text style={[styles.wsChipTxt, { color: active ? theme.text : theme.textMuted }]}>
                          {ws === "home" ? "Home" : `/${ws}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {/* Open Issues + Thread List */}
              <ScrollView
                scrollEnabled={!drawerDrag}
                contentContainerStyle={styles.listContent}
                refreshControl={
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={() => {
                      setRefreshing(true);
                      void fetchHostData(activeHost).finally(() => setRefreshing(false));
                    }}
                    tintColor={theme.accent}
                  />
                }
              >
                {issues.length > 0 && (
                  <View style={[styles.issuesBox, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                    <Pressable
                      style={styles.issuesHead}
                      onPress={() => setIssuesExpanded((v) => !v)}
                    >
                      <Text style={[styles.issuesTitle, { color: theme.text }]}>
                        Open Issues ({issues.length})
                      </Text>
                      <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>
                        {issuesExpanded ? "Hide ▾" : "Show ›"}
                      </Text>
                    </Pressable>
                    {issuesExpanded &&
                      issues.slice(0, 6).map((iss) => {
                        const src = (iss.source || "github").toLowerCase();
                        const badge =
                          src === "linear"
                            ? "LIN"
                            : src === "gitlab"
                              ? "GL"
                              : src === "jira"
                                ? "JIRA"
                                : "GH";
                        const refKey = iss.key || `#${iss.number}`;
                        return (
                          <View
                            key={`${src}-${refKey}-${iss.title}`}
                            style={[styles.issueRow, { borderTopColor: theme.border }]}
                          >
                            <View style={[styles.issueBadge, { backgroundColor: theme.accentBg }]}>
                              <Text style={[styles.issueBadgeTxt, { color: theme.accent }]}>
                                {badge}
                              </Text>
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={[styles.issueTitle, { color: theme.text }]} numberOfLines={1}>
                                {refKey} {iss.title}
                              </Text>
                            </View>
                            <Pressable
                              style={[styles.issueActBtn, { backgroundColor: theme.accent }]}
                              onPress={() =>
                                void startNewThread({
                                  workspace: iss.workspace || "home",
                                  prompt: `Resolve issue ${refKey} ("${iss.title}")${iss.url ? `\nURL: ${iss.url}` : ""}\nInspect the repo, implement the fix, and verify tests pass.`,
                                  provider: defaultProvider,
                                  mode: "conductor",
                                  verifyLoopMax: 3,
                                })
                              }
                            >
                              <Text style={[styles.issueActTxt, { color: theme.accentText }]}>Run</Text>
                            </Pressable>
                          </View>
                        );
                      })}
                  </View>
                )}

                {filteredRuns.map((run) => {
                  const title =
                    (run.title || "").trim() || cleanSnippet(run.prompt) || "Untitled thread";
                  const src = importSourceLabel(run.external_ref, run.workflow_name);
                  const selected = openRunId === run.id && !activeTool;
                  const isUnread = Boolean(unreadRunIds[run.id]);
                  const isBulkChecked = Boolean(bulkSelected[run.id]);
                  const hitSnippet = searchQuery.trim().length >= 2 ? ftsHits[run.id]?.snippet || "" : "";
                  const isRunLive = run.status === "running" || run.status === "waiting_approval";
                  const dotColor =
                    run.status === "waiting_approval"
                      ? theme.err
                      : run.status === "running"
                        ? theme.warn
                        : run.status === "failed"
                          ? theme.err
                          : isUnread
                            ? theme.accent
                            : theme.ok;
                  const isLifted = drawerDrag?.run.id === run.id;
                  const childSides = childrenByParent.sides.get(run.id) ?? [];
                  const childSubs = childrenByParent.subs.get(run.id) ?? [];
                  const liveChildSubs = childSubs.filter((c) => c.status === "running" || c.status === "pending").length;
                  const hasChildren = childSides.length > 0 || childSubs.length > 0;
                  const isChildSelected =
                    childSides.some((c) => c.id === openRunId) ||
                    childSubs.some((c) => c.id === openRunId);
                  const childrenExpanded =
                    expandedChildrenByParent[run.id] ?? (liveChildSubs > 0 || isChildSelected);
                  const showAllSubs = Boolean(showAllSubsByParent[run.id]);
                  const visibleChildSubs = showAllSubs ? childSubs : childSubs.slice(0, 6);
                  return (
                    <View key={run.id}>
                    <Pressable
                      style={({ pressed }) => [
                        styles.threadRow,
                        { borderBottomColor: theme.border },
                        selected && { backgroundColor: theme.bgElevated, borderRadius: 10, paddingHorizontal: 8 },
                        isBulkChecked && { backgroundColor: theme.accentBg, borderRadius: 10, paddingHorizontal: 8 },
                        isLifted && { opacity: 0.3 },
                        !isLifted && pressStyle(pressed, 0.985),
                      ]}
                      onPressIn={(evt) => {
                        if (bulkMode || threadBucket === "vault" || workspaces.length < 2 || drawerDragRef.current) return;
                        const { pageX, pageY } = evt.nativeEvent;
                        clearDrawerPendingHold();
                        drawerPendingStartRef.current = { x: pageX, y: pageY };
                        drawerPendingTimerRef.current = setTimeout(() => {
                          beginDrawerDrag(run, title, pageX, pageY);
                        }, 240);
                      }}
                      onPressOut={() => {
                        clearDrawerPendingHold();
                        if (drawerDragRef.current && !drawerPanClaimedRef.current) {
                          endDrawerDrag(false);
                        }
                      }}
                      onPress={() => {
                        if (drawerSuppressPressRef.current || drawerDragRef.current) return;
                        if (bulkMode) {
                          void Haptics.selectionAsync();
                          setBulkSelected((prev) => ({ ...prev, [run.id]: !prev[run.id] }));
                          return;
                        }
                        if (threadBucket === "vault") return;
                        void openThread(run);
                      }}
                    >
                      {bulkMode ? (
                        <View
                          style={{
                            width: 18,
                            height: 18,
                            borderRadius: 5,
                            borderWidth: 1.5,
                            borderColor: isBulkChecked ? theme.accent : theme.borderStrong,
                            backgroundColor: isBulkChecked ? theme.accent : "transparent",
                            alignItems: "center",
                            justifyContent: "center",
                            marginTop: 2,
                          }}
                        >
                          {isBulkChecked ? (
                            <Text style={{ color: theme.accentText, fontSize: 11, fontWeight: "800" }}>✓</Text>
                          ) : null}
                        </View>
                      ) : (
                        <PulseDot
                          color={dotColor}
                          size={8}
                          active={isRunLive}
                          style={{ marginTop: 5 }}
                        />
                      )}
                      <View style={styles.threadBody}>
                        <View style={styles.threadTop}>
                          <Text
                            style={[
                              styles.threadTitle,
                              { color: theme.text, fontWeight: isUnread ? "700" : "500" },
                            ]}
                            numberOfLines={1}
                          >
                            {title}
                          </Text>
                          <Text style={[styles.threadAgo, { color: theme.textDim }]}>
                            {formatAgo(run.updated_at || run.created_at)}
                          </Text>
                        </View>
                        {hitSnippet ? (
                          <Text style={{ fontSize: 11, color: theme.accent }} numberOfLines={1}>
                            {cleanSnippet(hitSnippet)}
                          </Text>
                        ) : null}
                        <View style={styles.threadMeta}>
                          <Text style={[styles.threadWs, { color: theme.textMuted }]}>
                            {run.workspace === "home" ? "Home" : `/${run.workspace}`}
                          </Text>
                          {isUnread ? (
                            <Text style={{ fontSize: 10, fontWeight: "700", color: theme.accent }}>Unread</Text>
                          ) : null}
                          {run.snoozed_until && run.snoozed_until > Date.now() ? (
                            <Text style={{ fontSize: 10, fontWeight: "600", color: theme.warn }}>Snoozed</Text>
                          ) : null}
                          {src ? (
                            <View
                              style={[
                                styles.srcTag,
                                { borderColor: theme.border, backgroundColor: theme.bgCard },
                              ]}
                            >
                              <Text style={[styles.srcTagTxt, { color: theme.textSoft }]}>{src}</Text>
                            </View>
                          ) : null}
                          {run.status === "running" && (
                            <Text style={[styles.runningTxt, { color: theme.warn }]}>Working…</Text>
                          )}
                          {hasChildren && (
                            <Pressable
                              hitSlop={6}
                              style={[
                                styles.childPill,
                                {
                                  borderColor: liveChildSubs > 0 ? theme.accent : theme.border,
                                  backgroundColor: theme.bgCard,
                                },
                              ]}
                              onPress={(e) => {
                                e.stopPropagation?.();
                                void Haptics.selectionAsync();
                                setExpandedChildrenByParent((prev) => ({
                                  ...prev,
                                  [run.id]: !childrenExpanded,
                                }));
                              }}
                            >
                              <Text
                                style={[
                                  styles.childPillTxt,
                                  { color: liveChildSubs > 0 ? theme.accent : theme.textMuted },
                                ]}
                              >
                                {[
                                  childSides.length > 0 ? `${childSides.length} side` : "",
                                  childSubs.length > 0
                                    ? liveChildSubs > 0
                                      ? `${liveChildSubs}/${childSubs.length} sub`
                                      : `${childSubs.length} sub`
                                    : "",
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}{" "}
                                {childrenExpanded ? "▾" : "▸"}
                              </Text>
                            </Pressable>
                          )}
                        </View>
                      </View>
                      {threadBucket === "vault" ? (
                        <Pressable
                          style={[styles.childPill, { borderColor: theme.accent, backgroundColor: theme.accentBg, alignSelf: "center", paddingVertical: 4, paddingHorizontal: 8 }]}
                          onPress={() => void handleVaultUnarchiveRun(run.id)}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>Restore</Text>
                        </Pressable>
                      ) : !bulkMode ? (
                        <Pressable
                          hitSlop={8}
                          style={styles.drawerDragGrip}
                          onPress={(e) => {
                            e.stopPropagation?.();
                            void Haptics.selectionAsync();
                            setTriageRun(run);
                          }}
                        >
                          <Text style={[styles.drawerDragGripTxt, { color: theme.textMuted }]}>⋯</Text>
                        </Pressable>
                      ) : null}
                    </Pressable>
                    {hasChildren && childrenExpanded && (
                      <View style={[styles.childTree, { borderLeftColor: theme.border }]}>
                        {childSides.map((sc) => {
                          const scTitle = (sc.title || "").trim() || cleanSnippet(sc.prompt) || "Side chat";
                          const scSel = openRunId === sc.id && !activeTool;
                          const scDot =
                            sc.status === "running" || sc.status === "waiting_approval"
                              ? theme.warn
                              : sc.status === "failed"
                                ? theme.err
                                : theme.ok;
                          return (
                            <Pressable
                              key={sc.id}
                              style={[
                                styles.childRow,
                                scSel && { backgroundColor: theme.bgElevated },
                              ]}
                              onPress={() => void openThread(sc)}
                            >
                              <View style={[styles.childDot, { backgroundColor: scDot }]} />
                              <Text style={[styles.childKind, { color: theme.textDim }]}>Side</Text>
                              <Text style={[styles.childTitle, { color: theme.textSoft }]} numberOfLines={1}>
                                {scTitle}
                              </Text>
                            </Pressable>
                          );
                        })}
                        {visibleChildSubs.map((sub) => {
                          const subLabel =
                            (sub.role || "").trim() ||
                            (sub.title || "").trim() ||
                            cleanSnippet(sub.prompt) ||
                            "Subagent";
                          const subSel = openRunId === sub.id && !activeTool;
                          const subDot =
                            sub.status === "running" || sub.status === "pending"
                              ? theme.warn
                              : sub.status === "failed"
                                ? theme.err
                                : theme.ok;
                          return (
                            <Pressable
                              key={sub.id}
                              style={[
                                styles.childRow,
                                subSel && { backgroundColor: theme.bgElevated },
                              ]}
                              onPress={() => void openThread(sub)}
                            >
                              <View style={[styles.childDot, { backgroundColor: subDot }]} />
                              <Text style={[styles.childKind, { color: theme.textDim }]}>Sub</Text>
                              <Text style={[styles.childTitle, { color: theme.textSoft }]} numberOfLines={1}>
                                {subLabel}
                              </Text>
                            </Pressable>
                          );
                        })}
                        {childSubs.length > 6 && (
                          <Pressable
                            style={styles.childMoreBtn}
                            onPress={() =>
                              setShowAllSubsByParent((prev) => ({ ...prev, [run.id]: !showAllSubs }))
                            }
                          >
                            <Text style={[styles.childMoreTxt, { color: theme.textMuted }]}>
                              {showAllSubs ? "Show fewer" : `Show all ${childSubs.length} subagents`}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    )}
                    </View>
                  );
                })}
                {filteredRuns.length === 0 && (
                  <View style={styles.emptyState}>
                    {vaultLoading && threadBucket === "vault" ? (
                      <ActivityIndicator color={theme.accent} />
                    ) : (
                      <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                        No {threadBucket} threads here.
                      </Text>
                    )}
                  </View>
                )}
              </ScrollView>

              {/* Bulk Triage Bar (when Select Mode is active) */}
              {bulkMode && Object.values(bulkSelected).some(Boolean) ? (
                <View style={[styles.drawerFoot, { borderTopColor: theme.border, flexWrap: "wrap", gap: 6 }]}>
                  <Pressable
                    style={[styles.drawerToolBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                    onPress={() => void handleBulkAction(threadBucket === "settled" ? "reopen" : "settle")}
                  >
                    <Text style={[styles.drawerToolTxt, { color: theme.text }]}>
                      {threadBucket === "settled" ? "Reopen" : "Settle"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.drawerToolBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                    onPress={() => void handleBulkAction(threadBucket === "snoozed" ? "wake" : "snooze")}
                  >
                    <Text style={[styles.drawerToolTxt, { color: theme.warn }]}>
                      {threadBucket === "snoozed" ? "Wake" : "Snooze 1h"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.drawerToolBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                    onPress={() => void handleBulkAction("vault_archive")}
                  >
                    <Text style={[styles.drawerToolTxt, { color: theme.textSoft }]}>Vault</Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.drawerToolBtn,
                      {
                        borderColor: theme.err,
                        backgroundColor: confirmBulkDelete ? theme.err : "transparent",
                      },
                    ]}
                    onPress={() => void handleBulkAction("delete")}
                  >
                    <Text style={[styles.drawerToolTxt, { color: confirmBulkDelete ? "#fff" : theme.err }]}>
                      {confirmBulkDelete ? "Confirm Del" : "Delete"}
                    </Text>
                  </Pressable>
                </View>
              ) : (
              /* Drawer Footer: Quick Workspace Tools */
              <View style={[styles.drawerFoot, { borderTopColor: theme.border }]}>
                {toolItems.map((t) => (
                  <Pressable
                    key={t.id}
                    style={[styles.drawerToolBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      closeDrawer();
                      setActiveTool(t.id);
                    }}
                  >
                    <Text style={[styles.drawerToolTxt, { color: theme.textSoft }]}>
                      {t.short}
                    </Text>
                  </Pressable>
                ))}
              </View>
              )}
            </SafeAreaView>
            {drawerDrag && (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.drawerGhost,
                  {
                    backgroundColor: theme.bgElevated,
                    borderColor:
                      drawerHoverWs && drawerHoverWs !== drawerDrag.sourceWs
                        ? theme.accent
                        : theme.borderStrong,
                    transform: [
                      { translateX: drawerDragPos.x },
                      { translateY: drawerDragPos.y },
                    ],
                  },
                ]}
              >
                <Text style={[styles.drawerGhostTitle, { color: theme.text }]} numberOfLines={1}>
                  {drawerDrag.title}
                </Text>
                <Text
                  style={[
                    styles.drawerGhostSub,
                    {
                      color:
                        drawerHoverWs && drawerHoverWs !== drawerDrag.sourceWs
                          ? theme.accent
                          : theme.textMuted,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {drawerHoverWs && drawerHoverWs !== drawerDrag.sourceWs
                    ? `→ ${drawerHoverWs === "home" ? "Home" : `/${drawerHoverWs}`}`
                    : "Drag onto a workspace above"}
                </Text>
              </Animated.View>
            )}
            </View>
          </Animated.View>
        </View>
      )}

      {/* Expandable Workspace Tools Sheet (Tap ⊞, Swipe-down to dismiss) */}
      <SheetModal
        visible={toolsOpen}
        onClose={() => setToolsOpen(false)}
        sheetStyle={{ gap: 12 }}
      >
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 11, paddingBottom: 6 }}>
            <View style={styles.toolsSheetHead}>
              <Text style={[styles.toolsSheetTitle, { color: theme.text }]}>Workspace Tools</Text>
              <Text style={[styles.toolsSheetSub, { color: theme.textMuted }]}>
                {activeHost.name} · {activeWsForTools ? `/${activeWsForTools}` : "Home"}
              </Text>
            </View>
            <View style={styles.toolsGrid}>
              {toolItems.map((t) => (
                <Pressable
                  key={t.id}
                  style={({ pressed }) => [
                    styles.toolTile,
                    { backgroundColor: theme.bgElevated, borderColor: theme.border },
                    pressStyle(pressed, 0.96),
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setToolsOpen(false);
                    setActiveTool(t.id);
                  }}
                >
                  <View style={[styles.toolBadge, { backgroundColor: theme.accentBg }]}>
                    <Text style={[styles.toolBadgeTxt, { color: theme.accent }]}>{t.badge}</Text>
                  </View>
                  <Text style={[styles.toolTileTitle, { color: theme.text }]}>{t.title}</Text>
                  <Text style={[styles.toolTileSub, { color: theme.textMuted }]} numberOfLines={2}>
                    {t.sub}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.machinesRow,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.98),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsOpen(false);
                openOverviewAnimated(0);
              }}
            >
              <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                Workspace Overview (All Workspaces &amp; Columns)
              </Text>
              <Text style={{ color: theme.textMuted }}>›</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.machinesRow,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.98),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsOpen(false);
                openControlsOn("usage");
              }}
            >
              <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                Usage &amp; 5h / 7d Rate-Limit Quotas
              </Text>
              <Text style={{ color: theme.textMuted }}>›</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.machinesRow,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.98),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsOpen(false);
                openControlsOn("diagnostics");
              }}
            >
              <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                Diagnostics, Processes &amp; Storage
              </Text>
              <Text style={{ color: theme.textMuted }}>›</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.machinesRow,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.98),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsOpen(false);
                openControlsOn("vault");
              }}
            >
              <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                Secrets Vault (0600 &amp; 1Password)
              </Text>
              <Text style={{ color: theme.textMuted }}>›</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.machinesRow,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.98),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsOpen(false);
                openControlsOn("controls");
              }}
            >
              <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                Permissions, Schedules &amp; Broadcast
              </Text>
              <Text style={{ color: theme.textMuted }}>›</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.machinesRow,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.98),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsOpen(false);
                setConnectOpen(true);
              }}
            >
              <PulseDot color={connected ? theme.ok : theme.warn} size={8} active={!connected} />
              <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                Machines, QR Pairing &amp; Themes
              </Text>
              <Text style={{ color: theme.textMuted }}>›</Text>
            </Pressable>
        </ScrollView>
      </SheetModal>

      {/* Permissions, Schedules & Quick Broadcast Modal */}
      <Modal
        visible={controlsOpen}
        animationType="slide"
        presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
        onRequestClose={() => setControlsOpen(false)}
      >
        <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
          <ControlsModal
            host={activeHost}
            workspace={activeWsForTools || "home"}
            activeRuns={runs}
            initialTab={controlsTab}
            onClose={() => setControlsOpen(false)}
            onBroadcastDone={(count) => {
              setWsHud(`Broadcast sent to ${count} thread${count === 1 ? "" : "s"}`);
              if (wsHudTimerRef.current) clearTimeout(wsHudTimerRef.current);
              wsHudTimerRef.current = setTimeout(() => setWsHud(""), 2200);
              void fetchHostData(activeHost);
            }}
            onRunTriggered={(runId) => {
              setOpenRunId(runId);
              setActiveTool(null);
              void fetchHostData(activeHost);
              void loadRunDetail(runId);
            }}
          />
        </SafeAreaView>
      </Modal>

      {/* Quick Thread Triage Action Sheet (Swipe-down to dismiss) */}
      <SheetModal
        visible={Boolean(triageRun)}
        onClose={() => setTriageRun(null)}
      >
        {triageRun && (
          <View style={{ gap: 11, paddingBottom: 4 }}>
              <Text style={[styles.toolsSheetTitle, { color: theme.text }]} numberOfLines={1}>
                {(triageRun.title || "").trim() || cleanSnippet(triageRun.prompt) || "Thread actions"}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
                {triageRun.snoozed_until && triageRun.snoozed_until > Date.now() ? (
                  <Pressable
                    style={({ pressed }) => [
                      styles.wsChip,
                      { borderColor: theme.accent, backgroundColor: theme.accentBg },
                      pressStyle(pressed, 0.95),
                    ]}
                    onPress={() => {
                      const id = triageRun.id;
                      setTriageRun(null);
                      void handleWakeRun(id);
                    }}
                  >
                    <Text style={[styles.wsChipTxt, { color: theme.accent }]}>Wake Now</Text>
                  </Pressable>
                ) : (
                  <>
                    {[
                      { label: "Snooze 30m", mins: 30 },
                      { label: "Snooze 2h", mins: 120 },
                      { label: "Tomorrow", mins: 60 * 16 },
                    ].map((opt) => (
                      <Pressable
                        key={opt.label}
                        style={({ pressed }) => [
                          styles.wsChip,
                          { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                          pressStyle(pressed, 0.95),
                        ]}
                        onPress={() => {
                          const id = triageRun.id;
                          setTriageRun(null);
                          void handleSnoozeRun(id, opt.mins);
                        }}
                      >
                        <Text style={[styles.wsChipTxt, { color: theme.text }]}>{opt.label}</Text>
                      </Pressable>
                    ))}
                  </>
                )}
              </View>
              <Pressable
                style={({ pressed }) => [
                  styles.machinesRow,
                  { borderColor: theme.border, backgroundColor: theme.bgElevated },
                  pressStyle(pressed, 0.98),
                ]}
                onPress={() => {
                  const id = triageRun.id;
                  setTriageRun(null);
                  void handleRegenerateTitle(id);
                }}
              >
                <Text style={[styles.machinesRowTxt, { color: theme.text }]}>Regenerate Title</Text>
                <Text style={{ color: theme.textMuted }}>✨</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.machinesRow,
                  { borderColor: theme.border, backgroundColor: theme.bgElevated },
                  pressStyle(pressed, 0.98),
                ]}
                onPress={() => {
                  const id = triageRun.id;
                  setTriageRun(null);
                  handleToggleUnread(id);
                }}
              >
                <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                  {unreadRunIds[triageRun.id] ? "Mark Read" : "Mark Unread"}
                </Text>
                <Text style={{ color: theme.accent }}>●</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.machinesRow,
                  { borderColor: theme.border, backgroundColor: theme.bgElevated },
                  pressStyle(pressed, 0.98),
                ]}
                onPress={() => {
                  const r = triageRun;
                  setTriageRun(null);
                  closeDrawer();
                  setGuestShareRun({
                    id: r.id,
                    title: (r.title || "").trim() || cleanSnippet(r.prompt) || "Thread",
                  });
                }}
              >
                <Text style={[styles.machinesRowTxt, { color: theme.text }]}>Guest Share Link</Text>
                <Text style={{ color: theme.textMuted }}>›</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.machinesRow,
                  { borderColor: theme.border, backgroundColor: theme.bgElevated },
                  pressStyle(pressed, 0.98),
                ]}
                onPress={() => {
                  const id = triageRun.id;
                  setTriageRun(null);
                  void handleVaultArchiveRun(id);
                }}
              >
                <Text style={[styles.machinesRowTxt, { color: theme.warn }]}>Move to Archive Vault</Text>
                <Text style={{ color: theme.textMuted }}>›</Text>
              </Pressable>
          </View>
        )}
      </SheetModal>

      {/* Guest Thread Share Modal */}
      {guestShareRun && (
        <GuestShareModal
          visible={Boolean(guestShareRun)}
          host={activeHost}
          runId={guestShareRun.id}
          runTitle={guestShareRun.title}
          onClose={() => setGuestShareRun(null)}
        />
      )}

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
            onSelectHost={handleSelectHost}
            onHostAdded={handleHostAdded}
            onRemoveHost={handleRemoveHost}
            onHostUrlUpdated={handleHostUrlUpdated}
            onClose={() => setConnectOpen(false)}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <DuetMobileInner />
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
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  backChatTxt: { fontSize: 12, fontWeight: "600" },
  toolSwitchRow: { gap: 4, alignItems: "center" },
  toolSwitchPill: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  toolSwitchTxt: { fontSize: 11.8, fontWeight: "500" },
  drawerPanel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  drawerHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  hostPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 0,
    flex: 1,
  },
  hostDot: { width: 6, height: 6, borderRadius: 3 },
  hostName: { fontSize: 12, fontWeight: "500", flexShrink: 1 },
  hostCaret: { fontSize: 10 },
  newBtn: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  newBtnTxt: { fontSize: 12, fontWeight: "700" },
  filterBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 6,
  },
  searchInput: {
    flex: 1,
    height: 34,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 12.5,
  },
  bucketSeg: { flexDirection: "row", borderRadius: 8, borderWidth: 1, padding: 2 },
  bucketBtn: { paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6 },
  bucketTxt: { fontSize: 11, fontWeight: "600" },
  wsStrip: { paddingHorizontal: 12, paddingBottom: 8, gap: 6 },
  wsChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  wsChipTxt: { fontSize: 11.5, fontWeight: "500" },
  listContent: { paddingHorizontal: 12, paddingBottom: 16 },
  threadRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3, marginTop: 6 },
  threadBody: { flex: 1, minWidth: 0, gap: 2 },
  threadTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  threadTitle: { fontSize: 13, fontWeight: "500", flex: 1 },
  threadAgo: { fontSize: 10.5, fontFamily: "monospace" },
  threadMeta: { flexDirection: "row", alignItems: "center", gap: 5 },
  threadWs: { fontSize: 10.5, fontFamily: "monospace" },
  srcTag: { paddingHorizontal: 4, paddingVertical: 0, borderRadius: 4, borderWidth: 0 },
  srcTagTxt: { fontSize: 10, fontWeight: "500" },
  runningTxt: { fontSize: 11, fontWeight: "500" },
  emptyState: { alignItems: "center", paddingVertical: 32 },
  emptyTxt: { fontSize: 12.5 },
  issuesBox: {
    borderRadius: 11,
    borderWidth: 1,
    marginBottom: 8,
    overflow: "hidden",
  },
  issuesHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  issuesTitle: { fontSize: 12, fontWeight: "600" },
  issueRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  issueBadge: { paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4 },
  issueBadgeTxt: { fontSize: 9.5, fontWeight: "700" },
  issueTitle: { fontSize: 12, fontWeight: "500" },
  issueActBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7 },
  issueActTxt: { fontSize: 11, fontWeight: "700" },
  drawerFoot: {
    flexDirection: "row",
    gap: 6,
    padding: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  drawerToolBtn: {
    flex: 1,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  drawerToolTxt: { fontSize: 11, fontWeight: "600" },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.56)",
    justifyContent: "flex-end",
  },
  toolsSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 14,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 99,
    alignSelf: "center",
  },
  toolsSheetHead: { gap: 2 },
  toolsSheetTitle: { fontSize: 16, fontWeight: "700" },
  toolsSheetSub: { fontSize: 12, fontFamily: "monospace" },
  toolsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  toolTile: {
    width: "48%",
    flexGrow: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 5,
  },
  toolBadge: {
    alignSelf: "flex-start",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  toolBadgeTxt: { fontSize: 10, fontWeight: "700", fontFamily: "monospace" },
  toolTileTitle: { fontSize: 14, fontWeight: "600", marginTop: 2 },
  toolTileSub: { fontSize: 11.5, lineHeight: 16 },
  machinesRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  machinesRowTxt: { flex: 1, fontSize: 13.5, fontWeight: "600" },
  wsHudWrap: {
    position: "absolute",
    top: 72,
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
  drawerDropZone: {
    marginHorizontal: 12,
    marginBottom: 8,
    padding: 9,
    borderRadius: 11,
    borderWidth: 1,
    gap: 7,
  },
  drawerDropTitle: { fontSize: 11, fontWeight: "700" },
  drawerDropGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  drawerDropChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
  },
  drawerDropChipTxt: { fontSize: 12, fontWeight: "600", fontFamily: "monospace" },
  drawerDragGrip: {
    alignSelf: "center",
    paddingHorizontal: 5,
    paddingVertical: 6,
  },
  drawerDragGripTxt: { fontSize: 13, fontWeight: "700", letterSpacing: -1 },
  drawerGhost: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 210,
    borderRadius: 11,
    borderWidth: 1.5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 3,
    zIndex: 45,
    shadowColor: "#000",
    shadowOpacity: 0.34,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  drawerGhostTitle: { fontSize: 12.5, fontWeight: "700" },
  drawerGhostSub: { fontSize: 11, fontWeight: "600", fontFamily: "monospace" },
  childPill: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  childPillTxt: { fontSize: 10.5, fontWeight: "600" },
  childTree: {
    marginLeft: 14,
    paddingLeft: 10,
    borderLeftWidth: 1,
    paddingBottom: 6,
    gap: 2,
  },
  childRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
  },
  childDot: { width: 6, height: 6, borderRadius: 999 },
  childKind: { fontSize: 10, fontWeight: "700", textTransform: "uppercase" },
  childTitle: { flex: 1, fontSize: 12.5 },
  childMoreBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  childMoreTxt: { fontSize: 11.5, fontWeight: "600" },
});
