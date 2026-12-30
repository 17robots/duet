import * as Haptics from "expo-haptics";
import React, { memo, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { duetApi } from "./api";
import { useMobileActions, type ToolId } from "./MobileContexts";
import { cleanSnippet, isRunSettled } from "./runFilters";
import { RenameThreadModal } from "./ThreadExtrasModals";
import { MONO_FONT, useTheme } from "./theme";
import type { RunRecord } from "./types";
import { animateLayoutEase, ChipPill, deferModal, pressStyle, PulseDot, SectionLabel, SheetActionRow, SheetModal } from "./ui";

export type { ToolId };

export const TOOL_ITEMS: ReadonlyArray<{
  id: ToolId;
  title: string;
  short: string;
  sub: string;
  badge: string;
}> = [
  { id: "files", title: "Files", short: "Files", sub: "Browse, grep, edit & inspect repo files", badge: "files" },
  { id: "diff", title: "Diff & PRs", short: "Diff", sub: "Changes, Jujutsu, PR Review & Issues", badge: "diff" },
  { id: "terminal", title: "Terminal", short: "Term", sub: "Interactive workspace terminal & SSH", badge: "term" },
  { id: "preview", title: "Dev Preview", short: "Preview", sub: "Shared CDP browser, ports & console errors", badge: "web" },
  { id: "screen", title: "Desktop Screen", short: "Screen", sub: "View, click, type & drive desktop windows", badge: "scr" },
  { id: "devices", title: "Devices", short: "Devices", sub: "Android ADB & AVD control + Logcat", badge: "dev" },
];

export const NEW_SESSION_TOOLS: ReadonlyArray<{
  id: ToolId;
  title: string;
  short: string;
  sub: string;
  badge: string;
}> = TOOL_ITEMS.filter((t) => t.id !== "files" && t.id !== "diff");

export const INFO_INSPECT_TOOLS: ReadonlyArray<{
  id: ToolId;
  title: string;
  short: string;
  sub: string;
  badge: string;
}> = TOOL_ITEMS.filter((t) => t.id === "files" || t.id === "diff");

const SNOOZE_PRESETS = [
  { label: "Snooze 30m", mins: 30 },
  { label: "Snooze 1h", mins: 60 },
  { label: "Snooze 2h", mins: 120 },
  { label: "Tomorrow", mins: 60 * 16 },
] as const;

interface WorkspaceToolsSheetProps {
  visible: boolean;
  mode?: "new" | "drawer";
  activeWsForTools?: string;
  activeRun?: RunRecord | null;
  liveSubCount?: number;
  connected: boolean;
  onToggleInlineTerminal?: () => void;
  onOpenThreadInfo?: () => void;
  onClose: () => void;
}

export const WorkspaceToolsSheet = memo(function WorkspaceToolsSheet({
  visible,
  mode = "new",
  activeWsForTools,
  activeRun,
  liveSubCount = 0,
  connected,
  onToggleInlineTerminal,
  onOpenThreadInfo,
  onClose,
}: WorkspaceToolsSheetProps) {
  const { theme } = useTheme();
  const {
    host,
    selectTool,
    startBlankChat,
    startSideChat,
    openSettings,
    openConnect,
  } = useMobileActions();
  const isNewMode = mode === "new";
  const gridItems = isNewMode ? NEW_SESSION_TOOLS : TOOL_ITEMS;

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ gap: 12 }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 11, paddingBottom: 6 }}>
        <View style={{ gap: 2 }}>
          <Text style={[styles.sheetTitle, { color: theme.text }]}>
            {isNewMode ? "New" : "Tools"}
          </Text>
          <Text style={[styles.sheetSub, { color: theme.textMuted }]}>
            {host.name} · {activeWsForTools ? `/${activeWsForTools}` : "Home"}
          </Text>
        </View>
        {isNewMode && (
          <>
            <SheetActionRow
              label="New Chat"
              tone="accent"
              highlighted
              trailing="+"
              haptic
              onPress={() => {
                onClose();
                startBlankChat(activeWsForTools || undefined);
              }}
            />
            {activeRun && (
              <SheetActionRow
                label="Side Chat"
                trailing="↳"
                haptic
                onPress={() => {
                  onClose();
                  startSideChat(activeRun);
                }}
              />
            )}
          </>
        )}

        {/* Section 1: Workspace Tools */}
        <View style={styles.sectionBlock}>
          <SectionLabel>Workspace Tools</SectionLabel>
          {!isNewMode && activeRun && onToggleInlineTerminal && (
            <SheetActionRow
              label="Quick Terminal Drawer"
              trailing=">_"
              tone="accent"
              highlighted
              haptic
              onPress={() => {
                onClose();
                onToggleInlineTerminal();
              }}
            />
          )}
          <View style={styles.toolsGrid}>
            {gridItems.map((t) => (
              <Pressable
                key={t.id}
                style={({ pressed }) => [
                  styles.toolTile,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                  pressStyle(pressed, 0.96),
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  selectTool(t.id);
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
        </View>

        {/* Section 2: Navigation & Views + Consolidated Settings */}
        {!isNewMode && (
          <View style={styles.sectionBlock}>
            <SectionLabel>Navigation &amp; Views</SectionLabel>
            {activeRun && onOpenThreadInfo && (
              <SheetActionRow
                label={
                  liveSubCount > 0
                    ? `Thread Info & Subagents (${liveSubCount} live)`
                    : "Thread Info, Subagents & PRs"
                }
                leading={
                  liveSubCount > 0 ? <PulseDot color={theme.accent} size={7} active /> : undefined
                }
                trailing="↳"
                haptic
                onPress={() => {
                  onClose();
                  deferModal(onOpenThreadInfo);
                }}
              />
            )}
            <SheetActionRow
              label="Machines, QR Pairing & Themes"
              leading={<PulseDot color={connected ? theme.ok : theme.warn} size={8} active={!connected} />}
              trailing="›"
              haptic
              onPress={() => {
                onClose();
                deferModal(openConnect);
              }}
            />
            <SheetActionRow
              label="Settings"
              trailing="›"
              haptic
              onPress={() => {
                onClose();
                deferModal(openSettings);
              }}
            />
          </View>
        )}
      </ScrollView>
    </SheetModal>
  );
});

interface ThreadTriageSheetProps {
  run: RunRecord | null;
  workspaces: string[];
  isUnread: boolean;
  onClose: () => void;
}

export const ThreadTriageSheet = memo(function ThreadTriageSheet({
  run,
  workspaces,
  isUnread,
  onClose,
}: ThreadTriageSheetProps) {
  const { theme } = useTheme();
  const {
    host,
    closeDrawer,
    approveRun,
    settleRun,
    wakeRun,
    snoozeRun,
    startSideChat,
    moveRunToWorkspace,
    regenerateTitle,
    toggleUnread,
    openGuestShare,
    vaultArchiveRun,
    syncAfterMutation,
    showHud,
  } = useMobileActions();
  const settled = run ? isRunSettled(run) : false;
  const isWaitingApproval = run?.status === "waiting_approval";
  const currentWs = run?.workspace || "home";
  const [renameTarget, setRenameTarget] = useState<RunRecord | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const handleClose = () => {
    setMoveOpen(false);
    setMoreOpen(false);
    onClose();
  };

  return (
    <>
    <SheetModal visible={Boolean(run)} onClose={handleClose}>
      {run && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 10, paddingBottom: 8 }}
        >
          <Text style={[styles.sheetTitle, { color: theme.text }]} numberOfLines={1}>
            {(run.title || "").trim() || cleanSnippet(run.prompt) || "Thread actions"}
          </Text>

          {/* Primary Review & Approve CTA when awaiting approval */}
          {isWaitingApproval && (
            <SheetActionRow
              label="Review Waiting Step"
              trailing="→"
              tone="warn"
              highlighted
              haptic
              onPress={() => {
                const r = run;
                handleClose();
                void approveRun(r);
              }}
            />
          )}

          {/* Compact 4-Tile Primary Actions */}
          <View style={styles.triageGrid}>
            <Pressable
              style={({ pressed }) => [
                styles.triageTile,
                { borderColor: theme.ok, backgroundColor: theme.okBg },
                pressStyle(pressed, 0.94),
              ]}
              onPress={() => {
                const r = run;
                void Haptics.selectionAsync();
                handleClose();
                if (settled) {
                  void duetApi
                    .unarchiveRun(host, r.id)
                    .then(() => syncAfterMutation())
                    .catch((e) => showHud(e instanceof Error ? e.message : "Reopen failed", 2000));
                } else {
                  // Always quick-settle preserving git worktree with 4s Undo toast
                  settleRun(r);
                }
              }}
            >
              <Text style={[styles.triageTileGlyph, { color: theme.ok }]}>
                {settled ? "↺" : "✓"}
              </Text>
              <Text style={[styles.triageTileTxt, { color: theme.ok }]} numberOfLines={1}>
                {settled ? "Reopen" : "Settle"}
              </Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                styles.triageTile,
                { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                pressStyle(pressed, 0.94),
              ]}
              onPress={() => {
                const r = run;
                void Haptics.selectionAsync();
                handleClose();
                closeDrawer();
                startSideChat(r);
              }}
            >
              <Text style={[styles.triageTileGlyph, { color: theme.accent }]}>↳</Text>
              <Text style={[styles.triageTileTxt, { color: theme.accent }]} numberOfLines={1}>
                Side Chat
              </Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                styles.triageTile,
                { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.94),
              ]}
              onPress={() => {
                const r = run;
                void Haptics.selectionAsync();
                handleClose();
                deferModal(() => setRenameTarget(r));
              }}
            >
              <Text style={[styles.triageTileGlyph, { color: theme.text }]}>✎</Text>
              <Text style={[styles.triageTileTxt, { color: theme.textSoft }]} numberOfLines={1}>
                Rename
              </Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                styles.triageTile,
                {
                  borderColor: run.pinned ? theme.accent : theme.borderStrong,
                  backgroundColor: run.pinned ? theme.accentBg : theme.bgElevated,
                },
                pressStyle(pressed, 0.94),
              ]}
              onPress={() => {
                const r = run;
                void Haptics.selectionAsync();
                handleClose();
                void duetApi
                  .updateRunMeta(host, r.id, { pinned: !r.pinned })
                  .then(() => syncAfterMutation())
                  .catch((e) => showHud(e instanceof Error ? e.message : "Pin failed", 2000));
              }}
            >
              <Text
                style={[styles.triageTileGlyph, { color: run.pinned ? theme.accent : theme.text }]}
              >
                {run.pinned ? "★" : "☆"}
              </Text>
              <Text
                style={[styles.triageTileTxt, { color: run.pinned ? theme.accent : theme.textSoft }]}
                numberOfLines={1}
              >
                {run.pinned ? "Unpin" : "Pin"}
              </Text>
            </Pressable>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
            {run.snoozed_until && run.snoozed_until > Date.now() ? (
              <ChipPill
                label="Wake Now"
                active
                onPress={() => {
                  const id = run.id;
                  handleClose();
                  void wakeRun(id);
                }}
              />
            ) : (
              SNOOZE_PRESETS.map((opt) => (
                <ChipPill
                  key={opt.label}
                  label={opt.label}
                  active
                  tone="neutral"
                  onPress={() => {
                    const id = run.id;
                    handleClose();
                    void snoozeRun(id, opt.mins);
                  }}
                />
              ))
            )}
          </View>

          {workspaces.length > 1 && (
            <View style={{ gap: 8 }}>
              <SheetActionRow
                label={`Move to Workspace · ${currentWs === "home" ? "Home" : `/${currentWs}`}`}
                trailing={moveOpen ? "▾" : "▸"}
                haptic
                onPress={() => {
                  animateLayoutEase(160);
                  setMoveOpen((v) => !v);
                }}
              />
              {moveOpen && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7, paddingHorizontal: 2 }}>
                  {workspaces.map((ws) => {
                    const isHere = ws === currentWs;
                    return (
                      <ChipPill
                        key={ws}
                        label={ws === "home" ? "Home" : `/${ws}`}
                        active={isHere}
                        haptic
                        onPress={() => {
                          if (isHere) return;
                          const r = run;
                          handleClose();
                          void moveRunToWorkspace(r, ws);
                        }}
                      />
                    );
                  })}
                </View>
              )}
            </View>
          )}

          <SheetActionRow
            label={isUnread ? "Mark Read" : "Mark Unread"}
            trailing="●"
            onPress={() => {
              const id = run.id;
              handleClose();
              toggleUnread(id);
            }}
          />

          <Pressable
            style={({ pressed }) => [
              styles.triageMoreBtn,
              { borderColor: theme.border },
              pressStyle(pressed, 0.97),
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              animateLayoutEase(160);
              setMoreOpen((v) => !v);
            }}
          >
            <Text style={[styles.triageMoreTxt, { color: theme.textMuted }]}>
              More actions {moreOpen ? "▾" : "▸"}
            </Text>
          </Pressable>

          {moreOpen && (
            <View style={{ gap: 8 }}>
              <SheetActionRow
                label="Regenerate Title"
                trailing="AI"
                onPress={() => {
                  const id = run.id;
                  handleClose();
                  void regenerateTitle(id);
                }}
              />
              <SheetActionRow
                label="Guest Share Link"
                onPress={() => {
                  const r = run;
                  handleClose();
                  closeDrawer();
                  deferModal(() =>
                    openGuestShare(
                      r.id,
                      (r.title || "").trim() || cleanSnippet(r.prompt) || "Thread",
                    ),
                  );
                }}
              />
              <SheetActionRow
                label="Move to Archive Vault"
                tone="warn"
                onPress={() => {
                  const id = run.id;
                  handleClose();
                  void vaultArchiveRun(id);
                }}
              />
              {!settled && Boolean(run.worktree_path) && (
                <SheetActionRow
                  label="Settle & Delete Worktree…"
                  tone="err"
                  onPress={() => {
                    const r = run;
                    handleClose();
                    deferModal(() => {
                      const branchInfo = r.worktree_branch
                        ? `Branch "${r.worktree_branch}" and its isolated worktree`
                        : "This thread's isolated git worktree";
                      Alert.alert(
                        "Settle & Delete Worktree?",
                        `${branchInfo} (${r.worktree_path}) will be permanently deleted, including any uncommitted changes.`,
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Delete Worktree",
                            style: "destructive",
                            onPress: () => {
                              void duetApi
                                .settleRun(host, r.id, { note: "", cleanup_worktree: true })
                                .then(() => {
                                  showHud("Settled & worktree removed", 2000);
                                  return syncAfterMutation();
                                })
                                .catch((e) =>
                                  showHud(e instanceof Error ? e.message : "Settle failed", 2000),
                                );
                            },
                          },
                        ],
                      );
                    });
                  }}
                />
              )}
            </View>
          )}
        </ScrollView>
      )}
    </SheetModal>
    <RenameThreadModal
      visible={Boolean(renameTarget)}
      host={host}
      run={renameTarget}
      onClose={() => setRenameTarget(null)}
      onRenamed={() => {
        showHud("Title updated", 1500);
        void syncAfterMutation();
      }}
    />
    </>
  );
});

const styles = StyleSheet.create({
  sheetTitle: { fontSize: 16, fontWeight: "700" },
  sheetSub: { fontSize: 12, fontFamily: MONO_FONT },
  sectionBlock: { gap: 8, marginTop: 2 },
  toolsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  toolTile: { width: "48%", flexGrow: 1, borderRadius: 14, borderWidth: 1, padding: 12, gap: 5 },
  toolBadge: { alignSelf: "flex-start", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  toolBadgeTxt: { fontSize: 10, fontWeight: "700", fontFamily: MONO_FONT },
  toolTileTitle: { fontSize: 14, fontWeight: "600", marginTop: 2 },
  toolTileSub: { fontSize: 11.5, lineHeight: 16 },
  triageGrid: { flexDirection: "row", gap: 8 },
  triageTile: {
    flex: 1,
    minWidth: 0,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  triageTileGlyph: { fontSize: 16, fontWeight: "700", lineHeight: 18 },
  triageTileTxt: { fontSize: 11.5, fontWeight: "600" },
  triageMoreBtn: {
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
  },
  triageMoreTxt: { fontSize: 12.5, fontWeight: "600" },
});
