import * as Haptics from "expo-haptics";
import React, { memo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { duetApi } from "./api";
import type { ControlsTab } from "./ControlsModal";
import { useMobileActions, type ToolId } from "./MobileContexts";
import { cleanSnippet, isRunSettled } from "./runFilters";
import { RenameThreadModal } from "./ThreadExtrasModals";
import { MONO_FONT, useTheme } from "./theme";
import type { RunRecord } from "./types";
import { ChipPill, deferModal, pressStyle, PulseDot, SheetActionRow, SheetModal } from "./ui";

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

const DRAWER_CONTROLS_SHORTCUTS: ReadonlyArray<{ tab: ControlsTab; label: string }> = [
  { tab: "workflows", label: "Workflows & Schedules" },
  { tab: "usage", label: "Usage & Quotas" },
  { tab: "connections", label: "Import, CLIs & MCP" },
  { tab: "diagnostics", label: "Diagnostics & Storage" },
  { tab: "vault", label: "Secrets Vault" },
];

const SNOOZE_PRESETS = [
  { label: "Snooze 30m", mins: 30 },
  { label: "Snooze 2h", mins: 120 },
  { label: "Tomorrow", mins: 60 * 16 },
] as const;

interface WorkspaceToolsSheetProps {
  visible: boolean;
  mode?: "new" | "drawer";
  activeWsForTools?: string;
  activeRun?: RunRecord | null;
  connected: boolean;
  onClose: () => void;
}

export const WorkspaceToolsSheet = memo(function WorkspaceToolsSheet({
  visible,
  mode = "new",
  activeWsForTools,
  activeRun,
  connected,
  onClose,
}: WorkspaceToolsSheetProps) {
  const { theme } = useTheme();
  const {
    host,
    selectTool,
    startBlankChat,
    startSideChat,
    openControls,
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
        {!isNewMode && (
          <>
            {DRAWER_CONTROLS_SHORTCUTS.map((item) => (
              <SheetActionRow
                key={item.tab}
                label={item.label}
                haptic
                onPress={() => {
                  onClose();
                  deferModal(() => openControls(item.tab));
                }}
              />
            ))}
            <SheetActionRow
              label="Machines, QR Pairing & Themes"
              leading={<PulseDot color={connected ? theme.ok : theme.warn} size={8} active={!connected} />}
              haptic
              onPress={() => {
                onClose();
                deferModal(openConnect);
              }}
            />
          </>
        )}
      </ScrollView>
    </SheetModal>
  );
});

interface ThreadTriageSheetProps {
  run: RunRecord | null;
  isParked: boolean;
  isUnread: boolean;
  onClose: () => void;
}

export const ThreadTriageSheet = memo(function ThreadTriageSheet({
  run,
  isParked,
  isUnread,
  onClose,
}: ThreadTriageSheetProps) {
  const { theme } = useTheme();
  const {
    host,
    closeDrawer,
    wakeRun,
    snoozeRun,
    startSideChat,
    toggleParkRun,
    regenerateTitle,
    toggleUnread,
    openGuestShare,
    vaultArchiveRun,
    syncAfterMutation,
    showHud,
  } = useMobileActions();
  const settled = run ? isRunSettled(run) : false;
  const [renameTarget, setRenameTarget] = useState<RunRecord | null>(null);

  return (
    <>
    <SheetModal visible={Boolean(run)} onClose={onClose}>
      {run && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 11, paddingBottom: 8 }}
        >
          <Text style={[styles.sheetTitle, { color: theme.text }]} numberOfLines={1}>
            {(run.title || "").trim() || cleanSnippet(run.prompt) || "Thread actions"}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
            {run.snoozed_until && run.snoozed_until > Date.now() ? (
              <ChipPill
                label="Wake Now"
                active
                onPress={() => {
                  const id = run.id;
                  onClose();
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
                    onClose();
                    void snoozeRun(id, opt.mins);
                  }}
                />
              ))
            )}
          </View>
          <SheetActionRow
            label="Start Side Chat"
            tone="accent"
            trailing="↳"
            onPress={() => {
              const r = run;
              onClose();
              closeDrawer();
              startSideChat(r);
            }}
          />
          {!settled && (
            <SheetActionRow
              label="Settle Thread"
              tone="ok"
              trailing="✓"
              onPress={() => {
                const r = run;
                onClose();
                void duetApi
                  .settleRun(host, r.id, { note: "", cleanup_worktree: Boolean(r.worktree_path) })
                  .then(() => {
                    showHud("Thread settled", 1600);
                    return syncAfterMutation();
                  })
                  .catch((e) => showHud(e instanceof Error ? e.message : "Settle failed", 2000));
              }}
            />
          )}
          <SheetActionRow
            label={isParked ? "Unpark Thread" : "Park Thread"}
            trailing="◫"
            onPress={() => {
              const id = run.id;
              onClose();
              toggleParkRun(id);
            }}
          />
          <SheetActionRow
            label={run.pinned ? "Unpin Thread" : "Pin Thread"}
            trailing="📌"
            onPress={() => {
              const r = run;
              onClose();
              void duetApi
                .updateRunMeta(host, r.id, { pinned: !r.pinned })
                .then(() => syncAfterMutation())
                .catch((e) => showHud(e instanceof Error ? e.message : "Pin failed", 2000));
            }}
          />
          {settled && (
            <SheetActionRow
              label="Reopen Thread"
              tone="ok"
              trailing="↺"
              onPress={() => {
                const id = run.id;
                onClose();
                void duetApi
                  .unarchiveRun(host, id)
                  .then(() => syncAfterMutation())
                  .catch((e) => showHud(e instanceof Error ? e.message : "Reopen failed", 2000));
              }}
            />
          )}
          <SheetActionRow
            label="Rename Thread"
            trailing="✎"
            onPress={() => {
              const r = run;
              onClose();
              deferModal(() => setRenameTarget(r));
            }}
          />
          <SheetActionRow
            label="Regenerate Title"
            trailing="✨"
            onPress={() => {
              const id = run.id;
              onClose();
              void regenerateTitle(id);
            }}
          />
          <SheetActionRow
            label={isUnread ? "Mark Read" : "Mark Unread"}
            trailing="●"
            onPress={() => {
              const id = run.id;
              onClose();
              toggleUnread(id);
            }}
          />
          <SheetActionRow
            label="Guest Share Link"
            onPress={() => {
              const r = run;
              onClose();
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
              onClose();
              void vaultArchiveRun(id);
            }}
          />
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
  toolsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  toolTile: { width: "48%", flexGrow: 1, borderRadius: 14, borderWidth: 1, padding: 12, gap: 5 },
  toolBadge: { alignSelf: "flex-start", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  toolBadgeTxt: { fontSize: 10, fontWeight: "700", fontFamily: MONO_FONT },
  toolTileTitle: { fontSize: 14, fontWeight: "600", marginTop: 2 },
  toolTileSub: { fontSize: 11.5, lineHeight: 16 },
});
