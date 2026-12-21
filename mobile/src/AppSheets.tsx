import * as Haptics from "expo-haptics";
import React, { memo } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { duetApi } from "./api";
import type { ControlsTab } from "./ControlsModal";
import { cleanSnippet, isRunSettled } from "./runFilters";
import { MONO_FONT, useTheme } from "./theme";
import type { PairedHost, RunRecord } from "./types";
import { deferModal, pressStyle, PulseDot, SheetModal } from "./ui";

export type ToolId = "files" | "diff" | "terminal" | "preview" | "lab" | "screen" | "devices";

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
  { id: "lab", title: "Code Lab", short: "Lab", sub: "Run & check polyglot scratchpads on host", badge: "lab" },
  { id: "screen", title: "Desktop Screen", short: "Screen", sub: "View, click, type & drive desktop windows", badge: "scr" },
  { id: "devices", title: "Devices", short: "Devices", sub: "Android ADB & AVD control + Logcat", badge: "dev" },
];

interface WorkspaceToolsSheetProps {
  visible: boolean;
  hostName: string;
  activeWsForTools?: string;
  connected: boolean;
  onClose: () => void;
  onSelectTool: (tool: ToolId) => void;
  onOpenPalette: () => void;
  onOpenOverview: () => void;
  onOpenControls: (tab: ControlsTab) => void;
  onOpenConnect: () => void;
}

export const WorkspaceToolsSheet = memo(function WorkspaceToolsSheet({
  visible,
  hostName,
  activeWsForTools,
  connected,
  onClose,
  onSelectTool,
  onOpenPalette,
  onOpenOverview,
  onOpenControls,
  onOpenConnect,
}: WorkspaceToolsSheetProps) {
  const { theme } = useTheme();
  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ gap: 12 }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 11, paddingBottom: 6 }}>
        <View style={styles.toolsSheetHead}>
          <Text style={[styles.toolsSheetTitle, { color: theme.text }]}>Workspace Tools</Text>
          <Text style={[styles.toolsSheetSub, { color: theme.textMuted }]}>
            {hostName} · {activeWsForTools ? `/${activeWsForTools}` : "Home"}
          </Text>
        </View>
        <View style={styles.toolsGrid}>
          {TOOL_ITEMS.map((t) => (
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
                onSelectTool(t.id);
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
            { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
            pressStyle(pressed, 0.98),
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            onClose();
            deferModal(onOpenPalette);
          }}
        >
          <Text style={[styles.machinesRowTxt, { color: theme.accent, fontWeight: "700" }]}>
            Command Palette (Quick Jump &amp; FTS Search)
          </Text>
          <Text style={{ color: theme.accent }}>⌘K</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.machinesRow,
            { borderColor: theme.border, backgroundColor: theme.bgElevated },
            pressStyle(pressed, 0.98),
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            onClose();
            onOpenOverview();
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
            onClose();
            deferModal(() => onOpenControls("workflows"));
          }}
        >
          <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
            Workflows, Needs You &amp; Schedules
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
            onClose();
            deferModal(() => onOpenControls("connections"));
          }}
        >
          <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
            Import Threads, CLI Updates &amp; MCPs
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
            onClose();
            deferModal(() => onOpenControls("usage"));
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
            onClose();
            deferModal(() => onOpenControls("diagnostics"));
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
            onClose();
            deferModal(() => onOpenControls("vault"));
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
            onClose();
            deferModal(() => onOpenControls("controls"));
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
            onClose();
            deferModal(onOpenConnect);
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
  );
});

interface ThreadTriageSheetProps {
  run: RunRecord | null;
  host: PairedHost;
  isParked: boolean;
  isUnread: boolean;
  onClose: () => void;
  onCloseDrawer: () => void;
  onWakeRun: (runId: string) => void | Promise<void>;
  onSnoozeRun: (runId: string, durationMins: number) => void | Promise<void>;
  onStartSideChat: (parentRun: RunRecord) => void;
  onToggleParkRun: (runId: string) => void;
  onRegenerateTitle: (runId: string) => void | Promise<void>;
  onToggleUnread: (runId: string) => void;
  onOpenGuestShare: (info: { id: string; title: string }) => void;
  onVaultArchiveRun: (runId: string) => void | Promise<unknown>;
  onSyncAfterMutation: () => void | Promise<void>;
  onShowHud: (msg: string, ms?: number) => void;
}

export const ThreadTriageSheet = memo(function ThreadTriageSheet({
  run,
  host,
  isParked,
  isUnread,
  onClose,
  onCloseDrawer,
  onWakeRun,
  onSnoozeRun,
  onStartSideChat,
  onToggleParkRun,
  onRegenerateTitle,
  onToggleUnread,
  onOpenGuestShare,
  onVaultArchiveRun,
  onSyncAfterMutation,
  onShowHud,
}: ThreadTriageSheetProps) {
  const { theme } = useTheme();
  const settled = run ? isRunSettled(run) : false;

  return (
    <SheetModal visible={Boolean(run)} onClose={onClose}>
      {run && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 11, paddingBottom: 8 }}
        >
          <Text style={[styles.toolsSheetTitle, { color: theme.text }]} numberOfLines={1}>
            {(run.title || "").trim() || cleanSnippet(run.prompt) || "Thread actions"}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
            {run.snoozed_until && run.snoozed_until > Date.now() ? (
              <Pressable
                style={({ pressed }) => [
                  styles.chip,
                  { borderColor: theme.accent, backgroundColor: theme.accentBg },
                  pressStyle(pressed, 0.95),
                ]}
                onPress={() => {
                  const id = run.id;
                  onClose();
                  void onWakeRun(id);
                }}
              >
                <Text style={[styles.chipTxt, { color: theme.accent }]}>Wake Now</Text>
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
                      styles.chip,
                      { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                      pressStyle(pressed, 0.95),
                    ]}
                    onPress={() => {
                      const id = run.id;
                      onClose();
                      void onSnoozeRun(id, opt.mins);
                    }}
                  >
                    <Text style={[styles.chipTxt, { color: theme.text }]}>{opt.label}</Text>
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
              const r = run;
              onClose();
              onCloseDrawer();
              onStartSideChat(r);
            }}
          >
            <Text style={[styles.machinesRowTxt, { color: theme.accent }]}>Start Side Chat</Text>
            <Text style={{ color: theme.accent }}>↳</Text>
          </Pressable>
          {!settled && (
            <Pressable
              style={({ pressed }) => [
                styles.machinesRow,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.98),
              ]}
              onPress={() => {
                const r = run;
                onClose();
                void duetApi
                  .settleRun(host, r.id, {
                    note: "",
                    cleanup_worktree: Boolean(r.worktree_path),
                  })
                  .then(() => {
                    onShowHud("Thread settled", 1600);
                    return onSyncAfterMutation();
                  })
                  .catch((e) => onShowHud(e instanceof Error ? e.message : "Settle failed", 2000));
              }}
            >
              <Text style={[styles.machinesRowTxt, { color: theme.ok }]}>Settle Thread</Text>
              <Text style={{ color: theme.ok }}>✓</Text>
            </Pressable>
          )}
          <Pressable
            style={({ pressed }) => [
              styles.machinesRow,
              { borderColor: theme.border, backgroundColor: theme.bgElevated },
              pressStyle(pressed, 0.98),
            ]}
            onPress={() => {
              const id = run.id;
              onClose();
              onToggleParkRun(id);
            }}
          >
            <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
              {isParked ? "Unpark Thread" : "Park Thread"}
            </Text>
            <Text style={{ color: theme.textMuted }}>◫</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.machinesRow,
              { borderColor: theme.border, backgroundColor: theme.bgElevated },
              pressStyle(pressed, 0.98),
            ]}
            onPress={() => {
              const r = run;
              onClose();
              void duetApi
                .updateRunMeta(host, r.id, { pinned: !r.pinned })
                .then(() => onSyncAfterMutation())
                .catch((e) => onShowHud(e instanceof Error ? e.message : "Pin failed", 2000));
            }}
          >
            <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
              {run.pinned ? "Unpin Thread" : "Pin Thread"}
            </Text>
            <Text style={{ color: theme.textMuted }}>📌</Text>
          </Pressable>
          {settled && (
            <Pressable
              style={({ pressed }) => [
                styles.machinesRow,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.98),
              ]}
              onPress={() => {
                const id = run.id;
                onClose();
                void duetApi
                  .unarchiveRun(host, id)
                  .then(() => onSyncAfterMutation())
                  .catch((e) => onShowHud(e instanceof Error ? e.message : "Reopen failed", 2000));
              }}
            >
              <Text style={[styles.machinesRowTxt, { color: theme.ok }]}>Reopen Thread</Text>
              <Text style={{ color: theme.ok }}>↺</Text>
            </Pressable>
          )}
          <Pressable
            style={({ pressed }) => [
              styles.machinesRow,
              { borderColor: theme.border, backgroundColor: theme.bgElevated },
              pressStyle(pressed, 0.98),
            ]}
            onPress={() => {
              const id = run.id;
              onClose();
              void onRegenerateTitle(id);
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
              const id = run.id;
              onClose();
              onToggleUnread(id);
            }}
          >
            <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
              {isUnread ? "Mark Read" : "Mark Unread"}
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
              const r = run;
              onClose();
              onCloseDrawer();
              deferModal(() =>
                onOpenGuestShare({
                  id: r.id,
                  title: (r.title || "").trim() || cleanSnippet(r.prompt) || "Thread",
                }),
              );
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
              const id = run.id;
              onClose();
              void onVaultArchiveRun(id);
            }}
          >
            <Text style={[styles.machinesRowTxt, { color: theme.warn }]}>Move to Archive Vault</Text>
            <Text style={{ color: theme.textMuted }}>›</Text>
          </Pressable>
        </ScrollView>
      )}
    </SheetModal>
  );
});

const styles = StyleSheet.create({
  toolsSheetHead: { gap: 2 },
  toolsSheetTitle: { fontSize: 16, fontWeight: "700" },
  toolsSheetSub: { fontSize: 12, fontFamily: MONO_FONT },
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
  toolBadgeTxt: { fontSize: 10, fontWeight: "700", fontFamily: MONO_FONT },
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
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipTxt: { fontSize: 12, fontWeight: "500" },
});
