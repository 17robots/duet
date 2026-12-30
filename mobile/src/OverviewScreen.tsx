import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  FlatList,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useBackHandler } from "./backHandlerStack";
import { useMobileActions } from "./MobileContexts";
import { MONO_FONT, useTheme } from "./theme";
import { ChipPill, pressStyle, PulseDot, SheetActionRow, SheetHeader, SheetModal, StatusDot } from "./ui";
import {
  classifyMobileRunState,
  importSourceLabel,
  isRunActiveOnStage,
  type RunRecord,
  type WorkspacePaneItem,
} from "./types";
import {
  cleanSnippet,
  computeOverviewKindCounts,
  computeOverviewRows,
  computeOverviewStateCounts,
  computeRunStatusTone,
  paneKindToBadge,
  runStatusToneColor,
  type MobileStateFilter,
  type MobileTileKind,
  type OverviewRowData,
} from "./runFilters";
import {
  buildChildIndex,
  formatSubBadgeLabel,
  type RunChildrenSummary,
} from "./mobileNavHelpers";

interface OverviewScreenProps {
  isVisible: boolean;
  workspaces: string[];
  runs: RunRecord[];
  activeRunId: string | null;
  unreadRunIds?: Record<string, boolean>;
  nowTick?: number;
  workspacePanesByWs?: Record<string, WorkspacePaneItem[]>;
  activePaneId?: string | null;
  compactMode?: boolean;
  onCompactModeChange?: (compact: boolean) => void;
  refreshing: boolean;
  onRefresh: () => void;
  onSelectRun: (run: RunRecord) => void;
  onSelectPane?: (pane: WorkspacePaneItem) => void;
  onSettleRun?: (run: RunRecord) => void;
  onSnoozeRun?: (run: RunRecord) => void;
  onSweepWorkspace?: (ws: string) => void;
  onNewInWorkspace: (ws: string) => void;
  onOpenToolForWorkspace: (ws: string, tool: "files" | "diff" | "terminal") => void;
  onOpenHomeBoard?: () => void;
  onClose: () => void;
  onPinchOutProgress?: (progress: number) => void;
  onPinchOutEnd?: (commit: boolean, velocity: number) => void;
}

interface DragState {
  run: RunRecord;
  sourceWs: string;
  title: string;
}

const GHOST_W = 216;
const GHOST_H = 74;
const CARD_STEP_W = 224; // 214 card width + 10 marginRight

const OVERVIEW_STATE_PILLS: ReadonlyArray<{ id: "all" | "active" | "waiting" | "done"; label: string }> = [
  { id: "all", label: "All" },
  { id: "active", label: "Active" },
  { id: "waiting", label: "Waiting" },
  { id: "done", label: "Done" },
];

const TILE_KIND_OPTIONS: ReadonlyArray<{
  id: "all" | MobileTileKind;
  label: string;
  shortLabel: string;
}> = [
  { id: "all", label: "All types", shortLabel: "All" },
  { id: "chat", label: "Chat threads", shortLabel: "Chat" },
  { id: "side", label: "Side chats", shortLabel: "Side" },
  { id: "term", label: "Terminals", shortLabel: "Terminal" },
  { id: "files", label: "File browser", shortLabel: "Files" },
  { id: "diff", label: "Diff & Git", shortLabel: "Diff" },
  { id: "web", label: "Live preview", shortLabel: "Preview" },
  { id: "scr", label: "Desktop screen", shortLabel: "Screen" },
  { id: "dev", label: "Devices", shortLabel: "Devices" },
];

function tileKindShortLabel(k: MobileTileKind): string {
  return TILE_KIND_OPTIONS.find((opt) => opt.id === k)?.shortLabel ?? k;
}

type OverviewCardItem =
  | { kind: "run"; id: string; run: RunRecord }
  | { kind: "pane"; id: string; pane: WorkspacePaneItem };

const keyExtractorOverviewCard = (item: OverviewCardItem) => item.id;
const getOverviewCardLayout = (_data: ArrayLike<OverviewCardItem> | null | undefined, index: number) => ({
  length: CARD_STEP_W,
  offset: 14 + index * CARD_STEP_W,
  index,
});

interface OverviewCardStripProps {
  ws: string;
  isHome: boolean;
  wsRuns: RunRecord[];
  wsPanes: WorkspacePaneItem[];
  childIndex: Map<string, RunChildrenSummary>;
  activeRunId: string | null;
  activePaneId?: string | null;
  unreadRunIds?: Record<string, boolean>;
  isVisible: boolean;
  isDragging: boolean;
  draggingRunId: string | null;
  canMoveWorkspaces: boolean;
  onSelectRun: (run: RunRecord) => void;
  onSelectPane?: (pane: WorkspacePaneItem) => void;
  onClosePane?: (pane: WorkspacePaneItem) => void;
  onSnoozeRun?: (run: RunRecord) => void;
  onSettleRun?: (run: RunRecord) => void;
  onPressInCard: (run: RunRecord, ws: string, title: string, pageX: number, pageY: number) => void;
  onPressOutCard: () => void;
  onBeginDragCard: (run: RunRecord, ws: string, title: string, pageX: number, pageY: number) => void;
  onPressOutGrip: () => void;
  onPressNewFooter: (ws: string) => void;
}

const OverviewCardStrip = memo(function OverviewCardStrip({
  ws,
  isHome,
  wsRuns,
  wsPanes,
  childIndex,
  activeRunId,
  activePaneId,
  unreadRunIds,
  isVisible,
  isDragging,
  draggingRunId,
  canMoveWorkspaces,
  onSelectRun,
  onSelectPane,
  onClosePane,
  onSnoozeRun,
  onSettleRun,
  onPressInCard,
  onPressOutCard,
  onBeginDragCard,
  onPressOutGrip,
  onPressNewFooter,
}: OverviewCardStripProps) {
  const { theme } = useTheme();
  const data = useMemo<OverviewCardItem[]>(
    () => [
      ...wsRuns.map((run) => ({ kind: "run" as const, id: run.id, run })),
      ...wsPanes.map((pane) => ({ kind: "pane" as const, id: pane.id, pane })),
    ],
    [wsRuns, wsPanes],
  );

  const renderCard = useCallback(
    ({ item }: { item: OverviewCardItem }) => {
      if (item.kind === "pane") {
        const pane = item.pane;
        const focused = activePaneId === pane.id;
        const badge = tileKindShortLabel(paneKindToBadge(pane.kind));
        return (
          <Pressable
            style={({ pressed }) => [
              styles.miniCard,
              {
                backgroundColor: theme.bgCard,
                borderColor: focused ? theme.accent : theme.borderStrong,
              },
              focused && { backgroundColor: theme.bgElevated, borderWidth: 1.5 },
              pressStyle(pressed, 0.97),
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onSelectPane?.(pane);
            }}
          >
            <View style={styles.miniCardTop}>
              <Text style={[styles.tileKind, { color: theme.ok, borderColor: theme.border }]}>
                {badge}
              </Text>
              <Text style={[styles.miniTitle, { color: theme.text }]} numberOfLines={1}>
                {pane.title}
              </Text>
              {onClosePane && (
                <Pressable
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`Close ${pane.title}`}
                  style={styles.cardCloseBtn}
                  onPress={(e) => {
                    e.stopPropagation?.();
                    void Haptics.selectionAsync();
                    onClosePane(pane);
                  }}
                >
                  <Text style={{ color: theme.textDim, fontSize: 16 }}>×</Text>
                </Pressable>
              )}
            </View>
            <Text style={[styles.miniSnippet, { color: theme.textMuted }]} numberOfLines={2}>
              Open workspace pane in {isHome ? "Home" : `/${ws}`}
            </Text>
          </Pressable>
        );
      }

      const run = item.run;
      const focused = !activePaneId && activeRunId === run.id;
      const isLifted = draggingRunId === run.id;
      const title =
        (run.title || "").trim() || cleanSnippet(run.prompt).slice(0, 44) || "Untitled";
      const snippet = cleanSnippet(run.prompt);
      const src = importSourceLabel(run.external_ref, run.workflow_name);
      const wfBadge =
        run.workflow_name &&
        run.workflow_name !== "quick" &&
        run.workflow_name !== "imported"
          ? run.workflow_name
          : "";
      const st = classifyMobileRunState(run);
      const isUnread = Boolean(unreadRunIds?.[run.id]);
      const isLive = st === "working" || st === "input";
      const dotCol = runStatusToneColor(computeRunStatusTone(run), theme);
      const childInfo = childIndex.get(run.id);
      const subBadgeText =
        childInfo && childInfo.total > 0
          ? formatSubBadgeLabel({
              subs: childInfo.subs.length,
              sides: childInfo.sides.length,
              liveSubs: childInfo.liveSubs,
            })
          : "";
      return (
        <Pressable
          style={({ pressed }) => [
            styles.miniCard,
            {
              backgroundColor: theme.bgCard,
              borderColor: focused ? theme.accent : theme.borderStrong,
            },
            focused && { backgroundColor: theme.bgElevated, borderWidth: 1.5 },
            isLifted && styles.miniCardLifted,
            !isLifted && pressStyle(pressed, 0.97),
          ]}
          onPressIn={(evt) => {
            const { pageX, pageY } = evt.nativeEvent;
            onPressInCard(run, ws, title, pageX, pageY);
          }}
          onPressOut={onPressOutCard}
          onPress={() => onSelectRun(run)}
        >
          <View style={styles.miniCardTop}>
            <PulseDot color={dotCol} size={8} active={isVisible && isLive} />
            <Text style={[styles.miniTitle, { color: theme.text }]} numberOfLines={1}>
              {title}
            </Text>
            {isUnread && (
              <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: theme.accent, marginRight: 2 }} />
            )}
            {canMoveWorkspaces && (
              <Pressable
                hitSlop={8}
                style={styles.dragGripBtn}
                onPressIn={(evt) => {
                  evt.stopPropagation?.();
                  const { pageX, pageY } = evt.nativeEvent;
                  onBeginDragCard(run, ws, title, pageX, pageY);
                }}
                onPressOut={onPressOutGrip}
              >
                <Text style={[styles.dragGripTxt, { color: theme.textDim }]}>⋮⋮</Text>
              </Pressable>
            )}
          </View>
          <Text style={[styles.miniSnippet, { color: theme.textMuted }]} numberOfLines={3}>
            {snippet || "Empty thread"}
          </Text>
          <View style={styles.miniCardFoot}>
            {wfBadge ? (
              <View style={[styles.miniTag, { backgroundColor: theme.accentBg }]}>
                <Text style={[styles.miniTagTxt, { color: theme.accent }]} numberOfLines={1}>
                  {wfBadge}
                </Text>
              </View>
            ) : src ? (
              <View style={[styles.miniTag, { backgroundColor: theme.bgElevated }]}>
                <Text style={[styles.miniTagTxt, { color: theme.textSoft }]}>{src}</Text>
              </View>
            ) : null}
            {run.worktree_branch ? (
              <View style={[styles.miniTag, { backgroundColor: theme.bgElevated }]}>
                <Text style={[styles.miniTagTxt, { color: theme.textMuted }]} numberOfLines={1}>
                  {run.worktree_branch.slice(0, 14)}
                </Text>
              </View>
            ) : null}
            {subBadgeText ? (
              <View
                style={[
                  styles.miniTag,
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    backgroundColor:
                      childInfo && childInfo.liveSubs > 0 ? theme.accentBg : theme.bgElevated,
                  },
                ]}
              >
                {childInfo && childInfo.liveSubs > 0 ? (
                  <PulseDot color={theme.accent} size={5} active={isVisible} />
                ) : null}
                <Text
                  style={[
                    styles.miniTagTxt,
                    { color: childInfo && childInfo.liveSubs > 0 ? theme.accent : theme.textSoft },
                  ]}
                  numberOfLines={1}
                >
                  ↳ {subBadgeText}
                </Text>
              </View>
            ) : null}
            <View style={{ flex: 1 }} />
            {onSnoozeRun && (
              <Pressable
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Snooze ${title}`}
                style={({ pressed }) => [
                  styles.cardActionBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                  pressStyle(pressed, 0.92),
                ]}
                onPress={(e) => {
                  e.stopPropagation?.();
                  void Haptics.selectionAsync();
                  onSnoozeRun(run);
                }}
              >
                <Text style={[styles.cardActionTxt, { color: theme.textMuted }]}>zzZ</Text>
              </Pressable>
            )}
            {onSettleRun && (
              <Pressable
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Settle ${title}`}
                style={({ pressed }) => [
                  styles.cardActionBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                  pressStyle(pressed, 0.92),
                ]}
                onPress={(e) => {
                  e.stopPropagation?.();
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onSettleRun(run);
                }}
              >
                <Text style={[styles.cardActionTxt, { color: theme.ok }]}>✓</Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      );
    },
    [
      activePaneId,
      activeRunId,
      canMoveWorkspaces,
      childIndex,
      draggingRunId,
      isHome,
      isVisible,
      onBeginDragCard,
      onClosePane,
      onPressInCard,
      onPressOutCard,
      onPressOutGrip,
      onSelectPane,
      onSelectRun,
      onSettleRun,
      onSnoozeRun,
      theme,
      unreadRunIds,
      ws,
    ],
  );

  const listFooter = useMemo(
    () => (
      <Pressable
        style={({ pressed }) => [
          styles.addSlot,
          { borderColor: theme.borderStrong, backgroundColor: theme.bgCard },
          pressStyle(pressed, 0.95),
        ]}
        onPress={() => onPressNewFooter(ws)}
      >
        <Text style={[styles.addPlus, { color: theme.accent }]}>+</Text>
        <Text style={[styles.addLbl, { color: theme.textMuted }]}>New</Text>
      </Pressable>
    ),
    [onPressNewFooter, theme.accent, theme.bgCard, theme.borderStrong, theme.textMuted, ws],
  );

  return (
    <FlatList
      horizontal
      data={data}
      keyExtractor={keyExtractorOverviewCard}
      scrollEnabled={!isDragging}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.stripRow}
      windowSize={5}
      initialNumToRender={4}
      maxToRenderPerBatch={4}
      getItemLayout={getOverviewCardLayout}
      renderItem={renderCard}
      ListFooterComponent={listFooter}
    />
  );
});

export const OverviewScreen = memo(
  function OverviewScreen({
    isVisible,
    workspaces,
    runs,
    activeRunId,
    unreadRunIds,
    nowTick,
    workspacePanesByWs,
    activePaneId,
    compactMode: compactModeProp,
    onCompactModeChange,
    refreshing,
    onRefresh,
    onSelectRun,
    onSelectPane,
    onSettleRun,
    onSnoozeRun,
    onSweepWorkspace,
    onNewInWorkspace,
    onOpenToolForWorkspace,
    onOpenHomeBoard,
    onClose,
    onPinchOutProgress,
    onPinchOutEnd,
  }: OverviewScreenProps) {
  const { theme } = useTheme();
  const { closeWorkspacePane: onClosePane, moveRunToWorkspace: onMoveRunToWorkspace } =
    useMobileActions();
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<MobileStateFilter>("all");
  const [kindFilter, setKindFilter] = useState<"all" | MobileTileKind>("all");
  const [kindSheetOpen, setKindSheetOpen] = useState(false);
  const [localCompactMode, setLocalCompactMode] = useState(true);
  const compactMode = compactModeProp ?? localCompactMode;

  useBackHandler(() => {
    setKindSheetOpen(false);
    return true;
  }, isVisible && kindSheetOpen);
  const setCompactMode = useCallback(
    (next: boolean) => {
      setLocalCompactMode(next);
      onCompactModeChange?.(next);
    },
    [onCompactModeChange],
  );

  const activeRuns = useMemo(() => {
    const now = Math.max(Date.now(), nowTick ?? 0);
    return runs.filter((r) => isRunActiveOnStage(r, now));
  }, [runs, nowTick]);

  const childIndex = useMemo(() => buildChildIndex(runs), [runs]);

  const runsByWs = useMemo(() => {
    const map = new Map<string, RunRecord[]>();
    for (const r of activeRuns) {
      const ws = r.workspace || "home";
      const list = map.get(ws);
      if (list) list.push(r);
      else map.set(ws, [r]);
    }
    return map;
  }, [activeRuns]);

  const stateCounts = useMemo(
    () => computeOverviewStateCounts(activeRuns, workspacePanesByWs, unreadRunIds),
    [activeRuns, workspacePanesByWs, unreadRunIds],
  );

  const kindCounts = useMemo(
    () => computeOverviewKindCounts(activeRuns, workspacePanesByWs),
    [activeRuns, workspacePanesByWs],
  );

  const filteredRows = useMemo(
    () =>
      computeOverviewRows({
        workspaces,
        runsByWs,
        workspacePanesByWs,
        unreadRunIds,
        query,
        stateFilter,
        kindFilter,
      }),
    [workspaces, runsByWs, workspacePanesByWs, unreadRunIds, query, stateFilter, kindFilter],
  );
  const canMoveWorkspaces = workspaces.length > 1;

  const [dragging, setDragging] = useState<DragState | null>(null);
  const [hoverWs, setHoverWs] = useState<string | null>(null);

  const rootRef = useRef<React.ComponentRef<typeof View>>(null);
  const scrollWrapRef = useRef<React.ComponentRef<typeof View>>(null);
  const vScrollRef = useRef<FlatList<OverviewRowData>>(null);
  const wsRowRefs = useRef<Record<string, React.ComponentRef<typeof View> | null>>({});
  const wsRectsRef = useRef<Record<string, { y: number; height: number }>>({});
  const rootRectRef = useRef({ x: 0, y: 0, width: 0, height: 0 });
  const scrollRectRef = useRef({ y: 0, height: 0 });
  const scrollOffsetRef = useRef(0);
  const scrollContentHRef = useRef(0);

  const draggingRef = useRef<DragState | null>(null);
  const hoverWsRef = useRef<string | null>(null);
  const panClaimedRef = useRef(false);
  const suppressPressRef = useRef(false);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastPageYRef = useRef(0);
  const lastMeasureAtRef = useRef(0);
  const autoScrollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const onMoveRef = useRef(onMoveRunToWorkspace);
  onMoveRef.current = onMoveRunToWorkspace;
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;

  const dragPos = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const dragScale = useRef(new Animated.Value(1)).current;
  const pinchOutStartRef = useRef<number | null>(null);
  const pinchOutActiveRef = useRef(false);
  const pinchOutDeltaRef = useRef(0);
  const pinchOutProgressRef = useRef(1);
  const pinchOutLastTimeRef = useRef(0);
  const pinchOutVelRef = useRef(0);
  const pinchOutDetentRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onPinchOutProgressRef = useRef(onPinchOutProgress);
  onPinchOutProgressRef.current = onPinchOutProgress;
  const onPinchOutEndRef = useRef(onPinchOutEnd);
  onPinchOutEndRef.current = onPinchOutEnd;

  const clearPendingHold = useCallback(() => {
    if (pendingTimerRef.current) {
      clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    pendingStartRef.current = null;
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollTimerRef.current) {
      clearInterval(autoScrollTimerRef.current);
      autoScrollTimerRef.current = null;
    }
  }, []);

  const measureDropTargets = useCallback(() => {
    rootRef.current?.measureInWindow((x, y, width, height) => {
      rootRectRef.current = { x, y, width, height };
    });
    scrollWrapRef.current?.measureInWindow((_x, y, _w, height) => {
      if (height > 0) {
        scrollRectRef.current = { y, height };
      }
    });
    for (const ws of workspacesRef.current) {
      const node = wsRowRefs.current[ws];
      if (!node) continue;
      node.measureInWindow((_x, y, _w, height) => {
        if (height > 0) {
          wsRectsRef.current[ws] = { y, height };
        }
      });
    }
  }, []);

  const hitTestWorkspace = useCallback((pageY: number): string | null => {
    const rects = wsRectsRef.current;
    for (const ws of workspacesRef.current) {
      const r = rects[ws];
      if (!r) continue;
      if (pageY >= r.y - 6 && pageY <= r.y + r.height + 6) {
        return ws;
      }
    }
    return null;
  }, []);

  const updateDragPoint = useCallback(
    (pageX: number, pageY: number) => {
      lastPageYRef.current = pageY;
      const root = rootRectRef.current;
      const clampedX = Math.max(
        8,
        Math.min(Math.max(8, root.width - GHOST_W - 8), pageX - root.x - GHOST_W / 2),
      );
      const clampedY = Math.max(8, pageY - root.y - GHOST_H * 0.72);
      dragPos.setValue({ x: clampedX, y: clampedY });

      const hit = hitTestWorkspace(pageY);
      if (hit !== hoverWsRef.current) {
        hoverWsRef.current = hit;
        setHoverWs(hit);
        if (hit && draggingRef.current && hit !== draggingRef.current.sourceWs) {
          void Haptics.selectionAsync();
        }
      }
    },
    [dragPos, hitTestWorkspace],
  );

  const endDrag = useCallback(
    (commit: boolean) => {
      clearPendingHold();
      stopAutoScroll();
      const cur = draggingRef.current;
      const targetWs = hoverWsRef.current;
      draggingRef.current = null;
      hoverWsRef.current = null;
      panClaimedRef.current = false;
      setDragging(null);
      setHoverWs(null);
      dragScale.setValue(1);
      if (cur) {
        suppressPressRef.current = true;
        setTimeout(() => {
          suppressPressRef.current = false;
        }, 220);
      }
      if (commit && cur && targetWs && targetWs !== cur.sourceWs) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        void onMoveRef.current(cur.run, targetWs);
      }
    },
    [clearPendingHold, stopAutoScroll, dragScale],
  );

  const handleCardPressIn = useCallback(
    (run: RunRecord, ws: string, title: string, pageX: number, pageY: number) => {
      if (!canMoveWorkspaces || draggingRef.current) return;
      clearPendingHold();
      pendingStartRef.current = { x: pageX, y: pageY };
      pendingTimerRef.current = setTimeout(() => {
        beginDragRef.current(run, ws, title, pageX, pageY);
      }, 230);
    },
    [canMoveWorkspaces, clearPendingHold],
  );

  const handleCardPressOut = useCallback(() => {
    clearPendingHold();
    if (draggingRef.current && !panClaimedRef.current) {
      endDrag(false);
    }
  }, [clearPendingHold, endDrag]);

  const handleCardSelect = useCallback(
    (run: RunRecord) => {
      if (suppressPressRef.current || draggingRef.current) return;
      void Haptics.selectionAsync();
      onSelectRun(run);
    },
    [onSelectRun],
  );

  const handleGripPressOut = useCallback(() => {
    if (draggingRef.current && !panClaimedRef.current) {
      endDrag(false);
    }
  }, [endDrag]);

  const handleNewFooterPress = useCallback(
    (ws: string) => {
      if (draggingRef.current) return;
      void Haptics.selectionAsync();
      onNewInWorkspace(ws);
    },
    [onNewInWorkspace],
  );

  const beginDragRef = useRef<
    (run: RunRecord, sourceWs: string, title: string, pageX: number, pageY: number) => void
  >(() => {});

  const beginDrag = useCallback(
    (run: RunRecord, sourceWs: string, title: string, pageX: number, pageY: number) => {
      if (!canMoveWorkspaces || draggingRef.current) return;
      clearPendingHold();
      const next: DragState = { run, sourceWs, title };
      draggingRef.current = next;
      hoverWsRef.current = sourceWs;
      panClaimedRef.current = false;
      setDragging(next);
      setHoverWs(sourceWs);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

      measureDropTargets();
      lastPageYRef.current = pageY;
      const root = rootRectRef.current;
      const gx =
        root.width > 0
          ? Math.max(8, Math.min(root.width - GHOST_W - 8, pageX - root.x - GHOST_W / 2))
          : Math.max(8, pageX - GHOST_W / 2);
      const gy = Math.max(8, pageY - root.y - GHOST_H * 0.72);
      dragPos.setValue({ x: gx, y: gy });
      dragScale.setValue(0.96);
      Animated.spring(dragScale, {
        toValue: 1.04,
        useNativeDriver: true,
        damping: 18,
        stiffness: 320,
      }).start();

      // Gentle edge auto-scroll so you can drop onto off-screen workspaces
      stopAutoScroll();
      lastMeasureAtRef.current = Date.now();
      autoScrollTimerRef.current = setInterval(() => {
        if (!draggingRef.current) return;
        const sr = scrollRectRef.current;
        if (sr.height <= 0) return;
        const y = lastPageYRef.current;
        const edge = 76;
        let delta = 0;
        if (y < sr.y + edge) {
          delta = -Math.max(4, Math.round(((sr.y + edge - y) / edge) * 14));
        } else if (y > sr.y + sr.height - edge) {
          delta = Math.max(4, Math.round(((y - (sr.y + sr.height - edge)) / edge) * 14));
        }
        if (delta === 0) return;
        const maxOff = Math.max(0, scrollContentHRef.current - sr.height);
        const nextOff = Math.max(0, Math.min(maxOff, scrollOffsetRef.current + delta));
        if (nextOff !== scrollOffsetRef.current) {
          const actualDelta = nextOff - scrollOffsetRef.current;
          scrollOffsetRef.current = nextOff;
          vScrollRef.current?.scrollToOffset({ offset: nextOff, animated: false });
          // Shift cached row rects immediately and throttle native measureInWindow calls to ~120ms
          for (const ws of workspacesRef.current) {
            const rect = wsRectsRef.current[ws];
            if (rect) {
              rect.y -= actualDelta;
            }
          }
          const now = Date.now();
          if (now - lastMeasureAtRef.current >= 120) {
            lastMeasureAtRef.current = now;
            measureDropTargets();
          }
          const hit = hitTestWorkspace(y);
          if (hit !== hoverWsRef.current) {
            hoverWsRef.current = hit;
            setHoverWs(hit);
          }
        }
      }, 18);
    },
    [canMoveWorkspaces, clearPendingHold, measureDropTargets, dragPos, dragScale, stopAutoScroll, hitTestWorkspace],
  );
  beginDragRef.current = beginDrag;

  useEffect(() => {
    return () => {
      clearPendingHold();
      stopAutoScroll();
    };
  }, [clearPendingHold, stopAutoScroll]);

  const rootPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponderCapture: (evt) => {
        if (draggingRef.current) return true;
        const touches = evt.nativeEvent.touches;
        if (touches && touches.length === 2) {
          const d = Math.hypot(
            touches[0].pageX - touches[1].pageX,
            touches[0].pageY - touches[1].pageY,
          );
          clearPendingHold();
          pinchOutStartRef.current = d;
          pinchOutDeltaRef.current = 0;
          pinchOutProgressRef.current = 1;
          pinchOutLastTimeRef.current = Date.now();
          pinchOutVelRef.current = 0;
          pinchOutDetentRef.current = false;
          pinchOutActiveRef.current = true;
          return true;
        }
        return false;
      },
      onMoveShouldSetPanResponderCapture: (evt, gs) => {
        if (draggingRef.current) return true;
        const touches = evt.nativeEvent.touches;
        if (touches && touches.length === 2) {
          const d = Math.hypot(
            touches[0].pageX - touches[1].pageX,
            touches[0].pageY - touches[1].pageY,
          );
          if (pinchOutStartRef.current === null) {
            clearPendingHold();
            pinchOutStartRef.current = d;
            pinchOutDeltaRef.current = 0;
            pinchOutProgressRef.current = 1;
            pinchOutLastTimeRef.current = Date.now();
            pinchOutVelRef.current = 0;
            pinchOutDetentRef.current = false;
            pinchOutActiveRef.current = true;
          }
          return true;
        }
        pinchOutStartRef.current = null;
        if (pendingStartRef.current) {
          const dx = evt.nativeEvent.pageX - pendingStartRef.current.x;
          const dy = evt.nativeEvent.pageY - pendingStartRef.current.y;
          if (Math.hypot(dx, dy) > 10 || Math.hypot(gs.dx, gs.dy) > 10) {
            clearPendingHold();
          }
        }
        return false;
      },
      onPanResponderTerminationRequest: () => !pinchOutActiveRef.current && !draggingRef.current,
      onPanResponderGrant: (evt) => {
        if (pinchOutActiveRef.current) return;
        panClaimedRef.current = true;
        measureDropTargets();
        updateDragPoint(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
      },
      onPanResponderMove: (evt) => {
        if (pinchOutActiveRef.current) {
          const touches = evt.nativeEvent.touches;
          if (!touches || touches.length < 2) return;
          if (pinchOutStartRef.current !== null) {
            const d = Math.hypot(
              touches[0].pageX - touches[1].pageX,
              touches[0].pageY - touches[1].pageY,
            );
            const dd = Math.max(0, d - pinchOutStartRef.current);
            pinchOutDeltaRef.current = dd;
            // Drive unified overviewProgress 1.0 -> 0.25 continuously 1:1 with finger spread
            const raw = Math.min(1, dd / 155);
            const nextProgress = 1 - 0.75 * (1 - Math.pow(1 - raw, 1.3));
            const now = Date.now();
            const dt = Math.max(8, now - pinchOutLastTimeRef.current) / 1000;
            const instVel = (nextProgress - pinchOutProgressRef.current) / dt;
            pinchOutVelRef.current = pinchOutVelRef.current * 0.45 + instVel * 0.55;
            pinchOutLastTimeRef.current = now;
            pinchOutProgressRef.current = nextProgress;
            onPinchOutProgressRef.current?.(nextProgress);
            const ready = dd >= 26 || nextProgress <= 0.8;
            if (ready && !pinchOutDetentRef.current) {
              pinchOutDetentRef.current = true;
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            } else if (!ready) {
              pinchOutDetentRef.current = false;
            }
          }
          return;
        }
        if (!draggingRef.current) return;
        updateDragPoint(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
      },
      onPanResponderRelease: () => {
        if (pinchOutActiveRef.current) {
          const dd = pinchOutDeltaRef.current;
          const vel = pinchOutVelRef.current;
          const shouldZoomIn = dd >= 24 || (dd >= 10 && vel < -0.55);
          pinchOutActiveRef.current = false;
          pinchOutStartRef.current = null;
          pinchOutDeltaRef.current = 0;
          pinchOutProgressRef.current = 1;
          pinchOutVelRef.current = 0;
          pinchOutDetentRef.current = false;
          if (onPinchOutEndRef.current) {
            onPinchOutEndRef.current(shouldZoomIn, vel);
          } else if (shouldZoomIn) {
            onCloseRef.current();
          }
          return;
        }
        endDrag(true);
      },
      onPanResponderTerminate: () => {
        if (pinchOutActiveRef.current) {
          pinchOutActiveRef.current = false;
          pinchOutStartRef.current = null;
          pinchOutDeltaRef.current = 0;
          pinchOutProgressRef.current = 1;
          pinchOutVelRef.current = 0;
          pinchOutDetentRef.current = false;
          onPinchOutEndRef.current?.(false, 0);
          return;
        }
        endDrag(false);
      },
    }),
  ).current;

  return (
    <View
      ref={rootRef}
      style={[
        styles.wrap,
        { backgroundColor: theme.bg },
      ]}
      onLayout={() => {
        rootRef.current?.measureInWindow((x, y, width, height) => {
          rootRectRef.current = { x, y, width, height };
        });
      }}
      {...rootPan.panHandlers}
    >
      {/* Slim Home List Header + Instant Search & Filter Bar */}
      <View style={[styles.head, { borderBottomColor: theme.border }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.title, { color: theme.text }]}>Home</Text>
          <Text
            style={[
              styles.sub,
              { color: dragging ? theme.accent : theme.textMuted },
            ]}
            numberOfLines={1}
          >
            {dragging
              ? hoverWs && hoverWs !== dragging.sourceWs
                ? `Release to move to ${hoverWs === "home" ? "Home" : `/${hoverWs}`}`
                : "Drag onto any workspace row to move"
              : `${workspaces.length} workspaces · ${activeRuns.length} threads`}
          </Text>
        </View>
        {onOpenHomeBoard && (
          <View style={[styles.densityToggle, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
            <Pressable
              style={({ pressed }) => [styles.densityBtn, pressStyle(pressed, 0.94)]}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel="Switch Home to Board view"
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenHomeBoard();
              }}
            >
              <Text style={[styles.densityTxt, { color: theme.textMuted }]}>Board</Text>
            </Pressable>
            <View style={[styles.densityBtn, { backgroundColor: theme.bgElevated }]}>
              <Text style={[styles.densityTxt, { color: theme.text }]}>List</Text>
            </View>
          </View>
        )}
        <Pressable
          style={({ pressed }) => [
            styles.doneBtn,
            { borderColor: theme.borderStrong, backgroundColor: theme.bgCard },
            pressStyle(pressed, 0.94),
          ]}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Close Home List"
          onPress={() => {
            void Haptics.selectionAsync();
            onClose();
          }}
        >
          <Text style={[styles.doneTxt, { color: theme.text }]}>Done</Text>
        </Pressable>
      </View>

      {/* Instant Search + 4 Clear State Pills + Type Filter Dropdown */}
      <View style={[styles.filterBar, { borderBottomColor: theme.border }]}>
        <View style={[styles.searchRow, { backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}>
          <TextInput
            style={[styles.searchInput, { color: theme.text }]}
            value={query}
            onChangeText={setQuery}
            placeholder="Filter threads, workspaces, terminals…"
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {query.length > 0 && (
            <Pressable hitSlop={8} onPress={() => setQuery("")}>
              <Text style={{ color: theme.textMuted, fontSize: 15, paddingHorizontal: 6 }}>×</Text>
            </Pressable>
          )}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterChipsRow}>
          {OVERVIEW_STATE_PILLS.map((st) => {
            const on = stateFilter === st.id;
            const cnt = stateCounts[st.id];
            return (
              <ChipPill
                key={st.id}
                label={cnt > 0 || st.id === "all" ? `${st.label} ${cnt}` : st.label}
                active={on}
                size="sm"
                haptic
                style={!on ? { backgroundColor: theme.bgCard } : undefined}
                onPress={() => setStateFilter(on && st.id !== "all" ? "all" : st.id)}
              />
            );
          })}
          <ChipPill
            label={
              kindFilter === "all"
                ? "Type: All ▾"
                : `Type: ${tileKindShortLabel(kindFilter)} ▾`
            }
            active={kindFilter !== "all"}
            size="sm"
            haptic
            style={kindFilter === "all" ? { backgroundColor: theme.bgCard } : undefined}
            onPress={() => setKindSheetOpen(true)}
          />
          <ChipPill
            label={compactMode ? "Layout: Compact" : "Layout: Cards"}
            active={false}
            tone="neutral"
            size="sm"
            haptic
            style={{ backgroundColor: theme.bgCard }}
            onPress={() => setCompactMode(!compactMode)}
          />
        </ScrollView>
      </View>

      {/* Vertical Stack of Horizontal Workspace Strips */}
      <View
        ref={scrollWrapRef}
        style={{ flex: 1 }}
        onLayout={() => {
          scrollWrapRef.current?.measureInWindow((_x, y, _w, height) => {
            if (height > 0) scrollRectRef.current = { y, height };
          });
        }}
      >
      <FlatList
        ref={vScrollRef}
        data={filteredRows}
        keyExtractor={(row) => row.ws}
        scrollEnabled={!dragging}
        scrollEventThrottle={16}
        windowSize={5}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        onContentSizeChange={(_w, h) => {
          scrollContentHRef.current = h;
        }}
        onScroll={(e) => {
          scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
        }}
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              void Haptics.selectionAsync();
              onRefresh();
            }}
            tintColor={theme.accent}
            colors={[theme.accent]}
          />
        }
        renderItem={({ item: row }) => {
          const { ws, wsRuns, wsPanes, runningCnt, warnCnt, failedCnt, finishedCount } = row;
          const isHome = ws === "home";
          const isDropHover = Boolean(dragging && hoverWs === ws && dragging.sourceWs !== ws);
          const isDropCandidate = Boolean(dragging && dragging.sourceWs !== ws);
          const totalItems = wsRuns.length + wsPanes.length;
          return (
            <View
              ref={(el) => {
                wsRowRefs.current[ws] = el;
              }}
              style={[
                styles.wsSection,
                isDropCandidate && [styles.wsSectionDrag, { borderColor: theme.border }],
                isDropHover && {
                  borderColor: theme.accent,
                  backgroundColor: theme.accentBg,
                },
              ]}
            >
              <View style={styles.wsHead}>
                <View style={styles.wsHeadLeft}>
                  <Text style={[styles.wsLabel, { color: isDropHover ? theme.accent : theme.text }]}>
                    {isHome ? "Home" : `/${ws}`}
                  </Text>
                  <Text style={[styles.wsCount, { color: theme.textMuted }]}>
                    {totalItems}
                  </Text>
                  {isDropHover ? (
                    <View style={[styles.dropPill, { backgroundColor: theme.accent }]}>
                      <Text style={[styles.dropPillTxt, { color: theme.accentText }]}>Drop here</Text>
                    </View>
                  ) : (() => {
                    const pills: Array<{ key: string; bg: string; color: string; active: boolean; label: string }> = [];
                    if (warnCnt > 0) {
                      pills.push({
                        key: "input",
                        bg: theme.warnBg,
                        color: theme.warn,
                        active: isVisible,
                        label: `${warnCnt} input`,
                      });
                    }
                    if (failedCnt > 0) {
                      pills.push({
                        key: "failed",
                        bg: theme.errBg,
                        color: theme.err,
                        active: false,
                        label: `${failedCnt} failed`,
                      });
                    }
                    if (pills.length === 0 && runningCnt > 0) {
                      pills.push({
                        key: "working",
                        bg: theme.accentBg,
                        color: theme.accent,
                        active: isVisible,
                        label: `${runningCnt} working`,
                      });
                    }
                    return pills.length > 0 ? (
                      <>
                        {pills.map((pill) => (
                          <View
                            key={pill.key}
                            style={[styles.livePill, { backgroundColor: pill.bg, flexDirection: "row", alignItems: "center", gap: 5 }]}
                          >
                            <PulseDot color={pill.color} size={6} active={pill.active} />
                            <Text style={[styles.livePillTxt, { color: pill.color }]}>{pill.label}</Text>
                          </View>
                        ))}
                      </>
                    ) : null;
                  })()}
                </View>
                {!dragging && (
                  <View style={styles.wsQuickTools}>
                    {(
                      [
                        { tool: "terminal" as const, label: ">_", mono: true },
                        ...(!isHome
                          ? [
                              { tool: "diff" as const, label: "Diff", mono: false },
                              { tool: "files" as const, label: "Files", mono: false },
                            ]
                          : []),
                      ]
                    ).map((q) => (
                      <Pressable
                        key={q.tool}
                        hitSlop={4}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${q.tool} in ${isHome ? "Home" : ws}`}
                        style={({ pressed }) => [
                          styles.wsToolChip,
                          { borderColor: theme.border, backgroundColor: theme.bgCard },
                          pressStyle(pressed, 0.94),
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onOpenToolForWorkspace(ws, q.tool);
                        }}
                      >
                        <Text
                          style={[
                            styles.wsToolTxt,
                            { color: theme.textSoft, fontFamily: q.mono ? MONO_FONT : undefined },
                          ]}
                        >
                          {q.label}
                        </Text>
                      </Pressable>
                    ))}
                    {onSweepWorkspace && finishedCount > 0 && (
                      <Pressable
                        hitSlop={4}
                        accessibilityRole="button"
                        accessibilityLabel={`Sweep ${finishedCount} finished thread${finishedCount === 1 ? "" : "s"} in ${ws}`}
                        style={({ pressed }) => [
                          styles.wsToolChip,
                          { borderColor: theme.ok, backgroundColor: theme.bgCard, marginRight: 2 },
                          pressStyle(pressed, 0.94),
                        ]}
                        onPress={() => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          onSweepWorkspace(ws);
                        }}
                      >
                        <Text style={[styles.wsToolTxt, { color: theme.ok }]}>Sweep {finishedCount}</Text>
                      </Pressable>
                    )}
                    <Pressable
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel={`New thread in ${isHome ? "Home" : ws}`}
                      style={({ pressed }) => [
                        styles.wsToolChip,
                        { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                        pressStyle(pressed, 0.94),
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onNewInWorkspace(ws);
                      }}
                    >
                      <Text style={[styles.wsToolTxt, { color: theme.accent }]}>+</Text>
                    </Pressable>
                  </View>
                )}
              </View>

              {compactMode ? (
                <View style={styles.compactGrid}>
                  {wsRuns.map((run) => {
                    const focused = !activePaneId && activeRunId === run.id;
                    const title =
                      (run.title || "").trim() || cleanSnippet(run.prompt).slice(0, 36) || "Untitled";
                    const kind: MobileTileKind = run.thread_kind === "side" ? "side" : "chat";
                    const st = classifyMobileRunState(run);
                    const isUnread = Boolean(unreadRunIds?.[run.id]);
                    const stColor = runStatusToneColor(computeRunStatusTone(run), theme);
                    const childInfo = childIndex.get(run.id);
                    return (
                      <Pressable
                        key={run.id}
                        style={({ pressed }) => [
                          styles.compactTile,
                          {
                            backgroundColor: focused ? theme.bgElevated : theme.bgCard,
                            borderColor: focused ? theme.accent : theme.borderStrong,
                          },
                          pressStyle(pressed, 0.96),
                        ]}
                        onPressIn={(evt) => {
                          if (!canMoveWorkspaces || draggingRef.current) return;
                          const { pageX, pageY } = evt.nativeEvent;
                          clearPendingHold();
                          pendingStartRef.current = { x: pageX, y: pageY };
                          pendingTimerRef.current = setTimeout(() => {
                            beginDrag(run, ws, title, pageX, pageY);
                          }, 230);
                        }}
                        onPressOut={() => {
                          clearPendingHold();
                          if (draggingRef.current && !panClaimedRef.current) {
                            endDrag(false);
                          }
                        }}
                        onPress={() => {
                          if (suppressPressRef.current || draggingRef.current) return;
                          void Haptics.selectionAsync();
                          onSelectRun(run);
                        }}
                      >
                        <Text style={[styles.tileKind, { color: kind === "side" ? theme.accent : theme.textDim, borderColor: theme.border }]}>
                          {tileKindShortLabel(kind)}
                        </Text>
                        <Text style={[styles.tileTitle, { color: theme.text }]} numberOfLines={1}>
                          {title}
                        </Text>
                        {isUnread && <StatusDot color={theme.accent} size={6} />}
                        {childInfo && childInfo.total > 0 && (
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 3,
                              paddingHorizontal: 5,
                              paddingVertical: 1,
                              borderRadius: 999,
                              backgroundColor:
                                childInfo.liveSubs > 0 ? theme.accentBg : theme.bgElevated,
                            }}
                          >
                            {childInfo.liveSubs > 0 && (
                              <PulseDot color={theme.accent} size={5} active={isVisible} />
                            )}
                            <Text
                              style={{
                                fontSize: 10,
                                fontWeight: "700",
                                fontFamily: MONO_FONT,
                                color: childInfo.liveSubs > 0 ? theme.accent : theme.textMuted,
                              }}
                            >
                              ↳{childInfo.total}
                            </Text>
                          </View>
                        )}
                        {st ? (
                          <Text style={[styles.tileState, { color: stColor }]}>{st}</Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                  {wsPanes.map((pane) => {
                    const focused = activePaneId === pane.id;
                    const badge = tileKindShortLabel(paneKindToBadge(pane.kind));
                    return (
                      <Pressable
                        key={pane.id}
                        style={({ pressed }) => [
                          styles.compactTile,
                          {
                            backgroundColor: focused ? theme.bgElevated : theme.bgCard,
                            borderColor: focused ? theme.accent : theme.borderStrong,
                          },
                          pressStyle(pressed, 0.96),
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onSelectPane?.(pane);
                        }}
                      >
                        <Text style={[styles.tileKind, { color: theme.ok, borderColor: theme.border }]}>
                          {badge}
                        </Text>
                        <Text style={[styles.tileTitle, { color: theme.text }]} numberOfLines={1}>
                          {pane.title}
                        </Text>
                        {onClosePane && (
                          <Pressable
                            hitSlop={6}
                            accessibilityRole="button"
                            accessibilityLabel={`Close ${pane.title}`}
                            style={styles.compactCloseBtn}
                            onPress={(e) => {
                              e.stopPropagation?.();
                              void Haptics.selectionAsync();
                              onClosePane(pane);
                            }}
                          >
                            <Text style={{ color: theme.textDim, fontSize: 15 }}>×</Text>
                          </Pressable>
                        )}
                      </Pressable>
                    );
                  })}
                  {totalItems === 0 && (
                    <Pressable
                      style={[styles.compactTile, { borderStyle: "dashed", borderColor: theme.border, backgroundColor: "transparent" }]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onNewInWorkspace(ws);
                      }}
                    >
                      <Text style={[styles.tileTitle, { color: theme.textMuted }]}>+ New chat</Text>
                    </Pressable>
                  )}
                </View>
              ) : (
                <OverviewCardStrip
                  ws={ws}
                  isHome={isHome}
                  wsRuns={wsRuns}
                  wsPanes={wsPanes}
                  childIndex={childIndex}
                  activeRunId={activeRunId}
                  activePaneId={activePaneId}
                  unreadRunIds={unreadRunIds}
                  isVisible={isVisible}
                  isDragging={Boolean(dragging)}
                  draggingRunId={dragging?.run.id ?? null}
                  canMoveWorkspaces={canMoveWorkspaces}
                  onSelectRun={handleCardSelect}
                  onSelectPane={onSelectPane}
                  onClosePane={onClosePane}
                  onSnoozeRun={onSnoozeRun}
                  onSettleRun={onSettleRun}
                  onPressInCard={handleCardPressIn}
                  onPressOutCard={handleCardPressOut}
                  onBeginDragCard={beginDrag}
                  onPressOutGrip={handleGripPressOut}
                  onPressNewFooter={handleNewFooterPress}
                />
              )}
            </View>
          );
        }}
      />
      </View>

      {/* Floating Drag Ghost Card */}
      {dragging && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ghostCard,
            {
              backgroundColor: theme.bgElevated,
              borderColor:
                hoverWs && hoverWs !== dragging.sourceWs ? theme.accent : theme.borderStrong,
              transform: [
                { translateX: dragPos.x },
                { translateY: dragPos.y },
                { scale: dragScale },
              ],
            },
          ]}
        >
          <View style={styles.ghostTop}>
            <Text style={[styles.ghostTitle, { color: theme.text }]} numberOfLines={1}>
              {dragging.title}
            </Text>
          </View>
          <View style={styles.ghostMeta}>
            <Text style={[styles.ghostWs, { color: theme.textMuted }]} numberOfLines={1}>
              {dragging.sourceWs === "home" ? "Home" : `/${dragging.sourceWs}`}
            </Text>
            {hoverWs && hoverWs !== dragging.sourceWs ? (
              <View style={[styles.ghostTargetPill, { backgroundColor: theme.accent }]}>
                <Text style={[styles.ghostTargetTxt, { color: theme.accentText }]} numberOfLines={1}>
                  → {hoverWs === "home" ? "Home" : `/${hoverWs}`}
                </Text>
              </View>
            ) : (
              <Text style={[styles.ghostHint, { color: theme.textDim }]}>Move to row…</Text>
            )}
          </View>
        </Animated.View>
      )}
      {/* Type / Kind Filter Sheet */}
      <SheetModal visible={kindSheetOpen} onClose={() => setKindSheetOpen(false)}>
        <SheetHeader
          title="Filter by Type"
          subtitle="Show threads or open workspace tools"
          onClose={() => setKindSheetOpen(false)}
        />
        <ScrollView style={{ marginTop: 10 }} contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {TILE_KIND_OPTIONS.map((opt) => {
            const count = opt.id === "all" ? stateCounts.all : kindCounts[opt.id];
            const selected = kindFilter === opt.id;
            if (opt.id !== "all" && count === 0 && !selected) return null;
            return (
              <SheetActionRow
                key={opt.id}
                label={opt.label}
                highlighted={selected}
                tone={selected ? "accent" : "default"}
                trailing={selected ? `${count} · ✓` : String(count)}
                haptic
                onPress={() => {
                  setKindFilter(opt.id);
                  setKindSheetOpen(false);
                }}
              />
            );
          })}
        </ScrollView>
      </SheetModal>
    </View>
  );
  },
  (prev, next) => {
    if (!prev.isVisible && !next.isVisible) return true;
    return (
      prev.isVisible === next.isVisible &&
      prev.runs === next.runs &&
      prev.workspaces === next.workspaces &&
      prev.activeRunId === next.activeRunId &&
      prev.unreadRunIds === next.unreadRunIds &&
      prev.nowTick === next.nowTick &&
      prev.workspacePanesByWs === next.workspacePanesByWs &&
      prev.activePaneId === next.activePaneId &&
      prev.compactMode === next.compactMode &&
      prev.onCompactModeChange === next.onCompactModeChange &&
      prev.refreshing === next.refreshing &&
      prev.onRefresh === next.onRefresh &&
      prev.onSelectRun === next.onSelectRun &&
      prev.onSelectPane === next.onSelectPane &&
      prev.onSettleRun === next.onSettleRun &&
      prev.onSnoozeRun === next.onSnoozeRun &&
      prev.onSweepWorkspace === next.onSweepWorkspace &&
      prev.onNewInWorkspace === next.onNewInWorkspace &&
      prev.onOpenToolForWorkspace === next.onOpenToolForWorkspace &&
      prev.onOpenHomeBoard === next.onOpenHomeBoard &&
      prev.onClose === next.onClose &&
      prev.onPinchOutProgress === next.onPinchOutProgress &&
      prev.onPinchOutEnd === next.onPinchOutEnd
    );
  },
);

const styles = StyleSheet.create({
  wrap: { flex: 1, position: "relative" },
  densityToggle: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: 8,
    padding: 2,
    marginRight: 8,
  },
  densityBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  densityTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  filterBar: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    height: 36,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  filterChipsRow: {
    gap: 6,
    paddingRight: 10,
  },
  compactGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingHorizontal: 14,
    paddingBottom: 6,
  },
  compactTile: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    maxWidth: "100%",
  },
  compactCloseBtn: {
    minWidth: 36,
    minHeight: 36,
    marginRight: -8,
    marginVertical: -4,
    alignItems: "center",
    justifyContent: "center",
  },
  tileKind: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: "600",
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tileTitle: {
    fontSize: 12.5,
    fontWeight: "500",
    maxWidth: 180,
  },
  tileState: {
    fontSize: 11,
    fontWeight: "600",
  },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 16, fontWeight: "700" },
  sub: { fontSize: 11.5, marginTop: 1 },
  doneBtn: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  doneTxt: { fontSize: 12.5, fontWeight: "600" },
  scroll: { paddingVertical: 12, gap: 14 },
  wsSection: { gap: 8, paddingVertical: 4, borderRadius: 14, borderWidth: 1.5, borderColor: "transparent" },
  wsSectionDrag: { marginHorizontal: 6, paddingVertical: 8 },
  wsHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
  },
  wsHeadLeft: { flexDirection: "row", alignItems: "center", gap: 7 },
  wsLabel: { fontSize: 13.5, fontWeight: "700" },
  wsCount: { fontSize: 11, fontFamily: MONO_FONT },
  livePill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 },
  livePillTxt: { fontSize: 10, fontWeight: "700" },
  dropPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  dropPillTxt: { fontSize: 10, fontWeight: "700" },
  wsQuickTools: { flexDirection: "row", alignItems: "center", gap: 6 },
  wsToolChip: {
    minWidth: 36,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  wsToolTxt: { fontSize: 11.5, fontWeight: "600" },
  stripRow: { paddingHorizontal: 14 },
  miniCard: {
    width: 214,
    height: 146,
    marginRight: 10,
    borderRadius: 14,
    borderWidth: 1,
    padding: 11,
    justifyContent: "space-between",
  },
  miniCardLifted: {
    opacity: 0.3,
    borderStyle: "dashed",
  },
  miniCardTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  miniTitle: { fontSize: 12.5, fontWeight: "600", flex: 1 },
  cardCloseBtn: {
    minWidth: 36,
    minHeight: 36,
    marginRight: -8,
    marginVertical: -8,
    alignItems: "center",
    justifyContent: "center",
  },
  dragGripBtn: {
    minWidth: 36,
    minHeight: 36,
    marginRight: -8,
    marginVertical: -8,
    alignItems: "center",
    justifyContent: "center",
  },
  dragGripTxt: { fontSize: 13, fontWeight: "700", letterSpacing: -1 },
  miniSnippet: { fontSize: 11.5, lineHeight: 16, marginTop: 4, flex: 1 },
  miniCardFoot: { flexDirection: "row", alignItems: "center", flexWrap: "nowrap", gap: 6, marginTop: 6 },
  miniTag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, maxWidth: 100 },
  miniTagTxt: { fontSize: 10, fontWeight: "600", fontFamily: MONO_FONT },
  cardActionBtn: {
    minWidth: 36,
    minHeight: 36,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  cardActionTxt: { fontSize: 12, fontWeight: "700" },
  addSlot: {
    width: 84,
    height: 146,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  addPlus: { fontSize: 22, fontWeight: "500" },
  addLbl: { fontSize: 11, fontWeight: "500" },
  ghostCard: {
    position: "absolute",
    top: 0,
    left: 0,
    width: GHOST_W,
    minHeight: GHOST_H,
    borderRadius: 14,
    borderWidth: 1.5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    justifyContent: "space-between",
    gap: 8,
    zIndex: 40,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
  },
  ghostTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  ghostTitle: { fontSize: 13, fontWeight: "700", flex: 1 },
  ghostMeta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  ghostWs: { fontSize: 11, fontFamily: MONO_FONT },
  ghostHint: { fontSize: 11, fontWeight: "500" },
  ghostTargetPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, maxWidth: 126 },
  ghostTargetTxt: { fontSize: 11, fontWeight: "700", fontFamily: MONO_FONT },
});
