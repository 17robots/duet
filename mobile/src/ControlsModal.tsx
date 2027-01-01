import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { duetApi } from "./api";
import { ConnectionsImportPanel } from "./ConnectionsImportPanel";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { SecretsVaultPanel } from "./SecretsVaultPanel";
import {
  MOBILE_THEME_LIST,
  MONO_FONT,
  type ReadingDensity,
  useTheme,
} from "./theme";
import {
  deferModal,
  pressStyle,
  PulseDot,
  SheetHeader,
} from "./ui";
import { UsagePanel } from "./UsagePanel";
import { WorkflowsPanel } from "./WorkflowsPanel";
import {
  isRunActiveOnStage,
  type MobileAppSettings,
  type PairedHost,
  type PermissionAuditResponse,
  type PermissionPolicy,
  type RunRecord,
  type ScheduleRecord,
} from "./types";

export type ControlsTab =
  | "controls"
  | "workflows"
  | "connections"
  | "usage"
  | "diagnostics"
  | "vault"
  | "advanced";

interface ControlsModalProps {
  visible?: boolean;
  host: PairedHost;
  connected?: boolean;
  workspace: string;
  activeRuns: RunRecord[];
  initialTab?: ControlsTab;
  homeViewMode?: "strip" | "board";
  onSetHomeViewMode?: (mode: "strip" | "board") => void;
  showTopTabStrip?: boolean;
  onToggleTopTabStrip?: (next: boolean) => void;
  stageHoldEnabled?: boolean;
  onToggleStageHold?: (next: boolean) => void;
  onOpenConnect?: () => void;
  onClose: () => void;
  requestCloseRef?: React.MutableRefObject<(() => void) | null>;
  onBroadcastDone: (count: number) => void;
  onRunTriggered: (runId: string) => void;
  onImported?: () => void;
}

const SCREEN_TITLES: Record<ControlsTab, string> = {
  controls: "Settings",
  workflows: "Workflows & Schedules",
  connections: "Import, CLIs & MCP",
  usage: "Usage & Quotas",
  diagnostics: "Diagnostics & Storage",
  vault: "Secrets Vault",
  advanced: "Budgets, VCS & Broadcast",
};

const POLICIES: ReadonlyArray<{ id: PermissionPolicy; label: string; hint: string }> = [
  { id: "read_only", label: "Read-only", hint: "Explore only, no edits" },
  { id: "ask", label: "Ask", hint: "Prompt on edits & shell" },
  { id: "accept_edits", label: "Accept Edits", hint: "Auto edits, ask shell" },
  { id: "full_auto", label: "Full Auto", hint: "Skip checks (guard on)" },
];

const EFFORT_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "", label: "Auto" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Med" },
  { id: "high", label: "High" },
  { id: "max", label: "Max" },
];

function SegmentedBar<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.segTrack,
        { backgroundColor: theme.bgElevated, borderColor: theme.border },
      ]}
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <Pressable
            key={opt.id || "__empty"}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [
              styles.segBtn,
              active && {
                backgroundColor: theme.bgCard,
                borderColor: theme.borderStrong,
              },
              pressStyle(pressed, 0.96),
            ]}
            onPress={() => {
              if (opt.id === value) return;
              void Haptics.selectionAsync();
              onChange(opt.id);
            }}
          >
            <Text
              style={[
                styles.segTxt,
                {
                  color: active ? theme.text : theme.textMuted,
                  fontWeight: active ? "700" : "500",
                },
              ]}
              numberOfLines={1}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function SettingsNavRow({
  glyph,
  label,
  sub,
  badge,
  badgeTone,
  first,
  onPress,
}: {
  glyph: string;
  label: string;
  sub: string;
  badge?: string;
  badgeTone?: "accent" | "warn";
  first?: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.navRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
        pressed && { backgroundColor: theme.bgElevated },
      ]}
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
    >
      <View
        style={[
          styles.navIconTile,
          { backgroundColor: theme.bgElevated, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.navIconTxt, { color: theme.textSoft }]}>{glyph}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
          {sub}
        </Text>
      </View>
      {badge ? (
        <View
          style={[
            styles.navBadge,
            {
              backgroundColor: badgeTone === "warn" ? theme.warnBg : theme.accentBg,
              borderColor: badgeTone === "warn" ? theme.warn : theme.accentBorder,
            },
          ]}
        >
          <Text
            style={[
              styles.navBadgeTxt,
              { color: badgeTone === "warn" ? theme.warn : theme.accent },
            ]}
          >
            {badge}
          </Text>
        </View>
      ) : null}
      <Text style={[styles.navChevron, { color: theme.textDim }]}>›</Text>
    </Pressable>
  );
}

export function ControlsModal({
  visible = true,
  host,
  connected = true,
  workspace,
  activeRuns,
  initialTab = "controls",
  homeViewMode = "strip",
  onSetHomeViewMode,
  showTopTabStrip = false,
  onToggleTopTabStrip,
  stageHoldEnabled = false,
  onToggleStageHold,
  onOpenConnect,
  onClose,
  requestCloseRef,
  onBroadcastDone,
  onRunTriggered,
  onImported,
}: ControlsModalProps) {
  const {
    theme,
    themeId,
    setThemeId,
    density,
    setDensity,
    toolVisibility,
    setToolVisibility,
  } = useTheme();
  const insets = useSafeAreaInsets();
  const [activeTab, setActiveTab] = useState<ControlsTab>(initialTab);
  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
    }
  }, [visible, initialTab]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState<MobileAppSettings | null>(null);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [runningSchedId, setRunningSchedId] = useState("");
  const [broadcastPrompt, setBroadcastPrompt] = useState("");
  const [broadcastAllOpen, setBroadcastAllOpen] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [sysPromptDraft, setSysPromptDraft] = useState("");
  const [postHookDraft, setPostHookDraft] = useState("");
  const [dailyBudgetDraft, setDailyBudgetDraft] = useState("");
  const [threadBudgetDraft, setThreadBudgetDraft] = useState("");
  const [baseRefDraft, setBaseRefDraft] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [auditData, setAuditData] = useState<PermissionAuditResponse>({
    entries: [],
    allowlists: [],
  });

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const loadedHostKeyRef = useRef("");
  const settingsRef = useRef<MobileAppSettings | null>(null);
  settingsRef.current = settings;
  const patchQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingPatchesRef = useRef(0);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  const flashStatus = useCallback((msg: string) => {
    setErrorMsg("");
    setStatusMsg(msg);
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    statusTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setStatusMsg("");
    }, 2400);
  }, []);

  const showError = useCallback((msg: string) => {
    if (statusTimerRef.current) {
      clearTimeout(statusTimerRef.current);
      statusTimerRef.current = null;
    }
    setStatusMsg("");
    setErrorMsg(msg);
  }, []);

  const hostFieldsDirty = Boolean(
    settings &&
      (baseRefDraft !== String(settings.vcs_base_ref || "") ||
        dailyBudgetDraft !== String(settings.daily_budget_usd || "") ||
        threadBudgetDraft !== String(settings.thread_budget_usd || "") ||
        sysPromptDraft !== String(settings.system_prompt || "")),
  );

  const resetHostDrafts = useCallback(() => {
    const cur = settingsRef.current;
    if (!cur) return;
    setSysPromptDraft(String(cur.system_prompt || ""));
    setPostHookDraft(String(cur.post_edit_hook || ""));
    setDailyBudgetDraft(String(cur.daily_budget_usd || ""));
    setThreadBudgetDraft(String(cur.thread_budget_usd || ""));
    setBaseRefDraft(String(cur.vcs_base_ref || ""));
  }, []);

  const confirmDiscardIfDirty = useCallback(
    (onProceed: () => void) => {
      if (!hostFieldsDirty) {
        onProceed();
        return;
      }
      Alert.alert(
        "Discard Unsaved Host Settings?",
        "You have unsaved changes to VCS base ref, budgets, or the global system prompt. Discard them?",
        [
          { text: "Keep Editing", style: "cancel" },
          {
            text: "Discard",
            style: "destructive",
            onPress: () => {
              resetHostDrafts();
              onProceed();
            },
          },
        ],
      );
    },
    [hostFieldsDirty, resetHostDrafts],
  );

  const handleBackToControls = useCallback(() => {
    void Haptics.selectionAsync();
    confirmDiscardIfDirty(() => setActiveTab("controls"));
  }, [confirmDiscardIfDirty]);

  const handleRequestCloseModal = useCallback(() => {
    void Haptics.selectionAsync();
    confirmDiscardIfDirty(onClose);
  }, [confirmDiscardIfDirty, onClose]);

  useEffect(() => {
    if (!requestCloseRef) return;
    requestCloseRef.current = () => {
      if (activeTab !== "controls") {
        confirmDiscardIfDirty(() => setActiveTab("controls"));
      } else {
        confirmDiscardIfDirty(onClose);
      }
    };
    return () => {
      requestCloseRef.current = null;
    };
  }, [requestCloseRef, activeTab, confirmDiscardIfDirty, onClose]);

  const loadAll = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const [s, sch, aud] = await Promise.all([
        duetApi.getSettings(host).catch(() => null),
        duetApi.listSchedules(host).catch(() => []),
        duetApi.permissionsAudit(host).catch(() => ({ entries: [], allowlists: [] })),
      ]);
      if (!mountedRef.current || loadSeqRef.current !== seq) return;
      if (s) {
        settingsRef.current = s;
        setSettings(s);
        setSysPromptDraft(String(s.system_prompt || ""));
        setPostHookDraft(String(s.post_edit_hook || ""));
        setDailyBudgetDraft(String(s.daily_budget_usd || ""));
        setThreadBudgetDraft(String(s.thread_budget_usd || ""));
        setBaseRefDraft(String(s.vcs_base_ref || ""));
      }
      setSchedules(Array.isArray(sch) ? sch : []);
      if (aud) setAuditData(aud);
      loadedHostKeyRef.current = `${host.id}:${host.activeUrl}`;
    } finally {
      if (mountedRef.current && loadSeqRef.current === seq) setLoading(false);
    }
  }, [host]);

  useEffect(() => {
    const hostKey = `${host.id}:${host.activeUrl}`;
    if ((activeTab === "controls" || activeTab === "advanced") && loadedHostKeyRef.current !== hostKey) {
      void loadAll();
    }
  }, [activeTab, host.id, host.activeUrl, loadAll]);

  const patchSettings = (patch: Partial<MobileAppSettings>) => {
    if (!settingsRef.current) return Promise.resolve();
    const run = patchQueueRef.current.then(async () => {
      const prev = settingsRef.current;
      if (!prev || !mountedRef.current) return;
      const next: MobileAppSettings = { ...prev, ...patch };
      settingsRef.current = next;
      setSettings((cur) => (cur ? { ...cur, ...patch } : next));
      pendingPatchesRef.current += 1;
      setSaving(true);
      try {
        const saved = await duetApi.saveSettings(host, next);
        if (!mountedRef.current) return;
        const resolved = saved || next;
        settingsRef.current = resolved;
        setSettings(resolved);
        if ("daily_budget_usd" in patch) setDailyBudgetDraft(String(resolved.daily_budget_usd || ""));
        if ("thread_budget_usd" in patch) setThreadBudgetDraft(String(resolved.thread_budget_usd || ""));
        if ("vcs_base_ref" in patch) setBaseRefDraft(String(resolved.vcs_base_ref || ""));
        if ("post_edit_hook" in patch) setPostHookDraft(String(resolved.post_edit_hook || ""));
        if ("system_prompt" in patch) setSysPromptDraft(String(resolved.system_prompt || ""));
        void Haptics.selectionAsync();
        flashStatus("Saved");
      } catch (e: unknown) {
        if (!mountedRef.current) return;
        settingsRef.current = prev;
        setSettings(prev);
        showError(e instanceof Error ? e.message : "Failed to save settings");
      } finally {
        pendingPatchesRef.current = Math.max(0, pendingPatchesRef.current - 1);
        if (mountedRef.current && pendingPatchesRef.current === 0) {
          setSaving(false);
        }
      }
    });
    patchQueueRef.current = run.catch(() => {});
    return run;
  };

  const curPolicy: PermissionPolicy = settings?.permission_policy || "accept_edits";
  const curGuard = settings?.dangerous_cmd_guard ?? true;

  const requestPolicyChange = (policy: PermissionPolicy) => {
    if (policy === curPolicy) return;
    if (policy === "full_auto") {
      Alert.alert(
        "Enable Full Auto?",
        "Agents will execute edits and shell commands automatically without prompting you for approval.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Enable Full Auto",
            style: "destructive",
            onPress: () => void patchSettings({ permission_policy: "full_auto" }),
          },
        ],
      );
      return;
    }
    void patchSettings({ permission_policy: policy });
  };

  const requestGuardToggle = (nextVal: boolean) => {
    if (!nextVal && curGuard) {
      Alert.alert(
        "Disable Dangerous Command Guard?",
        "Destructive commands like rm -rf, force push, sudo, and git reset --hard will no longer require explicit approval.",
        [
          { text: "Keep Enabled", style: "cancel" },
          {
            text: "Disable Guard",
            style: "destructive",
            onPress: () => void patchSettings({ dangerous_cmd_guard: false }),
          },
        ],
      );
      return;
    }
    void patchSettings({ dangerous_cmd_guard: nextVal });
  };

  const toggleSched = async (sched: ScheduleRecord) => {
    const nextEnabled = !sched.enabled;
    setSchedules((prev) =>
      prev.map((s) => (s.id === sched.id ? { ...s, enabled: nextEnabled } : s)),
    );
    try {
      await duetApi.toggleSchedule(host, sched.id, nextEnabled);
      void Haptics.selectionAsync();
    } catch {
      void loadAll();
    }
  };

  const runSchedNow = async (sched: ScheduleRecord) => {
    setRunningSchedId(sched.id);
    try {
      const res = await duetApi.createRun(host, {
        workspace: sched.workspace || "home",
        workflow: sched.workflow || "quick",
        prompt: sched.prompt,
        provider: sched.provider || settings?.default_provider || "claude",
        model: sched.model || "",
        cwd: sched.cwd && sched.cwd.trim() !== "." ? sched.cwd.trim() : "",
      });
      const newId = res.run?.id || (res as { run_id?: string }).run_id || "";
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (newId) onRunTriggered(newId);
      onClose();
    } catch (e: unknown) {
      showError(e instanceof Error ? e.message : "Failed to run schedule");
    } finally {
      setRunningSchedId("");
    }
  };

  const wsTargets = activeRuns.filter(
    (r) =>
      isRunActiveOnStage(r) &&
      (broadcastAllOpen || (r.workspace || "home") === (workspace || "home")),
  );

  const executeBroadcast = async () => {
    const text = broadcastPrompt.trim();
    if (!text || wsTargets.length === 0 || broadcasting) return;
    setBroadcasting(true);
    setErrorMsg("");
    try {
      let okCount = 0;
      let lastErr = "";
      for (const r of wsTargets) {
        try {
          await duetApi.steerRun(host, r.id, { note: text });
          okCount += 1;
        } catch (e: unknown) {
          lastErr = e instanceof Error ? e.message : "Broadcast failed";
        }
      }
      if (!mountedRef.current) return;
      if (okCount === 0) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        showError(lastErr || "Broadcast failed — could not reach active threads");
        return;
      }
      setBroadcastPrompt("");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onBroadcastDone(okCount);
      onClose();
    } finally {
      if (mountedRef.current) setBroadcasting(false);
    }
  };

  const confirmAndSendBroadcast = () => {
    const text = broadcastPrompt.trim();
    if (!text || wsTargets.length === 0 || broadcasting) return;
    const scopeLabel = broadcastAllOpen
      ? "All workspaces"
      : workspace === "home"
        ? "Home workspace"
        : `/${workspace}`;
    const previewNames = wsTargets.slice(0, 5).map((r) => {
      const label =
        (r.title || "").trim() ||
        (r.prompt || "").replace(/\s+/g, " ").trim().slice(0, 44) ||
        r.id.slice(0, 8);
      const wsPrefix = broadcastAllOpen ? `[/${r.workspace || "home"}] ` : "";
      return `• ${wsPrefix}${label}`;
    });
    const extraCount = wsTargets.length - previewNames.length;
    if (extraCount > 0) previewNames.push(`• …and ${extraCount} more`);
    const notePreview = text.length > 100 ? `${text.slice(0, 100)}…` : text;
    Alert.alert(
      `Broadcast to ${wsTargets.length} Thread${wsTargets.length === 1 ? "" : "s"}?`,
      `Scope: ${scopeLabel}\n\n${previewNames.join("\n")}\n\nInstruction: "${notePreview}"`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: `Send to ${wsTargets.length}`,
          onPress: () => void executeBroadcast(),
        },
      ],
    );
  };

  const cleanHostUrl = (host.activeUrl || "").replace(/^https?:\/\//i, "").replace(/\/$/, "");
  const activeAllowlistCount = (auditData.allowlists ?? []).length;
  const activeScheduleCount = schedules.filter((s) => s.enabled).length;
  const isSubScreen = activeTab !== "controls";

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}
    >
      {/* Clean Header: Root Settings OR Sub-Screen with ‹ Settings Back */}
      {isSubScreen ? (
        <View
          style={[
            styles.subHeader,
            { borderBottomColor: theme.border, backgroundColor: theme.bg },
          ]}
        >
          <Pressable
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Back to Settings"
            style={({ pressed }) => [styles.backBtn, pressStyle(pressed, 0.92)]}
            onPress={handleBackToControls}
          >
            <Text style={[styles.backChevron, { color: theme.accent }]}>‹</Text>
            <Text style={[styles.backTxt, { color: theme.accent }]}>Settings</Text>
          </Pressable>
          <Text style={[styles.subHeaderTitle, { color: theme.text }]} numberOfLines={1}>
            {SCREEN_TITLES[activeTab]}
          </Text>
          <View style={styles.subHeaderRight}>
            {saving && <ActivityIndicator size="small" color={theme.accent} />}
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close settings"
              style={({ pressed }) => [
                styles.donePill,
                { backgroundColor: theme.bgElevated, borderColor: theme.border },
                pressStyle(pressed, 0.92),
              ]}
              onPress={handleRequestCloseModal}
            >
              <Text style={[styles.donePillTxt, { color: theme.textSoft }]}>Done</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <SheetHeader
          title="Settings"
          subtitle={`${host.name} · ${workspace === "home" ? "Home" : `/${workspace}`}`}
          onClose={handleRequestCloseModal}
          rightExtra={saving ? <ActivityIndicator size="small" color={theme.accent} /> : undefined}
          style={{ paddingVertical: 12 }}
        />
      )}

      {errorMsg ? (
        <View
          style={[
            styles.errBanner,
            { backgroundColor: theme.errBg, borderBottomColor: theme.err },
          ]}
        >
          <Text style={[styles.errBannerTxt, { color: theme.err }]}>{errorMsg}</Text>
          <Pressable
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Dismiss error"
            onPress={() => setErrorMsg("")}
          >
            <Text style={[styles.errBannerDismiss, { color: theme.err }]}>✕</Text>
          </Pressable>
        </View>
      ) : statusMsg ? (
        <View
          style={[
            styles.banner,
            { backgroundColor: theme.accentBg, borderBottomColor: theme.border },
          ]}
        >
          <Text style={[styles.bannerTxt, { color: theme.accent }]}>{statusMsg}</Text>
        </View>
      ) : null}

      {activeTab === "usage" ? (
        <UsagePanel host={host} />
      ) : activeTab === "diagnostics" ? (
        <DiagnosticsPanel host={host} />
      ) : activeTab === "vault" ? (
        <SecretsVaultPanel host={host} />
      ) : activeTab === "workflows" ? (
        <WorkflowsPanel
          host={host}
          workspace={workspace}
          onRunTriggered={onRunTriggered}
          onClose={onClose}
        />
      ) : activeTab === "connections" ? (
        <ConnectionsImportPanel host={host} onImported={onImported} />
      ) : activeTab === "advanced" ? (
        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {loading && !settings ? (
            <View style={styles.inlineLoad}>
              <ActivityIndicator color={theme.accent} />
            </View>
          ) : (
            <>
              {/* VCS & Budgets */}
              {settings && (
                <>
                  <Text style={[styles.secLabel, { color: theme.textMuted }]}>
                    VCS, BUDGETS &amp; SYSTEM PROMPT
                  </Text>
                  <View
                    style={[
                      styles.card,
                      { backgroundColor: theme.bgCard, borderColor: theme.border },
                    ]}
                  >
                    <View style={styles.fieldGroup}>
                      <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>
                        Preferred VCS
                      </Text>
                      <SegmentedBar
                        value={(settings.vcs_preferred || "auto") as "auto" | "jj" | "git"}
                        options={[
                          { id: "auto", label: "Auto" },
                          { id: "jj", label: "Jujutsu (jj)" },
                          { id: "git", label: "Git" },
                        ]}
                        onChange={(v) => void patchSettings({ vcs_preferred: v })}
                      />
                    </View>

                    <View style={styles.fieldGroup}>
                      <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>
                        VCS Base Ref
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder="e.g. main"
                        placeholderTextColor={theme.textDim}
                        value={baseRefDraft}
                        onChangeText={setBaseRefDraft}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                    </View>

                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <View style={[styles.fieldGroup, { flex: 1 }]}>
                        <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>
                          Daily Limit (USD)
                        </Text>
                        <TextInput
                          style={[
                            styles.input,
                            {
                              backgroundColor: theme.bgInput,
                              borderColor: theme.border,
                              color: theme.text,
                            },
                          ]}
                          placeholder="Unlimited"
                          placeholderTextColor={theme.textDim}
                          keyboardType="decimal-pad"
                          value={dailyBudgetDraft}
                          onChangeText={setDailyBudgetDraft}
                        />
                      </View>
                      <View style={[styles.fieldGroup, { flex: 1 }]}>
                        <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>
                          Thread Limit (USD)
                        </Text>
                        <TextInput
                          style={[
                            styles.input,
                            {
                              backgroundColor: theme.bgInput,
                              borderColor: theme.border,
                              color: theme.text,
                            },
                          ]}
                          placeholder="Unlimited"
                          placeholderTextColor={theme.textDim}
                          keyboardType="decimal-pad"
                          value={threadBudgetDraft}
                          onChangeText={setThreadBudgetDraft}
                        />
                      </View>
                    </View>

                    <View style={styles.fieldGroup}>
                      <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>
                        Global System Prompt
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          styles.inputMultiline,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                        placeholder="Optional instruction prepended to new threads…"
                        placeholderTextColor={theme.textDim}
                        multiline
                        value={sysPromptDraft}
                        onChangeText={setSysPromptDraft}
                      />
                    </View>

                    {postHookDraft.trim().length > 0 && (
                      <View style={styles.fieldGroup}>
                        <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                          Post-Edit Hook (read-only · configured on host)
                        </Text>
                        <Text
                          style={[
                            styles.readOnlyCode,
                            {
                              color: theme.textMuted,
                              backgroundColor: theme.bgElevated,
                              borderColor: theme.border,
                            },
                          ]}
                          numberOfLines={2}
                        >
                          {postHookDraft}
                        </Text>
                      </View>
                    )}

                    <Pressable
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        { backgroundColor: theme.accent },
                        pressStyle(pressed, 0.96),
                      ]}
                      onPress={() =>
                        void patchSettings({
                          daily_budget_usd: dailyBudgetDraft.trim(),
                          thread_budget_usd: threadBudgetDraft.trim(),
                          vcs_base_ref: baseRefDraft.trim(),
                          system_prompt: sysPromptDraft.trim(),
                        })
                      }
                    >
                      <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                        Save Host Settings
                      </Text>
                    </Pressable>
                  </View>
                </>
              )}

              {/* Quick Broadcast */}
              <View style={styles.secHeaderRow}>
                <Text style={[styles.secLabel, { color: theme.textMuted, marginTop: 0 }]}>
                  QUICK BROADCAST ({wsTargets.length}{" "}
                  {broadcastAllOpen
                    ? "OPEN"
                    : `IN ${workspace === "home" ? "HOME" : `/${workspace.toUpperCase()}`}`}
                  )
                </Text>
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setBroadcastAllOpen((v) => !v);
                  }}
                  style={[
                    styles.smallBtn,
                    {
                      borderColor: broadcastAllOpen ? theme.accent : theme.border,
                      backgroundColor: theme.bgCard,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.smallBtnTxt,
                      { color: broadcastAllOpen ? theme.accent : theme.textMuted },
                    ]}
                  >
                    {broadcastAllOpen ? "All Workspaces" : "This Workspace"}
                  </Text>
                </Pressable>
              </View>
              <View
                style={[
                  styles.card,
                  { backgroundColor: theme.bgCard, borderColor: theme.border },
                ]}
              >
                <TextInput
                  style={[
                    styles.input,
                    styles.inputMultiline,
                    {
                      backgroundColor: theme.bgInput,
                      borderColor: theme.border,
                      color: theme.text,
                    },
                  ]}
                  placeholder={
                    wsTargets.length > 0
                      ? `Send one instruction to ${wsTargets.length} active thread${wsTargets.length === 1 ? "" : "s"}…`
                      : "No active threads in this workspace"
                  }
                  placeholderTextColor={theme.textDim}
                  multiline
                  value={broadcastPrompt}
                  onChangeText={setBroadcastPrompt}
                  editable={wsTargets.length > 0}
                />
                <Pressable
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    {
                      backgroundColor:
                        broadcastPrompt.trim() && wsTargets.length > 0
                          ? theme.accent
                          : theme.bgElevated,
                    },
                    pressStyle(pressed, 0.96),
                  ]}
                  disabled={!broadcastPrompt.trim() || wsTargets.length === 0 || broadcasting}
                  onPress={confirmAndSendBroadcast}
                >
                  <Text
                    style={[
                      styles.primaryBtnTxt,
                      {
                        color:
                          broadcastPrompt.trim() && wsTargets.length > 0
                            ? theme.accentText
                            : theme.textMuted,
                      },
                    ]}
                  >
                    {broadcasting
                      ? "Broadcasting…"
                      : `Send to ${wsTargets.length} thread${wsTargets.length === 1 ? "" : "s"} ↑`}
                  </Text>
                </Pressable>
              </View>

              {/* Scheduled Jobs Quick Controls */}
              {schedules.length > 0 && (
                <>
                  <Text style={[styles.secLabel, { color: theme.textMuted }]}>
                    SCHEDULED JOBS ({schedules.length})
                  </Text>
                  <View
                    style={[
                      styles.cardFlush,
                      { backgroundColor: theme.bgCard, borderColor: theme.border },
                    ]}
                  >
                    {schedules.map((s, idx) => (
                      <View
                        key={s.id}
                        style={[
                          styles.listRow,
                          idx > 0 && {
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: theme.border,
                          },
                        ]}
                      >
                        <View style={{ flex: 1, gap: 2 }}>
                          <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                            {s.name || s.prompt}
                          </Text>
                          <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                            /{s.workspace || "home"} · every {s.interval_mins}m ·{" "}
                            {s.provider || "default"}
                          </Text>
                        </View>
                        <Pressable
                          style={[
                            styles.smallBtn,
                            { backgroundColor: theme.bgElevated, borderColor: theme.border },
                          ]}
                          onPress={() => void toggleSched(s)}
                        >
                          <Text
                            style={[
                              styles.smallBtnTxt,
                              { color: s.enabled ? theme.ok : theme.textMuted },
                            ]}
                          >
                            {s.enabled ? "Active" : "Paused"}
                          </Text>
                        </Pressable>
                        <Pressable
                          style={[
                            styles.smallBtn,
                            {
                              backgroundColor: theme.accentBg,
                              borderColor: theme.accentBorder,
                            },
                          ]}
                          disabled={runningSchedId === s.id}
                          onPress={() => void runSchedNow(s)}
                        >
                          <Text style={[styles.smallBtnTxt, { color: theme.accent }]}>
                            {runningSchedId === s.id ? "…" : "▶ Run"}
                          </Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                </>
              )}

              {/* Approval Audit & Allowlists */}
              <Text style={[styles.secLabel, { color: theme.textMuted }]}>
                APPROVAL ALLOWLISTS &amp; AUDIT ({activeAllowlistCount} ACTIVE)
              </Text>
              <View
                style={[
                  styles.cardFlush,
                  { backgroundColor: theme.bgCard, borderColor: theme.border },
                ]}
              >
                {activeAllowlistCount > 0 ? (
                  (auditData.allowlists ?? []).map((al, idx) => (
                    <View
                      key={al.run_id}
                      style={[
                        styles.listRow,
                        idx > 0 && {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: theme.border,
                        },
                      ]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                          {al.run_id}
                        </Text>
                        <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                          Allowed: {(al.tools ?? []).join(", ")}
                        </Text>
                      </View>
                      <Pressable
                        style={[
                          styles.smallBtn,
                          { backgroundColor: theme.errBg, borderColor: theme.err },
                        ]}
                        onPress={() => {
                          void duetApi
                            .permissionsRevoke(host, al.run_id)
                            .then(() => {
                              void Haptics.selectionAsync();
                              flashStatus(`Revoked allowlist for ${al.run_id}`);
                              void loadAll();
                            })
                            .catch((e: unknown) => {
                              showError(
                                e instanceof Error ? e.message : "Failed to revoke allowlist",
                              );
                            });
                        }}
                      >
                        <Text style={[styles.smallBtnTxt, { color: theme.err }]}>Revoke</Text>
                      </Pressable>
                    </View>
                  ))
                ) : (
                  <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                    No active per-thread tool allowlists.
                  </Text>
                )}
                {(auditData.entries ?? []).slice(0, 8).map((ent, idx) => (
                  <View
                    key={`${ent.ts}-${idx}`}
                    style={[
                      styles.listRow,
                      {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: theme.border,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                        {ent.decision === "allow" ? "✓" : "✕"} {ent.tool}
                      </Text>
                      <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                        {ent.detail || ent.reason}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            </>
          )}
        </ScrollView>
      ) : (
        /* === CLEAN ROOT SETTINGS HUB === */
        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Connected Host Card */}
          <Pressable
            disabled={!onOpenConnect}
            style={({ pressed }) => [
              styles.hostCard,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
              onOpenConnect && pressStyle(pressed, 0.985),
            ]}
            onPress={() => {
              if (!onOpenConnect) return;
              void Haptics.selectionAsync();
              onClose();
              deferModal(onOpenConnect);
            }}
          >
            <View
              style={[
                styles.hostBadge,
                {
                  backgroundColor: connected ? theme.okBg : theme.warnBg,
                  borderColor: connected ? theme.ok : theme.warn,
                },
              ]}
            >
              <PulseDot
                color={connected ? theme.ok : theme.warn}
                size={9}
                active={!connected}
              />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.hostName, { color: theme.text }]} numberOfLines={1}>
                {host.name}
              </Text>
              <Text style={[styles.hostMeta, { color: theme.textMuted }]} numberOfLines={1}>
                {connected ? "Connected" : "Reconnecting"}
                {cleanHostUrl ? ` · ${cleanHostUrl}` : ""}
              </Text>
            </View>
            {onOpenConnect && (
              <View
                style={[
                  styles.hostSwitchPill,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
              >
                <Text style={[styles.hostSwitchTxt, { color: theme.textSoft }]}>Machines ›</Text>
              </View>
            )}
          </Pressable>

          {/* Group 1: Appearance & Navigation (Instant local prefs) */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            APPEARANCE &amp; NAVIGATION
          </Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
          >
            {/* Visual Theme Swatches */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>Theme</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
              >
                {MOBILE_THEME_LIST.map((t) => {
                  const active = themeId === t.id;
                  return (
                    <Pressable
                      key={t.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${t.name} theme`}
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        styles.swatchWrap,
                        pressStyle(pressed, 0.94),
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setThemeId(t.id);
                      }}
                    >
                      <View
                        style={[
                          styles.swatchBox,
                          {
                            backgroundColor: t.bg,
                            borderColor: active ? theme.accent : t.borderStrong,
                            borderWidth: active ? 2 : 1,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.swatchTopBar,
                            { backgroundColor: t.bgCard, borderBottomColor: t.border },
                          ]}
                        >
                          <View style={[styles.swatchDot, { backgroundColor: t.accent }]} />
                          <View style={[styles.swatchLineSm, { backgroundColor: t.textMuted }]} />
                        </View>
                        <View style={styles.swatchBody}>
                          <View style={[styles.swatchLineLg, { backgroundColor: t.text }]} />
                          <View style={[styles.swatchLineMd, { backgroundColor: t.textMuted }]} />
                          <View style={[styles.swatchPill, { backgroundColor: t.accent }]} />
                        </View>
                      </View>
                      <Text
                        style={[
                          styles.swatchLabel,
                          {
                            color: active ? theme.accent : theme.textMuted,
                            fontWeight: active ? "700" : "500",
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {t.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Home Layout */}
            {onSetHomeViewMode && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>Home Layout</Text>
                <SegmentedBar
                  value={homeViewMode}
                  options={[
                    { id: "board", label: "⊞ Board" },
                    { id: "strip", label: "▤ Row" },
                  ]}
                  onChange={onSetHomeViewMode}
                />
              </View>
            )}

            {/* Text Size */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>
                Text Size &amp; Density
              </Text>
              <SegmentedBar<ReadingDensity>
                value={density}
                options={[
                  { id: "compact", label: "Compact" },
                  { id: "default", label: "Default" },
                  { id: "large", label: "Large" },
                ]}
                onChange={setDensity}
              />
            </View>

            {/* Tool Activity Display */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>
                Tool Activity in Chat
              </Text>
              <SegmentedBar
                value={toolVisibility}
                options={[
                  { id: "all", label: "All tools" },
                  { id: "hide_ok", label: "Hide OK" },
                  { id: "zen", label: "Zen" },
                ]}
                onChange={setToolVisibility}
              />
            </View>

            {/* Top Tab Strip toggle */}
            {onToggleTopTabStrip && (
              <View style={[styles.switchRow, { borderTopColor: theme.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>Top Tab Strip</Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                    Show horizontal tab pills under the thread header
                  </Text>
                </View>
                <Switch
                  value={showTopTabStrip}
                  onValueChange={(v) => {
                    void Haptics.selectionAsync();
                    onToggleTopTabStrip(v);
                  }}
                  trackColor={{ false: theme.bgElevated, true: theme.accent }}
                  thumbColor={theme.bgCard}
                />
              </View>
            )}

            {/* Stage-Hold Workspace Switcher toggle (off by default) */}
            {onToggleStageHold && (
              <View style={[styles.switchRow, { borderTopColor: theme.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>
                    Hold-to-Switch Workspaces
                  </Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                    Hold 0.55s anywhere on screen to open workspace deck
                  </Text>
                </View>
                <Switch
                  value={stageHoldEnabled}
                  onValueChange={(v) => {
                    void Haptics.selectionAsync();
                    onToggleStageHold(v);
                  }}
                  trackColor={{ false: theme.bgElevated, true: theme.accent }}
                  thumbColor={theme.bgCard}
                />
              </View>
            )}
          </View>

          {/* Group 2: Agent & Safety */}
          <View style={styles.secHeaderRow}>
            <Text style={[styles.secLabel, { color: theme.textMuted, marginTop: 0 }]}>
              AGENT &amp; SAFETY
            </Text>
            {loading && !settings && <ActivityIndicator size="small" color={theme.accent} />}
          </View>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
          >
            <View style={styles.policyGrid}>
              {POLICIES.map((p) => {
                const active = curPolicy === p.id;
                const isDanger = p.id === "full_auto";
                return (
                  <Pressable
                    key={p.id}
                    disabled={!settings}
                    style={({ pressed }) => [
                      styles.policyChip,
                      {
                        backgroundColor: active
                          ? isDanger
                            ? theme.warnBg
                            : theme.accentBg
                          : theme.bgElevated,
                        borderColor: active
                          ? isDanger
                            ? theme.warn
                            : theme.accentBorder
                          : theme.border,
                        opacity: settings ? 1 : 0.6,
                      },
                      pressStyle(pressed, 0.96),
                    ]}
                    onPress={() => requestPolicyChange(p.id)}
                  >
                    <Text
                      style={[
                        styles.policyTitle,
                        {
                          color: active
                            ? isDanger
                              ? theme.warn
                              : theme.accent
                            : theme.text,
                        },
                      ]}
                    >
                      {p.label}
                    </Text>
                    <Text style={[styles.policyHint, { color: theme.textMuted }]} numberOfLines={2}>
                      {p.hint}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {settings && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textSoft }]}>
                  Default Reasoning Effort
                </Text>
                <SegmentedBar
                  value={settings.default_effort || ""}
                  options={EFFORT_OPTIONS}
                  onChange={(ef) => void patchSettings({ default_effort: ef })}
                />
              </View>
            )}

            <View style={[styles.switchRow, { borderTopColor: theme.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>
                  Dangerous Command Guard
                </Text>
                <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                  {curGuard
                    ? "Require approval for rm -rf, force push, sudo & reset --hard"
                    : "Disabled — destructive commands auto-approve in Full Auto"}
                </Text>
              </View>
              <Switch
                disabled={!settings}
                value={curGuard}
                onValueChange={requestGuardToggle}
                trackColor={{ false: theme.bgElevated, true: theme.accent }}
                thumbColor={theme.bgCard}
              />
            </View>

            {settings &&
              (
                [
                  {
                    title: "Notifications & Sound",
                    sub: "Host completion & approval alerts",
                    value: Boolean(settings.notify_enabled),
                    onChange: (v: boolean) =>
                      void patchSettings({ notify_enabled: v, sound_enabled: v }),
                  },
                  {
                    title: "Auto-Compact Long Threads",
                    sub: "Summarize automatically near context limit",
                    value: Boolean(settings.auto_compact_enabled),
                    onChange: (v: boolean) => void patchSettings({ auto_compact_enabled: v }),
                  },
                  {
                    title: "Auto-Cleanup Worktrees",
                    sub: "Remove git/jj worktrees when settling a thread",
                    value: Boolean(settings.vcs_auto_cleanup),
                    onChange: (v: boolean) => void patchSettings({ vcs_auto_cleanup: v }),
                  },
                ] as const
              ).map((item) => (
                <View
                  key={item.title}
                  style={[styles.switchRow, { borderTopColor: theme.border }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTitle, { color: theme.text }]}>{item.title}</Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]}>{item.sub}</Text>
                  </View>
                  <Switch
                    value={item.value}
                    onValueChange={item.onChange}
                    trackColor={{ false: theme.bgElevated, true: theme.accent }}
                    thumbColor={theme.bgCard}
                  />
                </View>
              ))}
          </View>

          {/* Group 3: Host & Workspace Sub-Screens */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>HOST &amp; WORKSPACE</Text>
          <View
            style={[
              styles.cardFlush,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
          >
            <SettingsNavRow
              first
              glyph="→"
              label="Workflows & Schedules"
              sub="Run routines & manage triggers"
              badge={activeScheduleCount > 0 ? `${activeScheduleCount} active` : undefined}
              onPress={() => setActiveTab("workflows")}
            />
            <SettingsNavRow
              glyph="◔"
              label="Usage & Quotas"
              sub="Token spend, models & limits"
              onPress={() => setActiveTab("usage")}
            />
            <SettingsNavRow
              glyph="⇄"
              label="Import, CLIs & MCP"
              sub="Import sessions, providers & MCP servers"
              onPress={() => setActiveTab("connections")}
            />
            <SettingsNavRow
              glyph="K"
              label="Secrets Vault"
              sub="Encrypted API keys & environment secrets"
              onPress={() => setActiveTab("vault")}
            />
            <SettingsNavRow
              glyph="·"
              label="Budgets, VCS & Broadcast"
              sub="Spend caps, git/jj, global prompt & audit log"
              badge={activeAllowlistCount > 0 ? `${activeAllowlistCount}` : undefined}
              badgeTone="warn"
              onPress={() => setActiveTab("advanced")}
            />
            <SettingsNavRow
              glyph="◎"
              label="Diagnostics & Storage"
              sub="Host health, relay status & local cache"
              onPress={() => setActiveTab("diagnostics")}
            />
          </View>
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  subHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    minWidth: 72,
  },
  backChevron: {
    fontSize: 22,
    fontWeight: "600",
    lineHeight: 22,
    marginTop: -2,
  },
  backTxt: {
    fontSize: 14.5,
    fontWeight: "600",
  },
  subHeaderTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 15,
    fontWeight: "700",
  },
  subHeaderRight: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
    minWidth: 72,
  },
  donePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  donePillTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  banner: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bannerTxt: { fontSize: 12, fontWeight: "600", textAlign: "center" },
  errBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  errBannerTxt: { flex: 1, fontSize: 12, fontWeight: "600" },
  errBannerDismiss: { fontSize: 13, fontWeight: "700", paddingHorizontal: 4 },
  inlineLoad: { paddingVertical: 40, alignItems: "center", justifyContent: "center" },
  body: { padding: 14, gap: 10, paddingBottom: 36 },
  secHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 8,
    paddingHorizontal: 2,
  },
  secLabel: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.75,
    marginTop: 8,
    marginLeft: 2,
  },
  hostCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    borderRadius: 15,
    borderWidth: 1,
    padding: 12,
  },
  hostBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  hostName: {
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  hostMeta: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    marginTop: 1,
  },
  hostSwitchPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hostSwitchTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  card: {
    borderRadius: 15,
    borderWidth: 1,
    padding: 12,
    gap: 12,
  },
  cardFlush: {
    borderRadius: 15,
    borderWidth: 1,
    overflow: "hidden",
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  swatchWrap: {
    width: 78,
    alignItems: "center",
    gap: 5,
  },
  swatchBox: {
    width: 78,
    height: 52,
    borderRadius: 10,
    overflow: "hidden",
  },
  swatchTopBar: {
    height: 14,
    paddingHorizontal: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  swatchDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
  },
  swatchLineSm: {
    width: 24,
    height: 2.5,
    borderRadius: 2,
    opacity: 0.7,
  },
  swatchBody: {
    flex: 1,
    padding: 6,
    gap: 4,
    justifyContent: "center",
  },
  swatchLineLg: {
    width: 44,
    height: 3,
    borderRadius: 2,
    opacity: 0.85,
  },
  swatchLineMd: {
    width: 30,
    height: 2.5,
    borderRadius: 2,
    opacity: 0.55,
  },
  swatchPill: {
    width: 18,
    height: 4,
    borderRadius: 2,
    marginTop: 1,
  },
  swatchLabel: {
    fontSize: 11,
  },
  segTrack: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    minWidth: 0,
    height: 30,
    borderRadius: 7.5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  segTxt: {
    fontSize: 12,
  },
  policyGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  policyChip: {
    width: "48%",
    flexGrow: 1,
    borderRadius: 11,
    borderWidth: 1,
    padding: 10,
    gap: 3,
  },
  policyTitle: { fontSize: 13, fontWeight: "700" },
  policyHint: { fontSize: 11, lineHeight: 14.5 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: { fontSize: 13.5, fontWeight: "600" },
  rowSub: { fontSize: 11.5, marginTop: 1, lineHeight: 15 },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  navIconTile: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  navIconTxt: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  navBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  navBadgeTxt: {
    fontSize: 10.5,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  navChevron: {
    fontSize: 18,
    fontWeight: "600",
    marginLeft: 2,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 38,
    fontSize: 13.5,
  },
  inputMultiline: {
    minHeight: 68,
    textAlignVertical: "top",
  },
  readOnlyCode: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  primaryBtn: {
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnTxt: { fontSize: 13.5, fontWeight: "700" },
  emptyTxt: { fontSize: 12.5, textAlign: "center", paddingVertical: 14, paddingHorizontal: 12 },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  smallBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  smallBtnTxt: { fontSize: 11.5, fontWeight: "600" },
});
