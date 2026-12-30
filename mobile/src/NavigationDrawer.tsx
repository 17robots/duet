import * as Haptics from "expo-haptics";
import * as SecureStore from "expo-secure-store";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  FlatList,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { duetApi } from "./api";
import type { ToolId } from "./AppSheets";
import { useMobileActions, type DrawerBulkAction } from "./MobileContexts";
import {
  buildDrawerWorkspaceShelves,
  cleanSnippet,
  computeBucketCounts,
  computeNextWaitingRun,
  computeRunStatusTone,
  filterBucketRuns,
  formatShortWakeTime,
  isRunSettled,
  paneKindToBadge,
  runDisplayTitle,
  runStatusToneColor,
  type DrawerSubFilter,
  type DrawerWorkspaceShelf,
  type MobileTileKind,
} from "./runFilters";
import { MONO_FONT, useTheme, type ThemePalette } from "./theme";
import { shouldAutoExpandChildren } from "./mobileNavHelpers";
import {
  classifyMobileRunState,
  type IssueSummary,
  type MobileRunState,
  type RunRecord,
  type WorkspacePaneItem,
} from "./types";
import { contrastOnFill, deferModal, pressStyle, PulseDot, SheetActionRow, SheetModal, StatusDot } from "./ui";

export type { DrawerBulkAction };

type NavFooterBucket = "active" | "settled" | "snoozed" | "vault";

const NAV_SCOPE_KEY = "duet.ui.navScopeFilter";
const COLLAPSED_WS_KEY = "duet.ui.navCollapsedWs";

const EMPTY_RUNS: RunRecord[] = [];
const EMPTY_BUCKET_COUNTS = {
  working: 0,
  snoozed: 0,
  settled: 0,
  activeScopeCount: 0,
  waitingScopeCount: 0,
};
const EMPTY_WAITING_TRIAGE: { waiting: RunRecord[]; next: RunRecord | null } = {
  waiting: EMPTY_RUNS,
  next: null,
};

type DrawerListRow =
  | { type: "empty_scope"; id: string }
  | {
      type: "ws_header";
      id: string;
      shelf: DrawerWorkspaceShelf;
      isHome: boolean;
      isActiveWs: boolean;
      isCollapsed: boolean;
    }
  | {
      type: "pane";
      id: string;
      pane: WorkspacePaneItem;
      ws: string;
    }
  | {
      type: "thread";
      id: string;
      run: RunRecord;
      ws: string;
    };

const drawerRowKeyExtractor = (row: DrawerListRow) => row.id;
const bucketRunKeyExtractor = (r: RunRecord) => r.id;

function kindPillColors(
  kind: MobileTileKind,
  theme: ThemePalette,
): { color: string; bg: string; border: string } {
  switch (kind) {
    case "side":
      return {
        color: "#c084fc",
        bg: "rgba(192, 132, 252, 0.10)",
        border: "rgba(192, 132, 252, 0.30)",
      };
    case "term":
      return {
        color: theme.ok,
        bg: "rgba(52, 211, 153, 0.10)",
        border: "rgba(52, 211, 153, 0.30)",
      };
    case "diff":
      return {
        color: theme.warn,
        bg: "rgba(251, 191, 36, 0.10)",
        border: "rgba(251, 191, 36, 0.30)",
      };
    case "files":
      return {
        color: theme.accent,
        bg: "rgba(125, 211, 252, 0.10)",
        border: "rgba(125, 211, 252, 0.30)",
      };
    case "web":
      return {
        color: "#60a5fa",
        bg: "rgba(96, 165, 250, 0.10)",
        border: "rgba(96, 165, 250, 0.30)",
      };
    default:
      return {
        color: theme.textMuted,
        bg: theme.bgElevated,
        border: theme.border,
      };
  }
}

function statePillColor(state: MobileRunState, theme: ThemePalette): string {
  switch (state) {
    case "input":
      return theme.warn;
    case "working":
      return "#60a5fa";
    case "done":
    case "woke":
      return theme.ok;
    case "failed":
      return theme.err;
    case "limited":
      return "#f97316";
    default:
      return theme.textMuted;
  }
}

function NavKindPill({ kind, theme }: { kind: MobileTileKind; theme: ThemePalette }) {
  const c = kindPillColors(kind, theme);
  return (
    <View style={[styles.kindPill, { backgroundColor: c.bg, borderColor: c.border }]}>
      <Text style={[styles.kindPillTxt, { color: c.color }]}>{kind}</Text>
    </View>
  );
}

function NavStatePill({
  state,
  theme,
  active,
}: {
  state: MobileRunState;
  theme: ThemePalette;
  active: boolean;
}) {
  if (!state) return null;
  const color = statePillColor(state, theme);
  return (
    <View style={styles.statePill}>
      {state === "working" && <PulseDot color={color} size={6} active={active} />}
      <Text style={[styles.statePillTxt, { color }]} numberOfLines={1}>
        {state}
      </Text>
    </View>
  );
}

export interface NavigationDrawerProps {
  drawerOpen: boolean;
  drawerAnim: Animated.Value;
  drawerWidth: number;
  connected: boolean;
  activeWorkspace?: string;
  runs: RunRecord[];
  openRunId: string | null;
  activeTool: ToolId | null;
  workspaces: string[];
  selectedWsFilter: string | null;
  unreadRunIds: Record<string, boolean>;
  workspacePanesByWs: Record<string, WorkspacePaneItem[]>;
  activePaneId: string | null;
  issues: IssueSummary[];
  defaultProvider: string;
  nowTick: number;
  refreshing: boolean;
  homeViewMode?: "strip" | "board";
}

interface DrawerThreadRowProps {
  run: RunRecord;
  selected: boolean;
  isUnread: boolean;
  isLifted: boolean;
  drawerOpen: boolean;
  childSides: RunRecord[];
  childSubs: RunRecord[];
  openRunId: string | null;
  activeTool: ToolId | null;
  childrenExpanded: boolean;
  showAllSubs: boolean;
  theme: ThemePalette;
  onRowPressIn: (run: RunRecord, title: string, evt: GestureResponderEvent) => void;
  onRowPressOut: () => void;
  onRowPress: (run: RunRecord) => void;
  onToggleChildren: (runId: string, currentlyExpanded: boolean) => void;
  onToggleShowAllSubs: (runId: string, currentlyShowingAll: boolean) => void;
  onOpenTriage: (run: RunRecord) => void;
  onOpenChildThread: (run: RunRecord) => void;
}

const DrawerThreadRow = React.memo(function DrawerThreadRow({
  run,
  selected,
  isUnread,
  isLifted,
  drawerOpen,
  childSides,
  childSubs,
  openRunId,
  activeTool,
  childrenExpanded,
  showAllSubs,
  theme,
  onRowPressIn,
  onRowPressOut,
  onRowPress,
  onToggleChildren,
  onToggleShowAllSubs,
  onOpenTriage,
  onOpenChildThread,
}: DrawerThreadRowProps) {
  const title = runDisplayTitle(run);
  const state = classifyMobileRunState(run);
  const isSide = run.thread_kind === "side";
  const liveChildSubs = childSubs.filter(
    (c) => c.status === "running" || c.status === "pending",
  ).length;
  const hasChildren = childSides.length > 0 || childSubs.length > 0;
  const visibleChildSubs = showAllSubs ? childSubs : childSubs.slice(0, 6);

  return (
    <View style={styles.wsItemWrap}>
      <Pressable
        style={({ pressed }) => [
          styles.navItem,
          { backgroundColor: selected ? theme.bgElevated : theme.bg },
          isLifted && { opacity: 0.3 },
          !isLifted && pressStyle(pressed, 0.985),
        ]}
        onPressIn={(evt) => onRowPressIn(run, title, evt)}
        onPressOut={onRowPressOut}
        onPress={() => onRowPress(run)}
      >
        <View
          style={[
            styles.navItemRail,
            { backgroundColor: selected ? theme.accent : theme.borderStrong },
          ]}
        />
        {isSide && <NavKindPill kind="side" theme={theme} />}
        <Text
          style={[
            styles.navItemTitle,
            {
              color: selected || isUnread ? theme.text : theme.textSoft,
              fontWeight: isUnread ? "600" : selected ? "500" : "400",
            },
          ]}
          numberOfLines={1}
        >
          {title}
        </Text>
        <NavStatePill state={state} theme={theme} active={drawerOpen} />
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
              onToggleChildren(run.id, childrenExpanded);
            }}
          >
            <Text
              style={[
                styles.childPillTxt,
                { color: liveChildSubs > 0 ? theme.accent : theme.textMuted },
              ]}
            >
              {childSides.length + childSubs.length} {childrenExpanded ? "▾" : "▸"}
            </Text>
          </Pressable>
        )}
        <Pressable
          hitSlop={8}
          style={styles.navItemMore}
          onPress={(e) => {
            e.stopPropagation?.();
            void Haptics.selectionAsync();
            onOpenTriage(run);
          }}
        >
          <Text style={[styles.navItemMoreTxt, { color: theme.textDim }]}>⋯</Text>
        </Pressable>
      </Pressable>

      {hasChildren && childrenExpanded && (
        <View style={[styles.childTree, { borderLeftColor: theme.border }]}>
          {[
            ...childSides.map((c) => ({
              run: c,
              kind: "side" as const,
              label: (c.title || "").trim() || cleanSnippet(c.prompt) || "Side chat",
            })),
            ...visibleChildSubs.map((c) => ({
              run: c,
              kind: "sub" as const,
              label:
                (c.role || "").trim() ||
                (c.title || "").trim() ||
                cleanSnippet(c.prompt) ||
                "Subagent",
            })),
          ].map(({ run: child, kind, label }) => (
            <Pressable
              key={child.id}
              style={[
                styles.childRow,
                openRunId === child.id && !activeTool && { backgroundColor: theme.bgElevated },
              ]}
              onPress={() => onOpenChildThread(child)}
            >
              <StatusDot color={runStatusToneColor(computeRunStatusTone(child), theme)} size={5.5} />
              <Text style={[styles.childKind, { color: theme.textDim }]}>{kind}</Text>
              <Text style={[styles.childTitle, { color: theme.textSoft }]} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          ))}
          {childSubs.length > 6 && (
            <Pressable
              style={styles.childMoreBtn}
              onPress={() => onToggleShowAllSubs(run.id, showAllSubs)}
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
});

export const NavigationDrawer = React.memo(function NavigationDrawer({
  drawerOpen,
  drawerAnim,
  drawerWidth,
  connected,
  activeWorkspace = "home",
  runs,
  openRunId,
  activeTool,
  workspaces,
  unreadRunIds,
  workspacePanesByWs,
  activePaneId,
  nowTick,
  refreshing,
  homeViewMode = "strip",
}: NavigationDrawerProps) {
  const { theme } = useTheme();
  const actions = useMobileActions();
  const {
    host: activeHost,
    closeDrawer: onClose,
    openConnect: onOpenConnect,
    openPalette: onOpenPalette,
    openOverview: onOpenOverview,
    toggleHomeViewMode: onToggleHomeViewMode,
    openSettings: onOpenSettings,
    openWorkspaceManager: onOpenWorkspaceManager,
    startBlankChat: onStartBlankChat,
    selectWorkspace: onSelectWorkspace,
    sweepWorkspace: onSweepWorkspace,
    reopenRun: onReopenRun,
    wakeRun: onWakeRun,
    refreshDrawer: onRefresh,
    selectWorkspacePane: onSelectWorkspacePane,
    closeWorkspacePane: onCloseWorkspacePane,
    openThread: onOpenThread,
    openTriageRun: onOpenTriageRun,
    vaultUnarchiveRun: onVaultUnarchiveRun,
  } = actions;

  // Desktop-parity drawer state: footer bucket, persisted scope filter, persisted collapsed workspaces
  const [footerBucket, setFooterBucket] = useState<NavFooterBucket>("active");
  const [wsMenuShelf, setWsMenuShelf] = useState<DrawerWorkspaceShelf | null>(null);
  const [navScope, setNavScope] = useState<DrawerSubFilter>("all");
  const [collapsedWs, setCollapsedWs] = useState<Record<string, boolean>>({});
  const [vaultRuns, setVaultRuns] = useState<RunRecord[]>([]);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [expandedChildrenByParent, setExpandedChildrenByParent] = useState<
    Record<string, boolean>
  >({});
  const [showAllSubsByParent, setShowAllSubsByParent] = useState<Record<string, boolean>>({});

  // Hydrate persisted scope & collapsed workspaces once
  useEffect(() => {
    let alive = true;
    void SecureStore.getItemAsync(NAV_SCOPE_KEY)
      .then((val) => {
        if (!alive) return;
        if (val === "active" || val === "waiting" || val === "all") {
          setNavScope(val);
        }
      })
      .catch(() => {});
    void SecureStore.getItemAsync(COLLAPSED_WS_KEY)
      .then((raw) => {
        if (!alive || !raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const map: Record<string, boolean> = {};
          for (const ws of parsed) {
            if (typeof ws === "string") map[ws] = true;
          }
          setCollapsedWs(map);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const updateNavScope = useCallback((next: DrawerSubFilter) => {
    setNavScope(next);
    void SecureStore.setItemAsync(NAV_SCOPE_KEY, next).catch(() => {});
  }, []);

  const toggleWsCollapsed = useCallback((ws: string) => {
    void Haptics.selectionAsync();
    setCollapsedWs((prev) => {
      const next = { ...prev };
      if (next[ws]) delete next[ws];
      else next[ws] = true;
      void SecureStore.setItemAsync(COLLAPSED_WS_KEY, JSON.stringify(Object.keys(next))).catch(
        () => {},
      );
      return next;
    });
  }, []);

  // Drag-to-workspace state & refs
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
  const drawerPanelRectRef = useRef({ x: 0, y: 0, width: drawerWidth });
  const drawerDropChipRefs = useRef<Record<string, React.ComponentRef<typeof View> | null>>({});
  const drawerDropChipRectsRef = useRef<
    Record<string, { x: number; y: number; width: number; height: number }>
  >({});
  const drawerDragPos = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;

  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const footerBucketRef = useRef(footerBucket);
  footerBucketRef.current = footerBucket;

  const vaultSeqRef = useRef(0);

  const loadVaultArchived = useCallback(async () => {
    const seq = ++vaultSeqRef.current;
    setVaultLoading(true);
    try {
      const res = await duetApi.vaultArchivedList(activeHost, "");
      if (seq !== vaultSeqRef.current) return;
      setVaultRuns(res.runs ?? []);
    } catch {
      if (seq !== vaultSeqRef.current) return;
      setVaultRuns([]);
    } finally {
      if (seq === vaultSeqRef.current) setVaultLoading(false);
    }
  }, [activeHost]);

  useEffect(() => {
    if (!drawerOpen || footerBucket !== "vault") return;
    void loadVaultArchived();
  }, [drawerOpen, footerBucket, loadVaultArchived]);

  const clearDrawerPendingHold = useCallback(() => {
    if (drawerPendingTimerRef.current) {
      clearTimeout(drawerPendingTimerRef.current);
      drawerPendingTimerRef.current = null;
    }
    drawerPendingStartRef.current = null;
  }, []);

  const measureDrawerDropTargets = useCallback(() => {
    drawerPanelRef.current?.measureInWindow((x, y, width) => {
      drawerPanelRectRef.current = { x, y, width: width || drawerWidthRef.current };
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
        if (
          pageX >= r.x - 6 &&
          pageX <= r.x + r.width + 6 &&
          pageY >= r.y - 8 &&
          pageY <= r.y + r.height + 8
        ) {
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
        void actionsRef.current.moveRunToWorkspace(cur.run, targetWs);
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
          drawerAnim.setValue(Math.max(0, 1 + gs.dx / drawerWidthRef.current));
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        if (drawerDragRef.current) {
          endDrawerDrag(true);
          return;
        }
        if (gs.dx < -drawerWidthRef.current * 0.22 || gs.vx < -0.45) {
          actionsRef.current.closeDrawer();
        } else {
          actionsRef.current.openDrawer();
        }
      },
      onPanResponderTerminate: () => {
        if (drawerDragRef.current) {
          endDrawerDrag(false);
          return;
        }
        actionsRef.current.openDrawer();
      },
    }),
  ).current;

  const drawerTranslateX = useMemo(
    () =>
      drawerAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [-drawerWidth - 12, 0],
      }),
    [drawerAnim, drawerWidth],
  );
  const backdropOpacity = useMemo(
    () =>
      drawerAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 0.52],
      }),
    [drawerAnim],
  );

  const nowMs = nowTick;

  const childrenByParent = useMemo(() => {
    const sides = new Map<string, RunRecord[]>();
    const subs = new Map<string, RunRecord[]>();
    if (!drawerOpen) return { sides, subs };
    for (const r of runs) {
      if (isRunSettled(r) || !r.parent_run_id) continue;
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
  }, [drawerOpen, runs]);

  const activeCounts = useMemo(
    () =>
      drawerOpen
        ? computeBucketCounts(runs, unreadRunIds, nowMs)
        : EMPTY_BUCKET_COUNTS,
    [drawerOpen, runs, unreadRunIds, nowMs],
  );

  const waitingTriage = useMemo(
    () =>
      drawerOpen
        ? computeNextWaitingRun(runs, openRunId, unreadRunIds, nowMs)
        : EMPTY_WAITING_TRIAGE,
    [drawerOpen, runs, openRunId, unreadRunIds, nowMs],
  );

  const shelfModel = useMemo(
    () =>
      drawerOpen
        ? buildDrawerWorkspaceShelves({
            workspaces,
            runs,
            workspacePanesByWs,
            unreadRunIds,
            scope: navScope,
            now: nowMs,
          })
        : {
            shelves: [] as DrawerWorkspaceShelf[],
            activeThreadCount: 0,
            waitingThreadCount: 0,
            runningThreadCount: 0,
            totalVisibleItems: 0,
          },
    [drawerOpen, workspaces, runs, workspacePanesByWs, unreadRunIds, navScope, nowMs],
  );

  const shelfRows = useMemo<DrawerListRow[]>(() => {
    if (!drawerOpen || footerBucket !== "active") return [];
    const out: DrawerListRow[] = [];
    if (navScope !== "all" && shelfModel.totalVisibleItems === 0) {
      out.push({ type: "empty_scope", id: "empty_scope" });
      return out;
    }
    for (const shelf of shelfModel.shelves) {
      const isHome = shelf.ws === "home";
      const isActiveWs = shelf.ws === activeWorkspace;
      const isCollapsed = navScope === "all" && Boolean(collapsedWs[shelf.ws]);
      out.push({
        type: "ws_header",
        id: `ws::${shelf.ws}`,
        shelf,
        isHome,
        isActiveWs,
        isCollapsed,
      });
      if (!isCollapsed) {
        for (const pane of shelf.panes) {
          out.push({
            type: "pane",
            id: `pane::${shelf.ws}::${pane.id}`,
            pane,
            ws: shelf.ws,
          });
        }
        for (const run of shelf.runs) {
          out.push({
            type: "thread",
            id: `run::${run.id}`,
            run,
            ws: shelf.ws,
          });
        }
      }
    }
    return out;
  }, [drawerOpen, footerBucket, navScope, shelfModel, activeWorkspace, collapsedWs]);

  const bucketListRuns = useMemo(() => {
    if (!drawerOpen || footerBucket === "active") return EMPTY_RUNS;
    if (footerBucket === "vault") return vaultRuns;
    return filterBucketRuns({
      runs,
      bucket: footerBucket,
      now: nowMs,
    });
  }, [drawerOpen, footerBucket, vaultRuns, runs, nowMs]);

  const handleVaultRestore = useCallback(
    (runId: string) => {
      void onVaultUnarchiveRun(runId).then((ok) => {
        if (ok) {
          setVaultRuns((prev) => prev.filter((r) => r.id !== runId));
        }
      });
    },
    [onVaultUnarchiveRun],
  );

  const handleRowPressIn = useCallback(
    (run: RunRecord, title: string, evt: GestureResponderEvent) => {
      if (
        footerBucketRef.current !== "active" ||
        workspacesRef.current.length < 2 ||
        drawerDragRef.current
      ) {
        return;
      }
      const { pageX, pageY } = evt.nativeEvent;
      clearDrawerPendingHold();
      drawerPendingStartRef.current = { x: pageX, y: pageY };
      drawerPendingTimerRef.current = setTimeout(() => {
        beginDrawerDrag(run, title, pageX, pageY);
      }, 240);
    },
    [clearDrawerPendingHold, beginDrawerDrag],
  );

  const handleRowPressOut = useCallback(() => {
    clearDrawerPendingHold();
    if (drawerDragRef.current && !drawerPanClaimedRef.current) {
      endDrawerDrag(false);
    }
  }, [clearDrawerPendingHold, endDrawerDrag]);

  const handleRowPress = useCallback((run: RunRecord) => {
    if (drawerSuppressPressRef.current || drawerDragRef.current) return;
    void actionsRef.current.openThread(run);
  }, []);

  const handleToggleChildren = useCallback((runId: string, currentlyExpanded: boolean) => {
    setExpandedChildrenByParent((prev) => ({
      ...prev,
      [runId]: !currentlyExpanded,
    }));
  }, []);

  const handleToggleShowAllSubs = useCallback((runId: string, currentlyShowingAll: boolean) => {
    setShowAllSubsByParent((prev) => ({
      ...prev,
      [runId]: !currentlyShowingAll,
    }));
  }, []);

  const handleOpenChildThread = useCallback((run: RunRecord) => {
    void actionsRef.current.openThread(run);
  }, []);

  const liftedRunId = drawerDrag?.run.id ?? null;

  const renderShelfRow = useCallback(
    ({ item }: { item: DrawerListRow }) => {
      if (item.type === "empty_scope") {
        return (
          <View style={styles.scopeEmpty}>
            <Text style={[styles.scopeEmptyTxt, { color: theme.textMuted }]}>
              {navScope === "waiting"
                ? "Nothing waiting on you right now."
                : "All quiet — no active threads right now."}
            </Text>
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                updateNavScope("all");
              }}
            >
              <Text style={[styles.scopeEmptyLink, { color: theme.accent }]}>Show all</Text>
            </Pressable>
          </View>
        );
      }

      if (item.type === "ws_header") {
        const { shelf, isHome, isActiveWs, isCollapsed } = item;
        return (
          <View style={styles.wsRow}>
            <Pressable
              hitSlop={8}
              style={styles.wsToggleBtn}
              onPress={() => toggleWsCollapsed(shelf.ws)}
              accessibilityLabel={isCollapsed ? `Expand ${shelf.ws}` : `Collapse ${shelf.ws}`}
            >
              <Text style={[styles.wsCaret, { color: theme.textDim }]}>
                {isCollapsed ? "▸" : "▾"}
              </Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.wsHit, pressStyle(pressed, 0.96)]}
              onPress={() => {
                void Haptics.selectionAsync();
                onSelectWorkspace(shelf.ws);
              }}
              onLongPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setWsMenuShelf(shelf);
              }}
            >
              {isHome && (
                <Text style={[styles.wsHomeGlyph, { color: isActiveWs ? theme.text : theme.textMuted }]}>
                  ⌂
                </Text>
              )}
              <Text
                style={[
                  styles.wsName,
                  {
                    color: isActiveWs ? theme.text : theme.textMuted,
                    fontWeight: isActiveWs ? "600" : "500",
                  },
                ]}
                numberOfLines={1}
              >
                {isHome ? "Home" : shelf.ws}
              </Text>
              {isCollapsed && shelf.totalItems > 0 && (
                <Text style={[styles.wsCnt, { color: theme.textDim }]}>{shelf.totalItems}</Text>
              )}
              {isCollapsed && shelf.hasUrgent && (
                <View style={[styles.wsDot, { backgroundColor: theme.warn }]} />
              )}
              {isCollapsed && !shelf.hasUrgent && shelf.hasWorking && (
                <View style={[styles.wsDot, { backgroundColor: theme.accent }]} />
              )}
            </Pressable>

            {isHome && (
              <Pressable
                hitSlop={6}
                style={({ pressed }) => [
                  styles.wsModePill,
                  {
                    borderColor: homeViewMode === "board" ? theme.accentBorder : theme.border,
                    backgroundColor: homeViewMode === "board" ? theme.accentBg : theme.bgCard,
                  },
                  pressStyle(pressed, 0.94),
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleHomeViewMode();
                  onClose();
                }}
                accessibilityLabel={
                  homeViewMode === "board"
                    ? "Home is in Kanban Board mode, tap for Row"
                    : "Switch Home to Kanban Board mode"
                }
              >
                <Text
                  style={[
                    styles.wsModePillTxt,
                    { color: homeViewMode === "board" ? theme.accent : theme.textMuted },
                  ]}
                >
                  {homeViewMode === "board" ? "Board" : "Row"}
                </Text>
              </Pressable>
            )}

            <Pressable
              hitSlop={6}
              style={({ pressed }) => [styles.wsActBtn, pressStyle(pressed, 0.9)]}
              onPress={() => {
                void Haptics.selectionAsync();
                setWsMenuShelf(shelf);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Workspace actions for ${isHome ? "Home" : shelf.ws}`}
            >
              <Text style={[styles.navItemMoreTxt, { color: theme.textDim }]}>⋯</Text>
            </Pressable>

            <Pressable
              hitSlop={6}
              style={({ pressed }) => [styles.wsActBtn, pressStyle(pressed, 0.9)]}
              onPress={() => {
                void Haptics.selectionAsync();
                onStartBlankChat(shelf.ws);
              }}
              accessibilityRole="button"
              accessibilityLabel={`New chat in ${isHome ? "Home" : shelf.ws}`}
            >
              <Text style={[styles.wsAddTxt, { color: theme.textMuted }]}>+</Text>
            </Pressable>
          </View>
        );
      }

      if (item.type === "pane") {
        const { pane } = item;
        const focused = activePaneId === pane.id;
        const badge = paneKindToBadge(pane.kind);
        return (
          <View style={styles.wsItemWrap}>
            <Pressable
              style={({ pressed }) => [
                styles.navItem,
                { backgroundColor: focused ? theme.bgElevated : theme.bg },
                pressStyle(pressed, 0.985),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onClose();
                onSelectWorkspacePane(pane);
              }}
            >
              <View
                style={[
                  styles.navItemRail,
                  { backgroundColor: focused ? theme.accent : theme.borderStrong },
                ]}
              />
              <NavKindPill kind={badge} theme={theme} />
              <Text
                style={[
                  styles.navItemTitle,
                  {
                    color: focused ? theme.text : theme.textSoft,
                    fontWeight: focused ? "500" : "400",
                  },
                ]}
                numberOfLines={1}
              >
                {pane.title}
              </Text>
              <Pressable
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Close ${pane.title}`}
                style={styles.navItemMore}
                onPress={(e) => {
                  e.stopPropagation?.();
                  void Haptics.selectionAsync();
                  onCloseWorkspacePane(pane);
                }}
              >
                <Text style={[styles.paneCloseTxt, { color: theme.textDim }]}>×</Text>
              </Pressable>
            </Pressable>
          </View>
        );
      }

      const run = item.run;
      const childSides = childrenByParent.sides.get(run.id) ?? EMPTY_RUNS;
      const childSubs = childrenByParent.subs.get(run.id) ?? EMPTY_RUNS;
      const liveChildSubs = childSubs.filter(
        (c) => c.status === "running" || c.status === "pending",
      ).length;
      const isChildSelected =
        childSides.some((c) => c.id === openRunId) || childSubs.some((c) => c.id === openRunId);
      const childrenExpanded =
        expandedChildrenByParent[run.id] ??
        shouldAutoExpandChildren({
          childCount: childSides.length + childSubs.length,
          liveSubs: liveChildSubs,
          isChildSelected,
        });

      return (
        <DrawerThreadRow
          run={run}
          selected={openRunId === run.id && !activeTool}
          isUnread={Boolean(unreadRunIds[run.id])}
          isLifted={liftedRunId === run.id}
          drawerOpen={drawerOpen}
          childSides={childSides}
          childSubs={childSubs}
          openRunId={openRunId}
          activeTool={activeTool}
          childrenExpanded={childrenExpanded}
          showAllSubs={Boolean(showAllSubsByParent[run.id])}
          theme={theme}
          onRowPressIn={handleRowPressIn}
          onRowPressOut={handleRowPressOut}
          onRowPress={handleRowPress}
          onToggleChildren={handleToggleChildren}
          onToggleShowAllSubs={handleToggleShowAllSubs}
          onOpenTriage={onOpenTriageRun}
          onOpenChildThread={handleOpenChildThread}
        />
      );
    },
    [
      navScope,
      theme,
      updateNavScope,
      toggleWsCollapsed,
      onSelectWorkspace,
      onStartBlankChat,
      activePaneId,
      onClose,
      onSelectWorkspacePane,
      onCloseWorkspacePane,
      childrenByParent,
      openRunId,
      activeTool,
      unreadRunIds,
      liftedRunId,
      drawerOpen,
      expandedChildrenByParent,
      showAllSubsByParent,
      handleRowPressIn,
      handleRowPressOut,
      handleRowPress,
      handleToggleChildren,
      handleToggleShowAllSubs,
      onOpenTriageRun,
      handleOpenChildThread,
      homeViewMode,
      onToggleHomeViewMode,
    ],
  );

  const renderBucketItem = useCallback(
    ({ item: r }: { item: RunRecord }) => {
      const wsLabel = !r.workspace || r.workspace === "home" ? "Home" : `/${r.workspace}`;
      const wakeSuffix =
        footerBucket === "snoozed" && r.snoozed_until
          ? ` · wakes ${formatShortWakeTime(r.snoozed_until)}`
          : "";
      return (
        <Pressable
          style={({ pressed }) => [styles.bucketRow, pressStyle(pressed, 0.98)]}
          onPress={() => {
            void Haptics.selectionAsync();
            onClose();
            void onOpenThread(r);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Open ${runDisplayTitle(r)}`}
        >
          <View style={styles.bucketHit}>
            <Text style={[styles.bucketName, { color: theme.textSoft }]} numberOfLines={1}>
              {runDisplayTitle(r)}
            </Text>
            <Text style={[styles.bucketMeta, { color: theme.textDim }]} numberOfLines={1}>
              {wsLabel}
              {wakeSuffix}
            </Text>
          </View>
          {footerBucket === "vault" ? (
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Restore ${runDisplayTitle(r)} from Vault`}
              style={[
                styles.vaultRestoreBtn,
                { borderColor: theme.accent, backgroundColor: theme.accentBg },
              ]}
              onPress={(e) => {
                e.stopPropagation?.();
                handleVaultRestore(r.id);
              }}
            >
              <Text style={[styles.vaultRestoreTxt, { color: theme.accent }]}>Restore</Text>
            </Pressable>
          ) : footerBucket === "snoozed" ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Pressable
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Wake ${runDisplayTitle(r)}`}
                style={[
                  styles.vaultRestoreBtn,
                  { borderColor: theme.accent, backgroundColor: theme.accentBg },
                ]}
                onPress={(e) => {
                  e.stopPropagation?.();
                  void Haptics.selectionAsync();
                  void onWakeRun(r.id);
                }}
              >
                <Text style={[styles.vaultRestoreTxt, { color: theme.accent }]}>Wake</Text>
              </Pressable>
              <Pressable
                hitSlop={8}
                style={styles.navItemMore}
                onPress={(e) => {
                  e.stopPropagation?.();
                  void Haptics.selectionAsync();
                  onOpenTriageRun(r);
                }}
              >
                <Text style={[styles.navItemMoreTxt, { color: theme.textDim }]}>⋯</Text>
              </Pressable>
            </View>
          ) : (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Pressable
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Restore ${runDisplayTitle(r)}`}
                style={[
                  styles.vaultRestoreBtn,
                  { borderColor: theme.accent, backgroundColor: theme.accentBg },
                ]}
                onPress={(e) => {
                  e.stopPropagation?.();
                  void Haptics.selectionAsync();
                  void onReopenRun(r);
                }}
              >
                <Text style={[styles.vaultRestoreTxt, { color: theme.accent }]}>Restore</Text>
              </Pressable>
              <Pressable
                hitSlop={8}
                style={styles.navItemMore}
                onPress={(e) => {
                  e.stopPropagation?.();
                  void Haptics.selectionAsync();
                  onOpenTriageRun(r);
                }}
              >
                <Text style={[styles.navItemMoreTxt, { color: theme.textDim }]}>⋯</Text>
              </Pressable>
            </View>
          )}
        </Pressable>
      );
    },
    [
      footerBucket,
      theme,
      onClose,
      onOpenThread,
      onWakeRun,
      onReopenRun,
      handleVaultRestore,
      onOpenTriageRun,
    ],
  );

  if (!drawerOpen) return null;

  const waitingCount = waitingTriage.waiting.length;
  const bucketTitle =
    footerBucket === "settled"
      ? "Settled"
      : footerBucket === "snoozed"
        ? "Snoozed"
        : "Vault";

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: "#000", opacity: backdropOpacity }]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close navigation drawer"
        />
      </Animated.View>

      <Animated.View
        style={[
          styles.drawerPanel,
          {
            width: drawerWidth,
            backgroundColor: theme.bg,
            borderRightColor: theme.border,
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
              drawerPanelRectRef.current = { x, y, width: width || drawerWidth };
            });
          }}
        >
          <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
            {/* === SIDEBAR HEADER (Matching Desktop .nav-head) === */}
            <View style={[styles.navHead, { borderBottomColor: theme.border }]}>
              <View style={styles.navBrand}>
                <View
                  style={[
                    styles.brandGlyph,
                    { backgroundColor: theme.accentBg, borderColor: theme.borderStrong },
                  ]}
                >
                  <Text style={[styles.brandGlyphTxt, { color: theme.accent }]}>d</Text>
                </View>
                <Text style={[styles.brandName, { color: theme.text }]}>duet</Text>
                {!connected && <StatusDot color={theme.err} size={6} />}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Switch host or theme, currently ${activeHost.name}`}
                  style={({ pressed }) => [
                    styles.machinePill,
                    { borderColor: theme.border, backgroundColor: theme.bgElevated },
                    pressStyle(pressed, 0.95),
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onOpenConnect();
                  }}
                >
                  <StatusDot color={connected ? theme.ok : theme.warn} size={5.5} />
                  <Text style={[styles.machinePillTxt, { color: theme.textSoft }]} numberOfLines={1}>
                    {activeHost.name}
                  </Text>
                </Pressable>
              </View>

              <View style={styles.navHeadActions}>
                <Pressable
                  style={({ pressed }) => [styles.navIconBtn, pressStyle(pressed, 0.9)]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onOpenPalette();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Command Palette"
                >
                  <Text style={[styles.navIconTxt, { color: theme.textMuted }]}>⌕</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.navIconBtn, pressStyle(pressed, 0.9)]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onOpenOverview();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Open Spatial Overview"
                >
                  <Text style={[styles.navIconTxt, { color: theme.textMuted }]}>⊞</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.navIconBtn, pressStyle(pressed, 0.9)]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Hide Navigator"
                >
                  <Text style={[styles.navIconTxt, { color: theme.textMuted }]}>◧</Text>
                </Pressable>
              </View>
            </View>

            {/* === HONEST TRIAGE PILL + CALM SCOPE BAR (Matching Desktop .nav-triage-wrap) === */}
            <View style={styles.navTriageWrap}>
              {waitingCount > 0 && waitingTriage.next ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.triageBtn,
                    { borderColor: theme.warn, backgroundColor: theme.warnBg },
                    pressStyle(pressed, 0.97),
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    if (waitingTriage.next) void onOpenThread(waitingTriage.next);
                  }}
                >
                  <PulseDot color={theme.warn} size={6} active={drawerOpen} />
                  <Text style={[styles.triageBtnTxt, { color: theme.warn }]}>
                    {waitingCount} waiting
                  </Text>
                  <View style={{ flex: 1 }} />
                  <Text style={[styles.triageArrow, { color: theme.warn }]}>→</Text>
                </Pressable>
              ) : (
                <View style={[styles.triageClear, { borderColor: theme.border }]}>
                  <Text style={[styles.triageClearIco, { color: theme.ok }]}>✓</Text>
                  <Text style={[styles.triageClearTxt, { color: theme.textMuted }]}>All clear</Text>
                  {shelfModel.runningThreadCount > 0 && (
                    <Text style={[styles.triageWorkingTxt, { color: theme.textDim }]}>
                      · {shelfModel.runningThreadCount} working
                    </Text>
                  )}
                </View>
              )}

              {footerBucket === "active" && (
                <View
                  style={[
                    styles.scopeBar,
                    { backgroundColor: theme.bgCard, borderColor: theme.border },
                  ]}
                >
                  <Pressable
                    style={[
                      styles.scopeBtn,
                      navScope === "all" && { backgroundColor: theme.bgElevated },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      updateNavScope("all");
                    }}
                  >
                    <Text
                      style={[
                        styles.scopeBtnTxt,
                        { color: navScope === "all" ? theme.text : theme.textMuted },
                      ]}
                    >
                      All
                    </Text>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.scopeBtn,
                      navScope === "active" && { backgroundColor: theme.bgElevated },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      updateNavScope(navScope === "active" ? "all" : "active");
                    }}
                  >
                    <Text
                      style={[
                        styles.scopeBtnTxt,
                        { color: navScope === "active" ? theme.text : theme.textMuted },
                      ]}
                    >
                      Active
                    </Text>
                    {shelfModel.activeThreadCount > 0 && (
                      <View style={[styles.scopeCnt, { backgroundColor: theme.bg }]}>
                        <Text style={[styles.scopeCntTxt, { color: theme.textSoft }]}>
                          {shelfModel.activeThreadCount}
                        </Text>
                      </View>
                    )}
                  </Pressable>

                  {(shelfModel.waitingThreadCount > 0 || navScope === "waiting") && (
                    <Pressable
                      style={[
                        styles.scopeBtn,
                        navScope === "waiting" && { backgroundColor: theme.bgElevated },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        updateNavScope(navScope === "waiting" ? "all" : "waiting");
                      }}
                    >
                      <Text
                        style={[
                          styles.scopeBtnTxt,
                          { color: navScope === "waiting" ? theme.warn : theme.textMuted },
                        ]}
                      >
                        Waiting
                      </Text>
                      {shelfModel.waitingThreadCount > 0 && (
                        <View style={[styles.scopeCnt, { backgroundColor: theme.warnBg }]}>
                          <Text style={[styles.scopeCntTxt, { color: theme.warn }]}>
                            {shelfModel.waitingThreadCount}
                          </Text>
                        </View>
                      )}
                    </Pressable>
                  )}
                </View>
              )}
            </View>

            {/* === DRAG-TO-WORKSPACE DROP TARGETS (only shown while dragging a thread) === */}
            {drawerDrag && (
              <View
                style={[
                  styles.drawerDropZone,
                  { borderColor: theme.borderStrong, backgroundColor: theme.bgCard },
                ]}
              >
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
                          {ws === "home" ? "Home" : ws}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {/* === BODY: WORKSPACE SHELVES OR QUIET FOOTER BUCKET VIEW === */}
            {footerBucket === "active" ? (
              <FlatList
                data={shelfRows}
                keyExtractor={drawerRowKeyExtractor}
                scrollEnabled={!drawerDrag}
                contentContainerStyle={styles.wsScrollContent}
                initialNumToRender={24}
                maxToRenderPerBatch={16}
                windowSize={7}
                removeClippedSubviews
                refreshControl={
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                    tintColor={theme.accent}
                    colors={[theme.accent]}
                  />
                }
                renderItem={renderShelfRow}
                ListFooterComponent={
                  <Pressable
                    style={({ pressed }) => [
                      styles.manageWsFootBtn,
                      {
                        borderColor: theme.border,
                        backgroundColor: theme.bgCard,
                      },
                      pressStyle(pressed, 0.98),
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onClose();
                      onOpenWorkspaceManager("manage");
                    }}
                  >
                    <Text style={[styles.manageWsFootTxt, { color: theme.accent }]}>
                      + Manage workspaces
                    </Text>
                  </Pressable>
                }
              />
            ) : (
              <View style={styles.bucketView}>
                <View style={[styles.bucketHead, { borderBottomColor: theme.border }]}>
                  <Pressable
                    hitSlop={8}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setFooterBucket("active");
                    }}
                  >
                    <Text style={[styles.bucketBackTxt, { color: theme.accent }]}>← Workspaces</Text>
                  </Pressable>

                  <View style={styles.bucketHeadRight}>
                    {(footerBucket === "settled" || footerBucket === "vault") && (
                      <Pressable
                        hitSlop={6}
                        style={[
                          styles.vaultSwitchBtn,
                          {
                            borderColor: footerBucket === "vault" ? theme.accent : theme.border,
                            backgroundColor:
                              footerBucket === "vault" ? theme.accentBg : "transparent",
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setFooterBucket(footerBucket === "vault" ? "settled" : "vault");
                        }}
                      >
                        <Text
                          style={[
                            styles.vaultSwitchTxt,
                            { color: footerBucket === "vault" ? theme.accent : theme.textMuted },
                          ]}
                        >
                          Vault
                        </Text>
                      </Pressable>
                    )}
                    <Text style={[styles.bucketTitleTxt, { color: theme.textMuted }]}>
                      {bucketTitle}
                    </Text>
                  </View>
                </View>

                <FlatList
                  data={bucketListRuns}
                  keyExtractor={bucketRunKeyExtractor}
                  contentContainerStyle={styles.bucketListContent}
                  initialNumToRender={20}
                  refreshControl={
                    <RefreshControl
                      refreshing={refreshing}
                      onRefresh={footerBucket === "vault" ? () => void loadVaultArchived() : onRefresh}
                      tintColor={theme.accent}
                      colors={[theme.accent]}
                    />
                  }
                  ListEmptyComponent={
                    <View style={styles.bucketEmpty}>
                      {vaultLoading && footerBucket === "vault" ? (
                        <ActivityIndicator color={theme.accent} />
                      ) : (
                        <Text style={[styles.bucketEmptyTxt, { color: theme.textDim }]}>
                          Nothing here right now.
                        </Text>
                      )}
                    </View>
                  }
                  renderItem={renderBucketItem}
                />
              </View>
            )}

            {/* === PROMINENT THUMB-ZONE NEW THREAD CTA === */}
            <View style={[styles.drawerNewWrap, { borderTopColor: theme.border }]}>
              <Pressable
                style={({ pressed }) => [
                  styles.drawerNewBtn,
                  { backgroundColor: theme.accent },
                  pressStyle(pressed, 0.96),
                ]}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onClose();
                  onStartBlankChat(activeWorkspace || "home");
                }}
                accessibilityRole="button"
                accessibilityLabel={`Start new thread in ${activeWorkspace === "home" ? "Home" : `/${activeWorkspace}`}`}
              >
                <Text
                  style={[styles.drawerNewBtnTxt, { color: contrastOnFill(theme.accent) }]}
                  numberOfLines={1}
                >
                  + New Thread · {activeWorkspace === "home" ? "Home" : `/${activeWorkspace}`}
                </Text>
              </Pressable>
            </View>

            {/* === QUIET FOOTER (Matching Desktop .nav-foot) === */}
            <View style={[styles.navFoot, { borderTopColor: theme.border }]}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ flex: 1, minWidth: 0 }}
                contentContainerStyle={styles.navFootLeft}
              >
                <Pressable
                  style={[
                    styles.navFootBtn,
                    (footerBucket === "settled" || footerBucket === "vault") && {
                      backgroundColor: theme.bgElevated,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setFooterBucket((b) =>
                      b === "settled" || b === "vault" ? "active" : "settled",
                    );
                  }}
                >
                  <Text
                    style={[
                      styles.navFootBtnTxt,
                      {
                        color:
                          footerBucket === "settled" || footerBucket === "vault"
                            ? theme.text
                            : theme.textMuted,
                      },
                    ]}
                  >
                    Settled
                  </Text>
                  {activeCounts.settled > 0 && (
                    <Text style={[styles.navFootCnt, { color: theme.textDim }]}>
                      {activeCounts.settled}
                    </Text>
                  )}
                </Pressable>

                {(activeCounts.snoozed > 0 || footerBucket === "snoozed") && (
                  <Pressable
                    style={[
                      styles.navFootBtn,
                      footerBucket === "snoozed" && { backgroundColor: theme.bgElevated },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setFooterBucket((b) => (b === "snoozed" ? "active" : "snoozed"));
                    }}
                  >
                    <Text
                      style={[
                        styles.navFootBtnTxt,
                        { color: footerBucket === "snoozed" ? theme.text : theme.textMuted },
                      ]}
                    >
                      Snoozed
                    </Text>
                    <Text style={[styles.navFootCnt, { color: theme.textDim }]}>
                      {activeCounts.snoozed}
                    </Text>
                  </Pressable>
                )}
              </ScrollView>

              <View style={styles.navFootRight}>
                <Pressable
                  style={({ pressed }) => [
                    styles.navFootSettingsBtn,
                    { borderColor: theme.border, backgroundColor: theme.bgCard },
                    pressStyle(pressed, 0.94),
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onOpenSettings();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Open Settings"
                >
                  <Text style={[styles.navFootIconTxt, { color: theme.textMuted }]}>≡</Text>
                  <Text style={[styles.navFootBtnTxt, { color: theme.textSoft }]}>Settings</Text>
                </Pressable>
              </View>
            </View>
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
                  transform: [{ translateX: drawerDragPos.x }, { translateY: drawerDragPos.y }],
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

      <SheetModal
        visible={Boolean(wsMenuShelf)}
        onClose={() => setWsMenuShelf(null)}
        sheetStyle={{ gap: 10 }}
      >
        {wsMenuShelf && (
          <>
            <Text style={{ fontSize: 15, fontWeight: "700", color: theme.text }} numberOfLines={1}>
              {wsMenuShelf.ws === "home" ? "Home" : `/${wsMenuShelf.ws}`}
            </Text>
            <SheetActionRow
              label="New Chat"
              trailing="+"
              tone="accent"
              highlighted
              haptic
              onPress={() => {
                const ws = wsMenuShelf.ws;
                setWsMenuShelf(null);
                onStartBlankChat(ws);
              }}
            />
            {wsMenuShelf.doneCount > 0 && (
              <SheetActionRow
                label={`Sweep ${wsMenuShelf.doneCount} Finished Thread${wsMenuShelf.doneCount === 1 ? "" : "s"}`}
                trailing="✓"
                tone="ok"
                haptic
                onPress={() => {
                  const ws = wsMenuShelf.ws;
                  setWsMenuShelf(null);
                  deferModal(() => onSweepWorkspace(ws));
                }}
              />
            )}
            <SheetActionRow
              label="Manage Workspace"
              trailing="›"
              haptic
              onPress={() => {
                const ws = wsMenuShelf.ws;
                setWsMenuShelf(null);
                onClose();
                deferModal(() => onOpenWorkspaceManager("manage", undefined, ws));
              }}
            />
          </>
        )}
      </SheetModal>
    </View>
  );
});

const styles = StyleSheet.create({
  safe: { flex: 1 },
  drawerPanel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
  },

  /* === HEADER === */
  navHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    height: 44,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  navBrand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  brandGlyph: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  brandGlyphTxt: {
    fontSize: 11.5,
    fontWeight: "800",
    fontFamily: MONO_FONT,
  },
  brandName: {
    fontSize: 13.5,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  machinePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 108,
    minWidth: 0,
  },
  machinePillTxt: {
    fontSize: 10.5,
    fontWeight: "500",
    flexShrink: 1,
  },
  navHeadActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  navIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  navIconTxt: {
    fontSize: 15,
    fontWeight: "500",
  },

  /* === TRIAGE & SCOPE === */
  navTriageWrap: {
    gap: 7,
    paddingHorizontal: 10,
    paddingTop: 9,
    paddingBottom: 7,
  },
  triageBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  triageBtnTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  triageArrow: {
    fontSize: 12,
    fontFamily: MONO_FONT,
    opacity: 0.9,
  },
  triageClear: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  triageClearIco: {
    fontSize: 12,
    fontWeight: "700",
  },
  triageClearTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  triageWorkingTxt: {
    fontSize: 11.5,
  },
  scopeBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    padding: 2,
    borderRadius: 8,
    borderWidth: 1,
  },
  scopeBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    height: 26,
    paddingHorizontal: 6,
    borderRadius: 6,
  },
  scopeBtnTxt: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  scopeCnt: {
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 99,
    alignItems: "center",
    justifyContent: "center",
  },
  scopeCntTxt: {
    fontSize: 10,
    fontWeight: "600",
    fontFamily: MONO_FONT,
  },
  scopeEmpty: {
    alignItems: "center",
    gap: 8,
    paddingVertical: 32,
    paddingHorizontal: 16,
  },
  scopeEmptyTxt: {
    fontSize: 12.5,
    textAlign: "center",
  },
  scopeEmptyLink: {
    fontSize: 12.5,
    fontWeight: "600",
  },

  /* === WORKSPACE SHELVES === */
  wsScrollContent: {
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 16,
  },
  manageWsFootBtn: {
    marginHorizontal: 6,
    marginTop: 10,
    marginBottom: 6,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
  },
  manageWsFootTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  wsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    height: 32,
    paddingHorizontal: 4,
    marginTop: 6,
    borderRadius: 6,
  },
  wsToggleBtn: {
    width: 22,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  wsCaret: {
    fontSize: 11,
  },
  wsHit: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 28,
    paddingHorizontal: 2,
  },
  wsHomeGlyph: {
    fontSize: 13,
  },
  wsName: {
    fontSize: 12.5,
    flexShrink: 1,
  },
  wsCnt: {
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  wsDot: {
    width: 5.5,
    height: 5.5,
    borderRadius: 99,
  },
  wsActBtn: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  wsModePill: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    marginRight: 4,
  },
  wsModePillTxt: {
    fontSize: 10.5,
    fontWeight: "700",
  },
  wsSweepTxt: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  wsAddTxt: {
    fontSize: 16,
    fontWeight: "500",
    lineHeight: 18,
  },

  /* === SHELF ITEMS === */
  wsItemWrap: {
    paddingLeft: 10,
    marginTop: 1,
  },
  navItem: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    paddingLeft: 10,
    paddingRight: 4,
    borderRadius: 6,
  },
  navItemRail: {
    position: "absolute",
    left: 2,
    top: 8,
    bottom: 8,
    width: 2,
    borderRadius: 2,
  },
  navItemTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
  },
  kindPill: {
    height: 17,
    paddingHorizontal: 5,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  kindPillTxt: {
    fontSize: 9.5,
    fontWeight: "600",
    fontFamily: MONO_FONT,
  },
  statePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  statePillTxt: {
    fontSize: 11,
    fontWeight: "500",
  },
  navItemMore: {
    width: 24,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  navItemMoreTxt: {
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: -1,
  },
  paneCloseTxt: {
    fontSize: 15,
    fontWeight: "500",
  },

  /* === CHILD TREE (Side chats & Subagents) === */
  childPill: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  childPillTxt: {
    fontSize: 10,
    fontWeight: "600",
    fontFamily: MONO_FONT,
  },
  childTree: {
    marginLeft: 12,
    paddingLeft: 9,
    borderLeftWidth: 1,
    paddingBottom: 4,
    gap: 1,
  },
  childRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 6,
  },
  childKind: {
    fontSize: 9.5,
    fontWeight: "600",
    fontFamily: MONO_FONT,
  },
  childTitle: {
    flex: 1,
    fontSize: 12,
  },
  childMoreBtn: {
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  childMoreTxt: {
    fontSize: 11,
    fontWeight: "600",
  },

  /* === FOOTER BUCKET VIEW === */
  bucketView: {
    flex: 1,
    minHeight: 0,
  },
  bucketHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bucketBackTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  bucketHeadRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  bucketTitleTxt: {
    fontSize: 11,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  vaultSwitchBtn: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  vaultSwitchTxt: {
    fontSize: 10.5,
    fontWeight: "600",
  },
  bucketListContent: {
    padding: 8,
    gap: 2,
  },
  bucketEmpty: {
    alignItems: "center",
    paddingVertical: 28,
    paddingHorizontal: 12,
  },
  bucketEmptyTxt: {
    fontSize: 12,
  },
  bucketRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 6,
  },
  bucketHit: {
    flex: 1,
    minWidth: 0,
    gap: 1.5,
  },
  bucketName: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  bucketMeta: {
    fontSize: 11,
  },
  vaultRestoreBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  vaultRestoreTxt: {
    fontSize: 11,
    fontWeight: "700",
  },

  /* === QUIET FOOTER === */
  drawerNewWrap: {
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  drawerNewBtn: {
    height: 40,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  drawerNewBtnTxt: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  navFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  navFootLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    flexShrink: 1,
  },
  navFootRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  navFootBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 28,
    paddingHorizontal: 7,
    borderRadius: 6,
  },
  navFootBtnTxt: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  navFootCnt: {
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  navFootSettingsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  navFootIconTxt: {
    fontSize: 13.5,
  },

  /* === DRAG-TO-WORKSPACE === */
  drawerDropZone: {
    marginHorizontal: 10,
    marginBottom: 6,
    padding: 9,
    borderRadius: 10,
    borderWidth: 1,
    gap: 7,
  },
  drawerDropTitle: {
    fontSize: 11,
    fontWeight: "700",
  },
  drawerDropGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  drawerDropChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  drawerDropChipTxt: {
    fontSize: 12,
    fontWeight: "600",
    fontFamily: MONO_FONT,
  },
  drawerGhost: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 210,
    borderRadius: 10,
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
  drawerGhostTitle: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  drawerGhostSub: {
    fontSize: 11,
    fontWeight: "600",
    fontFamily: MONO_FONT,
  },
});
