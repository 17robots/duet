import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  buildChildIndex,
  buildWorkspaceTabSummaries,
  compactThreadTitle,
  isRunLiveStatus,
  subagentDisplayName,
} from "./mobileNavHelpers";
import {
  computeNextWaitingRun,
  computeRunStatusTone,
  formatRunStatusLabel,
  paneKindToBadge,
  runStatusToneColor,
} from "./runFilters";
import { MONO_FONT, useTheme } from "./theme";
import type { RunRecord, WorkspacePaneItem } from "./types";
import { SwipeableRow } from "./SwipeableRow";
import { contrastOnFill, deferModal, pressStyle, PulseDot, SheetModal, StatusDot } from "./ui";

export interface MobileTabSwitcherSheetProps {
  visible: boolean;
  workspaces: string[];
  activeWorkspace: string;
  runs: RunRecord[];
  workspacePanesByWs: Record<string, WorkspacePaneItem[]>;
  unreadRunIds: Record<string, boolean>;
  openRunId: string | null;
  activePaneId: string | null;
  activeRun: RunRecord | null;
  nowTick: number;
  onClose: () => void;
  onSelectRun: (run: RunRecord) => void;
  onSelectPane: (pane: WorkspacePaneItem) => void;
  onClosePane: (pane: WorkspacePaneItem) => void;
  onSettleRun: (run: RunRecord) => void;
  onUndoSettleRun?: (run: RunRecord) => void;
  onApproveRun?: (run: RunRecord) => void;
  onSnoozeRun?: (run: RunRecord) => void;
  onOpenTriageRun: (run: RunRecord) => void;
  onNewThread: (ws: string) => void;
  onNewSideChat?: (parent: RunRecord) => void;
  onOpenTool: (ws: string, tool: "terminal" | "files" | "diff") => void;
  onOpenWorkspaceManager: () => void;
  onOpenOverview: () => void;
  canPingPong?: boolean;
  onPingPongLast?: () => void;
}

/**
 * Thumb-friendly bottom sheet for instant Tab, Workspace, Pane & Sub-thing navigation.
 * Shows all workspaces as horizontal pills at top, nested subagents/side-chats directly
 * under each parent thread, and 1-tap spawn actions at the bottom edge.
 */
export const MobileTabSwitcherSheet = memo(function MobileTabSwitcherSheet({
  visible,
  workspaces,
  activeWorkspace,
  runs,
  workspacePanesByWs,
  unreadRunIds,
  openRunId,
  activePaneId,
  activeRun,
  nowTick,
  onClose,
  onSelectRun,
  onSelectPane,
  onClosePane,
  onSettleRun,
  onUndoSettleRun,
  onApproveRun,
  onSnoozeRun,
  onOpenTriageRun,
  onNewThread,
  onNewSideChat,
  onOpenTool,
  onOpenWorkspaceManager,
  onOpenOverview,
  canPingPong = false,
  onPingPongLast,
}: MobileTabSwitcherSheetProps) {
  const { theme } = useTheme();
  const [selectedWs, setSelectedWs] = useState(activeWorkspace || "home");
  const [undoSettleTarget, setUndoSettleTarget] = useState<RunRecord | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (visible) {
      setSelectedWs(activeWorkspace || "home");
    } else {
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      setUndoSettleTarget(null);
    }
  }, [visible, activeWorkspace]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const triggerSettleWithUndo = (run: RunRecord) => {
    onSettleRun(run);
    if (onUndoSettleRun) {
      setUndoSettleTarget(run);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      undoTimerRef.current = setTimeout(() => {
        undoTimerRef.current = null;
        setUndoSettleTarget(null);
      }, 4000);
    }
  };

  const nowMs = nowTick;

  const summaries = useMemo(
    () =>
      visible
        ? buildWorkspaceTabSummaries({
            workspaces,
            runs,
            workspacePanesByWs,
            unreadRunIds,
            now: nowMs,
          })
        : [],
    [visible, workspaces, runs, workspacePanesByWs, unreadRunIds, nowMs],
  );

  const childIndex = useMemo(() => (visible ? buildChildIndex(runs) : new Map()), [visible, runs]);

  const waitingInfo = useMemo(
    () =>
      visible
        ? computeNextWaitingRun(runs, openRunId, unreadRunIds, nowMs)
        : { waiting: [] as RunRecord[], next: null as RunRecord | null },
    [visible, runs, openRunId, unreadRunIds, nowMs],
  );

  const activeSummary = useMemo(
    () => summaries.find((s) => s.ws === selectedWs) ?? summaries[0] ?? null,
    [summaries, selectedWs],
  );

  const targetWs = activeSummary?.ws ?? selectedWs ?? "home";
  const targetWsLabel = targetWs === "home" ? "Home" : `/${targetWs}`;

  // Hide side chats from the top-level list if their parent is already shown in the same workspace
  const visibleParentIds = useMemo(
    () => new Set((activeSummary?.runs ?? []).map((r) => r.id)),
    [activeSummary?.runs],
  );

  const topLevelRuns = useMemo(
    () =>
      (activeSummary?.runs ?? []).filter(
        (r) => !(r.thread_kind === "side" && r.parent_run_id && visibleParentIds.has(r.parent_run_id)),
      ),
    [activeSummary?.runs, visibleParentIds],
  );

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      sheetStyle={{ maxHeight: "86%", paddingHorizontal: 0 }}
    >
      {/* Top Header */}
      <View style={[styles.head, { borderBottomColor: theme.border }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.headTitle, { color: theme.text }]} numberOfLines={1}>
            Tabs
          </Text>
          <Text style={[styles.headSub, { color: theme.textMuted }]} numberOfLines={1}>
            {targetWsLabel} · {activeSummary?.totalTabs ?? 0}{" "}
            {(activeSummary?.totalTabs ?? 0) === 1 ? "tab" : "tabs"}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {canPingPong && onPingPongLast && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Switch to last visited tab"
              style={({ pressed }) => [
                styles.headBtn,
                { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                pressStyle(pressed, 0.94),
              ]}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onClose();
                onPingPongLast();
              }}
            >
              <Text style={[styles.headBtnTxt, { color: theme.accent }]}>⇄ Last Tab</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch to Home List view"
            style={({ pressed }) => [
              styles.headBtn,
              { borderColor: theme.border, backgroundColor: theme.bgElevated },
              pressStyle(pressed, 0.94),
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onClose();
              onOpenOverview();
            }}
          >
            <Text style={[styles.headBtnTxt, { color: theme.textSoft }]}>Home List</Text>
          </Pressable>
        </View>
      </View>

      {/* Inline 4-second Undo Banner when settling a thread from the switcher */}
      {undoSettleTarget && onUndoSettleRun && (
        <View
          style={[
            styles.waitingBanner,
            { borderColor: theme.ok, backgroundColor: theme.okBg },
          ]}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.waitingTitle, { color: theme.text }]} numberOfLines={1}>
              Settled “{compactThreadTitle(undoSettleTarget, 26)}” (worktree kept)
            </Text>
          </View>
          <Pressable
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Undo settle"
            onPress={() => {
              const target = undoSettleTarget;
              if (undoTimerRef.current) {
                clearTimeout(undoTimerRef.current);
                undoTimerRef.current = null;
              }
              setUndoSettleTarget(null);
              void Haptics.selectionAsync();
              onUndoSettleRun(target);
            }}
          >
            <Text style={[styles.waitingGo, { color: theme.ok }]}>Undo</Text>
          </Pressable>
        </View>
      )}

      {/* Needs You Fast-Jump Banner (cross-workspace) */}
      {waitingInfo.waiting.length > 0 && waitingInfo.next && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Jump to waiting thread: ${compactThreadTitle(waitingInfo.next, 34)}`}
          style={({ pressed }) => [
            styles.waitingBanner,
            { borderColor: theme.warn, backgroundColor: theme.warnBg },
            pressStyle(pressed, 0.97),
          ]}
          onPress={() => {
            const target = waitingInfo.next;
            if (!target) return;
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onClose();
            onSelectRun(target);
          }}
        >
          <PulseDot color={theme.warn} size={7} active />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.waitingTitle, { color: theme.warn }]} numberOfLines={1}>
              {waitingInfo.waiting.length} waiting · {compactThreadTitle(waitingInfo.next, 34)}
            </Text>
          </View>
          <Text style={[styles.waitingGo, { color: theme.warn }]}>Jump →</Text>
        </Pressable>
      )}

      {/* Horizontal Workspace Selector Strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.wsScroll}
        contentContainerStyle={styles.wsRow}
      >
        {summaries.map((s) => {
          const active = s.ws === targetWs;
          const dotColor = s.hasError
            ? theme.err
            : s.hasWaiting
              ? theme.warn
              : s.hasWorking
                ? theme.accent
                : null;
          return (
            <Pressable
              key={s.ws}
              accessibilityRole="tab"
              accessibilityLabel={`${s.label}, ${s.totalTabs} ${s.totalTabs === 1 ? "tab" : "tabs"}`}
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [
                styles.wsPill,
                {
                  borderColor: active ? theme.accent : theme.borderStrong,
                  backgroundColor: active ? theme.accentBg : theme.bgCard,
                },
                pressStyle(pressed, 0.95),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setSelectedWs(s.ws);
              }}
            >
              {dotColor ? (
                s.hasWaiting || s.hasWorking ? (
                  <PulseDot color={dotColor} size={6} active />
                ) : (
                  <StatusDot color={dotColor} size={6} />
                )
              ) : null}
              <Text
                style={[
                  styles.wsPillTxt,
                  { color: active ? theme.accent : theme.textSoft },
                ]}
              >
                {s.label}
              </Text>
              <Text
                style={[
                  styles.wsPillCnt,
                  { color: active ? theme.accent : theme.textDim },
                ]}
              >
                {s.totalTabs}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add or manage workspaces"
          style={({ pressed }) => [
            styles.wsPill,
            { borderColor: theme.border, backgroundColor: theme.bgElevated },
            pressStyle(pressed, 0.95),
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            onClose();
            deferModal(onOpenWorkspaceManager);
          }}
        >
          <Text style={[styles.wsPillTxt, { color: theme.textMuted }]}>+ Workspace</Text>
        </Pressable>
      </ScrollView>

      {/* Tabs + Panes + Nested Sub-Things List */}
      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      >
        {topLevelRuns.length === 0 && (activeSummary?.panes.length ?? 0) === 0 ? (
          <View style={styles.emptyWrap}>
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
              No open tabs in {targetWsLabel} yet.
            </Text>
          </View>
        ) : (
          <>
            {topLevelRuns.map((run) => {
              const isCurrent = !activePaneId && openRunId === run.id;
              const isUnread = Boolean(unreadRunIds[run.id]);
              const tone = computeRunStatusTone(run);
              const dotCol = runStatusToneColor(tone, theme);
              const isLive = isRunLiveStatus(run.status);
              const childInfo = childIndex.get(run.id);
              const childSides = childInfo?.sides ?? [];
              const childSubs = childInfo?.subs ?? [];
              const allChildren = [
                ...childSides.map((r: RunRecord) => ({
                  kind: "side" as const,
                  run: r,
                  label: compactThreadTitle(r, 36),
                })),
                ...childSubs.slice(0, 6).map((r: RunRecord) => ({
                  kind: "sub" as const,
                  run: r,
                  label: subagentDisplayName(r),
                })),
              ];
              const extraSubs = Math.max(0, childSubs.length - 6);

              const isWaitingApproval = run.status === "waiting_approval";

              return (
                <SwipeableRow
                  key={run.id}
                  borderRadius={12}
                  leftAction={{
                    label: "✓ Settle",
                    color: theme.ok,
                    onTrigger: () => triggerSettleWithUndo(run),
                  }}
                  rightAction={
                    isWaitingApproval && onApproveRun
                      ? {
                          label: "Review →",
                          color: theme.warn,
                          onTrigger: () => {
                            onClose();
                            onApproveRun(run);
                          },
                        }
                      : onSnoozeRun
                        ? {
                            label: "Snooze 1h",
                            color: theme.accent,
                            onTrigger: () => onSnoozeRun(run),
                          }
                        : undefined
                  }
                >
                <View
                  style={[
                    styles.tabCard,
                    {
                      borderColor: isCurrent ? theme.accent : theme.border,
                      backgroundColor: isCurrent ? theme.accentBg : theme.bgCard,
                    },
                  ]}
                >
                  <Pressable
                    style={({ pressed }) => [styles.tabRow, pressStyle(pressed, 0.985)]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onClose();
                      onSelectRun(run);
                    }}
                    onLongPress={() => {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      onClose();
                      deferModal(() => onOpenTriageRun(run));
                    }}
                  >
                    {isLive ? (
                      <PulseDot color={dotCol} size={8} active />
                    ) : (
                      <StatusDot color={dotCol} size={8} />
                    )}
                    <View style={{ flex: 1, minWidth: 0, gap: 1.5 }}>
                      <Text
                        style={[
                          styles.tabTitle,
                          {
                            color: theme.text,
                            fontWeight: isCurrent || isUnread ? "700" : "500",
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {run.pinned ? "★ " : ""}
                        {compactThreadTitle(run, 48)}
                      </Text>
                      <Text style={[styles.tabMeta, { color: theme.textMuted }]} numberOfLines={1}>
                        {formatRunStatusLabel(run.status)}
                        {run.worktree_branch ? ` · ⎇ ${run.worktree_branch}` : ""}
                        {childInfo && childInfo.total > 0
                          ? ` · ${childSubs.length > 0 ? `${childSubs.length} sub` : ""}${
                              childSubs.length > 0 && childSides.length > 0 ? ", " : ""
                            }${childSides.length > 0 ? `${childSides.length} side` : ""}`
                          : ""}
                      </Text>
                    </View>
                    {isUnread && (
                      <View style={[styles.unreadDot, { backgroundColor: theme.accent }]} />
                    )}
                    <Pressable
                      hitSlop={6}
                      accessibilityRole="button"
                      style={[
                        styles.rowActBtn,
                        { borderColor: theme.border, backgroundColor: theme.bgElevated },
                      ]}
                      accessibilityLabel={`Settle ${compactThreadTitle(run, 20)}`}
                      onPress={(e) => {
                        e.stopPropagation?.();
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        triggerSettleWithUndo(run);
                      }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: "700", color: theme.ok }}>✓</Text>
                    </Pressable>
                  </Pressable>

                  {/* Directly visible nested sub-things (subagents & side chats) */}
                  {allChildren.length > 0 && (
                    <View style={[styles.subList, { borderTopColor: theme.border }]}>
                      {allChildren.map((ch, idx) => {
                        const isLast = idx === allChildren.length - 1 && extraSubs === 0;
                        const chCurrent = !activePaneId && openRunId === ch.run.id;
                        const chTone = computeRunStatusTone(ch.run);
                        const chColor = runStatusToneColor(chTone, theme);
                        const chLive = isRunLiveStatus(ch.run.status);
                        return (
                          <Pressable
                            key={ch.run.id}
                            style={({ pressed }) => [
                              styles.subRow,
                              chCurrent && { backgroundColor: theme.bgElevated },
                              pressStyle(pressed, 0.98),
                            ]}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              onClose();
                              onSelectRun(ch.run);
                            }}
                          >
                            <Text style={[styles.subBranch, { color: theme.textDim }]}>
                              {isLast ? "└─" : "├─"}
                            </Text>
                            {chLive ? (
                              <PulseDot color={chColor} size={6} active />
                            ) : (
                              <StatusDot color={chColor} size={6} />
                            )}
                            <View
                              style={[
                                styles.subTag,
                                {
                                  backgroundColor:
                                    ch.kind === "side"
                                      ? "rgba(192, 132, 252, 0.14)"
                                      : theme.bgElevated,
                                  borderColor:
                                    ch.kind === "side"
                                      ? "rgba(192, 132, 252, 0.35)"
                                      : theme.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.subTagTxt,
                                  { color: ch.kind === "side" ? "#c084fc" : theme.textMuted },
                                ]}
                              >
                                {ch.kind}
                              </Text>
                            </View>
                            <Text
                              style={[
                                styles.subTitle,
                                {
                                  color: chCurrent ? theme.text : theme.textSoft,
                                  fontWeight: chCurrent ? "600" : "400",
                                },
                              ]}
                              numberOfLines={1}
                            >
                              {ch.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                      {extraSubs > 0 && (
                        <Text style={[styles.subMoreTxt, { color: theme.textMuted }]}>
                          +{extraSubs} more subagents in Thread Info
                        </Text>
                      )}
                    </View>
                  )}
                </View>
                </SwipeableRow>
              );
            })}

            {(activeSummary?.panes ?? []).map((pane) => {
              const isCurrent = activePaneId === pane.id;
              const badge = paneKindToBadge(pane.kind);
              return (
                <SwipeableRow
                  key={pane.id}
                  borderRadius={12}
                  leftAction={{
                    label: "× Close",
                    color: theme.err,
                    onTrigger: () => onClosePane(pane),
                  }}
                >
                <View
                  style={[
                    styles.tabCard,
                    {
                      borderColor: isCurrent ? theme.accent : theme.border,
                      backgroundColor: isCurrent ? theme.accentBg : theme.bgCard,
                    },
                  ]}
                >
                  <Pressable
                    style={({ pressed }) => [styles.tabRow, pressStyle(pressed, 0.985)]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onClose();
                      onSelectPane(pane);
                    }}
                  >
                    <View
                      style={[
                        styles.paneBadge,
                        { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                      ]}
                    >
                      <Text style={[styles.paneBadgeTxt, { color: theme.ok }]}>{badge}</Text>
                    </View>
                    <Text
                      style={[
                        styles.tabTitle,
                        { color: theme.text, flex: 1, fontWeight: isCurrent ? "700" : "500" },
                      ]}
                      numberOfLines={1}
                    >
                      {pane.title}
                    </Text>
                    <Pressable
                      hitSlop={8}
                      accessibilityRole="button"
                      style={[
                        styles.rowActBtn,
                        { borderColor: theme.border, backgroundColor: theme.bgElevated },
                      ]}
                      accessibilityLabel={`Close ${pane.title}`}
                      onPress={(e) => {
                        e.stopPropagation?.();
                        void Haptics.selectionAsync();
                        onClosePane(pane);
                      }}
                    >
                      <Text style={{ fontSize: 15, color: theme.textMuted }}>×</Text>
                    </Pressable>
                  </Pressable>
                </View>
                </SwipeableRow>
              );
            })}
          </>
        )}
      </ScrollView>

      {/* Bottom Thumb-Zone Quick Spawn Bar */}
      <View style={[styles.footer, { borderTopColor: theme.border }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`New thread in ${targetWsLabel}`}
          style={({ pressed }) => [
            styles.primaryNewBtn,
            { backgroundColor: theme.accent },
            pressStyle(pressed, 0.95),
          ]}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onClose();
            onNewThread(targetWs);
          }}
        >
          <Text style={[styles.primaryNewTxt, { color: contrastOnFill(theme.accent) }]}>
            + New Thread in {targetWsLabel}
          </Text>
        </Pressable>

        <View style={styles.quickToolsRow}>
          {activeRun && onNewSideChat && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="New side chat"
              style={({ pressed }) => [
                styles.quickToolChip,
                { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                pressStyle(pressed, 0.95),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onClose();
                onNewSideChat(activeRun);
              }}
            >
              <Text style={[styles.quickToolTxt, { color: theme.accent }]}>↳ Side Chat</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open terminal in ${targetWsLabel}`}
            style={({ pressed }) => [
              styles.quickToolChip,
              { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
              pressStyle(pressed, 0.95),
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onClose();
              onOpenTool(targetWs, "terminal");
            }}
          >
            <Text style={[styles.quickToolTxt, { color: theme.textSoft }]}>&gt;_ Term</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open git diff in ${targetWsLabel}`}
            style={({ pressed }) => [
              styles.quickToolChip,
              { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
              pressStyle(pressed, 0.95),
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onClose();
              onOpenTool(targetWs, "diff");
            }}
          >
            <Text style={[styles.quickToolTxt, { color: theme.textSoft }]}>± Diff</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open files in ${targetWsLabel}`}
            style={({ pressed }) => [
              styles.quickToolChip,
              { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
              pressStyle(pressed, 0.95),
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onClose();
              onOpenTool(targetWs, "files");
            }}
          >
            <Text style={[styles.quickToolTxt, { color: theme.textSoft }]}>▤ Files</Text>
          </Pressable>
        </View>
      </View>
    </SheetModal>
  );
});

const styles = StyleSheet.create({
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  headSub: {
    fontSize: 12,
    fontFamily: MONO_FONT,
    marginTop: 1,
  },
  headBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
  },
  headBtnTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  waitingBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 11,
    borderWidth: 1,
  },
  waitingTitle: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  waitingGo: {
    fontSize: 12,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  wsScroll: {
    flexGrow: 0,
    marginTop: 10,
  },
  wsRow: {
    paddingHorizontal: 14,
    gap: 7,
    paddingBottom: 4,
  },
  wsPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  wsPillTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  wsPillCnt: {
    fontSize: 11,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  list: {
    marginTop: 8,
    maxHeight: 340,
  },
  listContent: {
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 7,
  },
  emptyWrap: {
    paddingVertical: 28,
    alignItems: "center",
  },
  emptyTxt: {
    fontSize: 13,
  },
  tabCard: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
  },
  tabRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    minHeight: 48,
  },
  tabTitle: {
    fontSize: 13.5,
  },
  tabMeta: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  rowActBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  paneBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  paneBadgeTxt: {
    fontSize: 10,
    fontWeight: "700",
    fontFamily: MONO_FONT,
    textTransform: "uppercase",
  },
  subList: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 4,
    paddingHorizontal: 10,
    gap: 2,
  },
  subRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderRadius: 8,
  },
  subBranch: {
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  subTag: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
  },
  subTagTxt: {
    fontSize: 9.5,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  subTitle: {
    flex: 1,
    fontSize: 12.5,
  },
  subMoreTxt: {
    fontSize: 11,
    paddingLeft: 24,
    paddingVertical: 3,
  },
  footer: {
    paddingHorizontal: 14,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  primaryNewBtn: {
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryNewTxt: {
    fontSize: 14,
    fontWeight: "700",
  },
  quickToolsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  quickToolChip: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  quickToolTxt: {
    fontSize: 12,
    fontWeight: "600",
    fontFamily: MONO_FONT,
  },
});
