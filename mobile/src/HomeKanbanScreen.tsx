import {
  buildKanbanBoard,
  formatWakeCountdown,
  HOME_WORKSPACE,
  KANBAN_COLUMNS,
  pickDefaultKanbanColumn,
  type KanbanCard,
  type KanbanColumnId,
  type KanbanSubItem,
} from "@duet/core/kanban";
import { formatAgo } from "@duet/core/triage";
import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBackHandler } from "./backHandlerStack";
import { useMobileActions } from "./MobileContexts";
import {
  computeNextDockAutoHidden,
  listNonEmptyOtherColumns,
  pickSmartKanbanColumn,
} from "./mobileNavHelpers";
import { runStatusToneColor } from "./runFilters";
import { MONO_FONT, type ThemePalette, useTheme } from "./theme";
import type { RunDetailResponse, RunRecord } from "./types";
import { ChipPill, contrastOnFill, pressStyle, PulseDot, StatusDot } from "./ui";

const MOBILE_COLUMN_ORDER: readonly KanbanColumnId[] = [
  "needs_you",
  "working",
  "queued",
  "ready",
  "done",
];

const kanbanCardKeyExtractor = (item: KanbanCard) => item.id;

const COLUMN_META_MAP = Object.fromEntries(
  KANBAN_COLUMNS.map((c) => [c.id, c]),
) as Record<KanbanColumnId, (typeof KANBAN_COLUMNS)[number]>;

function columnAccentColor(col: KanbanColumnId, theme: ThemePalette): string {
  switch (col) {
    case "needs_you":
      return theme.warn;
    case "working":
      return theme.accent;
    case "queued":
      return theme.textSoft;
    case "ready":
      return theme.ok;
    case "done":
      return theme.textDim;
  }
}

function cardStatusBadge(
  card: KanbanCard,
  theme: ThemePalette,
): { label: string; color: string; bg: string } | null {
  const st = (card.status || "").toLowerCase();
  if (st === "waiting_approval") {
    return { label: "Approval", color: theme.warn, bg: theme.warnBg };
  }
  if (st === "waiting_input" || st === "needs_input" || st === "paused") {
    return { label: "Needs input", color: theme.warn, bg: theme.warnBg };
  }
  if (card.lifecycle === "failed") {
    return { label: "Failed", color: theme.err, bg: theme.errBg };
  }
  if (card.lifecycle === "limited") {
    return { label: "Rate limited", color: theme.warn, bg: theme.warnBg };
  }
  if (card.lifecycle === "woke") {
    return { label: "Woke", color: theme.warn, bg: theme.warnBg };
  }
  if (card.lifecycle === "working") {
    return { label: "Working", color: theme.accent, bg: theme.accentBg };
  }
  if (card.isSnoozed) {
    return {
      label: `Snoozed · ${formatWakeCountdown(card.snoozedUntil)}`,
      color: theme.textMuted,
      bg: theme.bgElevated,
    };
  }
  if (card.unread) {
    return { label: "Unread", color: theme.warn, bg: theme.warnBg };
  }
  return null;
}

function subItemGlyph(kind: KanbanSubItem["kind"]): string {
  switch (kind) {
    case "subagent":
      return "↳";
    case "side":
    case "side_draft":
      return "⑂";
    case "term":
      return ">_";
    case "diff":
      return "±";
    case "files":
      return "▤";
    case "pr":
      return "⎇";
  }
}

interface KanbanCardRowProps {
  card: KanbanCard;
  nowMs: number;
  approving: boolean;
  onPressCard: (card: KanbanCard) => void;
  onLongPressCard: (card: KanbanCard) => void;
  onPressSubItem: (sub: KanbanSubItem) => void;
  onApprove: (run: RunRecord) => void;
  onSettle: (run: RunRecord) => void;
  onSnooze: (run: RunRecord) => void;
  onWake: (run: RunRecord) => void;
  onReopen: (run: RunRecord) => void;
  onSuppressStageHold?: () => void;
}

const KanbanCardRow = memo(function KanbanCardRow({
  card,
  nowMs,
  approving,
  onPressCard,
  onLongPressCard,
  onPressSubItem,
  onApprove,
  onSettle,
  onSnooze,
  onWake,
  onReopen,
  onSuppressStageHold,
}: KanbanCardRowProps) {
  const { theme } = useTheme();
  const [subsExpanded, setSubsExpanded] = useState(false);

  const run = card.run;
  const st = (card.status || "").toLowerCase();
  const isApproval = st === "waiting_approval";
  const isLive = card.lifecycle === "working" || isApproval || card.lifecycle === "input";
  const dotColor = runStatusToneColor(card.tone, theme);
  const badge = cardStatusBadge(card, theme);

  const railColor =
    card.lifecycle === "failed"
      ? theme.err
      : card.column === "needs_you"
        ? theme.warn
        : card.column === "working"
          ? theme.accent
          : "transparent";

  const visibleSubs = subsExpanded ? card.subItems : card.subItems.slice(0, 3);
  const hiddenSubCount = Math.max(0, card.subItems.length - visibleSubs.length);

  return (
    <Pressable
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: theme.bgCard,
          borderColor:
            isApproval || card.lifecycle === "failed"
              ? railColor
              : card.column === "working"
                ? theme.accentBorder
                : theme.border,
          borderLeftColor: railColor === "transparent" ? theme.border : railColor,
          borderLeftWidth: railColor === "transparent" ? 1 : 3,
        },
        pressStyle(pressed, 0.985),
      ]}
      onTouchStart={() => {
        onSuppressStageHold?.();
      }}
      onPressIn={() => {
        onSuppressStageHold?.();
      }}
      onPress={() => {
        void Haptics.selectionAsync();
        onPressCard(card);
      }}
      onLongPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onLongPressCard(card);
      }}
    >
      {/* Top meta row: status dot · workspace · provider · age */}
      <View style={styles.cardMetaRow}>
        {isLive ? (
          <PulseDot color={dotColor} size={7} active />
        ) : (
          <StatusDot color={dotColor} size={7} />
        )}
        <View
          style={[
            styles.wsPill,
            { backgroundColor: theme.bgElevated, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.wsPillTxt, { color: theme.textSoft }]} numberOfLines={1}>
            {card.workspace === HOME_WORKSPACE ? "Home" : `/${card.workspace}`}
          </Text>
        </View>
        {card.provider ? (
          <Text style={[styles.providerTxt, { color: theme.textDim }]} numberOfLines={1}>
            {card.provider}
          </Text>
        ) : null}
        {card.pinned ? (
          <Text style={[styles.pinBadge, { color: theme.accent }]}>★</Text>
        ) : null}
        <View style={{ flex: 1 }} />
        {card.updatedAt > 0 && (
          <Text style={[styles.ageTxt, { color: theme.textDim }]}>
            {formatAgo(card.updatedAt, nowMs)}
          </Text>
        )}
        {run && (
          <Pressable
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`Actions for ${card.title}`}
            style={({ pressed }) => [
              styles.cardMoreBtn,
              pressStyle(pressed, 0.9),
            ]}
            onPress={(e) => {
              e.stopPropagation?.();
              void Haptics.selectionAsync();
              onLongPressCard(card);
            }}
          >
            <Text style={[styles.cardMoreTxt, { color: theme.textMuted }]}>⋯</Text>
          </Pressable>
        )}
      </View>

      {/* Title */}
      <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={2}>
        {card.title}
      </Text>

      {/* Snippet */}
      {card.snippet ? (
        <Text style={[styles.cardSnippet, { color: theme.textMuted }]} numberOfLines={2}>
          {card.snippet}
        </Text>
      ) : null}

      {/* Status badge + worktree branch */}
      {(badge || card.branch) && (
        <View style={styles.badgeRow}>
          {badge && (
            <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
              <Text style={[styles.statusBadgeTxt, { color: badge.color }]}>
                {badge.label}
              </Text>
            </View>
          )}
          {card.branch ? (
            <View
              style={[
                styles.branchPill,
                { backgroundColor: theme.bgElevated, borderColor: theme.border },
              ]}
            >
              <Text style={[styles.branchTxt, { color: theme.textMuted }]} numberOfLines={1}>
                ⎇ {card.branch}
              </Text>
            </View>
          ) : null}
        </View>
      )}

      {/* Nested Sub-Item Tree (subagents & side chats) */}
      {card.subItems.length > 0 && (
        <View style={[styles.subTree, { borderTopColor: theme.border }]}>
          {visibleSubs.map((sub, idx) => {
            const isLast = idx === visibleSubs.length - 1 && hiddenSubCount === 0;
            const subColor = runStatusToneColor(sub.tone, theme);
            return (
              <Pressable
                key={`${sub.kind}:${sub.id}`}
                style={({ pressed }) => [
                  styles.subRow,
                  { backgroundColor: pressed ? theme.bgElevated : "transparent" },
                ]}
                onPress={(e) => {
                  e.stopPropagation();
                  void Haptics.selectionAsync();
                  onPressSubItem(sub);
                }}
              >
                <Text style={[styles.subBranchGlyph, { color: theme.textDim }]}>
                  {isLast ? "└─" : "├─"}
                </Text>
                {sub.isLive ? (
                  <PulseDot color={subColor} size={6} active />
                ) : (
                  <StatusDot color={subColor} size={6} />
                )}
                <Text style={[styles.subKindGlyph, { color: theme.textMuted }]}>
                  {subItemGlyph(sub.kind)}
                </Text>
                <Text style={[styles.subLabel, { color: theme.textSoft }]} numberOfLines={1}>
                  {sub.label}
                </Text>
                {sub.unread && (
                  <View style={[styles.subUnreadDot, { backgroundColor: theme.warn }]} />
                )}
              </Pressable>
            );
          })}
          {hiddenSubCount > 0 && (
            <Pressable
              style={styles.subExpandBtn}
              onPress={(e) => {
                e.stopPropagation();
                void Haptics.selectionAsync();
                setSubsExpanded(true);
              }}
            >
              <Text style={[styles.subExpandTxt, { color: theme.accent }]}>
                +{hiddenSubCount} more
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {/* One-tap inline action bar */}
      {run && (
        <View style={[styles.cardActions, { borderTopColor: theme.border }]}>
          {isApproval && (
            <Pressable
              disabled={approving}
              style={({ pressed }) => [
                styles.actBtnPrimary,
                { backgroundColor: theme.warn, opacity: approving ? 0.6 : 1 },
                pressStyle(pressed, 0.95),
              ]}
              onPress={(e) => {
                e.stopPropagation();
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                onApprove(run);
              }}
            >
              <Text style={[styles.actBtnPrimaryTxt, { color: contrastOnFill(theme.warn) }]}>
                {approving ? "Approving…" : "✓ Approve"}
              </Text>
            </Pressable>
          )}

          {card.isSnoozed && (
            <Pressable
              style={({ pressed }) => [
                styles.actBtn,
                { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                pressStyle(pressed, 0.95),
              ]}
              onPress={(e) => {
                e.stopPropagation();
                void Haptics.selectionAsync();
                onWake(run);
              }}
            >
              <Text style={[styles.actBtnTxt, { color: theme.accent }]}>Wake</Text>
            </Pressable>
          )}

          {card.column === "done" ? (
            <Pressable
              style={({ pressed }) => [
                styles.actBtn,
                { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.95),
              ]}
              onPress={(e) => {
                e.stopPropagation();
                void Haptics.selectionAsync();
                onReopen(run);
              }}
            >
              <Text style={[styles.actBtnTxt, { color: theme.textSoft }]}>Reopen</Text>
            </Pressable>
          ) : (
            <>
              {!card.isSnoozed && card.column !== "working" && (
                <Pressable
                  style={({ pressed }) => [
                    styles.actBtn,
                    { borderColor: theme.border, backgroundColor: theme.bgElevated },
                    pressStyle(pressed, 0.95),
                  ]}
                  onPress={(e) => {
                    e.stopPropagation();
                    void Haptics.selectionAsync();
                    onSnooze(run);
                  }}
                >
                  <Text style={[styles.actBtnTxt, { color: theme.textMuted }]}>Snooze 1h</Text>
                </Pressable>
              )}
              {card.column !== "working" && (
                <Pressable
                  style={({ pressed }) => [
                    styles.actBtn,
                    { borderColor: theme.border, backgroundColor: theme.bgElevated },
                    pressStyle(pressed, 0.95),
                  ]}
                  onPress={(e) => {
                    e.stopPropagation();
                    void Haptics.selectionAsync();
                    onSettle(run);
                  }}
                >
                  <Text style={[styles.actBtnTxt, { color: theme.ok }]}>✓ Done</Text>
                </Pressable>
              )}
            </>
          )}

          <View style={{ flex: 1 }} />
          <Text style={[styles.openHintTxt, { color: theme.textDim }]}>Open →</Text>
        </View>
      )}
    </Pressable>
  );
});

export interface HomeKanbanScreenProps {
  runs: RunRecord[];
  detailsMap: Record<string, RunDetailResponse>;
  workspaces: string[];
  unreadRunIds: Record<string, boolean>;
  nowTick: number;
  refreshing: boolean;
  drawerBadgeCount: number;
  drawerBadgeTone: "err" | "warn" | "accent";
  initialColumn?: KanbanColumnId | null;
  onActiveColumnChange?: (col: KanbanColumnId) => void;
  onRefresh: () => void;
  onOpenRun: (run: RunRecord) => void;
  onApproveRun: (run: RunRecord) => Promise<void>;
  onSettleRun: (run: RunRecord) => void;
  onSnoozeRun: (run: RunRecord) => void;
  onWakeRun: (run: RunRecord) => void;
  onReopenRun: (run: RunRecord) => void;
  onNewThread: (ws?: string) => void;
  scrollLocked?: boolean;
  onSuppressStageHold?: () => void;
  dockScrollHidden?: boolean;
  onDockScrollHiddenChange?: (hidden: boolean) => void;
}

export const HomeKanbanScreen = memo(function HomeKanbanScreen({
  runs,
  detailsMap,
  workspaces,
  unreadRunIds,
  nowTick,
  refreshing,
  drawerBadgeCount,
  drawerBadgeTone,
  initialColumn,
  onActiveColumnChange,
  onRefresh,
  onOpenRun,
  onApproveRun,
  onSettleRun,
  onSnoozeRun,
  onWakeRun,
  onReopenRun,
  onNewThread,
  scrollLocked = false,
  onSuppressStageHold,
  dockScrollHidden = false,
  onDockScrollHiddenChange,
}: HomeKanbanScreenProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { openDrawer, openOverview, openTabSwitcher, openTriageRun, openWorkspaceManager } =
    useMobileActions();
  const { width: winWidth } = useWindowDimensions();

  const boardScrollYRef = useRef(0);
  const boardDraggingRef = useRef(false);
  const boardDockHiddenRef = useRef(dockScrollHidden);
  boardDockHiddenRef.current = dockScrollHidden;
  const boardDockToggleAtRef = useRef(0);

  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [wsFilter, setWsFilter] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const searchExpanded = searchOpen || query.length > 0;

  useBackHandler(() => {
    setSearchOpen(false);
    setQuery("");
    Keyboard.dismiss();
    return true;
  }, searchExpanded);

  const visibleColumns = useMemo<KanbanColumnId[]>(
    () =>
      showDone
        ? [...MOBILE_COLUMN_ORDER]
        : MOBILE_COLUMN_ORDER.filter((c) => c !== "done"),
    [showDone],
  );

  const nowMs = nowTick;

  const snapshot = useMemo(
    () =>
      buildKanbanBoard({
        runs,
        unreadRunIds,
        detailsMap,
        workspaceFilter: wsFilter,
        searchQuery: query,
        showDone,
        doneLimit: 30,
        nowMs,
      }),
    [runs, unreadRunIds, detailsMap, wsFilter, query, showDone, nowMs],
  );

  const [activeCol, setActiveCol] = useState<KanbanColumnId>(() =>
    initialColumn && visibleColumns.includes(initialColumn)
      ? initialColumn
      : pickDefaultKanbanColumn(snapshot, visibleColumns),
  );
  const [visitedCols, setVisitedCols] = useState<Partial<Record<KanbanColumnId, true>>>(() => ({
    [activeCol]: true,
  }));
  const hasHydratedColRef = useRef(Boolean(initialColumn) || snapshot.visibleCount > 0);
  const hasUserSwitchedColRef = useRef(Boolean(initialColumn));
  const initialScrollDoneRef = useRef(false);
  const lastWinWidthRef = useRef(winWidth);
  const pagerRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const commitActiveCol = useCallback(
    (col: KanbanColumnId) => {
      setActiveCol(col);
      setVisitedCols((prev) => (prev[col] ? prev : { ...prev, [col]: true }));
      onActiveColumnChange?.(col);
    },
    [onActiveColumnChange],
  );

  // If Done is turned off while viewing Done, jump back to Ready
  useEffect(() => {
    if (!visibleColumns.includes(activeCol)) {
      const next = pickDefaultKanbanColumn(snapshot, visibleColumns);
      commitActiveCol(next);
      const idx = visibleColumns.indexOf(next);
      if (idx >= 0) {
        pagerRef.current?.scrollTo({ x: idx * winWidth, y: 0, animated: false });
      }
    }
  }, [activeCol, visibleColumns, snapshot, winWidth, commitActiveCol]);

  // On first hydration when runs arrive on cold boot, pick the highest-signal column strictly ONCE.
  // Never auto-jump columns later when threads move (e.g. to waiting_input / needs_you) or while searching.
  useEffect(() => {
    if (hasHydratedColRef.current || hasUserSwitchedColRef.current) return;
    if (snapshot.visibleCount === 0) return;
    hasHydratedColRef.current = true;
    const best = pickDefaultKanbanColumn(snapshot, visibleColumns);
    if (best !== activeCol) {
      commitActiveCol(best);
      const idx = visibleColumns.indexOf(best);
      if (idx >= 0) {
        pagerRef.current?.scrollTo({ x: idx * winWidth, y: 0, animated: false });
      }
    }
  }, [snapshot, visibleColumns, activeCol, winWidth, commitActiveCol]);

  // Re-align pager only when viewport width genuinely changes (device rotation / split view)
  useEffect(() => {
    if (winWidth > 0 && winWidth !== lastWinWidthRef.current) {
      lastWinWidthRef.current = winWidth;
      const idx = visibleColumns.indexOf(activeCol);
      if (idx >= 0) {
        pagerRef.current?.scrollTo({ x: idx * winWidth, y: 0, animated: false });
      }
    }
  }, [winWidth, visibleColumns, activeCol]);

  const selectColumn = useCallback(
    (col: KanbanColumnId) => {
      hasHydratedColRef.current = true;
      hasUserSwitchedColRef.current = true;
      commitActiveCol(col);
      const idx = visibleColumns.indexOf(col);
      if (idx >= 0) {
        pagerRef.current?.scrollTo({ x: idx * winWidth, y: 0, animated: true });
      }
    },
    [visibleColumns, winWidth, commitActiveCol],
  );

  // Smart filter jump: when the user taps a workspace chip (e.g. Home 3) and the
  // currently viewed column has 0 matches, automatically jump to the first non-empty column.
  const prevWsFilterRef = useRef<string | null>(wsFilter);
  useEffect(() => {
    if (prevWsFilterRef.current === wsFilter) return;
    prevWsFilterRef.current = wsFilter;
    const smartCol = pickSmartKanbanColumn({
      byColumn: snapshot.byColumn,
      visibleColumns,
      activeCol,
    });
    if (smartCol !== activeCol) {
      selectColumn(smartCol);
    }
  }, [wsFilter, snapshot.byColumn, visibleColumns, activeCol, selectColumn]);

  const handlePagerMomentumEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (winWidth <= 0) return;
      const idx = Math.round(e.nativeEvent.contentOffset.x / winWidth);
      const col = visibleColumns[Math.max(0, Math.min(visibleColumns.length - 1, idx))];
      if (col && col !== activeCol) {
        hasHydratedColRef.current = true;
        hasUserSwitchedColRef.current = true;
        void Haptics.selectionAsync();
        commitActiveCol(col);
      }
    },
    [winWidth, visibleColumns, activeCol, commitActiveCol],
  );

  const handleColumnListScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!onDockScrollHiddenChange) return;
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      const y = contentOffset.y;
      const distFromBottom = contentSize.height - (y + layoutMeasurement.height);
      const canScroll = contentSize.height > layoutMeasurement.height + 120;
      const dy = y - boardScrollYRef.current;
      boardScrollYRef.current = y;
      const now = Date.now();
      const next = computeNextDockAutoHidden({
        prevHidden: boardDockHiddenRef.current,
        y,
        dy,
        distFromBottom,
        canScroll,
        userDragging: boardDraggingRef.current,
        keyboardVisible: false,
        now,
        lastToggleAt: boardDockToggleAtRef.current,
      });
      if (next.toggled) {
        boardDockToggleAtRef.current = now;
        boardDockHiddenRef.current = next.hidden;
        onDockScrollHiddenChange(next.hidden);
      }
    },
    [onDockScrollHiddenChange],
  );

  const handlePressCard = useCallback(
    (card: KanbanCard) => {
      Keyboard.dismiss();
      if (card.run) onOpenRun(card.run);
    },
    [onOpenRun],
  );

  const handleLongPressCard = useCallback(
    (card: KanbanCard) => {
      Keyboard.dismiss();
      if (card.run) openTriageRun(card.run);
    },
    [openTriageRun],
  );

  const handlePressSubItem = useCallback(
    (sub: KanbanSubItem) => {
      Keyboard.dismiss();
      if (sub.run) onOpenRun(sub.run);
    },
    [onOpenRun],
  );

  const handleApprove = useCallback(
    (run: RunRecord) => {
      if (approvingId) return;
      setApprovingId(run.id);
      void onApproveRun(run).finally(() => setApprovingId(null));
    },
    [approvingId, onApproveRun],
  );

  const renderKanbanItem = useCallback(
    ({ item }: { item: KanbanCard }) => (
      <KanbanCardRow
        card={item}
        nowMs={nowMs}
        approving={approvingId === item.id}
        onPressCard={handlePressCard}
        onLongPressCard={handleLongPressCard}
        onPressSubItem={handlePressSubItem}
        onApprove={handleApprove}
        onSettle={onSettleRun}
        onSnooze={onSnoozeRun}
        onWake={onWakeRun}
        onReopen={onReopenRun}
        onSuppressStageHold={onSuppressStageHold}
      />
    ),
    [
      nowMs,
      approvingId,
      handlePressCard,
      handleLongPressCard,
      handlePressSubItem,
      handleApprove,
      onSettleRun,
      onSnoozeRun,
      onWakeRun,
      onReopenRun,
      onSuppressStageHold,
    ],
  );

  const workspaceChips = useMemo(() => {
    const merged = new Set<string>(snapshot.allWorkspaces);
    for (const w of workspaces) {
      if (w) merged.add(w);
    }
    return Array.from(merged).sort((a, b) => {
      if (a === HOME_WORKSPACE) return -1;
      if (b === HOME_WORKSPACE) return 1;
      return (snapshot.workspaceCounts[b] ?? 0) - (snapshot.workspaceCounts[a] ?? 0) || a.localeCompare(b);
    });
  }, [snapshot.allWorkspaces, snapshot.workspaceCounts, workspaces]);

  const summaryText = useMemo(() => {
    const parts: string[] = [];
    if (snapshot.totalCounts.needs_you > 0) parts.push(`${snapshot.totalCounts.needs_you} needs you`);
    if (snapshot.totalCounts.working > 0) parts.push(`${snapshot.totalCounts.working} working`);
    if (snapshot.totalCounts.queued > 0) parts.push(`${snapshot.totalCounts.queued} queued`);
    if (parts.length === 0) {
      return snapshot.totalCounts.ready > 0
        ? `All clear · ${snapshot.totalCounts.ready} idle`
        : "All clear";
    }
    return parts.join(" · ");
  }, [snapshot.totalCounts]);

  const activeColIdx = Math.max(0, visibleColumns.indexOf(activeCol));

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      {/* Top Bar */}
      <View style={[styles.header, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            Keyboard.dismiss();
            openDrawer();
          }}
          style={({ pressed }) => [styles.iconBtnPlain, pressStyle(pressed, 0.92)]}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Open Navigation Drawer"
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
          style={({ pressed }) => [styles.headerMid, pressStyle(pressed, 0.96)]}
          onPress={() => {
            void Haptics.selectionAsync();
            Keyboard.dismiss();
            openTabSwitcher();
          }}
          accessibilityRole="button"
          accessibilityLabel="Open Tabs switcher"
        >
          <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
            Home ▾
          </Text>
          <Text
            style={[
              styles.headerSub,
              {
                color:
                  snapshot.totalCounts.needs_you > 0
                    ? theme.warn
                    : snapshot.totalCounts.working > 0
                      ? theme.accent
                      : theme.textMuted,
              },
            ]}
            numberOfLines={1}
          >
            {summaryText}
          </Text>
        </Pressable>

        <View style={styles.headerRight}>
          <Pressable
            style={({ pressed }) => [
              styles.hdrIconBtn,
              {
                borderColor: searchExpanded ? theme.accent : theme.border,
                backgroundColor: searchExpanded ? theme.accentBg : theme.bgCard,
              },
              pressStyle(pressed, 0.92),
            ]}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={searchExpanded ? "Close search" : "Search Home"}
            accessibilityState={{ expanded: searchExpanded }}
            onPress={() => {
              void Haptics.selectionAsync();
              if (searchExpanded) {
                setSearchOpen(false);
                setQuery("");
                Keyboard.dismiss();
              } else {
                setSearchOpen(true);
              }
            }}
          >
            <Text style={[styles.hdrSearchGlyph, { color: searchExpanded ? theme.accent : theme.textSoft }]}>
              ⌕
            </Text>
          </Pressable>
          <View style={[styles.viewSeg, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
            <View style={[styles.viewSegBtn, { backgroundColor: theme.bgElevated }]}>
              <Text style={[styles.viewSegTxt, { color: theme.text }]}>Board</Text>
            </View>
            <Pressable
              style={({ pressed }) => [styles.viewSegBtn, pressStyle(pressed, 0.94)]}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel="Switch Home to List view"
              onPress={() => {
                void Haptics.selectionAsync();
                Keyboard.dismiss();
                openOverview();
              }}
            >
              <Text style={[styles.viewSegTxt, { color: theme.textMuted }]}>List</Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* Expandable Search + Slim Workspace Filter Strip */}
      <View
        style={[styles.filterBar, { borderBottomColor: theme.border }]}
        onTouchStart={() => onSuppressStageHold?.()}
      >
        {searchExpanded && (
          <View
            style={[
              styles.searchBox,
              { backgroundColor: theme.bgCard, borderColor: theme.borderStrong },
            ]}
          >
            <Text style={[styles.searchIcon, { color: theme.textDim }]}>⌕</Text>
            <TextInput
              style={[styles.searchInput, { color: theme.text }]}
              value={query}
              onChangeText={setQuery}
              placeholder="Search or filter (in:ws, is:waiting, by:claude)…"
              placeholderTextColor={theme.textDim}
              autoFocus={searchOpen}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            <Pressable
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={query.length > 0 ? "Clear search query" : "Close search"}
              onPress={() => {
                if (query.length > 0) setQuery("");
                else {
                  setSearchOpen(false);
                  Keyboard.dismiss();
                }
              }}
            >
              <Text style={[styles.clearTxt, { color: theme.textMuted }]}>×</Text>
            </Pressable>
          </View>
        )}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsRow}
        >
          <ChipPill
            label={`All ${snapshot.visibleCount}`}
            active={wsFilter === null}
            size="sm"
            haptic
            style={wsFilter !== null ? { backgroundColor: theme.bgCard } : undefined}
            onPress={() => setWsFilter(null)}
          />
          {workspaceChips.map((ws) => {
            const active = wsFilter === ws;
            const cnt = snapshot.workspaceCounts[ws] ?? 0;
            return (
              <ChipPill
                key={ws}
                label={
                  ws === HOME_WORKSPACE
                    ? cnt > 0
                      ? `Home ${cnt}`
                      : "Home"
                    : cnt > 0
                      ? `/${ws} ${cnt}`
                      : `/${ws}`
                }
                active={active}
                size="sm"
                haptic
                style={!active ? { backgroundColor: theme.bgCard } : undefined}
                onPress={() => setWsFilter(active ? null : ws)}
                onLongPress={() =>
                  openWorkspaceManager(
                    "manage",
                    undefined,
                    ws === HOME_WORKSPACE ? "" : ws,
                  )
                }
              />
            );
          })}
          <ChipPill
            label="+ Workspace"
            active={false}
            size="sm"
            haptic
            style={{ backgroundColor: theme.bgCard }}
            onPress={() =>
              openWorkspaceManager("open", (newWs) => {
                setWsFilter(newWs);
              })
            }
          />
          <ChipPill
            label={
              snapshot.doneTotal > 0
                ? showDone
                  ? `✓ Done ${snapshot.doneTotal}`
                  : `Done ${snapshot.doneTotal}`
                : "Done"
            }
            active={showDone}
            size="sm"
            haptic
            style={!showDone ? { backgroundColor: theme.bgCard } : undefined}
            onPress={() => setShowDone((v) => !v)}
          />
        </ScrollView>
      </View>

      {/* Sticky Column Tab Rail */}
      <View
        style={[styles.colTabBar, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}
        onTouchStart={() => onSuppressStageHold?.()}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.colTabRow}
        >
          {visibleColumns.map((colId) => {
            const meta = COLUMN_META_MAP[colId];
            const count = snapshot.byColumn[colId].length;
            const isActive = activeCol === colId;
            const colColor = columnAccentColor(colId, theme);
            return (
              <Pressable
                key={colId}
                style={({ pressed }) => [
                  styles.colTab,
                  {
                    borderColor: isActive ? colColor : theme.border,
                    backgroundColor: isActive ? theme.bgElevated : theme.bgCard,
                  },
                  pressStyle(pressed, 0.96),
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  selectColumn(colId);
                }}
              >
                {colId === "working" && count > 0 ? (
                  <PulseDot color={colColor} size={6} active />
                ) : (
                  <StatusDot color={colColor} size={6} />
                )}
                <Text
                  style={[
                    styles.colTabLabel,
                    { color: isActive ? theme.text : theme.textMuted },
                  ]}
                >
                  {meta.label}
                </Text>
                <View
                  style={[
                    styles.colCountPill,
                    {
                      backgroundColor:
                        count > 0 && colId === "needs_you"
                          ? theme.warnBg
                          : isActive
                            ? theme.bgCard
                            : theme.bg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.colCountTxt,
                      {
                        color:
                          count > 0 && colId === "needs_you"
                            ? theme.warn
                            : isActive
                              ? theme.text
                              : theme.textDim,
                      },
                    ]}
                  >
                    {count}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Swipeable Column Pager */}
      <ScrollView
        ref={pagerRef}
        horizontal
        pagingEnabled
        scrollEnabled={!scrollLocked}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={handlePagerMomentumEnd}
        onLayout={() => {
          if (!initialScrollDoneRef.current && winWidth > 0) {
            initialScrollDoneRef.current = true;
            if (activeColIdx > 0) {
              pagerRef.current?.scrollTo({ x: activeColIdx * winWidth, y: 0, animated: false });
            }
          }
        }}
        keyboardDismissMode="on-drag"
        style={{ flex: 1 }}
      >
        {visibleColumns.map((colId) => {
          const meta = COLUMN_META_MAP[colId];
          const cards = snapshot.byColumn[colId];
          const mounted = Boolean(visitedCols[colId] || colId === activeCol);
          return (
            <View key={colId} style={{ width: winWidth, flex: 1 }}>
              {mounted ? (
              <FlatList
                data={cards}
                keyExtractor={kanbanCardKeyExtractor}
                windowSize={5}
                initialNumToRender={8}
                maxToRenderPerBatch={8}
                removeClippedSubviews={Platform.OS === "android"}
                scrollEnabled={!scrollLocked}
                onScroll={handleColumnListScroll}
                onScrollBeginDrag={() => {
                  boardDraggingRef.current = true;
                }}
                onScrollEndDrag={() => {
                  boardDraggingRef.current = false;
                }}
                onMomentumScrollEnd={() => {
                  boardDraggingRef.current = false;
                }}
                scrollEventThrottle={16}
                contentContainerStyle={[
                  styles.listContent,
                  { paddingBottom: Math.max(28, insets.bottom + 20) },
                  cards.length === 0 && styles.listContentEmpty,
                ]}
                keyboardShouldPersistTaps="handled"
                refreshControl={
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                    tintColor={theme.accent}
                  />
                }
                renderItem={renderKanbanItem}
                ListEmptyComponent={(() => {
                  const otherCols = listNonEmptyOtherColumns({
                    byColumn: snapshot.byColumn,
                    visibleColumns,
                    activeCol: colId,
                  });
                  return (
                    <View style={styles.emptyWrap}>
                      <View
                        style={[
                          styles.emptyDotRing,
                          { borderColor: theme.border, backgroundColor: theme.bgCard },
                        ]}
                      >
                        <StatusDot color={columnAccentColor(colId, theme)} size={10} />
                      </View>
                      <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                        {meta.label}
                      </Text>
                      <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                        {wsFilter
                          ? `No ${meta.label.toLowerCase()} threads in ${wsFilter === HOME_WORKSPACE ? "Home" : `/${wsFilter}`}.`
                          : meta.emptyText}
                      </Text>
                      {otherCols.length > 0 && (
                        <View style={styles.emptyJumpRow}>
                          {otherCols.map((oc) => {
                            const ocMeta = COLUMN_META_MAP[oc.colId];
                            const ocColor = columnAccentColor(oc.colId, theme);
                            return (
                              <Pressable
                                key={oc.colId}
                                onTouchStart={() => onSuppressStageHold?.()}
                                style={({ pressed }) => [
                                  styles.emptyJumpPill,
                                  {
                                    borderColor: theme.borderStrong,
                                    backgroundColor: theme.bgCard,
                                  },
                                  pressStyle(pressed, 0.95),
                                ]}
                                onPress={() => {
                                  void Haptics.selectionAsync();
                                  selectColumn(oc.colId);
                                }}
                              >
                                <StatusDot color={ocColor} size={6} />
                                <Text style={[styles.emptyJumpTxt, { color: theme.text }]}>
                                  {oc.count} in {ocMeta.label} →
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      )}
                      {(colId === "queued" || colId === "ready" || colId === "working" || colId === "needs_you") && (
                        <Pressable
                          onTouchStart={() => onSuppressStageHold?.()}
                          style={({ pressed }) => [
                            styles.emptyCta,
                            { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                            pressStyle(pressed, 0.96),
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            onNewThread(wsFilter ?? HOME_WORKSPACE);
                          }}
                        >
                          <Text style={[styles.emptyCtaTxt, { color: theme.accent }]}>
                            + New thread{wsFilter && wsFilter !== HOME_WORKSPACE ? ` in /${wsFilter}` : wsFilter === HOME_WORKSPACE ? " in Home" : ""}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  );
                })()}
              />
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  iconBtnPlain: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
  drawerGlyph: {
    fontSize: 21,
    fontWeight: "500",
    lineHeight: 22,
  },
  drawerAlertBadge: {
    position: "absolute",
    top: 5,
    right: 4,
  },
  headerMid: {
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  headerSub: {
    fontSize: 11.5,
    marginTop: 1,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  hdrIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  hdrSearchGlyph: {
    fontSize: 16,
    fontWeight: "600",
    lineHeight: 18,
  },
  viewSeg: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 9,
    borderWidth: 1,
    padding: 2,
  },
  viewSegBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  viewSegTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  hdrIconTxt: {
    fontSize: 18,
    fontWeight: "600",
    lineHeight: 20,
  },
  filterBar: {
    paddingHorizontal: 12,
    paddingTop: 5,
    paddingBottom: 5,
    gap: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    height: 34,
    gap: 6,
  },
  searchIcon: {
    fontSize: 14,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  clearTxt: {
    fontSize: 17,
    paddingHorizontal: 4,
  },
  chipsRow: {
    gap: 6,
    paddingRight: 8,
  },
  colTabBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 5,
  },
  colTabRow: {
    paddingHorizontal: 12,
    gap: 6,
  },
  colTab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  colTabLabel: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  colCountPill: {
    minWidth: 20,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  colCountTxt: {
    fontSize: 11,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  listContent: {
    padding: 12,
    paddingBottom: 28,
    gap: 10,
  },
  listContentEmpty: {
    flexGrow: 1,
    justifyContent: "center",
  },
  card: {
    borderRadius: 13,
    borderWidth: 1,
    padding: 12,
    gap: 7,
  },
  cardMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  wsPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 130,
  },
  wsPillTxt: {
    fontSize: 11,
    fontWeight: "600",
    fontFamily: MONO_FONT,
  },
  providerTxt: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    maxWidth: 96,
  },
  pinBadge: {
    fontSize: 11,
  },
  ageTxt: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  cardMoreBtn: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  cardMoreTxt: {
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 16,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    lineHeight: 19.5,
    letterSpacing: -0.15,
  },
  cardSnippet: {
    fontSize: 12.5,
    lineHeight: 17.5,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  statusBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
  },
  statusBadgeTxt: {
    fontSize: 11,
    fontWeight: "700",
  },
  branchPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 180,
  },
  branchTxt: {
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  subTree: {
    marginTop: 2,
    paddingTop: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
  subRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderRadius: 6,
  },
  subBranchGlyph: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  subKindGlyph: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  subLabel: {
    flex: 1,
    fontSize: 12,
    fontWeight: "500",
  },
  subUnreadDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  subExpandBtn: {
    paddingLeft: 20,
    paddingVertical: 3,
  },
  subExpandTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  cardActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginTop: 2,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  actBtnPrimary: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 8,
  },
  actBtnPrimaryTxt: {
    fontSize: 12,
    fontWeight: "700",
  },
  actBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actBtnTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  openHintTxt: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  emptyWrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    paddingVertical: 40,
    gap: 8,
  },
  emptyDotRing: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  emptySub: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  emptyCta: {
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  emptyCtaTxt: {
    fontSize: 13,
    fontWeight: "600",
  },
  emptyJumpRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
    marginTop: 6,
  },
  emptyJumpPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  emptyJumpTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
});
