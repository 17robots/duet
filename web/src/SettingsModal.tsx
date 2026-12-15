import { For, Loading, Show, createEffect, createMemo, createSignal, lazy } from "solid-js";
import { api } from "./api";
const WorkflowEditor = lazy(() => import("./WorkflowEditor"), { export: "WorkflowEditor" });
import { playDoneChime } from "./sound";
import {
  type PromptSnippet,
  deletePromptSnippet,
  loadPromptSnippets,
  savePromptSnippet,
} from "./snippets";
import {
  IconBranch,
  IconChevronDown,
  IconFileCode,
  IconFlask,
  IconFolder,
  IconGlobe,
  IconKeyboard,
  IconPlus,
  IconSettings,
  IconSliders,
  IconSparkles,
  IconTerminal,
  ProviderIcon,
} from "./icons";
import {
  ACCENTS,
  ALL_WIDTH_PRESETS,
  type AppearancePrefs,
  THEMES,
} from "./themes";
import {
  KEYBIND_DEFS,
  KEYBIND_GROUPS,
  type KeybindActionId,
  type KeybindMap,
  eventToChord,
  findKeybindConflicts,
  formatChord,
} from "./keybinds";
import type {
  AnalyticsResponse,
  AppSettings,
  ColumnWidthPreset,
  ConnectionKind,
  ConnectionRecord,
  DiscoveredTool,
  KnowledgeListResponse,
  PermissionPolicy,
  ProviderPermissionOverride,
  ProviderStatus,
  ScheduleRecord,
  UsageSummaryResponse,
  VcsToolsStatus,
  WorkspacePreset,
} from "./types";

export type SettingsTabId =
  | "general"
  | "appearance"
  | "projects"
  | "workflows"
  | "prompts"
  | "vcs"
  | "connections"
  | "schedules"
  | "keys";

function ToggleSwitch(props: {
  checked: boolean;
  label: string;
  size?: "sm" | "md";
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked ? "true" : "false"}
      aria-label={props.label}
      class={`toggle-switch ${props.checked ? "on" : ""} ${props.size === "sm" ? "sm" : ""}`}
      onClick={() => props.onChange()}
    >
      <span class="toggle-thumb" />
    </button>
  );
}

export interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTabId;
  providers: ProviderStatus[];
  defaultProvider: string;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  keybinds: KeybindMap;
  appearance: AppearancePrefs;
  notifyEnabled: boolean;
  onUpdateAppearance: (patch: Partial<AppearancePrefs>) => void;
  onToggleNotify: (enabled: boolean) => void;
  onClose: () => void;
  onSetWorkspaceDir: (ws: string, dir: string) => void;
  onCreateWorkspace: (name: string, dir: string) => void;
  onRemoveWorkspace?: (ws: string) => void;
  onMoveWorkspaceOrder: (ws: string, delta: -1 | 1) => void;
  onUpdateKeybind: (action: KeybindActionId, chord: string) => void;
  onResetKeybinds: () => void;
  onConfigReloaded: (defaultProvider: string, providers: ProviderStatus[]) => void;
  onWorkflowsChanged?: () => void;
  onRunWorkflow?: (workflowName: string) => void;
  onOpenSshTerminal: (target: string, remotePath: string) => void;
  onRunTerminalCommand?: (cmd: string) => void;
  onLaunchWorkspacePreset?: (ws: string, preset: WorkspacePreset) => void;
  onApplyWidthToOpenChats?: (width: ColumnWidthPreset) => void;
  onApplyWidthToOpenTools?: (width: ColumnWidthPreset) => void;
  onSettingsChanged?: (settings: AppSettings) => void;
  onOpenImport?: (category?: "projects" | "threads" | "mcps") => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const [tab, setTab] = createSignal<SettingsTabId>("general");
  const [saving, setSaving] = createSignal(false);
  const [saveMsg, setSaveMsg] = createSignal<{ ok: boolean; text: string } | null>(null);

  // Workspaces form & per-row preset disclosure
  const [newWsName, setNewWsName] = createSignal("");
  const [newWsDir, setNewWsDir] = createSignal("");
  const [wsAddOpen, setWsAddOpen] = createSignal(false);
  const [expandedWsPreset, setExpandedWsPreset] = createSignal<string | null>(null);

  // Keybinds recorder & search filter
  const [recordingId, setRecordingId] = createSignal<KeybindActionId | null>(null);
  const [keyFilter, setKeyFilter] = createSignal("");
  const keyConflicts = createMemo(() => findKeybindConflicts(props.keybinds));

  // Prompts library & Analytics state
  const [snippets, setSnippets] = createSignal<PromptSnippet[]>(loadPromptSnippets());
  const [snipName, setSnipName] = createSignal("");
  const [snipBody, setSnipBody] = createSignal("");
  const [usage, setUsage] = createSignal<UsageSummaryResponse | null>(null);
  const [analytics, setAnalytics] = createSignal<AnalyticsResponse | null>(null);
  const [arenaStats, setArenaStats] = createSignal<Record<string, { wins: number; matches: number }>>({});
  const [knowledgeWs, setKnowledgeWs] = createSignal<string>(props.workspaces[0] || "home");
  const [knowledgeData, setKnowledgeData] = createSignal<KnowledgeListResponse | null>(null);
  const [knowledgeLoading, setKnowledgeLoading] = createSignal(false);
  const [knowledgeTab, setKnowledgeTab] = createSignal<string>("memory");
  const [knowledgeDraft, setKnowledgeDraft] = createSignal<string>("");
  const [knowledgeSaving, setKnowledgeSaving] = createSignal(false);
  const [knowledgeMsg, setKnowledgeMsg] = createSignal<string>("");

  const syncKnowledgeDraft = (data: KnowledgeListResponse | null, activeTab: string) => {
    if (!data) {
      setKnowledgeDraft("");
      return;
    }
    if (activeTab === "memory") {
      setKnowledgeDraft(data.memory?.content ?? "");
      return;
    }
    const doc = (data.docs ?? []).find((d) => d.id === activeTab);
    setKnowledgeDraft(doc?.content ?? "");
  };

  const loadKnowledgeForWs = async (ws: string) => {
    setKnowledgeWs(ws);
    setKnowledgeLoading(true);
    setKnowledgeMsg("");
    try {
      const dir = props.workspaceDirs[ws] || ".";
      const res = await api.knowledgeGet(dir, ws);
      setKnowledgeData(res);
      syncKnowledgeDraft(res, knowledgeTab());
    } catch {
      setKnowledgeData(null);
    } finally {
      setKnowledgeLoading(false);
    }
  };

  const saveActiveKnowledgeDoc = async () => {
    const ws = knowledgeWs() || "home";
    const dir = props.workspaceDirs[ws] || ".";
    const curTab = knowledgeTab();
    setKnowledgeSaving(true);
    setKnowledgeMsg("");
    try {
      if (curTab === "memory") {
        await api.memorySave({ workspace: ws, cwd: dir, content: knowledgeDraft() });
        setKnowledgeMsg("Saved Project Memory ✓");
      } else {
        const doc = (knowledgeData()?.docs ?? []).find((d) => d.id === curTab);
        if (!doc) return;
        const res = await api.knowledgeSave({
          workspace: ws,
          dir,
          path: doc.label,
          content: knowledgeDraft(),
        });
        if (!res.ok) {
          setKnowledgeMsg(res.error || "Failed to save rule file");
          return;
        }
        setKnowledgeMsg(`Saved ${doc.label} ✓`);
      }
      await loadKnowledgeForWs(ws);
    } catch (err) {
      setKnowledgeMsg(err instanceof Error ? err.message : "Save failed");
    } finally {
      setKnowledgeSaving(false);
    }
  };

  const loadAnalyticsAndPrompts = () => {
    setSnippets(loadPromptSnippets());
    try {
      const raw = localStorage.getItem("duet.arena.stats.v1");
      setArenaStats(raw ? (JSON.parse(raw) as Record<string, { wins: number; matches: number }>) : {});
    } catch {
      setArenaStats({});
    }
    void api
      .usageSummary()
      .then((u) => setUsage(u))
      .catch(() => {});
    void api
      .analyticsGet()
      .then((a) => setAnalytics(a))
      .catch(() => {});
    const targetWs = props.workspaces.includes(knowledgeWs())
      ? knowledgeWs()
      : props.workspaces[0] || "home";
    void loadKnowledgeForWs(targetWs);
  };

  // Schedules
  const [schedules, setSchedules] = createSignal<ScheduleRecord[]>([]);
  const [schName, setSchName] = createSignal("");
  const [schPrompt, setSchPrompt] = createSignal("");
  const [schMins, setSchMins] = createSignal(60);

  // App Settings (General + VCS)
  const [appSettings, setAppSettings] = createSignal<AppSettings>({
    vcs_preferred: "auto",
    vcs_base_ref: "",
    vcs_auto_cleanup: true,
    default_effort: "",
    default_mode: "default",
    auto_minimize_sides: false,
    notify_enabled: false,
    sound_enabled: true,
    workspace_presets_json: "{}",
    system_prompt: "",
    post_edit_hook: "",
    auto_audit_conductor: false,
    telegram_bot_token: "",
    telegram_chat_id: "",
    discord_webhook_url: "",
    discord_bot_token: "",
    discord_channel_id: "",
    webhook_trigger_secret: "",
    webhook_trigger_label: "duet",
    github_token: "",
    github_repos: "",
    linear_api_key: "",
    linear_team_key: "",
    gitlab_url: "https://gitlab.com",
    gitlab_token: "",
    jira_url: "",
    jira_email: "",
    jira_token: "",
    hidden_providers: "",
    permission_policy: "accept_edits",
    dangerous_cmd_guard: true,
    provider_permissions_json: "{}",
  });
  const [permExpandedProv, setPermExpandedProv] = createSignal("");
  const parsedProviderPerms = createMemo<Record<string, ProviderPermissionOverride>>(() => {
    try {
      const parsed = JSON.parse(appSettings().provider_permissions_json || "{}");
      if (parsed && typeof parsed === "object") {
        return parsed as Record<string, ProviderPermissionOverride>;
      }
    } catch {}
    return {};
  });
  const updateProviderPerm = (provId: string, patch: Partial<ProviderPermissionOverride>) => {
    const cur = parsedProviderPerms();
    const prev = cur[provId] ?? {};
    const merged: ProviderPermissionOverride = { ...prev, ...patch };
    const next = { ...cur, [provId]: merged };
    const json = JSON.stringify(next);
    setAppSettings((s) => ({ ...s, provider_permissions_json: json }));
    void persistAppSettings({ provider_permissions_json: json });
  };
  const [globalPromptDraft, setGlobalPromptDraft] = createSignal("");
  const [savingPrompt, setSavingPrompt] = createSignal(false);
  const [promptSavedMsg, setPromptSavedMsg] = createSignal("");
  const [integBusyId, setIntegBusyId] = createSignal("");

  const parsedPresets = createMemo<Record<string, WorkspacePreset>>(() => {
    try {
      const parsed = JSON.parse(appSettings().workspace_presets_json || "{}");
      if (parsed && typeof parsed === "object") return parsed as Record<string, WorkspacePreset>;
    } catch {}
    return {};
  });

  const updateWorkspacePreset = (ws: string, patch: Partial<WorkspacePreset>) => {
    const cur = parsedPresets();
    const prev = cur[ws] ?? { dev_cmd: "", preview_url: "" };
    const next = { ...cur, [ws]: { ...prev, ...patch } };
    const json = JSON.stringify(next);
    setAppSettings((s) => ({ ...s, workspace_presets_json: json }));
    void persistAppSettings({ workspace_presets_json: json });
  };

  // Connections & VCS tools
  const [connections, setConnections] = createSignal<ConnectionRecord[]>([]);
  const [tools, setTools] = createSignal<VcsToolsStatus>({
    jj_available: false,
    jj_version: "",
    git_available: false,
    git_version: "",
    gh_available: false,
    gh_version: "",
    ssh_available: false,
    tailscale_available: false,
  });
  const [connFilter, setConnFilter] = createSignal<"all" | "issues" | "bridges" | "detected" | ConnectionKind>("all");
  const [editingIntegId, setEditingIntegId] = createSignal("");
  const [integNote, setIntegNote] = createSignal<Record<string, { ok: boolean; text: string }>>({});
  const [addingConn, setAddingConn] = createSignal(false);
  const [addMenuOpen, setAddMenuOpen] = createSignal(false);
  const [collapsedSections, setCollapsedSections] = createSignal<Record<string, boolean>>((() => {
    try {
      const raw = localStorage.getItem("duet.conn.collapsed");
      if (raw) return JSON.parse(raw) as Record<string, boolean>;
    } catch {}
    return { systemClis: true, languages: true };
  })());

  const isSectionCollapsed = (key: string) => {
    // When filtered to a dedicated category pill, always keep its section open
    if (connFilter() !== "all") return false;
    return Boolean(collapsedSections()[key]);
  };

  const toggleConnSection = (key: string) => {
    setCollapsedSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem("duet.conn.collapsed", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const hiddenProviderSet = createMemo(
    () =>
      new Set(
        (appSettings().hidden_providers || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
  );

  const toggleProviderInPicker = (providerId: string) => {
    const next = new Set(hiddenProviderSet());
    if (next.has(providerId)) next.delete(providerId);
    else next.add(providerId);
    const csv = Array.from(next).join(",");
    void persistAppSettings({ hidden_providers: csv });
  };
  const [testingId, setTestingId] = createSignal("");
  const [discoveredTools, setDiscoveredTools] = createSignal<DiscoveredTool[]>([]);
  const [checkingUpdates, setCheckingUpdates] = createSignal(false);
  const [updatingToolId, setUpdatingToolId] = createSignal("");

  // Add / Edit Connection Form Fields
  const [editingConnId, setEditingConnId] = createSignal("");
  const [cKind, setCKind] = createSignal<ConnectionKind>("provider");
  const [cProviderKind, setCProviderKind] = createSignal("openai-http");
  const [cName, setCName] = createSignal("");
  const [cEndpoint, setCEndpoint] = createSignal("");
  const [cCommand, setCCommand] = createSignal("");
  const [cArgs, setCArgs] = createSignal("");
  const [cModel, setCModel] = createSignal("");
  const [cApiKeyEnv, setCApiKeyEnv] = createSignal("");
  const [cTarget, setCTarget] = createSignal("");
  const [cScope, setCScope] = createSignal("global");

  // Inline Edit Provider (duet.dcf) Form Fields
  const [editingProvId, setEditingProvId] = createSignal<string | null>(null);
  const [epLabel, setEpLabel] = createSignal("");
  const [epKind, setEpKind] = createSignal("claude-cli");
  const [epCommand, setEpCommand] = createSignal("");
  const [epEndpoint, setEpEndpoint] = createSignal("");
  const [epModel, setEpModel] = createSignal("");
  const [epApiKeyEnv, setEpApiKeyEnv] = createSignal("");

  const loadSchedules = async () => {
    try {
      setSchedules(await api.schedulesList());
    } catch {}
  };

  const loadConnections = async () => {
    try {
      const res = await api.connectionsList();
      setConnections(res.connections);
      setTools(res.tools);
    } catch {}
  };

  const loadDiscovery = async (checkUpdates = false, forceRefresh = false) => {
    if (checkUpdates) setCheckingUpdates(true);
    try {
      const res = checkUpdates
        ? await api.discoveryCheckUpdates()
        : await api.discovery(forceRefresh);
      setDiscoveredTools(res.tools);
      if (checkUpdates) {
        const avail = res.tools.filter((t) => t.update_available).length;
        setSaveMsg({
          ok: true,
          text:
            avail > 0
              ? `Found ${avail} tool ${avail === 1 ? "update" : "updates"} available.`
              : "All discovered binaries are up to date.",
        });
      }
    } catch (err) {
      if (checkUpdates) {
        setSaveMsg({
          ok: false,
          text: err instanceof Error ? err.message : "Update check failed",
        });
      }
    } finally {
      if (checkUpdates) setCheckingUpdates(false);
    }
  };

  const updateDiscoveredTool = async (id: string) => {
    setUpdatingToolId(id);
    setSaveMsg(null);
    try {
      const res = await api.discoveryUpdate(id);
      setSaveMsg({
        ok: res.ok,
        text: res.ok ? `Updated ${id} cleanly.` : res.error || `Failed updating ${id}`,
      });
      await loadDiscovery(false);
      await refreshProvidersList();
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Update failed",
      });
    } finally {
      setUpdatingToolId("");
    }
  };

  const loadAppSettings = async () => {
    try {
      const s = await api.settingsGet();
      setAppSettings(s);
      setGlobalPromptDraft(s.system_prompt || "");
    } catch {}
  };

  const persistAppSettings = async (patch: Partial<AppSettings>) => {
    const next = { ...appSettings(), ...patch };
    setAppSettings(next);
    try {
      const saved = await api.settingsSave(next);
      setAppSettings(saved);
      props.onSettingsChanged?.(saved);
      setSaveMsg({ ok: true, text: "Settings saved." });
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed saving settings",
      });
    }
  };

  const refreshProvidersList = async () => {
    try {
      const provs = await api.providers();
      props.onConfigReloaded(props.defaultProvider, provs);
    } catch {}
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (isOpen) {
        if (props.initialTab) setTab(props.initialTab);
        setSaveMsg(null);
        setRecordingId(null);
        setAddingConn(false);
        setAddMenuOpen(false);
        // Lightweight settings fetch only; heavy tabs (Connections discovery, Schedules) lazy-load on visit
        void loadAppSettings();
      } else {
        setRecordingId(null);
      }
    },
  );

  createEffect(
    () => ({ open: props.open, t: tab() }),
    ({ open, t }) => {
      if (!open) return;
      if (t === "connections") {
        void loadConnections();
        if (discoveredTools().length === 0) void loadDiscovery(false);
      } else if (t === "schedules") {
        void loadSchedules();
      }
    },
  );

  // Capture key chord when recording a custom keybind
  createEffect(
    () => recordingId(),
    (actionId) => {
      if (!actionId) return;
      const onCapture = (e: KeyboardEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          setRecordingId(null);
          return;
        }
        const chord = eventToChord(e);
        if (!chord) return;
        props.onUpdateKeybind(actionId, chord);
        setRecordingId(null);
      };
      window.addEventListener("keydown", onCapture, true);
      return () => window.removeEventListener("keydown", onCapture, true);
    },
  );

  const startEditProvider = (p: ProviderStatus) => {
    if (editingProvId() === p.id) {
      setEditingProvId(null);
      return;
    }
    setEditingProvId(p.id);
    setEpLabel(p.label || p.id);
    setEpKind(p.kind || "openai-http");
    setEpCommand(p.command || "");
    setEpEndpoint(p.endpoint || "");
    setEpModel(p.model || "");
    setEpApiKeyEnv(p.api_key_env || "");
  };

  const saveEditedProvider = async (id: string) => {
    setSaving(true);
    setSaveMsg(null);
    try {
      const res = await api.providerUpsert({
        id,
        label: epLabel().trim() || id,
        kind: epKind(),
        command: epCommand().trim(),
        endpoint: epEndpoint().trim(),
        model: epModel().trim(),
        api_key_env: epApiKeyEnv().trim(),
      });
      if (res.ok) {
        setEditingProvId(null);
        props.onConfigReloaded(res.default_provider, res.providers);
        setSaveMsg({ ok: true, text: `Updated ${epLabel().trim() || id} in duet.dcf.` });
      } else {
        setSaveMsg({ ok: false, text: res.error || "Failed updating provider" });
      }
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed updating provider",
      });
    } finally {
      setSaving(false);
    }
  };

  const deleteBuiltinProvider = async (id: string, label: string) => {
    setSaving(true);
    setSaveMsg(null);
    try {
      const res = await api.providerDelete(id);
      if (res.ok) {
        if (editingProvId() === id) setEditingProvId(null);
        props.onConfigReloaded(res.default_provider, res.providers);
        setSaveMsg({ ok: true, text: `Removed ${label} from duet.dcf.` });
      } else {
        setSaveMsg({ ok: false, text: res.error || "Failed removing provider" });
      }
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed removing provider",
      });
    } finally {
      setSaving(false);
    }
  };

  const setDefaultProviderInConfig = async (provId: string) => {
    setSaving(true);
    setSaveMsg(null);
    try {
      const res = await api.providerSetDefault(provId);
      if (res.ok) {
        props.onConfigReloaded(res.default_provider, res.providers);
        setSaveMsg({ ok: true, text: `Default provider set to ${provId}.` });
      } else {
        setSaveMsg({ ok: false, text: res.error || "Failed setting default provider" });
      }
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed setting default provider",
      });
    } finally {
      setSaving(false);
    }
  };

  const launchProviderAuth = (cmd: string) => {
    if (!cmd.trim() || !props.onRunTerminalCommand) return;
    props.onRunTerminalCommand(cmd.trim());
    props.onClose();
  };

  const detectedLoginCmd = (dt: DiscoveredTool): string => {
    const bin = dt.path || dt.binary || dt.id;
    if (dt.id === "claude") return `${bin} auth login`;
    if (dt.id === "codex") return `${bin} login`;
    if (dt.id === "antigravity") return `${bin} login`;
    if (dt.id === "gemini") return bin;
    if (dt.id === "opencode") return `${bin} auth login`;
    if (dt.id === "gh") return `${bin} auth login`;
    if (dt.id === "ollama") return `${bin} serve`;
    return "";
  };

  const resetConnForm = () => {
    setEditingConnId("");
    setCName("");
    setCEndpoint("");
    setCCommand("");
    setCArgs("");
    setCModel("");
    setCApiKeyEnv("");
    setCTarget("");
    setCProviderKind("openai-http");
    setCScope("global");
  };

  const startEditConnection = (conn: ConnectionRecord) => {
    setEditingConnId(conn.id);
    setCKind((conn.kind as ConnectionKind) || "provider");
    setCName(conn.name);
    setCEndpoint(conn.endpoint || "");
    setCCommand(conn.command || "");
    setCArgs(conn.args || "");
    setCModel(conn.model || "");
    setCApiKeyEnv(conn.api_key_env || "");
    setCTarget(conn.target || "");
    setCScope(conn.scope || "global");
    setAddMenuOpen(false);
    setAddingConn(true);
  };

  const submitConnection = async () => {
    if (!cName().trim()) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      // New AI Providers save directly into duet.dcf so they get full adapter kinds, default selection & hot-reload
      if (cKind() === "provider" && !editingConnId()) {
        const slug = cName()
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "-")
          .replace(/^-+|-+$/g, "");
        const res = await api.providerUpsert({
          id: slug || `provider-${Date.now()}`,
          label: cName().trim(),
          kind: cProviderKind(),
          command: cCommand().trim(),
          endpoint: cEndpoint().trim(),
          model: cModel().trim(),
          api_key_env: cApiKeyEnv().trim(),
        });
        if (!res.ok) {
          setSaveMsg({ ok: false, text: res.error || "Failed saving provider" });
          return;
        }
        resetConnForm();
        setAddingConn(false);
        props.onConfigReloaded(res.default_provider, res.providers);
        setSaveMsg({ ok: true, text: "Provider added to duet.dcf." });
        return;
      }

      await api.connectionSave({
        id: editingConnId() || undefined,
        kind: cKind(),
        name: cName().trim(),
        enabled: true,
        endpoint: cEndpoint().trim(),
        command: cCommand().trim(),
        args: cArgs().trim(),
        model: cModel().trim(),
        api_key_env: cApiKeyEnv().trim(),
        target: cTarget().trim(),
        scope: cScope().trim() || "global",
      });
      resetConnForm();
      setAddingConn(false);
      await loadConnections();
      if (cKind() === "provider") await refreshProvidersList();
      setSaveMsg({ ok: true, text: editingConnId() ? "Connection updated." : "Connection saved." });
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed saving connection",
      });
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async (id: string) => {
    setTestingId(id);
    setSaveMsg(null);
    try {
      const res = await api.connectionTest(id);
      await loadConnections();
      setSaveMsg({
        ok: res.ok,
        text: `${res.ok ? "Connected" : "Test failed"}: ${res.detail}`,
      });
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Connection test failed",
      });
    } finally {
      setTestingId("");
    }
  };

  const filteredConnections = createMemo(() => {
    const f = connFilter();
    if (f === "detected" || f === "issues" || f === "bridges") return [];
    if (f === "all") return connections();
    return connections().filter((c) => c.kind === f);
  });

  const builtinProviders = createMemo(() =>
    props.providers.filter((p) => !connections().some((c) => c.id === p.id)),
  );

  const detectedAgents = createMemo(() =>
    discoveredTools().filter((t) => t.category === "agent" && t.found),
  );
  const missingAgents = createMemo(() =>
    discoveredTools().filter((t) => t.category === "agent" && !t.found),
  );
  const detectedLanguages = createMemo(() =>
    discoveredTools().filter((t) => t.category === "lang" && t.found),
  );
  const detectedSystemClis = createMemo(() =>
    discoveredTools().filter((t) => t.category !== "agent" && t.category !== "lang" && t.found),
  );

  const detectedProviderSpec = (dt: DiscoveredTool): { kind: string; command: string; endpoint: string } | null => {
    if (dt.id === "claude") return { kind: "claude-cli", command: "claude", endpoint: "" };
    if (dt.id === "codex") return { kind: "codex-cli", command: "codex", endpoint: "" };
    if (dt.id === "gemini") return { kind: "gemini-cli", command: "gemini", endpoint: "" };
    if (dt.id === "antigravity") return { kind: "antigravity-cli", command: "agy", endpoint: "" };
    if (dt.id === "opencode") return { kind: "opencode-cli", command: "opencode", endpoint: "" };
    if (dt.id === "pi") return { kind: "pi-cli", command: "pi", endpoint: "" };
    if (dt.id === "ollama") return { kind: "openai-http", command: "", endpoint: "http://127.0.0.1:11434/v1/chat/completions" };
    return null;
  };

  const addDetectedAgentAsProvider = async (dt: DiscoveredTool) => {
    const spec = detectedProviderSpec(dt);
    if (!spec) return;
    setSaving(true);
    try {
      const res = await api.providerUpsert({
        id: dt.id,
        label: dt.name,
        kind: spec.kind,
        command: spec.command,
        endpoint: spec.endpoint,
        model: "",
        api_key_env: "",
        extra_args: [],
      });
      if (res.ok) {
        props.onConfigReloaded(res.default_provider, res.providers);
        setSaveMsg({ ok: true, text: `Added ${dt.name} to duet.dcf providers.` });
      } else {
        setSaveMsg({ ok: false, text: res.error || `Failed to add ${dt.name}` });
      }
    } catch (err) {
      setSaveMsg({ ok: false, text: err instanceof Error ? err.message : "Failed to add provider" });
    } finally {
      setSaving(false);
    }
  };

  const connCounts = createMemo(() => {
    const all = connections();
    const s = appSettings();
    const ghOn = Boolean(tools().gh_available || s.github_token?.trim() || s.github_repos?.trim());
    const linOn = Boolean(s.linear_api_key?.trim());
    const glOn = Boolean(s.gitlab_token?.trim());
    const jrOn = Boolean(s.jira_url?.trim() && s.jira_token?.trim());
    const tgOn = Boolean(s.telegram_bot_token?.trim());
    const dcOn = Boolean(
      s.discord_webhook_url?.trim() ||
        (s.discord_bot_token?.trim() && s.discord_channel_id?.trim()),
    );
    const whOn = Boolean(s.webhook_trigger_secret?.trim() || s.webhook_trigger_label?.trim());
    return {
      provider: builtinProviders().length + all.filter((c) => c.kind === "provider").length,
      mcp: all.filter((c) => c.kind === "mcp").length,
      remote: all.filter((c) => c.kind === "remote").length,
      webhook: all.filter((c) => c.kind === "webhook").length,
      issues: (ghOn ? 1 : 0) + (linOn ? 1 : 0) + (glOn ? 1 : 0) + (jrOn ? 1 : 0),
      bridges: (tgOn ? 1 : 0) + (dcOn ? 1 : 0) + (whOn ? 1 : 0),
      detected: detectedAgents().length + detectedLanguages().length + detectedSystemClis().length,
    };
  });

  const setIntegStatus = (id: string, ok: boolean, text: string) => {
    setIntegNote((prev) => ({ ...prev, [id]: { ok, text } }));
  };

  const saveIntegrationPatch = async (id: string, patch: Partial<AppSettings>, note = "Saved ✓") => {
    setIntegBusyId(id);
    try {
      await persistAppSettings(patch);
      setIntegStatus(id, true, note);
      setEditingIntegId("");
    } catch (err) {
      setIntegStatus(id, false, err instanceof Error ? err.message : "Save failed");
    } finally {
      setIntegBusyId("");
    }
  };

  const syncIssueTracker = async (id: string, patch?: Partial<AppSettings>) => {
    setIntegBusyId(id);
    try {
      if (patch) await persistAppSettings(patch);
      const res = await api.issuesList();
      const matched = res.items.filter((it) => (it.source || "github") === id);
      if (matched.length > 0) {
        setIntegStatus(id, true, `Synced ${matched.length} open issue(s) ✓`);
      } else if (res.items.length > 0) {
        setIntegStatus(id, true, `Connected — 0 open issues for ${id} (${res.items.length} total)`);
      } else {
        setIntegStatus(id, !res.error, res.error || "Connected — 0 open issues found");
      }
    } catch (err) {
      setIntegStatus(id, false, err instanceof Error ? err.message : "Sync failed");
    } finally {
      setIntegBusyId("");
    }
  };

  const testMessagingBridge = async (id: string, patch?: Partial<AppSettings>) => {
    setIntegBusyId(id);
    try {
      if (patch) await persistAppSettings(patch);
      const r = await api.bridgeTest();
      setIntegStatus(
        id,
        r.ok,
        r.ok ? r.detail || "Test ping delivered ✓" : r.error || "Delivery failed",
      );
    } catch (err) {
      setIntegStatus(id, false, err instanceof Error ? err.message : "Test failed");
    } finally {
      setIntegBusyId("");
    }
  };

  const openAddForm = (kind: ConnectionKind) => {
    resetConnForm();
    setCKind(kind);
    setAddMenuOpen(false);
    setAddingConn(true);
  };

  const applyConnPreset = (preset: string) => {
    if (preset === "antigravity") {
      setCKind("provider");
      setCProviderKind("antigravity-cli");
      setCName("Antigravity");
      setCCommand("agy");
      setCModel("gemini-4-neon");
      setCEndpoint("");
      setCApiKeyEnv("");
    } else if (preset === "openrouter") {
      setCKind("provider");
      setCProviderKind("openai-http");
      setCName("OpenRouter");
      setCEndpoint("https://openrouter.ai/api/v1/chat/completions");
      setCModel("anthropic/claude-sonnet-4");
      setCApiKeyEnv("OPENROUTER_API_KEY");
      setCCommand("");
    } else if (preset === "ollama") {
      setCKind("provider");
      setCProviderKind("openai-http");
      setCName("Ollama Local");
      setCEndpoint("http://127.0.0.1:11434/v1/chat/completions");
      setCModel("qwen2.5-coder:32b");
      setCApiKeyEnv("");
      setCCommand("");
    } else if (preset === "github-mcp") {
      setCKind("mcp");
      setCName("github");
      setCCommand("npx");
      setCArgs("-y @modelcontextprotocol/server-github");
      setCEndpoint("");
      setCScope("global");
    } else if (preset === "fs-mcp") {
      setCKind("mcp");
      setCName("filesystem");
      setCCommand("npx");
      setCArgs("-y @modelcontextprotocol/server-filesystem .");
      setCEndpoint("");
      setCScope("global");
    } else if (preset === "ssh-host") {
      setCKind("remote");
      setCName("GPU Box");
      setCTarget("user@gpu-box.ts.net");
      setCEndpoint("");
      setCScope("~/projects");
    } else if (preset === "discord-wh") {
      setCKind("webhook");
      setCName("Discord Alerts");
      setCEndpoint("https://discord.com/api/webhooks/...");
      setCScope("completed,failed,approval");
    }
  };

  const tabMeta: Record<SettingsTabId, { title: string; sub: string }> = {
    general: {
      title: "General",
      sub: "Default agent behavior, reasoning effort, interaction mode, and notifications.",
    },
    appearance: {
      title: "Layout & Theme",
      sub: "Configure Niri initial column widths, Alt+R layout cycle presets, themes, and motion.",
    },
    projects: {
      title: "Workspaces & Projects",
      sub: "Reorder workspaces and bind each to a project root for Chats, Terminals, Files, and Diffs.",
    },
    workflows: {
      title: "Workflow Editor",
      sub: "Visually design multi-step agent, shell, and approval pipelines — saved & validated as .dcf files automatically.",
    },
    prompts: {
      title: "Prompts & Analytics",
      sub: "Manage reusable /slash prompt templates and inspect token usage & Compare Arena win rates.",
    },
    vcs: {
      title: "VCS",
      sub: "Configure version control isolation workspaces, base revisions, and per-turn rewind.",
    },
    connections: {
      title: "Connections",
      sub: "Providers, MCP servers, remote hosts, webhooks, and detected CLIs.",
    },
    schedules: {
      title: "Scheduled Runs",
      sub: "Recurring background agent runs persisted in SQLite.",
    },
    keys: {
      title: "Keybinds",
      sub: "Click any shortcut to rebind it (saved automatically). Alt+0 jumps Home; Alt+1–9 jumps to project workspaces.",
    },
  };

  const openConfigInEditor = async () => {
    setSaveMsg(null);
    try {
      const res = await api.configOpen();
      if (res.ok) {
        setSaveMsg({
          ok: true,
          text: `Opened ${(res.path || "duet.dcf").split("/").pop()} in ${res.editor}`,
        });
      } else {
        setSaveMsg({ ok: false, text: res.error || "Could not open config file" });
      }
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Could not open config file",
      });
    }
  };

  return (
    <Show when={props.open}>
      <div
        class="modal-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div class="modal-card settings-card glass-dialog">
          <div class="settings-layout">
            {/* Sleek grouped left nav rail */}
            <aside class="settings-nav">
              <div class="settings-nav-title">Settings</div>
              <div class="settings-nav-group">Workspace</div>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "general" ? "active" : ""}`}
                onClick={() => setTab("general")}
              >
                <IconSettings size={13} />
                <span>General</span>
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "appearance" ? "active" : ""}`}
                onClick={() => setTab("appearance")}
              >
                <IconSparkles size={13} />
                <span>Layout &amp; Theme</span>
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "projects" ? "active" : ""}`}
                onClick={() => setTab("projects")}
              >
                <IconFolder size={13} />
                <span>Workspaces</span>
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "workflows" ? "active" : ""}`}
                onClick={() => setTab("workflows")}
              >
                <IconSparkles size={13} />
                <span>Workflows</span>
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "prompts" ? "active" : ""}`}
                onClick={() => {
                  setTab("prompts");
                  loadAnalyticsAndPrompts();
                }}
              >
                <IconFlask size={13} />
                <span>Prompts &amp; Stats</span>
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "keys" ? "active" : ""}`}
                onClick={() => setTab("keys")}
              >
                <IconKeyboard size={13} />
                <span>Keybinds</span>
              </button>

              <div class="settings-nav-group">Integrations</div>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "vcs" ? "active" : ""}`}
                onClick={() => {
                  setTab("vcs");
                  void loadConnections();
                }}
              >
                <IconBranch size={13} />
                <span>VCS</span>
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "connections" ? "active" : ""}`}
                onClick={() => {
                  setTab("connections");
                  void loadConnections();
                }}
              >
                <IconGlobe size={13} />
                <span>Connections</span>
                <Show when={connections().length > 0}>
                  <span class="nav-count">{connections().length}</span>
                </Show>
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "schedules" ? "active" : ""}`}
                onClick={() => {
                  setTab("schedules");
                  void loadSchedules();
                }}
              >
                <IconSliders size={13} />
                <span>Schedules</span>
              </button>
              <div class="spacer" />
              <div class="settings-nav-divider" />
              <button
                type="button"
                class="settings-nav-btn open-config-btn"
                title="Open duet.dcf in your text editor"
                onClick={() => void openConfigInEditor()}
              >
                <IconFileCode size={13} />
                <span>Open Config</span>
                <span class="open-config-arrow">↗</span>
              </button>
            </aside>

            {/* Right content pane */}
            <section class="settings-body">
              <div class="settings-head">
                <div>
                  <div class="modal-title">{tabMeta[tab()].title}</div>
                  <div class="modal-sub">{tabMeta[tab()].sub}</div>
                </div>
                <div style="display:flex; gap:6px; align-items:center;">
                  <Show when={tab() === "connections"}>
                    <button
                      type="button"
                      class="mini-btn"
                      title="Re-probe provider availability and auth status"
                      onClick={() => {
                        void refreshProvidersList();
                        void loadDiscovery(false, true);
                      }}
                    >
                      Refresh
                    </button>
                    <button
                      type="button"
                      class="mini-btn"
                      disabled={checkingUpdates()}
                      onClick={() => void loadDiscovery(true)}
                    >
                      {checkingUpdates() ? "Checking…" : "Updates"}
                    </button>
                    <div class="conn-add-wrap">
                      <button
                        type="button"
                        class={addingConn() ? "mini-btn" : "primary-btn conn-add-trigger"}
                        onClick={() => {
                          if (addingConn()) {
                            setAddingConn(false);
                            setAddMenuOpen(false);
                          } else {
                            setAddMenuOpen((v) => !v);
                          }
                        }}
                      >
                        <Show when={!addingConn()} fallback={<span>Close</span>}>
                          <IconPlus size={12} />
                          <span>Add</span>
                          <IconChevronDown size={11} />
                        </Show>
                      </button>
                      <Show when={addMenuOpen()}>
                        <div class="glass-menu conn-add-menu">
                          <button
                            type="button"
                            class="menu-row"
                            onClick={() => openAddForm("provider")}
                          >
                            <IconSparkles size={13} class="conn-menu-ico" />
                            <span class="menu-row-main">
                              <span class="menu-row-title">AI Provider</span>
                              <span class="menu-row-sub">OpenRouter, Ollama, or custom API</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            class="menu-row"
                            onClick={() => openAddForm("mcp")}
                          >
                            <IconFlask size={13} class="conn-menu-ico" />
                            <span class="menu-row-main">
                              <span class="menu-row-title">MCP Server</span>
                              <span class="menu-row-sub">stdio command or HTTP/SSE tools</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            class="menu-row"
                            onClick={() => openAddForm("remote")}
                          >
                            <IconTerminal size={13} class="conn-menu-ico" />
                            <span class="menu-row-main">
                              <span class="menu-row-title">Remote SSH / Peer</span>
                              <span class="menu-row-sub">SSH host or Tailscale duet node</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            class="menu-row"
                            onClick={() => openAddForm("webhook")}
                          >
                            <IconGlobe size={13} class="conn-menu-ico" />
                            <span class="menu-row-main">
                              <span class="menu-row-title">Webhook</span>
                              <span class="menu-row-sub">HTTP alerts on run events</span>
                            </span>
                          </button>
                        </div>
                      </Show>
                    </div>
                  </Show>
                  <Show when={tab() === "keys"}>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => props.onResetKeybinds()}
                    >
                      Reset defaults
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="settings-close-btn"
                    title="Close (Esc)"
                    onClick={() => props.onClose()}
                  >
                    ×
                  </button>
                </div>
              </div>

              <Show when={saveMsg()}>
                {(m) => (
                  <div class={m().ok ? "dcf-ok-box" : "turn-error"}>{m().text}</div>
                )}
              </Show>

              {/* Tab 1: General */}
              <Show when={tab() === "general"}>
                <div class="settings-scroll">
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Default Provider</strong>
                        <div class="settings-prov-detail">
                          Used automatically for new threads and scheduled runs.
                        </div>
                      </div>
                      <select
                        class="settings-select"
                        value={props.defaultProvider}
                        onChange={(e) => void setDefaultProviderInConfig(e.currentTarget.value)}
                      >
                        <For each={props.providers}>
                          {(p) => <option value={p.id}>{p.label}</option>}
                        </For>
                      </select>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Default Interaction Mode</strong>
                        <div class="settings-prov-detail">
                          Plan runs read-only; Auto skips confirmation prompts.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(["default", "plan", "auto"] as const).map((m) => (
                          <button
                            type="button"
                            class={`seg-btn ${appSettings().default_mode === m ? "active" : ""}`}
                            onClick={() => void persistAppSettings({ default_mode: m })}
                          >
                            {m === "default" ? "Default" : m === "plan" ? "Plan" : "Auto"}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Default Reasoning Effort</strong>
                        <div class="settings-prov-detail">
                          Mapped to Claude <code>--effort</code> and Codex reasoning config.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {[
                          { id: "", label: "Auto" },
                          { id: "low", label: "Low" },
                          { id: "medium", label: "Med" },
                          { id: "high", label: "High" },
                        ].map((ef) => (
                          <button
                            type="button"
                            class={`seg-btn ${appSettings().default_effort === ef.id ? "active" : ""}`}
                            onClick={() => void persistAppSettings({ default_effort: ef.id })}
                          >
                            {ef.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Desktop Notifications</strong>
                        <div class="settings-prov-detail">
                          Alert when a background thread completes or pauses at an approval gate.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={props.notifyEnabled}
                        label="Desktop Notifications"
                        onChange={() => {
                          const next = !props.notifyEnabled;
                          props.onToggleNotify(next);
                          void persistAppSettings({ notify_enabled: next });
                        }}
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Completion Chimes</strong>
                        <div class="settings-prov-detail">
                          Whisper-quiet glass chime when a thread completes or pauses for approval.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={appSettings().sound_enabled !== false}
                        label="Completion Chimes"
                        onChange={() => {
                          const next = appSettings().sound_enabled === false;
                          if (next) playDoneChime();
                          void persistAppSettings({ sound_enabled: next });
                        }}
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Auto-minimize Side Chats after Fold</strong>
                        <div class="settings-prov-detail">
                          Automatically tuck a Side Chat into the bottom-right dock once folded back.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={appSettings().auto_minimize_sides}
                        label="Auto-minimize Side Chats after Fold"
                        onChange={() =>
                          void persistAppSettings({
                            auto_minimize_sides: !appSettings().auto_minimize_sides,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div class="menu-section-label">Permissions &amp; Tool Approvals</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Global Permission Policy</strong>
                        <div class="settings-prov-detail">
                          {appSettings().permission_policy === "read_only"
                            ? "Safe read-only — agents can inspect & plan, never edit files or run shell commands."
                            : appSettings().permission_policy === "ask"
                              ? "Live approval cards in Duet before edits & shell commands (press Alt+Y to approve)."
                              : appSettings().permission_policy === "full_auto"
                                ? "Skip tool confirmation prompts across providers (auto-approve edits & commands)."
                                : "Auto-approve file edits; pop a live Duet approval card before shell commands."}
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "read_only", label: "Read-only" },
                            { id: "ask", label: "Ask" },
                            { id: "accept_edits", label: "Accept Edits" },
                            { id: "full_auto", label: "Full Auto" },
                          ] as Array<{ id: PermissionPolicy; label: string }>
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${(appSettings().permission_policy || "accept_edits") === opt.id ? "active" : ""}`}
                            onClick={() => void persistAppSettings({ permission_policy: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Dangerous Command Guard</strong>
                        <div class="settings-prov-detail">
                          Always pause for a live Duet approval card on destructive commands (<code>rm -rf</code>,{" "}
                          <code>git push --force</code>, <code>git reset --hard</code>, <code>sudo</code>) — even in Full Auto.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={appSettings().dangerous_cmd_guard !== false}
                        label="Dangerous Command Guard"
                        onChange={() =>
                          void persistAppSettings({
                            dangerous_cmd_guard: appSettings().dangerous_cmd_guard === false,
                          })
                        }
                      />
                    </div>

                    <div class="perm-prov-list">
                      <For each={props.providers.filter((p) => p.kind !== "mock")} keyed={(p) => p.id}>
                        {(prov) => {
                          const ov = () => parsedProviderPerms()[prov().id] ?? {};
                          const isOpen = () => permExpandedProv() === prov().id;
                          const hasCustom = () =>
                            Boolean(
                              ov().policy ||
                                ov().sandbox ||
                                ov().allowed_tools ||
                                ov().disallowed_tools ||
                                ov().extra_args,
                            );
                          return (
                            <div class={`perm-prov-row ${isOpen() ? "open" : ""}`}>
                              <div class="perm-prov-head">
                                <button
                                  type="button"
                                  class="perm-prov-toggle"
                                  onClick={() =>
                                    setPermExpandedProv((cur) => (cur === prov().id ? "" : prov().id))
                                  }
                                >
                                  <ProviderIcon provider={prov().id} size={13} />
                                  <strong>{prov().label}</strong>
                                  <Show when={hasCustom()}>
                                    <span class="tp-tag">custom</span>
                                  </Show>
                                  <span class="spacer" />
                                  <span class="perm-prov-summary">
                                    {ov().policy
                                      ? ov().policy === "read_only"
                                        ? "Read-only"
                                        : ov().policy === "ask"
                                          ? "Ask"
                                          : ov().policy === "full_auto"
                                            ? "Full Auto"
                                            : "Accept Edits"
                                      : "Inherit global"}
                                  </span>
                                  <IconChevronDown size={11} />
                                </button>
                              </div>
                              <Show when={isOpen()}>
                                <div class="perm-prov-body">
                                  <div class="perm-field-row">
                                    <label>Policy override</label>
                                    <select
                                      class="settings-select"
                                      value={ov().policy || ""}
                                      onChange={(e) =>
                                        updateProviderPerm(prov().id, {
                                          policy: e.currentTarget.value as "" | PermissionPolicy,
                                        })
                                      }
                                    >
                                      <option value="">Inherit global</option>
                                      <option value="read_only">Read-only (safe)</option>
                                      <option value="ask">Ask before edits &amp; shell</option>
                                      <option value="accept_edits">Accept edits, ask on shell</option>
                                      <option value="full_auto">Full Auto (skip checks)</option>
                                    </select>
                                  </div>
                                  <Show when={prov().kind === "codex-cli"}>
                                    <div class="perm-field-row">
                                      <label>Codex sandbox</label>
                                      <select
                                        class="settings-select"
                                        value={ov().sandbox || ""}
                                        onChange={(e) =>
                                          updateProviderPerm(prov().id, {
                                            sandbox: e.currentTarget.value as ProviderPermissionOverride["sandbox"],
                                          })
                                        }
                                      >
                                        <option value="">Auto from policy</option>
                                        <option value="read-only">read-only</option>
                                        <option value="workspace-write">workspace-write</option>
                                        <option value="danger-full-access">danger-full-access</option>
                                      </select>
                                    </div>
                                  </Show>
                                  <Show when={prov().kind === "claude-cli"}>
                                    <div class="perm-field-row">
                                      <label>Allowed tools</label>
                                      <input
                                        type="text"
                                        class="settings-input"
                                        placeholder="e.g. Bash(git status:*), Read, Edit"
                                        value={ov().allowed_tools || ""}
                                        onChange={(e) =>
                                          updateProviderPerm(prov().id, {
                                            allowed_tools: e.currentTarget.value.trim(),
                                          })
                                        }
                                      />
                                    </div>
                                    <div class="perm-field-row">
                                      <label>Disallowed tools</label>
                                      <input
                                        type="text"
                                        class="settings-input"
                                        placeholder="e.g. Bash(rm:*), WebFetch"
                                        value={ov().disallowed_tools || ""}
                                        onChange={(e) =>
                                          updateProviderPerm(prov().id, {
                                            disallowed_tools: e.currentTarget.value.trim(),
                                          })
                                        }
                                      />
                                    </div>
                                  </Show>
                                  <div class="perm-field-row">
                                    <label>Extra CLI flags</label>
                                    <input
                                      type="text"
                                      class="settings-input"
                                      placeholder="e.g. --max-turns 20"
                                      value={ov().extra_args || ""}
                                      onChange={(e) =>
                                        updateProviderPerm(prov().id, {
                                          extra_args: e.currentTarget.value.trim(),
                                        })
                                      }
                                    />
                                  </div>
                                </div>
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </div>

                  <div class="menu-section-label">Global System Instructions</div>
                  <div class="settings-section-card sys-prompt-card">
                    <div class="settings-prov-detail" style="margin-bottom:8px;">
                      Appended to every agent run alongside duet&apos;s lightweight host context (interaction mode,
                      project verify command, file links) and repo <code>AGENTS.md</code> / <code>CLAUDE.md</code>{" "}
                      rules — never replaces native CLI prompts.
                    </div>
                    <textarea
                      class="sys-prompt-textarea"
                      rows={4}
                      placeholder="e.g. Keep responses ultra-concise. Always run deck run check before committing. Prefer explicit types over implicit conversions."
                      value={globalPromptDraft()}
                      onInput={(e) => {
                        setGlobalPromptDraft(e.currentTarget.value);
                        setPromptSavedMsg("");
                      }}
                    />
                    <div class="sys-prompt-foot">
                      <div class="conn-presets">
                        {[
                          { label: "+ Concise", text: "Keep replies concise and direct with no fluff." },
                          {
                            label: "+ Verify first",
                            text: "Run the project's check/test command before concluding any code change.",
                          },
                          {
                            label: "+ Prefer deck",
                            text: "Use deck.dcf (`deck run ...`) for repo tasks when present.",
                          },
                        ].map((chip) => (
                          <button
                            type="button"
                            class="preset-chip"
                            onClick={() => {
                              const cur = globalPromptDraft().trim();
                              setGlobalPromptDraft(cur ? `${cur}\n${chip.text}` : chip.text);
                              setPromptSavedMsg("");
                            }}
                          >
                            {chip.label}
                          </button>
                        ))}
                      </div>
                      <span class="spacer" />
                      <Show when={promptSavedMsg()}>
                        <span class="sys-prompt-saved">{promptSavedMsg()}</span>
                      </Show>
                      <button
                        type="button"
                        class="primary-btn"
                        style="height:28px;padding:0 12px;font-size:11.5px;"
                        disabled={savingPrompt() || globalPromptDraft() === (appSettings().system_prompt || "")}
                        onClick={() => {
                          setSavingPrompt(true);
                          void persistAppSettings({ system_prompt: globalPromptDraft() }).finally(() => {
                            setSavingPrompt(false);
                            setPromptSavedMsg("Saved ✓");
                          });
                        }}
                      >
                        {savingPrompt() ? "Saving…" : "Save"}
                      </button>
                    </div>
                  </div>

                  <div class="menu-section-label" style="margin-top: 14px;">
                    Lifecycle Hooks
                  </div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row" style="flex-direction:column; align-items:stretch; gap:8px;">
                      <div>
                        <strong>Post-Edit Hook Command</strong>
                        <div class="settings-prov-detail">
                          Optional shell command run automatically in the project directory after an agent turn completes (e.g. <code>prettier --write .</code> or <code>deck run check</code>). Leave empty to disable.
                        </div>
                      </div>
                      <div style="display:flex; gap:8px; align-items:center;">
                        <input
                          type="text"
                          class="field-input mono"
                          style="flex:1;"
                          placeholder="e.g. deck run check"
                          value={appSettings().post_edit_hook || ""}
                          onInput={(e) =>
                            setAppSettings((s) => ({ ...s, post_edit_hook: e.currentTarget.value }))
                          }
                          onBlur={() =>
                            void persistAppSettings({ post_edit_hook: appSettings().post_edit_hook || "" })
                          }
                        />
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() =>
                            void persistAppSettings({ post_edit_hook: appSettings().post_edit_hook || "" })
                          }
                        >
                          Save
                        </button>
                      </div>
                    </div>
                    <div class="settings-opt-row">
                      <div>
                        <strong>Auto-Audit Conductor Diffs</strong>
                        <div class="settings-prov-detail">
                          Suggest a cross-model AI diff audit badge when a Conductor finishes edits.
                        </div>
                      </div>
                      <button
                        type="button"
                        class={`toggle-pill ${appSettings().auto_audit_conductor ? "on" : ""}`}
                        onClick={() =>
                          void persistAppSettings({
                            auto_audit_conductor: !appSettings().auto_audit_conductor,
                          })
                        }
                      >
                        {appSettings().auto_audit_conductor ? "On" : "Off"}
                      </button>
                    </div>
                  </div>
                </div>
              </Show>

              {/* Tab 1.5: Niri Layout & Theme */}
              <Show when={tab() === "appearance"}>
                <div class="settings-scroll">
                  <div class="menu-section-label">Niri Column Layout</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Default Chat Width</strong>
                        <div class="settings-prov-detail">
                          Initial width for new chats, forks, and restored threads (<code>default-column-width</code>).
                        </div>
                      </div>
                      <div style="display:flex; align-items:center; gap:6px;">
                        <div class="segmented-group">
                          {ALL_WIDTH_PRESETS.map((w) => (
                            <button
                              type="button"
                              class={`seg-btn ${props.appearance.defaultChatWidth === w.id ? "active" : ""}`}
                              title={`${w.label} (${w.pct})`}
                              onClick={() =>
                                props.onUpdateAppearance({ defaultChatWidth: w.id })
                              }
                            >
                              {w.label}
                            </button>
                          ))}
                        </div>
                        <Show when={props.onApplyWidthToOpenChats}>
                          <button
                            type="button"
                            class="mini-btn"
                            title="Resize all currently open chat columns to this width"
                            onClick={() =>
                              props.onApplyWidthToOpenChats?.(props.appearance.defaultChatWidth)
                            }
                          >
                            Apply
                          </button>
                        </Show>
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Full-Screen Reading Width</strong>
                        <div class="settings-prov-detail">
                          Centered prose column width when a chat is at <code>100%</code> width.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            ["t3", "768px"],
                            ["balanced", "860px"],
                            ["wide", "Wide"],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            type="button"
                            class={`seg-btn ${props.appearance.readingWidth === id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ readingWidth: id })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Default Tool Width</strong>
                        <div class="settings-prov-detail">
                          Initial width for Terminals, Files, Diff/PR, Preview, and Computer Use panes.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {ALL_WIDTH_PRESETS.map((w) => (
                          <button
                            type="button"
                            class={`seg-btn ${props.appearance.defaultToolWidth === w.id ? "active" : ""}`}
                            title={`${w.label} (${w.pct})`}
                            onClick={() =>
                              props.onUpdateAppearance({ defaultToolWidth: w.id })
                            }
                          >
                            {w.label}
                          </button>
                        ))}
                        <Show when={props.onApplyWidthToOpenTools}>
                          <button
                            type="button"
                            class="seg-apply-btn"
                            title="Resize all open tool panes to this width"
                            onClick={() =>
                              props.onApplyWidthToOpenTools?.(props.appearance.defaultToolWidth)
                            }
                          >
                            Apply
                          </button>
                        </Show>
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Toggleable Column Presets</strong>
                        <div class="settings-prov-detail">
                          Widths cycled when pressing <code>Alt+R</code> or clicking a column width badge (<code>preset-column-widths</code>).
                        </div>
                      </div>
                      <div class="preset-width-pills">
                        {ALL_WIDTH_PRESETS.map((w) => {
                          const enabled = () => props.appearance.presetWidths.includes(w.id);
                          return (
                            <button
                              type="button"
                              class={`preset-w-btn ${enabled() ? "active" : ""}`}
                              onClick={() => {
                                const cur = props.appearance.presetWidths;
                                if (cur.includes(w.id)) {
                                  if (cur.length <= 1) return; // keep at least 1 preset
                                  props.onUpdateAppearance({
                                    presetWidths: cur.filter((x) => x !== w.id),
                                  });
                                } else {
                                  const ordered = ALL_WIDTH_PRESETS.map((x) => x.id).filter(
                                    (id) => id === w.id || cur.includes(id),
                                  );
                                  props.onUpdateAppearance({ presetWidths: ordered });
                                }
                              }}
                            >
                              <span class="pw-sym">{w.short}</span>
                              <span>{w.pct}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Center Focused Column</strong>
                        <div class="settings-prov-detail">
                          How Niri glides horizontally when focusing columns (<code>center-focused-column</code>).
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "always", label: "Always" },
                            { id: "on-overflow", label: "Overflow" },
                            { id: "never", label: "Never" },
                          ] as const
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${props.appearance.centerFocused === opt.id ? "active" : ""}`}
                            onClick={() =>
                              props.onUpdateAppearance({ centerFocused: opt.id })
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Column Gaps</strong>
                        <div class="settings-prov-detail">
                          Spacing between tiled columns on the horizontal strip.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "none", label: "None" },
                            { id: "compact", label: "Compact" },
                            { id: "default", label: "Default" },
                          ] as const
                        ).map((g) => (
                          <button
                            type="button"
                            class={`seg-btn ${props.appearance.columnGaps === g.id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ columnGaps: g.id })}
                          >
                            {g.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Auto-park Finished Threads</strong>
                        <div class="settings-prov-detail">
                          Automatically tuck idle, unpinned completed threads off strips into Parked so workspace rows stay tidy.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: 0, label: "Off" },
                            { id: 6, label: "6h" },
                            { id: 24, label: "24h" },
                            { id: 72, label: "3d" },
                          ] as const
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${props.appearance.autoParkHours === opt.id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ autoParkHours: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div class="menu-section-label">Color Theme</div>
                  <div class="theme-grid">
                    <For each={THEMES} keyed={(t) => t.id}>
                      {(th) => {
                        const active = () => props.appearance.theme === th().id;
                        return (
                          <button
                            type="button"
                            class={`theme-card ${active() ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ theme: th().id })}
                          >
                            <div
                              class="theme-preview"
                              style={{ background: th().swatches[0] }}
                            >
                              <div
                                class="theme-prev-col"
                                style={{
                                  background: th().swatches[1],
                                  "border-color":
                                    th().mode === "light"
                                      ? "rgba(0,0,0,0.09)"
                                      : "rgba(255,255,255,0.08)",
                                }}
                              >
                                <span
                                  class="theme-prev-bar"
                                  style={{ background: th().swatches[2], width: "42%" }}
                                />
                                <span
                                  class="theme-prev-line"
                                  style={{ background: th().swatches[3], opacity: 0.72, width: "80%" }}
                                />
                                <span
                                  class="theme-prev-line"
                                  style={{ background: th().swatches[3], opacity: 0.35, width: "62%" }}
                                />
                              </div>
                              <div
                                class="theme-prev-col sm"
                                style={{
                                  background: th().swatches[1],
                                  "border-color":
                                    th().mode === "light"
                                      ? "rgba(0,0,0,0.09)"
                                      : "rgba(255,255,255,0.08)",
                                }}
                              >
                                <span
                                  class="theme-prev-dot"
                                  style={{ background: th().swatches[2] }}
                                />
                                <span
                                  class="theme-prev-line"
                                  style={{ background: th().swatches[3], opacity: 0.55, width: "70%" }}
                                />
                              </div>
                            </div>
                            <div class="theme-card-meta">
                              <div class="theme-card-top">
                                <strong>{th().name}</strong>
                                <span class="tp-tag">{th().mode}</span>
                              </div>
                              <div class="theme-card-sub">{th().tagline}</div>
                            </div>
                          </button>
                        );
                      }}
                    </For>
                  </div>

                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Accent Color</strong>
                        <div class="settings-prov-detail">
                          Override the highlight color used for focused columns, links, and active pills.
                        </div>
                      </div>
                      <div class="accent-row">
                        <For each={ACCENTS} keyed={(a) => a.id}>
                          {(acc) => (
                            <button
                              type="button"
                              class={`accent-swatch ${props.appearance.accent === acc().id ? "active" : ""}`}
                              title={acc().label}
                              onClick={() => props.onUpdateAppearance({ accent: acc().id })}
                            >
                              <span class="accent-dot" style={{ background: acc().color }} />
                              <span>{acc().label}</span>
                            </button>
                          )}
                        </For>
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Animations &amp; Motion</strong>
                        <div class="settings-prov-detail">
                          Smooth Niri column glides, glass popover springs, and thinking shimmer.
                        </div>
                      </div>
                      <div class="segmented-group">
                        <button
                          type="button"
                          class={`seg-btn ${props.appearance.motion === "smooth" ? "active" : ""}`}
                          onClick={() => props.onUpdateAppearance({ motion: "smooth" })}
                        >
                          Smooth
                        </button>
                        <button
                          type="button"
                          class={`seg-btn ${props.appearance.motion === "reduced" ? "active" : ""}`}
                          onClick={() => props.onUpdateAppearance({ motion: "reduced" })}
                        >
                          Reduced
                        </button>
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Interface Scale</strong>
                        <div class="settings-prov-detail">
                          Adjust text density across threads, diffs, and thought windows.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "compact", label: "Compact" },
                            { id: "default", label: "Default" },
                            { id: "comfortable", label: "Comfortable" },
                          ] as const
                        ).map((sc) => (
                          <button
                            type="button"
                            class={`seg-btn ${props.appearance.fontScale === sc.id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ fontScale: sc.id })}
                          >
                            {sc.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </Show>

              {/* Tab 2: Workspaces, Project Roots & Auto-Launch Presets */}
              <Show when={tab() === "projects"}>
                <div class="settings-scroll">
                  <div class="settings-section-card ws-slim-card">
                    <div class="ws-slim-head">
                      <div class="ws-slim-head-left">
                        <span class="settings-card-label">Workspaces</span>
                        <span class="ws-slim-count">{props.workspaces.length}</span>
                      </div>
                      <div style="display:flex;align-items:center;gap:6px;">
                        <Show when={props.onOpenImport}>
                          <button
                            type="button"
                            class="ws-add-pill"
                            title="Import projects & threads from T3 Code, Claude Code, Codex, or OpenCode"
                            onClick={() => {
                              props.onClose();
                              props.onOpenImport?.("projects");
                            }}
                          >
                            <span>Import…</span>
                          </button>
                        </Show>
                        <button
                          type="button"
                          class={`ws-add-pill ${wsAddOpen() ? "active" : ""}`}
                          onClick={() => setWsAddOpen((v) => !v)}
                        >
                          <IconPlus size={11} />
                          <span>Add</span>
                        </button>
                      </div>
                    </div>

                    <Show when={wsAddOpen()}>
                      <form
                        class="ws-slim-add-row"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!newWsName().trim()) return;
                          props.onCreateWorkspace(newWsName().trim(), newWsDir().trim() || ".");
                          setNewWsName("");
                          setNewWsDir("");
                          setWsAddOpen(false);
                        }}
                      >
                        <input
                          class="ws-slim-input name"
                          type="text"
                          placeholder="name (e.g. dyn)"
                          autofocus
                          value={newWsName()}
                          onInput={(e) => setNewWsName(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setWsAddOpen(false);
                          }}
                        />
                        <input
                          class="ws-slim-input path"
                          type="text"
                          placeholder="Project directory (e.g. /home/mdray/17robots/dyn)"
                          value={newWsDir()}
                          onInput={(e) => setNewWsDir(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setWsAddOpen(false);
                          }}
                        />
                        <button type="submit" class="ws-slim-save-btn">
                          Add
                        </button>
                        <button
                          type="button"
                          class="ws-icon-btn"
                          title="Cancel"
                          onClick={() => setWsAddOpen(false)}
                        >
                          ×
                        </button>
                      </form>
                    </Show>

                    <div class="ws-slim-rows">
                      <For each={props.workspaces} keyed={(ws) => ws}>
                        {(ws, i) => {
                          const isHome = () => ws() === "home";
                          const preset = () => parsedPresets()[ws()] ?? { dev_cmd: "", preview_url: "" };
                          const hasPreset = () => Boolean(preset().dev_cmd.trim() || preset().preview_url.trim());
                          const isExpanded = () => expandedWsPreset() === ws();
                          return (
                            <div class={`ws-slim-item ${isExpanded() ? "expanded" : ""} ${isHome() ? "is-home" : ""}`}>
                              <div class="ws-slim-row">
                                <div class="ws-slim-order">
                                  <button
                                    type="button"
                                    class="ws-ord-btn"
                                    disabled={isHome() || i() <= (props.workspaces[0] === "home" ? 1 : 0)}
                                    title="Move up"
                                    onClick={() => props.onMoveWorkspaceOrder(ws(), -1)}
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    class="ws-ord-btn"
                                    disabled={isHome() || i() === props.workspaces.length - 1}
                                    title="Move down"
                                    onClick={() => props.onMoveWorkspaceOrder(ws(), 1)}
                                  >
                                    ↓
                                  </button>
                                </div>

                                <span class="ws-slim-name">
                                  <span class="ws-slim-slash">{isHome() ? "⌂" : "/"}</span>
                                  <span>{isHome() ? "Home" : ws()}</span>
                                </span>

                                <Show
                                  when={!isHome()}
                                  fallback={
                                    <span class="ws-slim-home-note">
                                      Project-free scratch &amp; general chats · Alt+0
                                    </span>
                                  }
                                >
                                  <input
                                    class="ws-slim-path"
                                    type="text"
                                    placeholder=". (server root)"
                                    title="Project root directory"
                                    value={props.workspaceDirs[ws()] ?? "."}
                                    onInput={(e) =>
                                      props.onSetWorkspaceDir(ws(), e.currentTarget.value)
                                    }
                                  />
                                </Show>

                                <div class="ws-slim-actions">
                                  <Show when={!isHome() && props.onLaunchWorkspacePreset && hasPreset()}>
                                    <button
                                      type="button"
                                      class="ws-icon-btn accent"
                                      title="Launch dev terminal & preview"
                                      onClick={() => {
                                        props.onLaunchWorkspacePreset?.(ws(), preset());
                                        props.onClose();
                                      }}
                                    >
                                      ▶
                                    </button>
                                  </Show>
                                  <Show when={!isHome()}>
                                    <button
                                      type="button"
                                      class={`ws-preset-pill ${hasPreset() ? "configured" : ""} ${isExpanded() ? "active" : ""}`}
                                      title="Configure startup dev command & preview URL"
                                      onClick={() =>
                                        setExpandedWsPreset(isExpanded() ? null : ws())
                                      }
                                    >
                                      <Show when={hasPreset()}>
                                        <span class="ws-preset-dot" />
                                      </Show>
                                      <span>Dev</span>
                                    </button>
                                  </Show>
                                  <Show when={!isHome() && props.onRemoveWorkspace && props.workspaces.length > 1}>
                                    <button
                                      type="button"
                                      class="ws-icon-btn danger ws-del-btn"
                                      title={`Remove /${ws()} (active threads move to Settled)`}
                                      onClick={() => props.onRemoveWorkspace?.(ws())}
                                    >
                                      ×
                                    </button>
                                  </Show>
                                </div>
                              </div>

                              <Show when={isExpanded()}>
                                <div class="ws-slim-preset-drawer">
                                  <label class="ws-preset-field">
                                    <span>Dev cmd</span>
                                    <input
                                      class="ws-slim-input"
                                      type="text"
                                      placeholder="e.g. bun run dev"
                                      value={preset().dev_cmd}
                                      onChange={(e) =>
                                        updateWorkspacePreset(ws(), { dev_cmd: e.currentTarget.value })
                                      }
                                    />
                                  </label>
                                  <label class="ws-preset-field">
                                    <span>Preview URL</span>
                                    <input
                                      class="ws-slim-input"
                                      type="text"
                                      placeholder="e.g. http://localhost:5173"
                                      value={preset().preview_url}
                                      onChange={(e) =>
                                        updateWorkspacePreset(ws(), { preview_url: e.currentTarget.value })
                                      }
                                    />
                                  </label>
                                </div>
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                </div>
              </Show>

              {/* Tab 3: VCS (with Jujutsu & Git subsections) */}
              <Show when={tab() === "vcs"}>
                <div class="settings-scroll">
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Preferred Backend</strong>
                        <div class="settings-prov-detail">
                          Auto detects <code>.jj/</code> first and falls back to Git in Git-only repositories.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {[
                          { id: "auto", label: "Auto" },
                          { id: "jj", label: "jj" },
                          { id: "git", label: "Git" },
                        ].map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${appSettings().vcs_preferred === opt.id ? "active" : ""}`}
                            onClick={() => void persistAppSettings({ vcs_preferred: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Auto-cleanup Isolated Workspaces</strong>
                        <div class="settings-prov-detail">
                          Clean up temporary isolated checkouts under <code>.duet/</code> when archiving threads.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={appSettings().vcs_auto_cleanup}
                        label="Auto-cleanup Isolated Workspaces"
                        onChange={() =>
                          void persistAppSettings({
                            vcs_auto_cleanup: !appSettings().vcs_auto_cleanup,
                          })
                        }
                      />
                    </div>
                  </div>

                  {/* Subsection: Jujutsu (jj) */}
                  <div class="menu-section-label">Jujutsu (jj)</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div style="min-width:0;">
                        <div style="display:flex; align-items:center; gap:7px;">
                          <span class={tools().jj_available ? "t-dot ok" : "t-dot"} />
                          <strong>jj CLI</strong>
                          <span class="tp-tag">
                            {tools().jj_available ? "Detected" : "Not found"}
                          </span>
                        </div>
                        <div class="settings-prov-detail vcs-ver-line">
                          {tools().jj_version || "Install jj for native workspaces & op-restore rewind."}
                        </div>
                      </div>
                      <span class="status-pill st-ok">jj workspace · op restore</span>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Default Base Revision</strong>
                        <div class="settings-prov-detail">
                          Optional revset passed to <code>jj workspace add -r</code> (e.g. <code>trunk()</code>). Leave blank to branch from <code>@</code>.
                        </div>
                      </div>
                      <input
                        class="settings-path-input small"
                        type="text"
                        placeholder="trunk()"
                        value={appSettings().vcs_base_ref}
                        onInput={(e) =>
                          setAppSettings((s) => ({ ...s, vcs_base_ref: e.currentTarget.value }))
                        }
                        onBlur={() =>
                          void persistAppSettings({ vcs_base_ref: appSettings().vcs_base_ref })
                        }
                      />
                    </div>
                  </div>

                  {/* Subsection: Git */}
                  <div class="menu-section-label">Git</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div style="min-width:0;">
                        <div style="display:flex; align-items:center; gap:7px;">
                          <span class={tools().git_available ? "t-dot ok" : "t-dot"} />
                          <strong>Git CLI</strong>
                          <span class="tp-tag">
                            {tools().git_available ? "Detected" : "Not found"}
                          </span>
                        </div>
                        <div class="settings-prov-detail vcs-ver-line">
                          {tools().git_version || "git not detected on PATH."}
                        </div>
                      </div>
                      <span class="tp-tag">git worktree · git checkout</span>
                    </div>

                    <div class="settings-opt-row">
                      <div style="min-width:0;">
                        <div style="display:flex; align-items:center; gap:7px;">
                          <span class={tools().gh_available ? "t-dot ok" : "t-dot"} />
                          <strong>GitHub CLI (gh)</strong>
                          <span class="tp-tag">
                            {tools().gh_available ? "Detected" : "Optional"}
                          </span>
                        </div>
                        <div class="settings-prov-detail vcs-ver-line">
                          {tools().gh_version || "Install gh to browse & review Pull Requests in Alt+D."}
                        </div>
                      </div>
                      <span class="tp-tag">Pull Requests</span>
                    </div>
                  </div>
                </div>
              </Show>

              {/* Tab 4: Unified Connections Hub (Slim Hairline Lists + Quick Add Menu) */}
              <Show when={tab() === "connections"}>
                <div
                  class="settings-scroll conn-scroll"
                  onMouseDown={() => {
                    if (addMenuOpen()) setAddMenuOpen(false);
                  }}
                >
                  {/* Compact single-row filter bar with counts & quiet transport indicators */}
                  <div class="conn-filter-bar">
                    <div class="segmented-group">
                      {(
                        [
                          { id: "all", label: "All", count: 0 },
                          { id: "provider", label: "Providers", count: connCounts().provider },
                          { id: "mcp", label: "MCP", count: connCounts().mcp },
                          { id: "remote", label: "Remote", count: connCounts().remote },
                          { id: "webhook", label: "Webhooks", count: connCounts().webhook },
                          { id: "issues", label: "Issues", count: connCounts().issues },
                          { id: "bridges", label: "Bridges", count: connCounts().bridges },
                          { id: "detected", label: "CLIs", count: connCounts().detected },
                        ] as const
                      ).map((pill) => (
                        <button
                          type="button"
                          class={`seg-btn ${connFilter() === pill.id ? "active" : ""}`}
                          onClick={() => setConnFilter(pill.id)}
                        >
                          <span>{pill.label}</span>
                          <Show when={pill.count > 0}>
                            <span class="seg-count">{pill.count}</span>
                          </Show>
                        </button>
                      ))}
                    </div>
                    <span class="spacer" />
                    <div class="conn-net-flags">
                      <Show when={props.onOpenImport}>
                        <button
                          type="button"
                          class="ws-add-pill"
                          title="Import MCP servers from Claude Code, Codex, OpenCode, Cursor, or JSON"
                          onClick={() => {
                            props.onClose();
                            props.onOpenImport?.("mcps");
                          }}
                        >
                          <span>Import MCP…</span>
                        </button>
                      </Show>
                      <Show when={tools().tailscale_available}>
                        <span class="conn-net-flag ok" title="Tailscale mesh available">
                          <span class="t-dot ok" />
                          Tailscale
                        </span>
                      </Show>
                      <Show when={tools().ssh_available}>
                        <span class="conn-net-flag" title="OpenSSH client detected">
                          <span class="t-dot ok" />
                          SSH
                        </span>
                      </Show>
                    </div>
                  </div>

                  {/* Compact Inline Add Connection Composer with Quick Presets */}
                  <Show when={addingConn()}>
                    <form
                      class="conn-add-card compact"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitConnection();
                      }}
                    >
                      <div class="conn-add-head">
                        <div class="segmented-group">
                          {(
                            [
                              { id: "provider", label: "Provider" },
                              { id: "mcp", label: "MCP" },
                              { id: "remote", label: "Remote" },
                              { id: "webhook", label: "Webhook" },
                            ] as const
                          ).map((k) => (
                            <button
                              type="button"
                              class={`seg-btn ${cKind() === k.id ? "active" : ""}`}
                              onClick={() => setCKind(k.id)}
                            >
                              {k.label}
                            </button>
                          ))}
                        </div>
                        <div class="conn-presets">
                          <Show when={cKind() === "provider"}>
                            <button
                              type="button"
                              class="preset-chip"
                              onClick={() => applyConnPreset("antigravity")}
                            >
                              Antigravity
                            </button>
                            <button
                              type="button"
                              class="preset-chip"
                              onClick={() => applyConnPreset("openrouter")}
                            >
                              OpenRouter
                            </button>
                            <button
                              type="button"
                              class="preset-chip"
                              onClick={() => applyConnPreset("ollama")}
                            >
                              Ollama
                            </button>
                          </Show>
                          <Show when={cKind() === "mcp"}>
                            <button
                              type="button"
                              class="preset-chip"
                              onClick={() => applyConnPreset("github-mcp")}
                            >
                              GitHub
                            </button>
                            <button
                              type="button"
                              class="preset-chip"
                              onClick={() => applyConnPreset("fs-mcp")}
                            >
                              Filesystem
                            </button>
                          </Show>
                          <Show when={cKind() === "remote"}>
                            <button
                              type="button"
                              class="preset-chip"
                              onClick={() => applyConnPreset("ssh-host")}
                            >
                              Tailscale SSH
                            </button>
                          </Show>
                          <Show when={cKind() === "webhook"}>
                            <button
                              type="button"
                              class="preset-chip"
                              onClick={() => applyConnPreset("discord-wh")}
                            >
                              Discord
                            </button>
                          </Show>
                        </div>
                      </div>

                      <div class="conn-form-grid">
                        <Show when={cKind() === "provider"}>
                          <div class="conn-form-row3">
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="Name (e.g. Antigravity, OpenRouter)"
                              value={cName()}
                              onInput={(e) => setCName(e.currentTarget.value)}
                            />
                            <select
                              class="settings-select slim"
                              value={cProviderKind()}
                              onChange={(e) => setCProviderKind(e.currentTarget.value)}
                            >
                              <option value="antigravity-cli">antigravity-cli</option>
                              <option value="claude-cli">claude-cli</option>
                              <option value="codex-cli">codex-cli</option>
                              <option value="gemini-cli">gemini-cli</option>
                              <option value="opencode-cli">opencode-cli</option>
                              <option value="pi-cli">pi-cli</option>
                              <option value="openai-http">openai-http</option>
                              <option value="mock">mock</option>
                            </select>
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="Default model (optional)"
                              value={cModel()}
                              onInput={(e) => setCModel(e.currentTarget.value)}
                            />
                          </div>
                          <div class="conn-form-row2">
                            <Show
                              when={cProviderKind() === "openai-http"}
                              fallback={
                                <input
                                  class="settings-path-input slim"
                                  type="text"
                                  placeholder="CLI binary or full path (e.g. agy, claude, codex)"
                                  value={cCommand()}
                                  onInput={(e) => setCCommand(e.currentTarget.value)}
                                />
                              }
                            >
                              <input
                                class="settings-path-input slim"
                                type="text"
                                placeholder="Endpoint URL (e.g. https://openrouter.ai/api/v1/chat/completions)"
                                value={cEndpoint()}
                                onInput={(e) => setCEndpoint(e.currentTarget.value)}
                              />
                            </Show>
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="API key env var (e.g. OPENROUTER_API_KEY)"
                              value={cApiKeyEnv()}
                              onInput={(e) => setCApiKeyEnv(e.currentTarget.value)}
                            />
                          </div>
                        </Show>

                        <Show when={cKind() === "mcp"}>
                          <div class="conn-form-row2">
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="Server name (e.g. github, postgres)"
                              value={cName()}
                              onInput={(e) => setCName(e.currentTarget.value)}
                            />
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="Scope (global or workspace)"
                              value={cScope()}
                              onInput={(e) => setCScope(e.currentTarget.value)}
                            />
                          </div>
                          <div class="conn-form-row2">
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="stdio command (e.g. npx, uvx) or HTTP URL"
                              value={cCommand() || cEndpoint()}
                              onInput={(e) => {
                                const val = e.currentTarget.value;
                                if (val.startsWith("http://") || val.startsWith("https://")) {
                                  setCEndpoint(val);
                                  setCCommand("");
                                } else {
                                  setCCommand(val);
                                  setCEndpoint("");
                                }
                              }}
                            />
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="Args (e.g. -y @modelcontextprotocol/server-github)"
                              value={cArgs()}
                              onInput={(e) => setCArgs(e.currentTarget.value)}
                            />
                          </div>
                        </Show>

                        <Show when={cKind() === "remote"}>
                          <div class="conn-form-row2">
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="Host label (e.g. GPU Box, Prod VPS)"
                              value={cName()}
                              onInput={(e) => setCName(e.currentTarget.value)}
                            />
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="SSH target (user@host) or duet URL"
                              value={cTarget() || cEndpoint()}
                              onInput={(e) => {
                                const val = e.currentTarget.value;
                                if (val.startsWith("http://") || val.startsWith("https://")) {
                                  setCEndpoint(val);
                                  setCTarget("");
                                } else {
                                  setCTarget(val);
                                  setCEndpoint("");
                                }
                              }}
                            />
                          </div>
                          <input
                            class="settings-path-input slim"
                            type="text"
                            placeholder="Default remote repo path (e.g. ~/projects/app)"
                            value={cScope()}
                            onInput={(e) => setCScope(e.currentTarget.value)}
                          />
                        </Show>

                        <Show when={cKind() === "webhook"}>
                          <div class="conn-form-row2">
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="Webhook name (e.g. Discord alerts)"
                              value={cName()}
                              onInput={(e) => setCName(e.currentTarget.value)}
                            />
                            <input
                              class="settings-path-input slim"
                              type="text"
                              placeholder="Events (completed,failed,approval)"
                              value={cScope()}
                              onInput={(e) => setCScope(e.currentTarget.value)}
                            />
                          </div>
                          <input
                            class="settings-path-input slim"
                            type="text"
                            placeholder="Webhook URL (https://...)"
                            value={cEndpoint()}
                            onInput={(e) => setCEndpoint(e.currentTarget.value)}
                          />
                        </Show>
                      </div>

                      <div class="conn-add-foot">
                        <span class="conn-sec-note">
                          Keys stay in env vars — never written plaintext to <code>duet.dcf</code>.
                        </span>
                        <div style="display:flex; gap:6px; align-items:center;">
                          <button
                            type="button"
                            class="mini-btn"
                            onClick={() => setAddingConn(false)}
                          >
                            Cancel
                          </button>
                          <button type="submit" class="primary-btn" disabled={saving()}>
                            Save
                          </button>
                        </div>
                      </div>
                    </form>
                  </Show>

                  {/* Configured Connections (Slim Single-Row Hairline List) */}
                  <Show when={filteredConnections().length > 0}>
                    <div class="conn-group">
                      <button
                        type="button"
                        class={`conn-group-head conn-group-toggle ${isSectionCollapsed("configured") ? "collapsed" : ""}`}
                        onClick={() => toggleConnSection("configured")}
                      >
                        <span class="conn-group-title">
                          <IconChevronDown size={11} class="conn-group-chev" />
                          <span>Configured</span>
                        </span>
                        <span class="conn-group-meta">{filteredConnections().length}</span>
                      </button>
                      <Show when={!isSectionCollapsed("configured")}>
                      <div class="conn-list-card">
                        <For each={filteredConnections()} keyed={(c) => c.id}>
                          {(conn) => {
                            const summary = () => {
                              const base = conn().target
                                ? `ssh ${conn().target}`
                                : conn().command
                                  ? `${conn().command} ${conn().args}`.trim()
                                  : conn().endpoint;
                              const env = conn().api_key_env ? ` · $${conn().api_key_env}` : "";
                              return `${base}${env}`;
                            };
                            return (
                              <div class={`conn-row-wrap ${conn().enabled ? "" : "muted"}`}>
                                <div class="conn-row">
                                  <span
                                    class={
                                      conn().status === "error"
                                        ? "t-dot err"
                                        : conn().enabled
                                          ? "t-dot ok"
                                          : "t-dot"
                                    }
                                  />
                                  <Show when={conn().kind === "provider"}>
                                    <ProviderIcon
                                      provider={conn().name}
                                      model={conn().model}
                                      size={14}
                                    />
                                  </Show>
                                  <strong class="conn-name">{conn().name}</strong>
                                  <span class="conn-pill">{conn().kind}</span>
                                  <Show when={conn().model}>
                                    <span class="conn-pill mono">{conn().model}</span>
                                  </Show>
                                  <span class="conn-meta" title={summary()}>
                                    {summary()}
                                  </span>
                                  <div class="conn-actions">
                                    <Show when={conn().kind === "remote" && conn().target}>
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        title="Open interactive SSH terminal column"
                                        onClick={() => {
                                          props.onOpenSshTerminal(conn().target, conn().scope || ".");
                                          props.onClose();
                                        }}
                                      >
                                        SSH ↗
                                      </button>
                                    </Show>
                                    <button
                                      type="button"
                                      class="conn-act-btn"
                                      onClick={() => startEditConnection(conn())}
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      class="conn-act-btn"
                                      disabled={testingId() === conn().id}
                                      onClick={() => void testConnection(conn().id)}
                                    >
                                      {testingId() === conn().id ? "…" : "Test"}
                                    </button>
                                    <ToggleSwitch
                                      size="sm"
                                      checked={conn().enabled}
                                      label={`Toggle ${conn().name}`}
                                      onChange={() =>
                                        void api.connectionToggle(conn().id).then(async () => {
                                          await loadConnections();
                                          if (conn().kind === "provider") await refreshProvidersList();
                                        })
                                      }
                                    />
                                    <button
                                      type="button"
                                      class="conn-del-btn"
                                      title={`Delete ${conn().name}`}
                                      onClick={() =>
                                        void api.connectionDelete(conn().id).then(async () => {
                                          await loadConnections();
                                          if (conn().kind === "provider") await refreshProvidersList();
                                        })
                                      }
                                    >
                                      ×
                                    </button>
                                  </div>
                                </div>
                                <Show when={conn().detail}>
                                  <div class={`conn-sub-note ${conn().status === "error" ? "err" : ""}`}>
                                    {conn().detail}
                                  </div>
                                </Show>
                              </div>
                            );
                          }}
                        </For>
                      </div>
                      </Show>
                    </div>
                  </Show>

                  {/* Category-specific Slim Empty State */}
                  <Show
                    when={
                      !addingConn() &&
                      (connFilter() === "mcp" ||
                        connFilter() === "remote" ||
                        connFilter() === "webhook") &&
                      filteredConnections().length === 0
                    }
                  >
                    <div class="conn-empty-row">
                      <span>
                        {connFilter() === "mcp"
                          ? "No MCP tool servers configured yet."
                          : connFilter() === "remote"
                            ? "No remote SSH hosts or Tailscale duet peers linked yet."
                            : "No outgoing webhooks configured yet."}
                      </span>
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => openAddForm(connFilter() as ConnectionKind)}
                      >
                        + Add{" "}
                        {connFilter() === "mcp"
                          ? "MCP Server"
                          : connFilter() === "remote"
                            ? "Remote Host"
                            : "Webhook"}
                      </button>
                    </div>
                  </Show>

                  {/* Providers (duet.dcf) — Editable, Reauth-ready, Slim Hairline List */}
                  <Show when={(connFilter() === "all" || connFilter() === "provider") && builtinProviders().length > 0}>
                    <div class="conn-group">
                      <button
                        type="button"
                        class={`conn-group-head conn-group-toggle ${isSectionCollapsed("providers") ? "collapsed" : ""}`}
                        onClick={() => toggleConnSection("providers")}
                      >
                        <span class="conn-group-title">
                          <IconChevronDown size={11} class="conn-group-chev" />
                          <span>Providers</span>
                        </span>
                        <span class="conn-group-meta">
                          duet.dcf · {builtinProviders().filter((p) => !hiddenProviderSet().has(p.id)).length}/{builtinProviders().length} in picker
                        </span>
                      </button>
                      <Show when={!isSectionCollapsed("providers")}>
                      <div class="conn-list-card">
                        <For each={builtinProviders()} keyed={(p) => p.id}>
                          {(p) => {
                            const isDef = () => p().id === props.defaultProvider;
                            const isEditing = () => editingProvId() === p().id;
                            const isHidden = () => hiddenProviderSet().has(p().id);
                            const needsAuth = () =>
                              p().auth_status === "not_logged_in" && Boolean(p().login_cmd);
                            return (
                              <div class={`conn-row-wrap ${isEditing() ? "expanded" : ""} ${isHidden() ? "muted" : ""}`}>
                                <div class={`conn-row ${isDef() ? "is-default" : ""}`}>
                                  <span
                                    class={
                                      isHidden() || !p().available
                                        ? "t-dot"
                                        : needsAuth()
                                          ? "t-dot warn"
                                          : "t-dot ok"
                                    }
                                  />
                                  <ProviderIcon
                                    provider={p().id}
                                    kind={p().kind}
                                    model={p().model}
                                    size={15}
                                  />
                                  <strong class="conn-name">{p().label}</strong>
                                  <span class="conn-pill">{p().kind}</span>
                                  <Show when={isHidden()}>
                                    <span class="conn-pill">Hidden</span>
                                  </Show>
                                  <Show when={p().model}>
                                    <span class="conn-pill mono">{p().model}</span>
                                  </Show>
                                  <span class="conn-meta" title={p().detail}>
                                    {p().detail}
                                  </span>
                                  <div class="conn-actions">
                                    <Show when={p().login_cmd && props.onRunTerminalCommand && (p().available || p().kind === "openai-http")}>
                                      <button
                                        type="button"
                                        class={`conn-act-btn ${needsAuth() ? "accent" : "quiet"}`}
                                        title={`Run \`${p().login_cmd}\` in an interactive terminal`}
                                        onClick={() => launchProviderAuth(p().login_cmd!)}
                                      >
                                        {p().kind === "openai-http"
                                          ? "Start"
                                          : needsAuth()
                                            ? "Sign in"
                                            : "Reauth"}
                                      </button>
                                    </Show>
                                    <button
                                      type="button"
                                      class={`conn-act-btn ${isEditing() ? "active" : ""}`}
                                      onClick={() => startEditProvider(p())}
                                    >
                                      {isEditing() ? "Done" : "Edit"}
                                    </button>
                                    <Show
                                      when={!isDef()}
                                      fallback={<span class="conn-badge ok">Default</span>}
                                    >
                                      <button
                                        type="button"
                                        class="conn-act-btn quiet"
                                        disabled={saving()}
                                        onClick={() => void setDefaultProviderInConfig(p().id)}
                                      >
                                        Default
                                      </button>
                                    </Show>
                                    <ToggleSwitch
                                      size="sm"
                                      checked={!isHidden()}
                                      label={
                                        isHidden()
                                          ? `Show ${p().label} in model picker`
                                          : `Hide ${p().label} from model picker`
                                      }
                                      onChange={() => toggleProviderInPicker(p().id)}
                                    />
                                    <Show when={builtinProviders().length > 1}>
                                      <button
                                        type="button"
                                        class="conn-del-btn"
                                        title={`Remove ${p().label}`}
                                        disabled={saving()}
                                        onClick={() => void deleteBuiltinProvider(p().id, p().label)}
                                      >
                                        ×
                                      </button>
                                    </Show>
                                  </div>
                                </div>

                                <Show when={isEditing()}>
                                  <form
                                    class="prov-edit-drawer"
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      void saveEditedProvider(p().id);
                                    }}
                                  >
                                    <div class="conn-form-row3">
                                      <label class="ws-preset-field">
                                        <span>Label</span>
                                        <input
                                          class="ws-slim-input"
                                          type="text"
                                          value={epLabel()}
                                          onInput={(e) => setEpLabel(e.currentTarget.value)}
                                        />
                                      </label>
                                      <label class="ws-preset-field">
                                        <span>Adapter</span>
                                        <select
                                          class="settings-select slim"
                                          value={epKind()}
                                          onChange={(e) => setEpKind(e.currentTarget.value)}
                                        >
                                          <option value="antigravity-cli">antigravity-cli</option>
                                          <option value="claude-cli">claude-cli</option>
                                          <option value="codex-cli">codex-cli</option>
                                          <option value="gemini-cli">gemini-cli</option>
                                          <option value="opencode-cli">opencode-cli</option>
                                          <option value="pi-cli">pi-cli</option>
                                          <option value="openai-http">openai-http</option>
                                          <option value="mock">mock</option>
                                        </select>
                                      </label>
                                      <label class="ws-preset-field">
                                        <span>Default Model</span>
                                        <input
                                          class="ws-slim-input"
                                          type="text"
                                          placeholder="CLI / provider default"
                                          value={epModel()}
                                          onInput={(e) => setEpModel(e.currentTarget.value)}
                                        />
                                      </label>
                                    </div>
                                    <div class="conn-form-row2">
                                      <Show
                                        when={epKind() === "openai-http"}
                                        fallback={
                                          <label class="ws-preset-field">
                                            <span>Command / Path</span>
                                            <input
                                              class="ws-slim-input"
                                              type="text"
                                              placeholder="e.g. agy, claude, /usr/local/bin/..."
                                              value={epCommand()}
                                              onInput={(e) => setEpCommand(e.currentTarget.value)}
                                            />
                                          </label>
                                        }
                                      >
                                        <label class="ws-preset-field">
                                          <span>Endpoint URL</span>
                                          <input
                                            class="ws-slim-input"
                                            type="text"
                                            placeholder="http://127.0.0.1:11434/v1/chat/completions"
                                            value={epEndpoint()}
                                            onInput={(e) => setEpEndpoint(e.currentTarget.value)}
                                          />
                                        </label>
                                      </Show>
                                      <label class="ws-preset-field">
                                        <span>API Key Env Var</span>
                                        <input
                                          class="ws-slim-input"
                                          type="text"
                                          placeholder="Optional (e.g. ANTHROPIC_API_KEY)"
                                          value={epApiKeyEnv()}
                                          onInput={(e) => setEpApiKeyEnv(e.currentTarget.value)}
                                        />
                                      </label>
                                    </div>
                                    <div class="prov-edit-foot">
                                      <span class="conn-sec-note">
                                        ID: <code>{p().id}</code> · saved &amp; validated in <code>duet.dcf</code>
                                      </span>
                                      <div style="display:flex; gap:6px; align-items:center;">
                                        <button
                                          type="button"
                                          class="mini-btn"
                                          onClick={() => setEditingProvId(null)}
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="submit"
                                          class="ws-slim-save-btn"
                                          disabled={saving()}
                                        >
                                          Save
                                        </button>
                                      </div>
                                    </div>
                                  </form>
                                </Show>
                              </div>
                            );
                          }}
                        </For>
                      </div>
                      </Show>
                    </div>
                  </Show>

                  {/* Auto-Discovered Agents & System CLIs — Ultra-Slim Grouped Rows */}
                  <Show when={(connFilter() === "all" || connFilter() === "detected") && discoveredTools().length > 0}>
                    <div class="conn-group">
                      <button
                        type="button"
                        class={`conn-group-head conn-group-toggle ${isSectionCollapsed("detectedAgents") ? "collapsed" : ""}`}
                        onClick={() => toggleConnSection("detectedAgents")}
                      >
                        <span class="conn-group-title">
                          <IconChevronDown size={11} class="conn-group-chev" />
                          <span>Detected Agents</span>
                        </span>
                        <span class="conn-group-meta">
                          {detectedAgents().length} ready
                        </span>
                      </button>
                      <Show when={!isSectionCollapsed("detectedAgents")}>
                      <div class="conn-list-card">
                        <For each={detectedAgents()} keyed={(t) => t.id}>
                          {(dt) => {
                            const authCls = () => {
                              const st = dt().auth_status;
                              if (st === "logged_in" || st === "api_key" || st === "local") return "ok";
                              if (st === "not_logged_in") return "warn";
                              return "muted";
                            };
                            const authText = () => {
                              const st = dt().auth_status;
                              if (st === "logged_in") return "Logged in";
                              if (st === "api_key") return "API key";
                              if (st === "local") return "Local";
                              if (st === "not_logged_in") return "Sign in";
                              return "Missing";
                            };
                            return (
                              <div
                                class="conn-row"
                                title={[dt().auth_detail, dt().path].filter(Boolean).join(" · ")}
                              >
                                <span class="t-dot ok" />
                                <strong class="conn-name">{dt().name}</strong>
                                <Show when={dt().version}>
                                  <span class="conn-ver">v{dt().version}</span>
                                </Show>
                                <span class="conn-meta">{dt().auth_detail}</span>
                                <div class="conn-actions">
                                  <Show when={dt().update_available}>
                                    <button
                                      type="button"
                                      class="conn-act-btn accent"
                                      disabled={updatingToolId() === dt().id}
                                      onClick={() => void updateDiscoveredTool(dt().id)}
                                    >
                                      {updatingToolId() === dt().id
                                        ? "Updating…"
                                        : `↑ v${dt().latest_version}`}
                                    </button>
                                  </Show>
                                  <Show
                                    when={
                                      Boolean(detectedProviderSpec(dt())) &&
                                      !props.providers.some((p) => p.id === dt().id)
                                    }
                                  >
                                    <button
                                      type="button"
                                      class="conn-act-btn accent"
                                      disabled={saving()}
                                      title={`Add ${dt().name} to duet.dcf as a runnable provider`}
                                      onClick={() => void addDetectedAgentAsProvider(dt())}
                                    >
                                      + Add Provider
                                    </button>
                                  </Show>
                                  <Show
                                    when={detectedLoginCmd(dt()) && props.onRunTerminalCommand}
                                    fallback={<span class={`conn-badge ${authCls()}`}>{authText()}</span>}
                                  >
                                    <button
                                      type="button"
                                      class={`conn-badge clickable ${authCls()}`}
                                      title={`Click to run \`${detectedLoginCmd(dt())}\` in a terminal`}
                                      onClick={() => launchProviderAuth(detectedLoginCmd(dt()))}
                                    >
                                      {dt().auth_status === "not_logged_in" ? "Sign in ↗" : `${authText()} · Reauth`}
                                    </button>
                                  </Show>
                                </div>
                              </div>
                            );
                          }}
                        </For>
                        <Show when={missingAgents().length > 0}>
                          <div class="conn-missing-foot">
                            <span>Not installed:</span>
                            <span class="conn-missing-list">
                              {missingAgents()
                                .map((t) => t.name)
                                .join(" · ")}
                            </span>
                          </div>
                        </Show>
                      </div>
                      </Show>
                    </div>

                    {/* Languages & Toolchains — Go, Rust, Cargo, Zig, Node, Bun, Python, Dyn, DCF, Deck, etc. */}
                    <Show when={detectedLanguages().length > 0}>
                      <div class="conn-group">
                        <button
                          type="button"
                          class={`conn-group-head conn-group-toggle ${isSectionCollapsed("languages") ? "collapsed" : ""}`}
                          onClick={() => toggleConnSection("languages")}
                        >
                          <span class="conn-group-title">
                            <IconChevronDown size={11} class="conn-group-chev" />
                            <span>Languages &amp; Toolchains</span>
                          </span>
                          <span class="conn-group-meta">
                            {isSectionCollapsed("languages")
                              ? `${detectedLanguages().map((t) => t.binary || t.name).slice(0, 5).join(" · ")} · ${detectedLanguages().length} ready`
                              : `${detectedLanguages().length} ready`}
                          </span>
                        </button>
                        <Show when={!isSectionCollapsed("languages")}>
                          <div class="conn-list-card">
                            <For each={detectedLanguages()} keyed={(t) => t.id}>
                              {(dt) => (
                                <div
                                  class="conn-row"
                                  title={[dt().auth_detail, dt().path].filter(Boolean).join(" · ")}
                                >
                                  <span class="t-dot ok" />
                                  <strong class="conn-name">{dt().name}</strong>
                                  <Show when={dt().version}>
                                    <span class="conn-ver">v{dt().version}</span>
                                  </Show>
                                  <span class="conn-meta mono">{dt().path || dt().auth_detail}</span>
                                  <div class="conn-actions">
                                    <Show when={dt().update_available}>
                                      <button
                                        type="button"
                                        class="conn-act-btn accent"
                                        disabled={updatingToolId() === dt().id}
                                        onClick={() => void updateDiscoveredTool(dt().id)}
                                      >
                                        {updatingToolId() === dt().id
                                          ? "Updating…"
                                          : `↑ v${dt().latest_version}`}
                                      </button>
                                    </Show>
                                    <span class="conn-badge muted">Local</span>
                                  </div>
                                </div>
                              )}
                            </For>
                          </div>
                        </Show>
                      </div>
                    </Show>

                    {/* System & Dev CLIs — collapsible with the same uniform header */}
                    <Show when={detectedSystemClis().length > 0}>
                      <div class="conn-group">
                        <button
                          type="button"
                          class={`conn-group-head conn-group-toggle ${isSectionCollapsed("systemClis") ? "collapsed" : ""}`}
                          onClick={() => toggleConnSection("systemClis")}
                        >
                          <span class="conn-group-title">
                            <IconChevronDown size={11} class="conn-group-chev" />
                            <span>System &amp; Dev CLIs</span>
                          </span>
                          <span class="conn-group-meta">
                            {isSectionCollapsed("systemClis")
                              ? `${detectedSystemClis().map((t) => t.binary || t.name).slice(0, 4).join(" · ")} · ${detectedSystemClis().length} ready`
                              : `${detectedSystemClis().length} ready`}
                          </span>
                        </button>
                        <Show when={!isSectionCollapsed("systemClis")}>
                          <div class="conn-list-card">
                            <For each={detectedSystemClis()} keyed={(t) => t.id}>
                              {(dt) => (
                                <div
                                  class="conn-row"
                                  title={[dt().auth_detail, dt().path].filter(Boolean).join(" · ")}
                                >
                                  <span class="t-dot ok" />
                                  <strong class="conn-name">{dt().name}</strong>
                                  <Show when={dt().version}>
                                    <span class="conn-ver">v{dt().version}</span>
                                  </Show>
                                  <span class="conn-meta mono">{dt().path || dt().auth_detail}</span>
                                  <div class="conn-actions">
                                    <Show when={dt().update_available}>
                                      <button
                                        type="button"
                                        class="conn-act-btn accent"
                                        disabled={updatingToolId() === dt().id}
                                        onClick={() => void updateDiscoveredTool(dt().id)}
                                      >
                                        {updatingToolId() === dt().id
                                          ? "Updating…"
                                          : `↑ v${dt().latest_version}`}
                                      </button>
                                    </Show>
                                    <span
                                      class={`conn-badge ${dt().auth_status === "logged_in" ? "ok" : "muted"}`}
                                    >
                                      {dt().auth_status === "logged_in" ? "Logged in" : "Local"}
                                    </span>
                                  </div>
                                </div>
                              )}
                            </For>
                          </div>
                        </Show>
                      </div>
                    </Show>
                  </Show>

                  {/* Issue Trackers — Slim Hairline List (matching Providers) */}
                  <Show when={connFilter() === "all" || connFilter() === "issues"}>
                    <div class="conn-group">
                      <button
                        type="button"
                        class={`conn-group-head conn-group-toggle ${isSectionCollapsed("issues") ? "collapsed" : ""}`}
                        onClick={() => toggleConnSection("issues")}
                      >
                        <span class="conn-group-title">
                          <IconChevronDown size={11} class="conn-group-chev" />
                          <span>Issue Trackers</span>
                        </span>
                        <span class="conn-group-meta">Home Inbox · {connCounts().issues}/4 connected</span>
                      </button>
                      <Show when={!isSectionCollapsed("issues")}>
                      <div class="conn-list-card">
                        {/* GitHub */}
                        {(() => {
                          const s = () => appSettings();
                          const hasApi = () => Boolean(s().github_token?.trim() || s().github_repos?.trim());
                          const isOn = () => Boolean(tools().gh_available || hasApi());
                          const isEditing = () => editingIntegId() === "github";
                          const note = () => integNote().github;
                          const repoCount = () =>
                            (s().github_repos || "")
                              .split(/[,\n]/)
                              .map((x) => x.trim())
                              .filter(Boolean).length;
                          const meta = () => {
                            if (repoCount() > 0) {
                              return `${repoCount()} API repo(s)${tools().gh_available ? " + local gh CLI" : ""}`;
                            }
                            if (tools().gh_available) return "Local git repos via gh CLI";
                            return "Not connected";
                          };
                          return (
                            <div class={`conn-row-wrap ${isEditing() ? "expanded" : ""}`}>
                              <div class="conn-row">
                                <span class={isOn() ? "t-dot ok" : "t-dot"} />
                                <span class="integ-glyph src-github">GH</span>
                                <strong class="conn-name">GitHub</strong>
                                <span class="conn-pill">gh CLI + API</span>
                                <span class="conn-meta" title={meta()}>
                                  {meta()}
                                </span>
                                <div class="conn-actions">
                                  <button
                                    type="button"
                                    class={`conn-act-btn ${isEditing() ? "active" : ""}`}
                                    onClick={() => setEditingIntegId(isEditing() ? "" : "github")}
                                  >
                                    {isEditing() ? "Done" : hasApi() ? "Edit" : "Configure"}
                                  </button>
                                  <Show when={isOn()}>
                                    <button
                                      type="button"
                                      class="conn-act-btn quiet"
                                      disabled={integBusyId() === "github"}
                                      onClick={() => void syncIssueTracker("github")}
                                    >
                                      {integBusyId() === "github" ? "…" : "Sync"}
                                    </button>
                                  </Show>
                                  <Show when={hasApi()}>
                                    <button
                                      type="button"
                                      class="conn-del-btn"
                                      title="Clear GitHub API credentials"
                                      onClick={() =>
                                        void saveIntegrationPatch(
                                          "github",
                                          { github_token: "", github_repos: "" },
                                          "Cleared API config",
                                        )
                                      }
                                    >
                                      ×
                                    </button>
                                  </Show>
                                </div>
                              </div>
                              <Show when={note()}>
                                {(n) => (
                                  <div class={`conn-sub-note ${n().ok ? "" : "err"}`}>{n().text}</div>
                                )}
                              </Show>
                              <Show when={isEditing()}>
                                <form
                                  class="prov-edit-drawer"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void saveIntegrationPatch("github", {
                                      github_token: s().github_token || "",
                                      github_repos: s().github_repos || "",
                                    });
                                  }}
                                >
                                  <div class="conn-form-row2">
                                    <label class="ws-preset-field">
                                      <span>Personal Access Token (optional)</span>
                                      <input
                                        class="ws-slim-input"
                                        type="password"
                                        placeholder="ghp_… (for private repos or without gh CLI)"
                                        value={s().github_token || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            github_token: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                    <label class="ws-preset-field">
                                      <span>Repositories (comma-separated)</span>
                                      <input
                                        class="ws-slim-input"
                                        type="text"
                                        placeholder="owner/repo1, owner/repo2"
                                        value={s().github_repos || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            github_repos: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                  </div>
                                  <div class="prov-edit-foot">
                                    <span class="conn-sec-note">
                                      Local workspace git repos with <code>gh</code> CLI are detected automatically.
                                    </span>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      onClick={() => setEditingIntegId("")}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "github"}
                                      onClick={() =>
                                        void syncIssueTracker("github", {
                                          github_token: s().github_token || "",
                                          github_repos: s().github_repos || "",
                                        })
                                      }
                                    >
                                      {integBusyId() === "github" ? "Syncing…" : "Save & Sync"}
                                    </button>
                                    <button type="submit" class="primary-btn" style="height:26px;padding:0 11px;font-size:11.5px;">
                                      Save
                                    </button>
                                  </div>
                                </form>
                              </Show>
                            </div>
                          );
                        })()}

                        {/* Linear */}
                        {(() => {
                          const s = () => appSettings();
                          const isOn = () => Boolean(s().linear_api_key?.trim());
                          const isEditing = () => editingIntegId() === "linear";
                          const note = () => integNote().linear;
                          const meta = () =>
                            isOn()
                              ? s().linear_team_key?.trim()
                                ? `Team ${s().linear_team_key!.trim()} · Connected`
                                : "All teams · Connected"
                              : "Not connected";
                          return (
                            <div class={`conn-row-wrap ${isEditing() ? "expanded" : ""}`}>
                              <div class="conn-row">
                                <span class={isOn() ? "t-dot ok" : "t-dot"} />
                                <span class="integ-glyph src-linear">LIN</span>
                                <strong class="conn-name">Linear</strong>
                                <span class="conn-pill">graphql</span>
                                <Show when={s().linear_team_key?.trim()}>
                                  <span class="conn-pill mono">{s().linear_team_key!.trim()}</span>
                                </Show>
                                <span class="conn-meta">{meta()}</span>
                                <div class="conn-actions">
                                  <button
                                    type="button"
                                    class={`conn-act-btn ${isEditing() ? "active" : isOn() ? "" : "accent"}`}
                                    onClick={() => setEditingIntegId(isEditing() ? "" : "linear")}
                                  >
                                    {isEditing() ? "Done" : isOn() ? "Edit" : "Connect"}
                                  </button>
                                  <Show when={isOn()}>
                                    <button
                                      type="button"
                                      class="conn-act-btn quiet"
                                      disabled={integBusyId() === "linear"}
                                      onClick={() => void syncIssueTracker("linear")}
                                    >
                                      {integBusyId() === "linear" ? "…" : "Sync"}
                                    </button>
                                    <button
                                      type="button"
                                      class="conn-del-btn"
                                      title="Disconnect Linear"
                                      onClick={() =>
                                        void saveIntegrationPatch(
                                          "linear",
                                          { linear_api_key: "", linear_team_key: "" },
                                          "Disconnected",
                                        )
                                      }
                                    >
                                      ×
                                    </button>
                                  </Show>
                                </div>
                              </div>
                              <Show when={note()}>
                                {(n) => (
                                  <div class={`conn-sub-note ${n().ok ? "" : "err"}`}>{n().text}</div>
                                )}
                              </Show>
                              <Show when={isEditing()}>
                                <form
                                  class="prov-edit-drawer"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void saveIntegrationPatch("linear", {
                                      linear_api_key: s().linear_api_key || "",
                                      linear_team_key: s().linear_team_key || "",
                                    });
                                  }}
                                >
                                  <div class="conn-form-row2">
                                    <label class="ws-preset-field">
                                      <span>Personal API Key</span>
                                      <input
                                        class="ws-slim-input"
                                        type="password"
                                        placeholder="lin_api_…"
                                        value={s().linear_api_key || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            linear_api_key: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                    <label class="ws-preset-field">
                                      <span>Team Key (optional)</span>
                                      <input
                                        class="ws-slim-input"
                                        type="text"
                                        placeholder="e.g. ENG"
                                        value={s().linear_team_key || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            linear_team_key: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                  </div>
                                  <div class="prov-edit-foot">
                                    <span class="conn-sec-note">
                                      Create a Personal API Key in Linear Settings → Account → API.
                                    </span>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      onClick={() => setEditingIntegId("")}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "linear"}
                                      onClick={() =>
                                        void syncIssueTracker("linear", {
                                          linear_api_key: s().linear_api_key || "",
                                          linear_team_key: s().linear_team_key || "",
                                        })
                                      }
                                    >
                                      {integBusyId() === "linear" ? "Syncing…" : "Save & Sync"}
                                    </button>
                                    <button type="submit" class="primary-btn" style="height:26px;padding:0 11px;font-size:11.5px;">
                                      Save
                                    </button>
                                  </div>
                                </form>
                              </Show>
                            </div>
                          );
                        })()}

                        {/* GitLab */}
                        {(() => {
                          const s = () => appSettings();
                          const isOn = () => Boolean(s().gitlab_token?.trim());
                          const isEditing = () => editingIntegId() === "gitlab";
                          const note = () => integNote().gitlab;
                          const host = () =>
                            (s().gitlab_url || "https://gitlab.com").replace(/^https?:\/\//, "");
                          return (
                            <div class={`conn-row-wrap ${isEditing() ? "expanded" : ""}`}>
                              <div class="conn-row">
                                <span class={isOn() ? "t-dot ok" : "t-dot"} />
                                <span class="integ-glyph src-gitlab">GL</span>
                                <strong class="conn-name">GitLab</strong>
                                <span class="conn-pill">rest v4</span>
                                <span class="conn-meta">
                                  {isOn() ? `${host()} · Connected` : "Not connected"}
                                </span>
                                <div class="conn-actions">
                                  <button
                                    type="button"
                                    class={`conn-act-btn ${isEditing() ? "active" : isOn() ? "" : "accent"}`}
                                    onClick={() => setEditingIntegId(isEditing() ? "" : "gitlab")}
                                  >
                                    {isEditing() ? "Done" : isOn() ? "Edit" : "Connect"}
                                  </button>
                                  <Show when={isOn()}>
                                    <button
                                      type="button"
                                      class="conn-act-btn quiet"
                                      disabled={integBusyId() === "gitlab"}
                                      onClick={() => void syncIssueTracker("gitlab")}
                                    >
                                      {integBusyId() === "gitlab" ? "…" : "Sync"}
                                    </button>
                                    <button
                                      type="button"
                                      class="conn-del-btn"
                                      title="Disconnect GitLab"
                                      onClick={() =>
                                        void saveIntegrationPatch(
                                          "gitlab",
                                          { gitlab_token: "" },
                                          "Disconnected",
                                        )
                                      }
                                    >
                                      ×
                                    </button>
                                  </Show>
                                </div>
                              </div>
                              <Show when={note()}>
                                {(n) => (
                                  <div class={`conn-sub-note ${n().ok ? "" : "err"}`}>{n().text}</div>
                                )}
                              </Show>
                              <Show when={isEditing()}>
                                <form
                                  class="prov-edit-drawer"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void saveIntegrationPatch("gitlab", {
                                      gitlab_url: s().gitlab_url || "https://gitlab.com",
                                      gitlab_token: s().gitlab_token || "",
                                    });
                                  }}
                                >
                                  <div class="conn-form-row2">
                                    <label class="ws-preset-field">
                                      <span>Instance URL</span>
                                      <input
                                        class="ws-slim-input"
                                        type="text"
                                        placeholder="https://gitlab.com"
                                        value={s().gitlab_url || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            gitlab_url: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                    <label class="ws-preset-field">
                                      <span>Personal Access Token</span>
                                      <input
                                        class="ws-slim-input"
                                        type="password"
                                        placeholder="glpat-… (read_api scope)"
                                        value={s().gitlab_token || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            gitlab_token: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                  </div>
                                  <div class="prov-edit-foot">
                                    <span class="conn-sec-note">
                                      Supports gitlab.com or self-hosted instances with <code>read_api</code> scope.
                                    </span>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      onClick={() => setEditingIntegId("")}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "gitlab"}
                                      onClick={() =>
                                        void syncIssueTracker("gitlab", {
                                          gitlab_url: s().gitlab_url || "https://gitlab.com",
                                          gitlab_token: s().gitlab_token || "",
                                        })
                                      }
                                    >
                                      {integBusyId() === "gitlab" ? "Syncing…" : "Save & Sync"}
                                    </button>
                                    <button type="submit" class="primary-btn" style="height:26px;padding:0 11px;font-size:11.5px;">
                                      Save
                                    </button>
                                  </div>
                                </form>
                              </Show>
                            </div>
                          );
                        })()}

                        {/* Jira */}
                        {(() => {
                          const s = () => appSettings();
                          const isOn = () => Boolean(s().jira_url?.trim() && s().jira_token?.trim());
                          const isEditing = () => editingIntegId() === "jira";
                          const note = () => integNote().jira;
                          const host = () => (s().jira_url || "").replace(/^https?:\/\//, "");
                          return (
                            <div class={`conn-row-wrap ${isEditing() ? "expanded" : ""}`}>
                              <div class="conn-row">
                                <span class={isOn() ? "t-dot ok" : "t-dot"} />
                                <span class="integ-glyph src-jira">JR</span>
                                <strong class="conn-name">Jira</strong>
                                <span class="conn-pill">atlassian</span>
                                <span class="conn-meta">
                                  {isOn() ? `${host()} · Connected` : "Not connected"}
                                </span>
                                <div class="conn-actions">
                                  <button
                                    type="button"
                                    class={`conn-act-btn ${isEditing() ? "active" : isOn() ? "" : "accent"}`}
                                    onClick={() => setEditingIntegId(isEditing() ? "" : "jira")}
                                  >
                                    {isEditing() ? "Done" : isOn() ? "Edit" : "Connect"}
                                  </button>
                                  <Show when={isOn()}>
                                    <button
                                      type="button"
                                      class="conn-act-btn quiet"
                                      disabled={integBusyId() === "jira"}
                                      onClick={() => void syncIssueTracker("jira")}
                                    >
                                      {integBusyId() === "jira" ? "…" : "Sync"}
                                    </button>
                                    <button
                                      type="button"
                                      class="conn-del-btn"
                                      title="Disconnect Jira"
                                      onClick={() =>
                                        void saveIntegrationPatch(
                                          "jira",
                                          { jira_url: "", jira_email: "", jira_token: "" },
                                          "Disconnected",
                                        )
                                      }
                                    >
                                      ×
                                    </button>
                                  </Show>
                                </div>
                              </div>
                              <Show when={note()}>
                                {(n) => (
                                  <div class={`conn-sub-note ${n().ok ? "" : "err"}`}>{n().text}</div>
                                )}
                              </Show>
                              <Show when={isEditing()}>
                                <form
                                  class="prov-edit-drawer"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void saveIntegrationPatch("jira", {
                                      jira_url: s().jira_url || "",
                                      jira_email: s().jira_email || "",
                                      jira_token: s().jira_token || "",
                                    });
                                  }}
                                >
                                  <div class="conn-form-row3">
                                    <label class="ws-preset-field">
                                      <span>Site URL</span>
                                      <input
                                        class="ws-slim-input"
                                        type="text"
                                        placeholder="https://org.atlassian.net"
                                        value={s().jira_url || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            jira_url: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                    <label class="ws-preset-field">
                                      <span>Account Email</span>
                                      <input
                                        class="ws-slim-input"
                                        type="text"
                                        placeholder="you@company.com"
                                        value={s().jira_email || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            jira_email: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                    <label class="ws-preset-field">
                                      <span>API Token</span>
                                      <input
                                        class="ws-slim-input"
                                        type="password"
                                        placeholder="Atlassian API token"
                                        value={s().jira_token || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            jira_token: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                  </div>
                                  <div class="prov-edit-foot">
                                    <span class="conn-sec-note">
                                      Generate an API token at id.atlassian.com/manage-profile/security/api-tokens.
                                    </span>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      onClick={() => setEditingIntegId("")}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "jira"}
                                      onClick={() =>
                                        void syncIssueTracker("jira", {
                                          jira_url: s().jira_url || "",
                                          jira_email: s().jira_email || "",
                                          jira_token: s().jira_token || "",
                                        })
                                      }
                                    >
                                      {integBusyId() === "jira" ? "Syncing…" : "Save & Sync"}
                                    </button>
                                    <button type="submit" class="primary-btn" style="height:26px;padding:0 11px;font-size:11.5px;">
                                      Save
                                    </button>
                                  </div>
                                </form>
                              </Show>
                            </div>
                          );
                        })()}
                      </div>
                      </Show>
                    </div>
                  </Show>

                  {/* Messaging Bridges — Slim Hairline List (matching Providers) */}
                  <Show when={connFilter() === "all" || connFilter() === "bridges"}>
                    <div class="conn-group">
                      <button
                        type="button"
                        class={`conn-group-head conn-group-toggle ${isSectionCollapsed("bridges") ? "collapsed" : ""}`}
                        onClick={() => toggleConnSection("bridges")}
                      >
                        <span class="conn-group-title">
                          <IconChevronDown size={11} class="conn-group-chev" />
                          <span>Messaging Bridges</span>
                        </span>
                        <span class="conn-group-meta">Home Conductor · {connCounts().bridges}/2 connected</span>
                      </button>
                      <Show when={!isSectionCollapsed("bridges")}>
                      <div class="conn-list-card">
                        {/* Telegram */}
                        {(() => {
                          const s = () => appSettings();
                          const isOn = () => Boolean(s().telegram_bot_token?.trim());
                          const isEditing = () => editingIntegId() === "telegram";
                          const note = () => integNote().telegram;
                          const meta = () =>
                            isOn()
                              ? s().telegram_chat_id?.trim()
                                ? `Chat ${s().telegram_chat_id!.trim()} · 2-way polling`
                                : "Auto-locks chat ID on first message"
                              : "Not connected";
                          return (
                            <div class={`conn-row-wrap ${isEditing() ? "expanded" : ""}`}>
                              <div class="conn-row">
                                <span class={isOn() ? "t-dot ok" : "t-dot"} />
                                <span class="integ-glyph src-telegram">TG</span>
                                <strong class="conn-name">Telegram</strong>
                                <span class="conn-pill">2-way bot</span>
                                <span class="conn-meta">{meta()}</span>
                                <div class="conn-actions">
                                  <button
                                    type="button"
                                    class={`conn-act-btn ${isEditing() ? "active" : isOn() ? "" : "accent"}`}
                                    onClick={() => setEditingIntegId(isEditing() ? "" : "telegram")}
                                  >
                                    {isEditing() ? "Done" : isOn() ? "Edit" : "Connect"}
                                  </button>
                                  <Show when={isOn()}>
                                    <button
                                      type="button"
                                      class="conn-act-btn quiet"
                                      disabled={integBusyId() === "telegram"}
                                      onClick={() => void testMessagingBridge("telegram")}
                                    >
                                      {integBusyId() === "telegram" ? "…" : "Test"}
                                    </button>
                                    <button
                                      type="button"
                                      class="conn-del-btn"
                                      title="Disconnect Telegram"
                                      onClick={() =>
                                        void saveIntegrationPatch(
                                          "telegram",
                                          { telegram_bot_token: "", telegram_chat_id: "" },
                                          "Disconnected",
                                        )
                                      }
                                    >
                                      ×
                                    </button>
                                  </Show>
                                </div>
                              </div>
                              <Show when={note()}>
                                {(n) => (
                                  <div class={`conn-sub-note ${n().ok ? "" : "err"}`}>{n().text}</div>
                                )}
                              </Show>
                              <Show when={isEditing()}>
                                <form
                                  class="prov-edit-drawer"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void saveIntegrationPatch("telegram", {
                                      telegram_bot_token: s().telegram_bot_token || "",
                                      telegram_chat_id: s().telegram_chat_id || "",
                                    });
                                  }}
                                >
                                  <div class="conn-form-row2">
                                    <label class="ws-preset-field">
                                      <span>Bot Token</span>
                                      <input
                                        class="ws-slim-input"
                                        type="password"
                                        placeholder="123456:ABC… (from @BotFather)"
                                        value={s().telegram_bot_token || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            telegram_bot_token: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                    <label class="ws-preset-field">
                                      <span>Allowed Chat ID (optional)</span>
                                      <input
                                        class="ws-slim-input"
                                        type="text"
                                        placeholder="Auto-learns on first message if blank"
                                        value={s().telegram_chat_id || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            telegram_chat_id: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                  </div>
                                  <div class="prov-edit-foot">
                                    <span class="conn-sec-note">
                                      Messages to your bot steer your persistent Home Conductor and reply back here.
                                    </span>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      onClick={() => setEditingIntegId("")}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "telegram"}
                                      onClick={() =>
                                        void testMessagingBridge("telegram", {
                                          telegram_bot_token: s().telegram_bot_token || "",
                                          telegram_chat_id: s().telegram_chat_id || "",
                                        })
                                      }
                                    >
                                      {integBusyId() === "telegram" ? "Testing…" : "Save & Test"}
                                    </button>
                                    <button type="submit" class="primary-btn" style="height:26px;padding:0 11px;font-size:11.5px;">
                                      Save
                                    </button>
                                  </div>
                                </form>
                              </Show>
                            </div>
                          );
                        })()}

                        {/* Discord (2-Way Bot + Outbound Webhook) */}
                        {(() => {
                          const s = () => appSettings();
                          const botOn = () =>
                            Boolean(s().discord_bot_token?.trim() && s().discord_channel_id?.trim());
                          const whOn = () => Boolean(s().discord_webhook_url?.trim());
                          const isOn = () => botOn() || whOn();
                          const isEditing = () => editingIntegId() === "discord";
                          const note = () => integNote().discord;
                          return (
                            <div class={`conn-row-wrap ${isEditing() ? "expanded" : ""}`}>
                              <div class="conn-row">
                                <span class={isOn() ? "t-dot ok" : "t-dot"} />
                                <span class="integ-glyph src-discord">DC</span>
                                <strong class="conn-name">Discord</strong>
                                <span class="conn-pill">{botOn() ? "2-way bot" : "webhook"}</span>
                                <span class="conn-meta">
                                  {botOn()
                                    ? `Channel ${s().discord_channel_id} · 2-way Home Conductor`
                                    : whOn()
                                      ? "Mirrors Home Conductor replies"
                                      : "Not connected"}
                                </span>
                                <div class="conn-actions">
                                  <button
                                    type="button"
                                    class={`conn-act-btn ${isEditing() ? "active" : isOn() ? "" : "accent"}`}
                                    onClick={() => setEditingIntegId(isEditing() ? "" : "discord")}
                                  >
                                    {isEditing() ? "Done" : isOn() ? "Edit" : "Connect"}
                                  </button>
                                  <Show when={isOn()}>
                                    <button
                                      type="button"
                                      class="conn-act-btn quiet"
                                      disabled={integBusyId() === "discord"}
                                      onClick={() => void testMessagingBridge("discord")}
                                    >
                                      {integBusyId() === "discord" ? "…" : "Test"}
                                    </button>
                                    <button
                                      type="button"
                                      class="conn-del-btn"
                                      title="Disconnect Discord"
                                      onClick={() =>
                                        void saveIntegrationPatch(
                                          "discord",
                                          {
                                            discord_webhook_url: "",
                                            discord_bot_token: "",
                                            discord_channel_id: "",
                                          },
                                          "Disconnected",
                                        )
                                      }
                                    >
                                      ×
                                    </button>
                                  </Show>
                                </div>
                              </div>
                              <Show when={note()}>
                                {(n) => (
                                  <div class={`conn-sub-note ${n().ok ? "" : "err"}`}>{n().text}</div>
                                )}
                              </Show>
                              <Show when={isEditing()}>
                                <form
                                  class="prov-edit-drawer"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void saveIntegrationPatch("discord", {
                                      discord_bot_token: s().discord_bot_token || "",
                                      discord_channel_id: s().discord_channel_id || "",
                                      discord_webhook_url: s().discord_webhook_url || "",
                                    });
                                  }}
                                >
                                  <div class="prov-edit-grid">
                                    <label class="ws-preset-field">
                                      <span>2-Way Bot Token</span>
                                      <input
                                        class="ws-slim-input"
                                        type="password"
                                        placeholder="Bot token (Message Content Intent enabled)"
                                        value={s().discord_bot_token || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            discord_bot_token: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                    <label class="ws-preset-field">
                                      <span>Channel ID</span>
                                      <input
                                        class="ws-slim-input"
                                        type="text"
                                        placeholder="e.g. 123456789012345678"
                                        value={s().discord_channel_id || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            discord_channel_id: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                  </div>
                                  <label class="ws-preset-field">
                                    <span>Outbound Webhook URL (optional)</span>
                                    <input
                                      class="ws-slim-input"
                                      type="text"
                                      placeholder="https://discord.com/api/webhooks/…"
                                      value={s().discord_webhook_url || ""}
                                      onInput={(e) =>
                                        setAppSettings((prev) => ({
                                          ...prev,
                                          discord_webhook_url: e.currentTarget.value,
                                        }))
                                      }
                                    />
                                  </label>
                                  <div class="prov-edit-foot">
                                    <span class="conn-sec-note">
                                      With Bot Token + Channel ID, messages in that channel wake the Home Conductor and stream replies back.
                                    </span>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      onClick={() => setEditingIntegId("")}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "discord"}
                                      onClick={() =>
                                        void testMessagingBridge("discord", {
                                          discord_bot_token: s().discord_bot_token || "",
                                          discord_channel_id: s().discord_channel_id || "",
                                          discord_webhook_url: s().discord_webhook_url || "",
                                        })
                                      }
                                    >
                                      {integBusyId() === "discord" ? "Testing…" : "Save & Test"}
                                    </button>
                                    <button type="submit" class="primary-btn" style="height:26px;padding:0 11px;font-size:11.5px;">
                                      Save
                                    </button>
                                  </div>
                                </form>
                              </Show>
                            </div>
                          );
                        })()}

                        {/* Inbound Autonomous Webhook Triggers */}
                        {(() => {
                          const s = () => appSettings();
                          const isEditing = () => editingIntegId() === "webhook-trigger";
                          const note = () => integNote()["webhook-trigger"];
                          const triggerUrl = () => {
                            const origin =
                              typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:4321";
                            const sec = (s().webhook_trigger_secret || "").trim();
                            return sec
                              ? `${origin}/api/webhooks/trigger?secret=${encodeURIComponent(sec)}`
                              : `${origin}/api/webhooks/trigger`;
                          };
                          return (
                            <div class={`conn-row-wrap ${isEditing() ? "expanded" : ""}`}>
                              <div class="conn-row">
                                <span class="t-dot ok" />
                                <span class="integ-glyph src-webhook">WH</span>
                                <strong class="conn-name">Inbound Triggers</strong>
                                <span class="conn-pill">
                                  {s().webhook_trigger_secret?.trim() ? "secured" : "open"}
                                </span>
                                <span class="conn-meta">
                                  POST /api/webhooks/trigger · label: {s().webhook_trigger_label || "duet"}
                                </span>
                                <div class="conn-actions">
                                  <button
                                    type="button"
                                    class="conn-act-btn quiet"
                                    onClick={() => {
                                      void navigator.clipboard?.writeText(triggerUrl());
                                      setIntegStatus("webhook-trigger", true, "Copied trigger URL ✓");
                                    }}
                                  >
                                    Copy URL
                                  </button>
                                  <button
                                    type="button"
                                    class={`conn-act-btn ${isEditing() ? "active" : ""}`}
                                    onClick={() =>
                                      setEditingIntegId(isEditing() ? "" : "webhook-trigger")
                                    }
                                  >
                                    {isEditing() ? "Done" : "Configure"}
                                  </button>
                                </div>
                              </div>
                              <Show when={note()}>
                                {(n) => (
                                  <div class={`conn-sub-note ${n().ok ? "" : "err"}`}>{n().text}</div>
                                )}
                              </Show>
                              <Show when={isEditing()}>
                                <form
                                  class="prov-edit-drawer"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void saveIntegrationPatch("webhook-trigger", {
                                      webhook_trigger_label: s().webhook_trigger_label || "duet",
                                      webhook_trigger_secret: s().webhook_trigger_secret || "",
                                    });
                                  }}
                                >
                                  <div class="prov-edit-grid">
                                    <label class="ws-preset-field">
                                      <span>GitHub / Linear Trigger Label</span>
                                      <input
                                        class="ws-slim-input"
                                        type="text"
                                        placeholder="duet"
                                        value={s().webhook_trigger_label || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            webhook_trigger_label: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                    <label class="ws-preset-field">
                                      <span>Shared Secret (X-Duet-Secret / ?secret=)</span>
                                      <input
                                        class="ws-slim-input"
                                        type="password"
                                        placeholder="Optional shared secret"
                                        value={s().webhook_trigger_secret || ""}
                                        onInput={(e) =>
                                          setAppSettings((prev) => ({
                                            ...prev,
                                            webhook_trigger_secret: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                  </div>
                                  <div class="prov-edit-foot">
                                    <span class="conn-sec-note">
                                      Accepts GitHub issue webhooks, Linear issue webhooks, or generic{" "}
                                      <code>{"{\"prompt\": \"…\"}"}</code> JSON and wakes the Home Conductor with Verify Loop.
                                    </span>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      onClick={() => setEditingIntegId("")}
                                    >
                                      Cancel
                                    </button>
                                    <button type="submit" class="primary-btn" style="height:26px;padding:0 11px;font-size:11.5px;">
                                      Save
                                    </button>
                                  </div>
                                </form>
                              </Show>
                            </div>
                          );
                        })()}
                      </div>
                      </Show>
                    </div>
                  </Show>
                </div>
              </Show>

              {/* Tab 5: Scheduled Runs */}
              <Show when={tab() === "schedules"}>
                <div class="settings-scroll">
                  <form
                    class="settings-sched-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!schPrompt().trim()) return;
                      void api
                        .scheduleCreate({
                          name: schName().trim() || "Recurring Check",
                          workspace: props.workspaces[0] || "main",
                          provider: props.defaultProvider,
                          prompt: schPrompt().trim(),
                          cwd: props.workspaceDirs[props.workspaces[0] || "main"] || ".",
                          interval_mins: schMins(),
                        })
                        .then(() => {
                          setSchName("");
                          setSchPrompt("");
                          void loadSchedules();
                        });
                    }}
                  >
                    <div class="settings-sched-row">
                      <input
                        class="settings-path-input small"
                        type="text"
                        placeholder="Name (e.g. Nightly tests)"
                        value={schName()}
                        onInput={(e) => setSchName(e.currentTarget.value)}
                      />
                      <input
                        class="settings-path-input"
                        type="text"
                        placeholder="Prompt to run automatically…"
                        value={schPrompt()}
                        onInput={(e) => setSchPrompt(e.currentTarget.value)}
                      />
                      <input
                        class="settings-path-input tiny"
                        type="number"
                        min={1}
                        title="Interval in minutes"
                        value={schMins()}
                        onInput={(e) => setSchMins(Math.max(1, Number(e.currentTarget.value) || 60))}
                      />
                      <span class="tp-tag">min</span>
                      <button type="submit" class="primary-btn">
                        Add
                      </button>
                    </div>
                  </form>

                  <div class="settings-prov-grid">
                    <For
                      each={schedules()}
                      keyed={(s) => s.id}
                      fallback={
                        <div class="files-empty">
                          No scheduled runs yet. Add one above to run checks automatically in the background.
                        </div>
                      }
                    >
                      {(sch) => (
                        <div class={`settings-prov-card ${sch().enabled ? "active" : ""}`}>
                          <div class="settings-prov-top">
                            <span class={sch().enabled ? "t-dot ok" : "t-dot"} />
                            <strong>{sch().name}</strong>
                            <span class="tp-tag">every {sch().interval_mins}m</span>
                            <span class="tp-tag">/{sch().workspace}</span>
                            <span class="spacer" />
                            <button
                              type="button"
                              class="mini-btn"
                              title="Trigger this scheduled prompt immediately"
                              onClick={() => {
                                const s = sch();
                                const dir = props.workspaceDirs[s.workspace] || ".";
                                void api
                                  .createRun({
                                    workflow: s.workflow || "quick",
                                    prompt: s.prompt,
                                    provider: s.provider || props.defaultProvider,
                                    model: s.model || "",
                                    workspace: s.workspace || "main",
                                    cwd: dir,
                                  })
                                  .then(() => {
                                    void loadSchedules();
                                  })
                                  .catch(() => {});
                              }}
                            >
                              ▶ Run now
                            </button>
                            <button
                              type="button"
                              class="mini-btn"
                              onClick={() =>
                                void api.scheduleToggle(sch().id).then(() => loadSchedules())
                              }
                            >
                              {sch().enabled ? "Pause" : "Resume"}
                            </button>
                            <button
                              type="button"
                              class="mini-btn"
                              onClick={() =>
                                void api.scheduleDelete(sch().id).then(() => loadSchedules())
                              }
                            >
                              Delete
                            </button>
                          </div>
                          <div class="settings-prov-detail">{sch().prompt}</div>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Show>

              {/* Tab 6: Interactive Keybind Recorder */}
              <Show when={tab() === "keys"}>
                <div class="settings-scroll">
                  <div class="keybind-toolbar">
                    <input
                      type="text"
                      class="settings-input keybind-search"
                      placeholder="Filter keybinds by action or key (e.g. voice, turn, Alt+N)…"
                      value={keyFilter()}
                      onInput={(e) => setKeyFilter(e.currentTarget.value)}
                    />
                    <Show when={keyConflicts().size > 0}>
                      <span class="keybind-conflict-summary">
                        {keyConflicts().size} conflicting
                      </span>
                    </Show>
                  </div>
                  <For each={KEYBIND_GROUPS}>
                    {(group) => {
                      const items = createMemo(() => {
                        const q = keyFilter().trim().toLowerCase();
                        return KEYBIND_DEFS.filter((d) => {
                          if (d.group !== group) return false;
                          if (!q) return true;
                          const ch = (props.keybinds[d.id] ?? d.defaultChord).toLowerCase();
                          return (
                            d.label.toLowerCase().includes(q) ||
                            ch.includes(q) ||
                            formatChord(ch).toLowerCase().includes(q)
                          );
                        });
                      });
                      return (
                        <Show when={items().length > 0}>
                          <div class="keybind-group">
                            <div class="menu-section-label">{group}</div>
                            <div class="keys-grid">
                              <For each={items()}>
                                {(def) => {
                                  const isRec = () => recordingId() === def.id;
                                  const chord = () => props.keybinds[def.id] ?? def.defaultChord;
                                  const isCustom = () => chord() !== def.defaultChord;
                                  const conflictIds = () => keyConflicts().get(def.id) ?? [];
                                  const hasConflict = () => conflictIds().length > 0;
                                  return (
                                    <div
                                      class={`key-row ${isRec() ? "recording" : ""} ${hasConflict() ? "conflict" : ""}`}
                                    >
                                      <div class="key-desc-wrap">
                                        <span class="key-desc">{def.label}</span>
                                        <Show when={hasConflict()}>
                                          <span
                                            class="key-conflict-pill"
                                            title={`Conflicts with: ${conflictIds()
                                              .map((cid) => KEYBIND_DEFS.find((x) => x.id === cid)?.label || cid)
                                              .join(", ")}`}
                                          >
                                            Conflict
                                          </span>
                                        </Show>
                                      </div>
                                      <div class="key-actions">
                                        <Show when={isCustom()}>
                                          <button
                                            type="button"
                                            class="keybind-reset-one"
                                            title={`Reset to default (${formatChord(def.defaultChord)})`}
                                            onClick={() => props.onUpdateKeybind(def.id, def.defaultChord)}
                                          >
                                            ↺
                                          </button>
                                        </Show>
                                        <button
                                          type="button"
                                          class={`keybind-btn ${isRec() ? "recording" : ""} ${isCustom() ? "custom" : ""} ${hasConflict() ? "conflict" : ""}`}
                                          title="Click and press a new key combination"
                                          onClick={() => setRecordingId(isRec() ? null : def.id)}
                                        >
                                          {isRec() ? "Press keys…" : formatChord(chord())}
                                        </button>
                                      </div>
                                    </div>
                                  );
                                }}
                              </For>
                            </div>
                          </div>
                        </Show>
                      );
                    }}
                  </For>
                </div>
              </Show>
              <Show when={tab() === "prompts"}>
                <div class="settings-section-stack">
                  <div class="settings-card-group">
                    <div class="settings-group-title">Custom /slash Prompt Templates</div>
                    <div class="settings-group-desc">
                      Type <code>/name</code> in any chat composer to expand and run your saved checklists &amp; prompts.
                    </div>
                    <form
                      class="prompt-lib-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const saved = savePromptSnippet(snipName(), snipBody());
                        if (saved) {
                          setSnippets(loadPromptSnippets());
                          setSnipName("");
                          setSnipBody("");
                          setSaveMsg({ ok: true, text: `Saved /${saved.name}` });
                        }
                      }}
                    >
                      <input
                        class="settings-path-input"
                        type="text"
                        placeholder="Command name (e.g. review, perf, ship)"
                        value={snipName()}
                        onInput={(e) => setSnipName(e.currentTarget.value)}
                      />
                      <textarea
                        class="settings-path-input prompt-lib-ta"
                        rows={3}
                        placeholder="Prompt template body…"
                        value={snipBody()}
                        onInput={(e) => setSnipBody(e.currentTarget.value)}
                      />
                      <div style="display:flex;justify-content:flex-end;">
                        <button
                          type="submit"
                          class="primary-btn"
                          disabled={!snipName().trim() || !snipBody().trim()}
                        >
                          Save /prompt
                        </button>
                      </div>
                    </form>
                    <Show
                      when={snippets().length > 0}
                      fallback={
                        <div class="settings-empty-hint">
                          No custom /slash templates yet. Add one above to reuse it across every thread.
                        </div>
                      }
                    >
                      <div class="prompt-lib-list">
                        <For each={snippets()} keyed={(s) => s.name}>
                          {(sn) => (
                            <div class="prompt-lib-row">
                              <div class="prompt-lib-copy">
                                <span class="prompt-lib-cmd">/{sn().name}</span>
                                <span class="prompt-lib-body">{sn().body}</span>
                              </div>
                              <div class="prompt-lib-acts">
                                <button
                                  type="button"
                                  class="mini-btn"
                                  onClick={() => {
                                    setSnipName(sn().name);
                                    setSnipBody(sn().body);
                                  }}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  class="mini-btn"
                                  onClick={() => {
                                    deletePromptSnippet(sn().name);
                                    setSnippets(loadPromptSnippets());
                                  }}
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>

                  <div class="settings-card-group">
                    <div class="settings-group-title">Knowledge &amp; Rules Studio</div>
                    <div class="settings-group-desc">
                      Edit persistent Project Memory and repo rule files (<code>AGENTS.md</code>, <code>CLAUDE.md</code>, <code>.duet/instructions.md</code>) injected into every run.
                    </div>
                    <div class="knowledge-toolbar">
                      <select
                        class="ws-slim-select"
                        aria-label="Workspace for Knowledge Studio"
                        value={knowledgeWs()}
                        onChange={(e) => void loadKnowledgeForWs(e.currentTarget.value)}
                      >
                        <For each={props.workspaces} keyed={(w) => w}>
                          {(w) => <option value={w()}>{w() === "home" ? "⌂ Home" : `/${w()}`}</option>}
                        </For>
                      </select>
                      <div class="knowledge-tabs">
                        <button
                          type="button"
                          class={`knowledge-tab ${knowledgeTab() === "memory" ? "active" : ""}`}
                          onClick={() => {
                            setKnowledgeTab("memory");
                            syncKnowledgeDraft(knowledgeData(), "memory");
                            setKnowledgeMsg("");
                          }}
                        >
                          Project Memory
                        </button>
                        <For each={knowledgeData()?.docs ?? []} keyed={(d) => d.id}>
                          {(doc) => (
                            <button
                              type="button"
                              class={`knowledge-tab ${knowledgeTab() === doc().id ? "active" : ""}`}
                              onClick={() => {
                                setKnowledgeTab(doc().id);
                                syncKnowledgeDraft(knowledgeData(), doc().id);
                                setKnowledgeMsg("");
                              }}
                            >
                              {doc().label}
                              <Show when={doc().exists}>
                                <span class="knowledge-exists-dot" />
                              </Show>
                            </button>
                          )}
                        </For>
                        <button
                          type="button"
                          class={`knowledge-tab ${knowledgeTab() === "skills" ? "active" : ""}`}
                          onClick={() => {
                            setKnowledgeTab("skills");
                            setKnowledgeMsg("");
                          }}
                        >
                          /skills ({knowledgeData()?.skills.length ?? 0})
                        </button>
                      </div>
                    </div>
                    <Show
                      when={knowledgeTab() !== "skills"}
                      fallback={
                        <div class="knowledge-skills-list">
                          <Show
                            when={(knowledgeData()?.skills.length ?? 0) > 0}
                            fallback={
                              <div class="settings-empty-hint">
                                No skills discovered in <code>.agents/skills</code> or <code>~/.agents/skills</code>.
                              </div>
                            }
                          >
                            <For each={knowledgeData()?.skills ?? []} keyed={(sk) => `${sk.source}:${sk.name}`}>
                              {(sk) => (
                                <div class="knowledge-skill-row">
                                  <span class="prompt-lib-cmd">/{sk().name}</span>
                                  <span class="conn-pill">{sk().source || "skill"}</span>
                                  <span class="knowledge-skill-desc">{sk().description || sk().path}</span>
                                </div>
                              )}
                            </For>
                          </Show>
                        </div>
                      }
                    >
                      <textarea
                        class="settings-path-input knowledge-editor"
                        rows={7}
                        disabled={knowledgeLoading()}
                        placeholder={
                          knowledgeTab() === "memory"
                            ? "Workspace notes, build commands, conventions, gotchas remembered across every thread…"
                            : "Repo instructions for agents working in this directory…"
                        }
                        value={knowledgeDraft()}
                        onInput={(e) => setKnowledgeDraft(e.currentTarget.value)}
                      />
                      <div class="knowledge-foot">
                        <span class="conn-sec-note">
                          {knowledgeMsg() || (knowledgeData()?.dir ? `Dir: ${knowledgeData()!.dir}` : "")}
                        </span>
                        <button
                          type="button"
                          class="primary-btn"
                          disabled={knowledgeSaving() || knowledgeLoading()}
                          onClick={() => void saveActiveKnowledgeDoc()}
                        >
                          {knowledgeSaving() ? "Saving…" : "Save"}
                        </button>
                      </div>
                    </Show>
                  </div>

                  <div class="settings-card-group">
                    <div class="settings-group-title">Model Usage, Pass Rates &amp; Spend</div>
                    <Show
                      when={analytics() || usage()}
                      fallback={<div class="settings-empty-hint">Loading usage telemetry…</div>}
                    >
                      {(() => {
                        const a = () => analytics();
                        const u = () => usage();
                        const totalRuns = () => a()?.total_runs ?? u()?.total_runs ?? 0;
                        const totalTok = () =>
                          ((a()?.total_input_tokens ?? u()?.input_tokens ?? 0) +
                            (a()?.total_output_tokens ?? u()?.output_tokens ?? 0)) /
                          1000;
                        const totalCost = () =>
                          ((a()?.total_cost_micros ?? u()?.cost_micros ?? 0) / 1_000_000).toFixed(2);
                        const overallPassPct = () => {
                          const provs = a()?.by_provider ?? [];
                          let done = 0;
                          let settled = 0;
                          for (const p of provs) {
                            done += p.completed_runs;
                            settled += p.completed_runs + p.failed_runs;
                          }
                          return settled > 0 ? Math.round((done / settled) * 100) : 100;
                        };
                        return (
                          <>
                            <div class="analytics-kpi-row">
                              <div class="analytics-kpi">
                                <span class="analytics-kpi-label">Total Runs</span>
                                <strong class="analytics-kpi-val">{totalRuns()}</strong>
                              </div>
                              <div class="analytics-kpi">
                                <span class="analytics-kpi-label">Pass Rate</span>
                                <strong class="analytics-kpi-val">{overallPassPct()}%</strong>
                              </div>
                              <div class="analytics-kpi">
                                <span class="analytics-kpi-label">Total Tokens</span>
                                <strong class="analytics-kpi-val">{totalTok().toFixed(1)}k</strong>
                              </div>
                              <div class="analytics-kpi">
                                <span class="analytics-kpi-label">Est. Cost</span>
                                <strong class="analytics-kpi-val">${totalCost()}</strong>
                              </div>
                            </div>
                            <Show when={(a()?.by_provider?.length ?? 0) > 0}>
                              <div class="analytics-list">
                                <For each={a()!.by_provider} keyed={(p) => p.provider}>
                                  {(p) => {
                                    const settled = () => p().completed_runs + p().failed_runs;
                                    const passPct = () =>
                                      settled() > 0 ? Math.round((p().completed_runs / settled()) * 100) : 100;
                                    const avgSec = () =>
                                      p().avg_duration_ms > 0
                                        ? `${(p().avg_duration_ms / 1000).toFixed(1)}s avg`
                                        : "—";
                                    return (
                                      <div class="analytics-row-block">
                                        <div class="analytics-row">
                                          <ProviderIcon provider={p().provider} size={13} />
                                          <span class="analytics-name">{p().provider}</span>
                                          <span class="analytics-meta">
                                            {p().total_runs} runs · {passPct()}% pass · {avgSec()} ·{" "}
                                            {((p().input_tokens + p().output_tokens) / 1000).toFixed(1)}k tok
                                          </span>
                                          <span class="analytics-cost">
                                            ${((p().cost_micros || 0) / 1_000_000).toFixed(2)}
                                          </span>
                                        </div>
                                        <div class="analytics-bar-track">
                                          <div
                                            class="analytics-bar-fill"
                                            style={`width:${Math.max(4, passPct())}%`}
                                          />
                                        </div>
                                      </div>
                                    );
                                  }}
                                </For>
                              </div>
                            </Show>
                            <Show when={(a()?.by_workspace?.length ?? 0) > 0}>
                              <div class="analytics-subhead">By Workspace</div>
                              <div class="analytics-list">
                                <For each={a()!.by_workspace.slice(0, 8)} keyed={(w) => w.key}>
                                  {(w) => (
                                    <div class="analytics-row">
                                      <span class="analytics-name">
                                        {w().key === "home" ? "⌂ Home" : `/${w().key}`}
                                      </span>
                                      <span class="analytics-meta">
                                        {w().runs} runs · {((w().input_tokens + w().output_tokens) / 1000).toFixed(1)}k tok
                                      </span>
                                      <span class="analytics-cost">
                                        ${((w().cost_micros || 0) / 1_000_000).toFixed(2)}
                                      </span>
                                    </div>
                                  )}
                                </For>
                              </div>
                            </Show>
                          </>
                        );
                      })()}
                    </Show>
                  </div>

                  <div class="settings-card-group">
                    <div class="settings-group-title">Compare Arena Win Rates</div>
                    <div class="settings-group-desc">
                      Automatically tracked whenever you pick <strong>Keep Winner</strong> in a side-by-side comparison.
                    </div>
                    {(() => {
                      const rows = createMemo(() =>
                        Object.entries(arenaStats())
                          .map(([label, st]) => ({
                            label,
                            wins: st.wins,
                            matches: st.matches,
                            pct: st.matches > 0 ? Math.round((st.wins / st.matches) * 100) : 0,
                          }))
                          .sort((a, b) => b.wins - a.wins || b.pct - a.pct),
                      );
                      return (
                        <Show
                          when={rows().length > 0}
                          fallback={
                            <div class="settings-empty-hint">
                              Run a 2- or 3-model comparison (Alt+X → Compare) and click Keep Winner to build your personal model leaderboard.
                            </div>
                          }
                        >
                          <div class="analytics-list">
                            <For each={rows()} keyed={(r) => r.label}>
                              {(r) => (
                                <div class="analytics-row">
                                  <span class="analytics-name">{r().label}</span>
                                  <span class="analytics-meta">
                                    {r().wins}W / {r().matches} matches
                                  </span>
                                  <span class="analytics-cost">{r().pct}%</span>
                                </div>
                              )}
                            </For>
                          </div>
                        </Show>
                      );
                    })()}
                  </div>
                </div>
              </Show>

              <Show when={tab() === "workflows"}>
                <Loading fallback={null}>
                  <WorkflowEditor
                    providers={props.providers}
                    defaultProvider={props.defaultProvider}
                    onWorkflowsChanged={() => props.onWorkflowsChanged?.()}
                    onRunWorkflow={(wfName) => {
                      props.onClose();
                      props.onRunWorkflow?.(wfName);
                    }}
                  />
                </Loading>
              </Show>

            </section>
          </div>
        </div>
      </div>
    </Show>
  );
}
