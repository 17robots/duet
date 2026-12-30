import {
  filterTimelineByVisibility,
  filterTimelineItems,
  formatClockTime,
  formatFriendlyToolSummary,
  groupConsecutiveToolRuns,
  normalizeTimeline,
  summarizeActivityNatural,
  type ActivityCategoryFilter,
  type ActivityVisibilityMode,
  type TimelineEntry,
} from "@duet/core/activity";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { HORIZONTAL_SWIPE_LOCK_PROPS } from "./MarkdownView";
import { MONO_FONT, useTheme } from "./theme";
import type { EventRecord, RunPromptRecord } from "./types";
import { animateLayoutEase, pressStyle, PulseDot, ShimmerText } from "./ui";

export function formatDuration(startMs: number, endMs: number, nowMs?: number): string {
  if (!startMs) return "";
  const end = endMs > 0 ? endMs : (nowMs ?? Date.now());
  const diff = Math.max(0, end - startMs);
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
}

/** Isolated 1-second timer so running turns never re-render MarkdownView or DiffCards every second. */
const LiveElapsedLabel = memo(function LiveElapsedLabel({
  activeVerb,
  startedAt,
  stepCount,
  color,
}: {
  activeVerb: string;
  startedAt: number;
  stepCount: number;
  color: string;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const dur = formatDuration(startedAt, 0, nowMs);
  return (
    <ShimmerText style={[styles.activityLabel, { color }]} numberOfLines={1}>
      {`${activeVerb}${dur ? ` for ${dur}` : ""}…`}
      {stepCount > 0 ? ` · ${stepCount} ${stepCount === 1 ? "step" : "steps"}` : ""}
    </ShimmerText>
  );
});

const VIS_MODES: ReadonlyArray<{ id: ActivityVisibilityMode; label: string; hint: string }> = [
  { id: "all", label: "Show all", hint: "Shows all tool peeks across threads" },
  { id: "hide_ok", label: "Hide OK", hint: "Hides successful tool peeks across threads" },
  { id: "zen", label: "Zen", hint: "Hides inline tool peeks across all threads" },
];

export interface ActivityDrawerProps {
  stepId: string;
  acts: EventRecord[];
  approvals: RunPromptRecord[];
  stepRunning: boolean;
  startedAt: number;
  finishedAt: number;
  expanded: boolean;
  onToggleExpand: (stepId: string) => void;
}

export const ActivityDrawer = memo(function ActivityDrawer({
  stepId,
  acts,
  approvals,
  stepRunning,
  startedAt,
  finishedAt,
  expanded,
  onToggleExpand,
}: ActivityDrawerProps) {
  const { theme, toolVisibility, setToolVisibility } = useTheme();
  const [filter, setFilter] = useState<ActivityCategoryFilter>("all");
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [copiedRowKey, setCopiedRowKey] = useState("");
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const timeline = useMemo(
    () => normalizeTimeline(acts, approvals, { onlyActivityKinds: true }),
    [acts, approvals],
  );

  const counts = useMemo(() => {
    let thought = 0;
    let cmdTool = 0;
    let approval = 0;
    let failed = 0;
    for (const item of timeline) {
      if (item.category === "thought") thought += 1;
      else if (item.category === "approval") approval += 1;
      else cmdTool += 1;
      if (item.failed) failed += 1;
    }
    return { thought, cmdTool, approval, failed };
  }, [timeline]);

  const workSummary = useMemo(() => {
    if (stepRunning || timeline.length === 0) return "";
    return summarizeActivityNatural(timeline);
  }, [stepRunning, timeline]);

  const lastCommandSummary = useMemo(() => {
    if (stepRunning || expanded || toolVisibility === "zen") return "";
    for (let i = timeline.length - 1; i >= 0; i--) {
      if (timeline[i].category === "command") {
        const clean = timeline[i].summary.replace(/^\$\s*/, "").trim();
        if (clean) return clean.length > 74 ? `${clean.slice(0, 74)}…` : clean;
      }
    }
    return "";
  }, [stepRunning, expanded, toolVisibility, timeline]);

  const activeVerb = useMemo(() => {
    if (!stepRunning) return "";
    if (toolVisibility === "zen") return "Working";
    const last = timeline.length > 0 ? timeline[timeline.length - 1] : null;
    if (!last) return "Working";
    if (last.category === "command") return "Running command";
    if (last.category === "tool") {
      const low = (last.summary || "").trim().toLowerCase();
      if (/^(?:read|read_file|view|view_file|inspect|open|cat)\b/.test(low)) return "Reading";
      if (/^(?:search|search_web|grep|rg|find|glob|list|ls)\b/.test(low)) return "Searching";
      if (/^(?:edit|edit_file|write|write_file|patch|create|update|replace)\b/.test(low)) return "Editing";
      if (/^(?:invoke_subagent|delegate_task)\b/.test(low)) return "Delegating";
      return "Working";
    }
    if (last.category === "thought") return "Thinking";
    return "Working";
  }, [stepRunning, toolVisibility, timeline]);

  const peekEntries = useMemo(() => {
    if (!stepRunning || expanded || toolVisibility === "zen") return [] as TimelineEntry[];
    return filterTimelineByVisibility(timeline, toolVisibility).slice(-3);
  }, [stepRunning, expanded, toolVisibility, timeline]);

  const displayItems = useMemo(() => {
    if (!expanded) return [];
    const filtered = filterTimelineItems(timeline, toolVisibility, filter);
    return groupConsecutiveToolRuns(filtered, 3).slice(-60);
  }, [expanded, timeline, toolVisibility, filter]);

  const finishedDur = !stepRunning ? formatDuration(startedAt, finishedAt) : "";
  const finishedClock = !stepRunning && finishedAt > 0 ? formatClockTime(finishedAt) : "";

  const copyRowText = (key: string, text: string) => {
    const clean = (text || "").replace(/^\$\s+/, "").trim();
    if (!clean) return;
    void Clipboard.setStringAsync(clean);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopiedRowKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedRowKey((cur) => (cur === key ? "" : cur));
    }, 1200);
  };

  if (acts.length === 0 && approvals.length === 0 && !stepRunning) return null;

  const renderTimelineEntry = (entry: TimelineEntry, isLivePeek = false) => {
    const isRowOpen = Boolean(expandedRows[entry.key]);
    if (entry.category === "thought") {
      return (
        <View key={entry.key} style={styles.thoughtRow}>
          {isLivePeek ? (
            <ShimmerText style={[styles.activityLine, { color: theme.textMuted }]} numberOfLines={2}>
              {entry.summary || entry.text.trim()}
            </ShimmerText>
          ) : (
            <Text selectable style={[styles.thoughtProse, { color: theme.textMuted }]}>
              {entry.text.trim()}
            </Text>
          )}
        </View>
      );
    }

    const displaySummary =
      entry.category === "tool"
        ? formatFriendlyToolSummary(entry.summary)
        : entry.summary;
    const prefix = entry.category === "command" ? "$ " : entry.category === "tool" ? "› " : "";
    const lineColor = entry.failed
      ? theme.err
      : entry.category === "approval"
        ? theme.textSoft
        : theme.textSoft;

    const approvalDotCol =
      entry.approvalTone === "err"
        ? theme.err
        : entry.approvalTone === "muted"
          ? theme.textMuted
          : theme.ok;

    if (isLivePeek) {
      return (
        <View key={entry.key} style={styles.entryHeaderRow}>
          {entry.mcpServer ? (
            <Text style={[styles.mcpBadge, { color: theme.accent, backgroundColor: theme.accentBg }]}>
              {entry.mcpServer}
            </Text>
          ) : null}
          <ShimmerText style={[styles.activityLine, { flex: 1, color: lineColor }]} numberOfLines={2}>
            {`${prefix}${displaySummary}`}
          </ShimmerText>
        </View>
      );
    }

    return (
      <View key={entry.key} style={styles.entryWrap}>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            animateLayoutEase(170);
            setExpandedRows((prev) => ({ ...prev, [entry.key]: !prev[entry.key] }));
          }}
          style={({ pressed }) => [styles.entryHeaderRow, pressStyle(pressed, 0.99)]}
        >
          {entry.category === "approval" ? (
            <View style={[styles.approvalDot, { backgroundColor: approvalDotCol }]} />
          ) : null}
          {entry.mcpServer ? (
            <Text style={[styles.mcpBadge, { color: theme.accent, backgroundColor: theme.accentBg }]}>
              {entry.mcpServer}
            </Text>
          ) : null}
          <Text
            style={[styles.activityLine, { flex: 1, color: lineColor }]}
            numberOfLines={isRowOpen ? undefined : 2}
          >
            {`${prefix}${displaySummary}`}
          </Text>
          {entry.category === "approval" && entry.approvalBadge ? (
            <Text style={[styles.badgeTxt, { color: approvalDotCol }]}>
              {entry.approvalBadge}
            </Text>
          ) : entry.exitCode !== null && entry.exitCode !== 0 ? (
            <Text style={[styles.badgeTxt, { color: theme.err }]}>exit {entry.exitCode}</Text>
          ) : entry.failed ? (
            <Text style={[styles.badgeTxt, { color: theme.err }]}>fail</Text>
          ) : null}
          <Text style={{ color: theme.textDim, fontSize: 10 }}>{isRowOpen ? "▾" : "▸"}</Text>
        </Pressable>

        {isRowOpen && (
          <View
            style={[
              styles.detailBox,
              { backgroundColor: theme.bgCode, borderColor: theme.border },
            ]}
          >
            <View style={styles.detailMetaRow}>
              <Text style={[styles.detailMetaTxt, { color: theme.textMuted }]}>
                {entry.category.toUpperCase()}
                {entry.mcpServer ? ` · ${entry.mcpServer}` : ""}
                {entry.ts > 0 ? ` · ${formatClockTime(entry.ts)}` : ""}
              </Text>
              <Pressable
                hitSlop={8}
                onPress={() => copyRowText(entry.key, entry.text)}
              >
                <Text
                  style={[
                    styles.detailCopyTxt,
                    { color: copiedRowKey === entry.key ? theme.ok : theme.accent },
                  ]}
                >
                  {copiedRowKey === entry.key ? "Copied" : "Copy"}
                </Text>
              </Pressable>
            </View>
            <Text selectable style={[styles.detailBodyTxt, { color: theme.textSoft }]}>
              {entry.text.trim() || "(no details)"}
            </Text>
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.activityWrap}>
      <View style={styles.activityHeaderRow}>
        <Pressable
          style={({ pressed }) => [
            styles.activityToggle,
            !stepRunning && [
              styles.workedPill,
              { borderColor: theme.border, backgroundColor: theme.bgCard },
            ],
            pressStyle(pressed, 0.98),
          ]}
          onPress={() => {
            animateLayoutEase(190);
            onToggleExpand(stepId);
          }}
        >
          {stepRunning ? (
            <>
              <PulseDot color={theme.accent} size={7} active style={{ marginRight: 2 }} />
              <LiveElapsedLabel
                activeVerb={activeVerb}
                startedAt={startedAt}
                stepCount={acts.length}
                color={theme.accent}
              />
              {counts.failed > 0 && (
                <View style={[styles.errCountPill, { backgroundColor: theme.errBg }]}>
                  <Text style={[styles.errCountTxt, { color: theme.err }]}>
                    {counts.failed} err
                  </Text>
                </View>
              )}
              <Text style={[styles.activityChevron, { color: theme.textMuted }]}>
                {expanded ? "⌃" : "⌄"}
              </Text>
            </>
          ) : (
            <>
              <Text style={[styles.activityLabel, { color: theme.textMuted }]}>
                {`Worked${finishedDur ? ` for ${finishedDur}` : ""}`}
                {approvals.length > 0
                  ? ` · ${approvals.length} ${approvals.length === 1 ? "approval" : "approvals"}`
                  : ""}
              </Text>
              {counts.failed > 0 && (
                <View style={[styles.errCountPill, { backgroundColor: theme.errBg }]}>
                  <Text style={[styles.errCountTxt, { color: theme.err }]}>
                    {counts.failed} err
                  </Text>
                </View>
              )}
              <Text style={[styles.activityChevron, { color: theme.textMuted }]}>
                {expanded ? "⌃" : "⌄"}
              </Text>
            </>
          )}
        </Pressable>
        {finishedClock ? (
          <Text style={[styles.activityTimestamp, { color: theme.textDim }]}>
            {finishedClock}
          </Text>
        ) : null}
      </View>

      {/* Calm natural-language work summary + last command pill when collapsed */}
      {!stepRunning && !expanded && toolVisibility !== "zen" && workSummary ? (
        <View style={[styles.activitySummaryWrap, { borderTopColor: theme.border }]}>
          <Pressable
            onPress={() => {
              animateLayoutEase(190);
              onToggleExpand(stepId);
            }}
            style={({ pressed }) => [pressStyle(pressed, 0.98)]}
          >
            <Text style={[styles.activitySummaryTxt, { color: theme.textMuted }]} numberOfLines={1}>
              {workSummary}
            </Text>
          </Pressable>
          {lastCommandSummary ? (
            <Pressable
              onPress={() => {
                animateLayoutEase(190);
                onToggleExpand(stepId);
              }}
              style={({ pressed }) => [
                styles.lastCmdChip,
                { borderColor: theme.border, backgroundColor: theme.bgCode },
                pressStyle(pressed, 0.98),
              ]}
            >
              <Text style={[styles.lastCmdPrompt, { color: theme.accent }]}>{">_"}</Text>
              <Text style={[styles.lastCmdTxt, { color: theme.textSoft }]} numberOfLines={1}>
                {lastCommandSummary}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Live streaming compact peek (suppressed in Zen mode) */}
      {stepRunning && !expanded && peekEntries.length > 0 && (
        <Pressable
          onPress={() => {
            animateLayoutEase(190);
            onToggleExpand(stepId);
          }}
          style={[styles.activityDrawer, { borderLeftColor: theme.borderStrong }]}
        >
          {peekEntries.map((entry, idx) =>
            renderTimelineEntry(entry, idx === peekEntries.length - 1),
          )}
        </Pressable>
      )}

      {/* Expanded interactive trace with local turn filters + separate global feed visibility row */}
      {expanded && (
        <View style={[styles.expandedBox, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
          <ScrollView
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, flexShrink: 0 }}
            contentContainerStyle={[styles.filterBar, { borderBottomColor: theme.border }]}
            {...HORIZONTAL_SWIPE_LOCK_PROPS}
          >
            {(
              [
                { id: "all", label: "All", show: true },
                { id: "thought", label: `Thinking (${counts.thought})`, show: counts.thought > 0 },
                { id: "command", label: `Tools (${counts.cmdTool})`, show: counts.cmdTool > 0 },
                { id: "approval", label: `Approvals (${counts.approval})`, show: counts.approval > 0 },
              ] as const
            )
              .filter((f) => f.show)
              .map((f) => {
                const active = filter === f.id;
                return (
                  <Pressable
                    key={f.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setFilter(f.id);
                    }}
                    style={[
                      styles.filterPill,
                      {
                        borderColor: active ? theme.accent : theme.border,
                        backgroundColor: active ? theme.accentBg : "transparent",
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterPillTxt,
                        { color: active ? theme.accent : theme.textMuted },
                      ]}
                    >
                      {f.label}
                    </Text>
                  </Pressable>
                );
              })}
          </ScrollView>

          <View
            style={[
              styles.globalVisWrap,
              { borderBottomColor: theme.border, backgroundColor: theme.bgElevated },
            ]}
          >
            <View style={styles.globalVisRow}>
              <Text style={[styles.globalVisLabel, { color: theme.textMuted }]}>Global feed:</Text>
              <View style={styles.globalVisPills}>
                {VIS_MODES.map((m) => {
                  const active = toolVisibility === m.id;
                  return (
                    <Pressable
                      key={m.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityHint={m.hint}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setToolVisibility(m.id);
                      }}
                      style={[
                        styles.filterPill,
                        {
                          borderColor: active ? theme.borderStrong : theme.border,
                          backgroundColor: active ? theme.bgCard : "transparent",
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.filterPillTxt,
                          { color: active ? theme.text : theme.textDim },
                        ]}
                      >
                        {m.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <Text style={[styles.globalVisHint, { color: theme.textDim }]}>
              {VIS_MODES.find((m) => m.id === toolVisibility)?.hint ??
                "Applies across all threads"}
            </Text>
          </View>

          <View style={styles.expandedList}>
            {displayItems.length === 0 ? (
              <View style={styles.emptyFilterRow}>
                <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                  {toolVisibility === "all"
                    ? "No matching activity."
                    : `Filtered by "${toolVisibility === "hide_ok" ? "Hide OK" : "Zen"}" mode.`}
                </Text>
                {toolVisibility !== "all" && (
                  <Pressable
                    onPress={() => setToolVisibility("all")}
                    style={[styles.filterPill, { borderColor: theme.borderStrong }]}
                  >
                    <Text style={[styles.filterPillTxt, { color: theme.accent }]}>Show all</Text>
                  </Pressable>
                )}
              </View>
            ) : (
              displayItems.map((dItem) => {
                if (dItem.kind === "group" && dItem.entries && dItem.entries.length > 0) {
                  const grpOpen = Boolean(expandedGroups[dItem.key]);
                  const last = dItem.entries[dItem.entries.length - 1];
                  return (
                    <View key={dItem.key} style={styles.groupWrap}>
                      <Pressable
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setExpandedGroups((prev) => ({ ...prev, [dItem.key]: !prev[dItem.key] }));
                        }}
                        style={({ pressed }) => [styles.entryHeaderRow, pressStyle(pressed, 0.99)]}
                      >
                        <Text
                          style={[
                            styles.groupBadge,
                            { color: theme.accent, backgroundColor: theme.accentBg },
                          ]}
                        >
                          {dItem.groupLabel}
                        </Text>
                        <Text
                          style={[styles.activityLine, { flex: 1, color: theme.textMuted }]}
                          numberOfLines={1}
                        >
                          {formatFriendlyToolSummary(last.summary)}
                        </Text>
                        <Text style={{ color: theme.textDim, fontSize: 10 }}>
                          {grpOpen ? "▾" : "▸"}
                        </Text>
                      </Pressable>
                      {grpOpen && (
                        <View style={[styles.groupChildren, { borderLeftColor: theme.borderStrong }]}>
                          {dItem.entries.map((child) => renderTimelineEntry(child))}
                        </View>
                      )}
                    </View>
                  );
                }
                return dItem.entry ? renderTimelineEntry(dItem.entry) : null;
              })
            )}
          </View>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  activityWrap: { gap: 4 },
  activityHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  activityToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 2,
    flexShrink: 1,
  },
  workedPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  activityLabel: { fontSize: 12.5, fontWeight: "500" },
  activityChevron: { fontSize: 12, fontWeight: "600" },
  activityTimestamp: { fontSize: 11, fontFamily: MONO_FONT },
  errCountPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
  },
  errCountTxt: {
    fontSize: 10,
    fontWeight: "700",
  },
  activitySummaryWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 5,
    marginTop: 1,
    gap: 5,
  },
  activitySummaryTxt: { fontSize: 12, lineHeight: 16 },
  lastCmdChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    alignSelf: "flex-start",
    maxWidth: "100%",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  lastCmdPrompt: { fontSize: 10, fontFamily: MONO_FONT, fontWeight: "700" },
  lastCmdTxt: { fontSize: 11, fontFamily: MONO_FONT, flexShrink: 1 },
  activityDrawer: {
    borderLeftWidth: 2,
    paddingLeft: 10,
    paddingVertical: 3,
    gap: 4,
  },
  expandedBox: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    marginTop: 2,
  },
  filterBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  filterPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterPillTxt: { fontSize: 10.5, fontWeight: "600" },
  globalVisWrap: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 3,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  globalVisRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 5,
  },
  globalVisLabel: {
    fontSize: 10.5,
    fontWeight: "600",
    marginRight: 2,
  },
  globalVisPills: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 5,
  },
  globalVisHint: {
    fontSize: 10,
  },
  expandedList: {
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 5,
  },
  emptyFilterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 4,
  },
  entryWrap: { gap: 4 },
  entryHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingVertical: 2,
  },
  activityLine: { fontSize: 11.8, fontFamily: MONO_FONT, lineHeight: 16.5 },
  thoughtRow: { paddingVertical: 1 },
  thoughtProse: { fontSize: 12.2, lineHeight: 17.5 },
  mcpBadge: {
    fontSize: 9.5,
    fontWeight: "700",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    overflow: "hidden",
  },
  approvalDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 5,
  },
  badgeTxt: {
    fontSize: 10,
    fontWeight: "700",
  },
  groupWrap: { gap: 4 },
  groupBadge: {
    fontSize: 10,
    fontWeight: "700",
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    overflow: "hidden",
  },
  groupChildren: {
    borderLeftWidth: 1.5,
    paddingLeft: 8,
    marginLeft: 4,
    gap: 4,
  },
  detailBox: {
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 4,
    marginLeft: 6,
  },
  detailMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  detailMetaTxt: {
    fontSize: 9.5,
    fontFamily: MONO_FONT,
    fontWeight: "600",
    letterSpacing: 0.3,
  },
  detailCopyTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  detailBodyTxt: {
    fontSize: 11.2,
    fontFamily: MONO_FONT,
    lineHeight: 16,
  },
});
