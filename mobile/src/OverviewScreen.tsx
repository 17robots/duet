import * as Haptics from "expo-haptics";
import React from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useTheme } from "./theme";
import { importSourceLabel, type RunRecord } from "./types";

interface OverviewScreenProps {
  workspaces: string[];
  runs: RunRecord[];
  activeRunId: string | null;
  refreshing: boolean;
  onRefresh: () => void;
  onSelectRun: (run: RunRecord) => void;
  onNewInWorkspace: (ws: string) => void;
  onOpenToolForWorkspace: (ws: string, tool: "files" | "diff" | "terminal") => void;
  onClose: () => void;
}

function cleanSnippet(raw: string): string {
  return (raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[Attached (?:image|file):[^\]]+\]\([^)]+\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function OverviewScreen({
  workspaces,
  runs,
  activeRunId,
  refreshing,
  onRefresh,
  onSelectRun,
  onNewInWorkspace,
  onOpenToolForWorkspace,
  onClose,
}: OverviewScreenProps) {
  const { theme } = useTheme();
  const activeRuns = runs.filter((r) => !r.archived && r.thread_kind !== "subagent");

  return (
    <View style={[styles.wrap, { backgroundColor: theme.bg }]}>
      {/* Slim Overview Header */}
      <View style={[styles.head, { borderBottomColor: theme.border }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: theme.text }]}>Niri Overview</Text>
          <Text style={[styles.sub, { color: theme.textMuted }]}>
            {workspaces.length} workspaces · {activeRuns.length} active columns
          </Text>
        </View>
        <Pressable
          style={[styles.doneBtn, { borderColor: theme.borderStrong, backgroundColor: theme.bgCard }]}
          onPress={() => {
            void Haptics.selectionAsync();
            onClose();
          }}
        >
          <Text style={[styles.doneTxt, { color: theme.text }]}>Done</Text>
        </Pressable>
      </View>

      {/* Vertical Stack of Horizontal Workspace Strips */}
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accent} />
        }
      >
        {workspaces.map((ws) => {
          const wsRuns = activeRuns.filter((r) => (r.workspace || "home") === ws);
          const isHome = ws === "home";
          const runningCnt = wsRuns.filter((r) => r.status === "running").length;
          return (
            <View key={ws} style={styles.wsSection}>
              <View style={styles.wsHead}>
                <View style={styles.wsHeadLeft}>
                  <Text style={[styles.wsLabel, { color: theme.text }]}>
                    {isHome ? "⌂ Home" : `/${ws}`}
                  </Text>
                  <Text style={[styles.wsCount, { color: theme.textMuted }]}>
                    {wsRuns.length} {wsRuns.length === 1 ? "col" : "cols"}
                  </Text>
                  {runningCnt > 0 && (
                    <View style={[styles.livePill, { backgroundColor: theme.warnBg }]}>
                      <Text style={[styles.livePillTxt, { color: theme.warn }]}>
                        {runningCnt} running
                      </Text>
                    </View>
                  )}
                </View>
                {!isHome && (
                  <View style={styles.wsQuickTools}>
                    <Pressable
                      style={[styles.wsToolChip, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onOpenToolForWorkspace(ws, "diff");
                      }}
                    >
                      <Text style={[styles.wsToolTxt, { color: theme.textSoft }]}>Diff</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.wsToolChip, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onOpenToolForWorkspace(ws, "files");
                      }}
                    >
                      <Text style={[styles.wsToolTxt, { color: theme.textSoft }]}>Files</Text>
                    </Pressable>
                  </View>
                )}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.stripRow}
              >
                {wsRuns.map((run) => {
                  const focused = activeRunId === run.id;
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
                  const dotCol =
                    run.status === "running" || run.status === "waiting_approval"
                      ? theme.warn
                      : run.status === "failed"
                        ? theme.err
                        : theme.ok;
                  return (
                    <Pressable
                      key={run.id}
                      style={[
                        styles.miniCard,
                        {
                          backgroundColor: theme.bgCard,
                          borderColor: focused ? theme.accent : theme.borderStrong,
                        },
                        focused && { backgroundColor: theme.bgElevated },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onSelectRun(run);
                      }}
                    >
                      <View style={styles.miniCardTop}>
                        <View style={[styles.dot, { backgroundColor: dotCol }]} />
                        <Text style={[styles.miniTitle, { color: theme.text }]} numberOfLines={1}>
                          {title}
                        </Text>
                      </View>
                      <Text style={[styles.miniSnippet, { color: theme.textMuted }]} numberOfLines={3}>
                        {snippet || "Empty thread"}
                      </Text>
                      <View style={styles.miniCardFoot}>
                        {wfBadge ? (
                          <View style={[styles.miniTag, { backgroundColor: theme.accentBg }]}>
                            <Text style={[styles.miniTagTxt, { color: theme.accent }]} numberOfLines={1}>
                              ⑂ {wfBadge}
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
                              ⎇ {run.worktree_branch.slice(0, 14)}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}

                {/* + New Column Slot at the end of every Niri workspace row */}
                <Pressable
                  style={[
                    styles.addSlot,
                    { borderColor: theme.borderStrong, backgroundColor: theme.bgCard },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onNewInWorkspace(ws);
                  }}
                >
                  <Text style={[styles.addPlus, { color: theme.accent }]}>+</Text>
                  <Text style={[styles.addLbl, { color: theme.textMuted }]}>New</Text>
                </Pressable>
              </ScrollView>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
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
  scroll: { paddingVertical: 12, gap: 16 },
  wsSection: { gap: 8 },
  wsHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
  },
  wsHeadLeft: { flexDirection: "row", alignItems: "center", gap: 7 },
  wsLabel: { fontSize: 13.5, fontWeight: "700" },
  wsCount: { fontSize: 11, fontFamily: "monospace" },
  livePill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 },
  livePillTxt: { fontSize: 10, fontWeight: "700" },
  wsQuickTools: { flexDirection: "row", gap: 6 },
  wsToolChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    borderWidth: 1,
  },
  wsToolTxt: { fontSize: 11, fontWeight: "500" },
  stripRow: { paddingHorizontal: 14, gap: 10 },
  miniCard: {
    width: 210,
    height: 126,
    borderRadius: 14,
    borderWidth: 1,
    padding: 11,
    justifyContent: "space-between",
  },
  miniCardTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, flexShrink: 0 },
  miniTitle: { fontSize: 12.5, fontWeight: "600", flex: 1 },
  miniSnippet: { fontSize: 11.5, lineHeight: 16, marginTop: 4, flex: 1 },
  miniCardFoot: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4 },
  miniTag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, maxWidth: 120 },
  miniTagTxt: { fontSize: 10, fontWeight: "600", fontFamily: "monospace" },
  addSlot: {
    width: 84,
    height: 126,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  addPlus: { fontSize: 22, fontWeight: "500" },
  addLbl: { fontSize: 11, fontWeight: "500" },
});
