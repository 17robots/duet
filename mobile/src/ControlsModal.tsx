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
import { ChipPill, SheetHeader } from "./ui";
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

export type ControlsTab = "controls" | "workflows" | "connections" | "usage" | "diagnostics" | "vault";

interface ControlsModalProps {
  host: PairedHost;
  workspace: string;
  activeRuns: RunRecord[];
  initialTab?: ControlsTab;
  onClose: () => void;
  onBroadcastDone: (count: number) => void;
  onRunTriggered: (runId: string) => void;
  onImported?: () => void;
}

const TAB_ITEMS: ReadonlyArray<{ id: ControlsTab; label: string; title: string }> = [
  { id: "controls", label: "Settings", title: "Settings & Controls" },
  { id: "workflows", label: "Workflows", title: "Workflows & Schedules" },
  { id: "connections", label: "Import & MCP", title: "Import, CLIs & MCP" },
  { id: "usage", label: "Usage", title: "Usage & Analytics" },
  { id: "diagnostics", label: "Health", title: "Diagnostics & Storage" },
  { id: "vault", label: "Secrets", title: "Secrets Vault" },
];

const POLICIES: Array<{ id: PermissionPolicy; label: string; hint: string }> = [
  { id: "read_only", label: "Read-only", hint: "Safe exploration only" },
  { id: "ask", label: "Ask", hint: "Prompt before edits & shell" },
  { id: "accept_edits", label: "Accept Edits", hint: "Auto-approve edits, ask on shell" },
  { id: "full_auto", label: "Full Auto", hint: "Skip checks (guard still protects)" },
];

export function ControlsModal({
  host,
  workspace,
  activeRuns,
  initialTab = "controls",
  onClose,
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
  const [activeTab, setActiveTab] = useState<ControlsTab>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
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

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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
    if (activeTab === "controls" && loadedHostKeyRef.current !== hostKey) {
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
      setStatusMsg("");
      try {
        const saved = await duetApi.saveSettings(host, next);
        if (!mountedRef.current) return;
        if (saved) {
          settingsRef.current = saved;
          setSettings(saved);
          if ("daily_budget_usd" in patch) setDailyBudgetDraft(String(saved.daily_budget_usd || ""));
          if ("thread_budget_usd" in patch) setThreadBudgetDraft(String(saved.thread_budget_usd || ""));
          if ("vcs_base_ref" in patch) setBaseRefDraft(String(saved.vcs_base_ref || ""));
          if ("post_edit_hook" in patch) setPostHookDraft(String(saved.post_edit_hook || ""));
          if ("system_prompt" in patch) setSysPromptDraft(String(saved.system_prompt || ""));
        }
        void Haptics.selectionAsync();
        setStatusMsg("Saved host settings");
      } catch (e: unknown) {
        if (!mountedRef.current) return;
        settingsRef.current = prev;
        setSettings(prev);
        setStatusMsg(e instanceof Error ? e.message : "Failed to save settings");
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
      setStatusMsg(e instanceof Error ? e.message : "Failed to run schedule");
    } finally {
      setRunningSchedId("");
    }
  };

  const wsTargets = activeRuns.filter(
    (r) =>
      isRunActiveOnStage(r) &&
      (broadcastAllOpen || (r.workspace || "home") === (workspace || "home")),
  );

  const sendBroadcast = async () => {
    const text = broadcastPrompt.trim();
    if (!text || wsTargets.length === 0 || broadcasting) return;
    setBroadcasting(true);
    setStatusMsg("");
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
        setStatusMsg(lastErr || "Broadcast failed — could not reach active threads");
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

  const curPolicy: PermissionPolicy = settings?.permission_policy || "accept_edits";
  const curGuard = settings?.dangerous_cmd_guard ?? true;

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <SheetHeader
        title={TAB_ITEMS.find((t) => t.id === activeTab)?.title ?? "Settings & Controls"}
        subtitle={`${host.name} · ${workspace === "home" ? "Home" : `/${workspace}`}`}
        onClose={onClose}
        rightExtra={saving ? <ActivityIndicator size="small" color={theme.accent} /> : undefined}
        style={{ paddingVertical: 12 }}
      />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border, backgroundColor: theme.bg }}
        contentContainerStyle={{ flexDirection: "row", gap: 6, paddingHorizontal: 12, paddingVertical: 8 }}
      >
        {TAB_ITEMS.map((t) => (
          <ChipPill
            key={t.id}
            label={t.label}
            active={activeTab === t.id}
            haptic
            style={[
              { borderRadius: 8, paddingHorizontal: 12 },
              activeTab !== t.id && { backgroundColor: theme.bgCard },
            ]}
            onPress={() => setActiveTab(t.id)}
          />
        ))}
      </ScrollView>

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
      ) : (
        <>
      {statusMsg ? (
        <View style={[styles.banner, { backgroundColor: theme.accentBg, borderBottomColor: theme.border }]}>
          <Text style={[styles.bannerTxt, { color: theme.accent }]}>{statusMsg}</Text>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {/* Section 0: Mobile Reading & Display */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>MOBILE READING &amp; DISPLAY</Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12, gap: 10 }]}>
            <View>
              <Text style={[styles.rowSub, { color: theme.textMuted, marginBottom: 6 }]}>Theme</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {MOBILE_THEME_LIST.map((t) => (
                  <ChipPill
                    key={t.id}
                    label={t.name}
                    active={themeId === t.id}
                    size="sm"
                    haptic
                    style={{ borderRadius: 8, paddingVertical: 5 }}
                    onPress={() => setThemeId(t.id)}
                  />
                ))}
              </ScrollView>
            </View>
            <View>
              <Text style={[styles.rowSub, { color: theme.textMuted, marginBottom: 6 }]}>Text Size &amp; Density</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(
                  [
                    { id: "compact", label: "Compact" },
                    { id: "default", label: "Default" },
                    { id: "large", label: "Large" },
                  ] as ReadonlyArray<{ id: ReadingDensity; label: string }>
                ).map((opt) => (
                  <ChipPill
                    key={opt.id}
                    label={opt.label}
                    active={density === opt.id}
                    size="sm"
                    haptic
                    style={{ borderRadius: 8, paddingVertical: 5 }}
                    onPress={() => setDensity(opt.id)}
                  />
                ))}
              </View>
            </View>
            <View>
              <Text style={[styles.rowSub, { color: theme.textMuted, marginBottom: 6 }]}>Tool Activity Display</Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {(
                  [
                    { id: "all", label: "All tools" },
                    { id: "hide_ok", label: "Hide OK" },
                    { id: "zen", label: "Zen" },
                  ] as const
                ).map((opt) => (
                  <ChipPill
                    key={opt.id}
                    label={opt.label}
                    active={toolVisibility === opt.id}
                    size="sm"
                    haptic
                    style={{ borderRadius: 8, paddingVertical: 5 }}
                    onPress={() => setToolVisibility(opt.id)}
                  />
                ))}
              </View>
            </View>
          </View>

          {/* Section 1: Permissions & Safety */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>PERMISSIONS &amp; SAFETY</Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
            <View style={styles.policyGrid}>
              {POLICIES.map((p) => {
                const active = curPolicy === p.id;
                return (
                  <Pressable
                    key={p.id}
                    style={[
                      styles.policyChip,
                      {
                        backgroundColor: active ? theme.accentBg : theme.bgElevated,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => requestPolicyChange(p.id)}
                  >
                    <Text
                      style={[
                        styles.policyTitle,
                        { color: active ? theme.accent : theme.text },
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
            <View style={[styles.switchRow, { borderTopColor: theme.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>Dangerous Command Guard</Text>
                <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                  Require approval for rm -rf, force push, sudo, reset --hard
                </Text>
              </View>
              <Switch
                value={curGuard}
                onValueChange={(v) => requestGuardToggle(v)}
                trackColor={{ false: theme.bgElevated, true: theme.accent }}
                thumbColor={theme.bgCard}
              />
            </View>
          </View>

          {/* Section 1B: Full Host Settings Parity */}
          {settings && (
            <>
              <Text style={[styles.secLabel, { color: theme.textMuted }]}>DEFAULTS, VCS, BUDGETS &amp; HOOKS</Text>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12, gap: 10 }]}>
                <View>
                  <Text style={[styles.rowSub, { color: theme.textMuted, marginBottom: 5 }]}>Preferred VCS</Text>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    {(["auto", "jj", "git"] as const).map((v) => (
                      <ChipPill
                        key={v}
                        label={v}
                        active={(settings.vcs_preferred || "auto") === v}
                        size="sm"
                        style={{ borderRadius: 7, paddingVertical: 5 }}
                        onPress={() => void patchSettings({ vcs_preferred: v })}
                      />
                    ))}
                  </View>
                </View>

                <View>
                  <Text style={[styles.rowSub, { color: theme.textMuted, marginBottom: 5 }]}>Default Reasoning Effort</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    {["", "low", "medium", "high", "max"].map((ef) => (
                      <ChipPill
                        key={ef || "auto"}
                        label={ef || "default"}
                        active={(settings.default_effort || "") === ef}
                        size="sm"
                        style={{ borderRadius: 7, paddingVertical: 5 }}
                        onPress={() => void patchSettings({ default_effort: ef })}
                      />
                    ))}
                  </View>
                </View>

                {(
                  [
                    {
                      title: "Auto-Compact Long Threads",
                      sub: "Automatically summarize near context limit",
                      value: Boolean(settings.auto_compact_enabled),
                      onChange: (v: boolean) => void patchSettings({ auto_compact_enabled: v }),
                    },
                    {
                      title: "Auto-Cleanup Worktrees",
                      sub: "Remove worktree after settling",
                      value: Boolean(settings.vcs_auto_cleanup),
                      onChange: (v: boolean) => void patchSettings({ vcs_auto_cleanup: v }),
                    },
                    {
                      title: "Notifications & Sound",
                      sub: "Host completion & approval alerts",
                      value: Boolean(settings.notify_enabled),
                      onChange: (v: boolean) => void patchSettings({ notify_enabled: v, sound_enabled: v }),
                    },
                  ] as const
                ).map((item) => (
                  <View key={item.title} style={[styles.switchRow, { borderTopColor: theme.border, paddingHorizontal: 0 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.rowTitle, { color: theme.text }]}>{item.title}</Text>
                      <Text style={[styles.rowSub, { color: theme.textMuted }]}>{item.sub}</Text>
                    </View>
                    <Switch value={item.value} onValueChange={item.onChange} />
                  </View>
                ))}

                <View style={{ flexDirection: "row", gap: 6 }}>
                  <TextInput
                    style={[styles.broadcastInput, { flex: 1, minHeight: 36, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                    placeholder="Daily USD limit"
                    placeholderTextColor={theme.textDim}
                    keyboardType="decimal-pad"
                    value={dailyBudgetDraft}
                    onChangeText={setDailyBudgetDraft}
                  />
                  <TextInput
                    style={[styles.broadcastInput, { flex: 1, minHeight: 36, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                    placeholder="Thread USD limit"
                    placeholderTextColor={theme.textDim}
                    keyboardType="decimal-pad"
                    value={threadBudgetDraft}
                    onChangeText={setThreadBudgetDraft}
                  />
                </View>

                <TextInput
                  style={[styles.broadcastInput, { minHeight: 36, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                  placeholder="VCS base ref (e.g. main)"
                  placeholderTextColor={theme.textDim}
                  value={baseRefDraft}
                  onChangeText={setBaseRefDraft}
                  autoCapitalize="none"
                />
                <TextInput
                  style={[styles.broadcastInput, { minHeight: 36, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.textMuted, opacity: 0.7 }]}
                  placeholder="Post-edit hook (configured on local host desktop)…"
                  placeholderTextColor={theme.textDim}
                  value={postHookDraft}
                  editable={false}
                />
                <TextInput
                  style={[styles.broadcastInput, { minHeight: 54, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                  placeholder="Global system prompt (optional)…"
                  placeholderTextColor={theme.textDim}
                  multiline
                  value={sysPromptDraft}
                  onChangeText={setSysPromptDraft}
                />
                <Pressable
                  style={[styles.broadcastBtn, { backgroundColor: theme.accent }]}
                  onPress={() =>
                    void patchSettings({
                      daily_budget_usd: dailyBudgetDraft.trim(),
                      thread_budget_usd: threadBudgetDraft.trim(),
                      vcs_base_ref: baseRefDraft.trim(),
                      system_prompt: sysPromptDraft.trim(),
                    })
                  }
                >
                  <Text style={[styles.broadcastBtnTxt, { color: theme.accentText }]}>Save Host Settings</Text>
                </Pressable>
              </View>
            </>
          )}

          {/* Section 2: Quick Broadcast */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={[styles.secLabel, { color: theme.textMuted }]}>
              QUICK BROADCAST ({wsTargets.length} {broadcastAllOpen ? "OPEN" : `IN ${workspace === "home" ? "HOME" : `/${workspace.toUpperCase()}`}`})
            </Text>
            <Pressable
              onPress={() => setBroadcastAllOpen((v) => !v)}
              style={[styles.smallBtn, { borderColor: broadcastAllOpen ? theme.accent : theme.border, backgroundColor: theme.bgCard }]}
            >
              <Text style={[styles.smallBtnTxt, { color: broadcastAllOpen ? theme.accent : theme.textMuted }]}>
                {broadcastAllOpen ? "All Workspaces" : "This Workspace"}
              </Text>
            </Pressable>
          </View>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
            <TextInput
              style={[
                styles.broadcastInput,
                {
                  backgroundColor: theme.bgInput,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
              placeholder={
                wsTargets.length > 0
                  ? `Send one instruction to ${wsTargets.length} thread${wsTargets.length === 1 ? "" : "s"}…`
                  : "No active threads in this workspace"
              }
              placeholderTextColor={theme.textDim}
              multiline
              value={broadcastPrompt}
              onChangeText={setBroadcastPrompt}
              editable={wsTargets.length > 0}
            />
            <Pressable
              style={[
                styles.broadcastBtn,
                {
                  backgroundColor:
                    broadcastPrompt.trim() && wsTargets.length > 0 ? theme.accent : theme.bgElevated,
                },
              ]}
              disabled={!broadcastPrompt.trim() || wsTargets.length === 0 || broadcasting}
              onPress={() => void sendBroadcast()}
            >
              <Text
                style={[
                  styles.broadcastBtnTxt,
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

          {/* Section 3: Scheduled Jobs */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            SCHEDULED JOBS ({schedules.length})
          </Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
            {schedules.length === 0 ? (
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                No scheduled routines configured on this host yet.
              </Text>
            ) : (
              schedules.map((s, idx) => (
                <View
                  key={s.id}
                  style={[
                    styles.schedRow,
                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                      {s.name || s.prompt}
                    </Text>
                    <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                      /{s.workspace || "home"} · every {s.interval_mins}m · {s.provider || "default"}
                    </Text>
                  </View>
                  <Pressable
                    style={[styles.smallBtn, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                    onPress={() => void toggleSched(s)}
                  >
                    <Text style={[styles.smallBtnTxt, { color: s.enabled ? theme.ok : theme.textMuted }]}>
                      {s.enabled ? "Active" : "Paused"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
                    disabled={runningSchedId === s.id}
                    onPress={() => void runSchedNow(s)}
                  >
                    <Text style={[styles.smallBtnTxt, { color: theme.accent }]}>
                      {runningSchedId === s.id ? "…" : "▶ Run"}
                    </Text>
                  </Pressable>
                </View>
              ))
            )}
          </View>

          {/* Section 4: Approval Audit Log & Active Thread Allowlists */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            APPROVAL AUDIT &amp; ALLOWLISTS ({(auditData.allowlists ?? []).length} ACTIVE)
          </Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
            {(auditData.allowlists ?? []).length > 0 ? (
              (auditData.allowlists ?? []).map((al, idx) => (
                <View
                  key={al.run_id}
                  style={[
                    styles.schedRow,
                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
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
                    style={[styles.smallBtn, { backgroundColor: theme.errBg, borderColor: theme.err }]}
                    onPress={() => {
                      void duetApi
                        .permissionsRevoke(host, al.run_id)
                        .then(() => {
                          void Haptics.selectionAsync();
                          setStatusMsg(`Revoked allowlist for ${al.run_id}`);
                          void loadAll();
                        })
                        .catch((e: unknown) => {
                          setStatusMsg(e instanceof Error ? e.message : "Failed to revoke allowlist");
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
                  styles.schedRow,
                  { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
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
        </ScrollView>
      )}
        </>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  banner: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bannerTxt: { fontSize: 12, fontWeight: "600" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  body: { padding: 14, gap: 10, paddingBottom: 32 },
  secLabel: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.7,
    marginTop: 6,
    marginLeft: 2,
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  policyGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  policyChip: {
    width: "48%",
    flexGrow: 1,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 3,
  },
  policyTitle: { fontSize: 13, fontWeight: "700" },
  policyHint: { fontSize: 11, lineHeight: 14 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: { fontSize: 13.5, fontWeight: "600" },
  rowSub: { fontSize: 11.5, marginTop: 1 },
  broadcastInput: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    minHeight: 72,
    textAlignVertical: "top",
    fontSize: 13.5,
  },
  broadcastBtn: {
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  broadcastBtnTxt: { fontSize: 13.5, fontWeight: "700" },
  emptyTxt: { fontSize: 12.5, textAlign: "center", paddingVertical: 10 },
  schedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
  },
  smallBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  smallBtnTxt: { fontSize: 11.5, fontWeight: "600" },
});
