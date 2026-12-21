import { For, Loading, Show, createEffect, createMemo, createSignal, lazy, onCleanup } from "solid-js";
import { api } from "./api";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { attachModalFocusTrap } from "./modalFocus";
import { PermissionsPanel } from "./PermissionsPanel";
import { RedactedText } from "./RedactedText";
import { SettingsConnectionsTab } from "./SettingsConnectionsTab";
import { SettingsKeybindsTab } from "./SettingsKeybindsTab";
import { SettingsSchedulesTab } from "./SettingsSchedulesTab";
const WorkflowEditor = lazy(() => import("./WorkflowEditor"), { export: "WorkflowEditor" });
import { playDoneChime } from "./sound";
import {
  type PromptSnippet,
  deletePromptSnippet,
  loadPromptSnippets,
  savePromptSnippet,
} from "./snippets";
import {
  SUPPORTED_LOCALES,
  type ScreenReaderMode,
  type TimeFormatPref,
  formatTimePref,
  locale as currentLocale,
  screenReaderMode as currentScreenReaderMode,
  setLocale,
  setScreenReaderMode,
  setTimeFormat,
  timeFormat as currentTimeFormat,
} from "./i18n";
import {
  IconBranch,
  IconFileCode,
  IconFlask,
  IconFolder,
  IconGlobe,
  IconInfo,
  IconKeyboard,
  IconLock,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSliders,
  IconSparkles,
  ProviderIcon,
} from "./icons";
import {
  ACCENTS,
  ALL_WIDTH_PRESETS,
  type AppearanceMode,
  type AppearancePrefs,
  THEMES,
} from "./themes";
import type { KeybindActionId, KeybindMap } from "./keybinds";
import type {
  AnalyticsResponse,
  AppSettings,
  ColumnWidthPreset,
  ExternalEditorItem,
  KnowledgeListResponse,
  ProviderStatus,
  RepoDuetConfig,
  SecretListResponse,
  SecretTestResponse,
  UsageSummaryResponse,
  VcsToolsStatus,
  WorkflowQuestionRecord,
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
  | "secrets"
  | "archive"
  | "diagnostics"
  | "keys";

const VALID_SETTINGS_TABS = new Set<SettingsTabId>([
  "general",
  "appearance",
  "projects",
  "workflows",
  "prompts",
  "vcs",
  "connections",
  "schedules",
  "secrets",
  "archive",
  "diagnostics",
  "keys",
]);

function normalizeSettingsTab(raw: string | undefined): SettingsTabId | null {
  if (!raw) return null;
  if (VALID_SETTINGS_TABS.has(raw as SettingsTabId)) return raw as SettingsTabId;
  return null;
}

interface SettingsSearchEntry {
  id: string;
  tab: SettingsTabId;
  label: string;
  sub: string;
  keywords: string;
}

const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  { id: "gen-provider", tab: "general", label: "Default Provider & Effort", sub: "General", keywords: "provider model default reasoning effort mode plan auto" },
  { id: "gen-chat", tab: "general", label: "Chat & Composer", sub: "General", keywords: "send shortcut enter mod follow-up queue steer tool calls zen latex math suggest next prompt last message" },
  { id: "gen-confirm", tab: "general", label: "Confirmations & Guardrails", sub: "General", keywords: "confirm delete settle terminal unpin quit guard hold double press" },
  { id: "gen-autosettle", tab: "general", label: "Auto-Settle Policies", sub: "General", keywords: "auto settle inactivity days pr merge strip ai agent credits co-authored" },
  { id: "gen-notify", tab: "general", label: "Notifications & Chimes", sub: "General", keywords: "notifications sound chime desktop in-app alerts off both" },
  { id: "gen-i18n", tab: "general", label: "Localization & Accessibility", sub: "General", keywords: "language locale i18n 12h 24h time format screen reader aria" },
  { id: "gen-perms", tab: "general", label: "Permissions & Safety", sub: "General", keywords: "permissions sandbox dangerous command guard policy allowlist" },
  { id: "gen-prompt", tab: "general", label: "Global System Instructions", sub: "General", keywords: "system prompt instructions post-edit hook compact context" },
  { id: "gen-welcome", tab: "general", label: "Welcome Wizard & Usage Dashboard", sub: "General", keywords: "onboarding replay welcome wizard usage quotas rate limits spend" },
  { id: "app-studio", tab: "appearance", label: "Visual Theme Studio & Typography", sub: "Layout & Theme", keywords: "theme studio custom css fonts typography contrast glass opacity" },
  { id: "app-mode", tab: "appearance", label: "Appearance Mode", sub: "Layout & Theme", keywords: "system dark light appearance" },
  { id: "app-layout", tab: "appearance", label: "Column Widths & Color Themes", sub: "Layout & Theme", keywords: "column width presets reading width accent motion scale auto-park" },
  { id: "proj-ws", tab: "projects", label: "Workspaces & Project Roots", sub: "Workspaces", keywords: "workspace project folder path dev cmd preview url import" },
  { id: "wf-editor", tab: "workflows", label: "Workflow Editor & Pipelines", sub: "Workflows", keywords: "workflow dcf pipeline steps approval gate" },
  { id: "wf-needs", tab: "workflows", label: "Needs You Decision Queue", sub: "Workflows", keywords: "needs you workflow questions pending decision answer choice" },
  { id: "pr-prompts", tab: "prompts", label: "Prompts, Knowledge & Analytics", sub: "Prompts & Stats", keywords: "slash prompts snippets memory agents.md claude.md skills arena stats" },
  { id: "vcs-jj", tab: "vcs", label: "VCS (Jujutsu jj & Git)", sub: "VCS", keywords: "vcs jj jujutsu git worktree gh github base revision cleanup" },
  { id: "conn-inst", tab: "connections", label: "Multi-Instance Providers", sub: "Connections", keywords: "multi-instance provider codex_home shadow_home isolated account profile" },
  { id: "conn-mcp", tab: "connections", label: "MCP Servers & Found in Your Agents", sub: "Connections", keywords: "mcp server adopt discovered agents claude codex cursor opencode stdio http" },
  { id: "conn-bridges", tab: "connections", label: "Issues, Remote SSH & Bridges", sub: "Connections", keywords: "github linear gitlab jira telegram discord webhook ssh tailscale" },
  { id: "sch-runs", tab: "schedules", label: "Scheduled Runs & Webhook Triggers", sub: "Schedules", keywords: "schedule cron interval weekdays once webhook hmac filter coalesce gate script templates deliveries" },
  { id: "sec-vault", tab: "secrets", label: "Secrets Vault & 1Password (op://)", sub: "Secrets", keywords: "secrets vault 0600 1password op:// api key token test resolve" },
  { id: "arc-vault", tab: "archive", label: "Archive Vault", sub: "Archive Vault", keywords: "archive vault cold threads unarchive restore delete history" },
  { id: "diag-mon", tab: "diagnostics", label: "Diagnostics, Resource Monitor & Maintenance", sub: "Diagnostics", keywords: "diagnostics proc cpu ram disk sqlite vacuum worktrees logs browser cache power policy cli path licenses labs" },
  { id: "keys-bind", tab: "keys", label: "Keybinds, Chords & JSON Export/Import", sub: "Keybinds", keywords: "keybinds shortcuts hotkeys export import json alternate chord unassign when clause" },
];

interface ArchivedRunItem {
  id: string;
  workspace: string;
  title: string;
  prompt: string;
  status: string;
  created_at: number;
  updated_at: number;
  vault_archived_at: number;
  worktree_branch?: string;
}

function parseQuestionChoices(raw: string): Array<{ value: string; label: string }> {
  try {
    const parsed = JSON.parse(raw || "[]");
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .map((item) => {
          if (typeof item === "string") return { value: item, label: item };
          if (item && typeof item === "object") {
            const obj = item as Record<string, unknown>;
            const val = String(obj.value ?? obj.id ?? obj.label ?? "");
            const lbl = String(obj.label ?? obj.title ?? val);
            if (val) return { value: val, label: lbl };
          }
          return null;
        })
        .filter((x): x is { value: string; label: string } => Boolean(x));
    }
  } catch {}
  return [
    { value: "approve", label: "Approve" },
    { value: "reject", label: "Reject" },
  ];
}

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
  initialTab?: SettingsTabId | string;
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
  onOpenThemeEditor?: () => void;
  onOpenUsageDashboard?: () => void;
  onOpenWelcome?: () => void;
  onToast?: (msg: string) => void;
  onRefreshRuns?: () => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const [tab, setTab] = createSignal<SettingsTabId>("general");
  const [saveMsg, setSaveMsg] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [headerActionsSlot, setHeaderActionsSlot] = createSignal<HTMLDivElement | undefined>();

  // Instant full-text settings search & 3-axis scope header bar
  const [settingsQuery, setSettingsQuery] = createSignal("");
  const [settingsScope, setSettingsScope] = createSignal<string>("global");
  const [scopeRepoConfig, setScopeRepoConfig] = createSignal<RepoDuetConfig | null>(null);
  const [detectedEditors, setDetectedEditors] = createSignal<ExternalEditorItem[]>([]);

  const matchingSearchEntries = createMemo(() => {
    const q = settingsQuery().trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return SETTINGS_SEARCH_INDEX.filter((entry) => {
      const hay = `${entry.label} ${entry.sub} ${entry.keywords}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    }).slice(0, 12);
  });

  const matchingTabSet = createMemo(() => {
    const q = settingsQuery().trim().toLowerCase();
    if (!q) return null;
    const set = new Set<SettingsTabId>();
    for (const entry of matchingSearchEntries()) {
      set.add(entry.tab);
    }
    return set;
  });

  const isTabVisibleInNav = (id: SettingsTabId) => {
    const set = matchingTabSet();
    if (!set) return true;
    return set.has(id);
  };

  // Workspaces form & per-row preset disclosure
  const [newWsName, setNewWsName] = createSignal("");
  const [newWsDir, setNewWsDir] = createSignal("");
  const [wsAddOpen, setWsAddOpen] = createSignal(false);
  const [expandedWsPreset, setExpandedWsPreset] = createSignal<string | null>(null);

  const notifyUser = (text: string, ok = true) => {
    setSaveMsg({ ok, text });
    props.onToast?.(text);
  };

  // Secrets Vault (0600 + 1Password op://)
  const [secretsData, setSecretsData] = createSignal<SecretListResponse | null>(null);
  const [secretsLoading, setSecretsLoading] = createSignal(false);
  const [secretKey, setSecretKey] = createSignal("");
  const [secretVal, setSecretVal] = createSignal("");
  const [secretSource, setSecretSource] = createSignal<"stored" | "one_password">("stored");
  const [secretBusy, setSecretBusy] = createSignal(false);
  const [secretTestingKey, setSecretTestingKey] = createSignal("");
  const [secretTestResults, setSecretTestResults] = createSignal<Record<string, SecretTestResponse>>({});
  const [confirmDeleteSecretKey, setConfirmDeleteSecretKey] = createSignal("");

  // Archive Vault
  const [archivedRuns, setArchivedRuns] = createSignal<ArchivedRunItem[]>([]);
  const [archiveQuery, setArchiveQuery] = createSignal("");
  const [archiveLoading, setArchiveLoading] = createSignal(false);
  const [archiveConfirmDeleteId, setArchiveConfirmDeleteId] = createSignal("");
  const [archiveBusyId, setArchiveBusyId] = createSignal("");

  // Workflow "Needs you" Decision Queue
  const [wfQuestions, setWfQuestions] = createSignal<WorkflowQuestionRecord[]>([]);
  const [wfQuestionsLoading, setWfQuestionsLoading] = createSignal(false);
  const [wfSelectedChoice, setWfSelectedChoice] = createSignal<Record<string, string>>({});
  const [wfReasonDraft, setWfReasonDraft] = createSignal<Record<string, string>>({});
  const [wfAnsweringId, setWfAnsweringId] = createSignal("");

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

  let knowledgeLoadSeq = 0;
  const loadKnowledgeForWs = async (ws: string) => {
    const seq = ++knowledgeLoadSeq;
    setKnowledgeWs(ws);
    setKnowledgeLoading(true);
    setKnowledgeMsg("");
    try {
      const dir = props.workspaceDirs[ws] || ".";
      const res = await api.knowledgeGet(dir, ws);
      if (seq !== knowledgeLoadSeq) return;
      setKnowledgeData(res);
      syncKnowledgeDraft(res, knowledgeTab());
    } catch {
      if (seq !== knowledgeLoadSeq) return;
      setKnowledgeData(null);
    } finally {
      if (seq === knowledgeLoadSeq) setKnowledgeLoading(false);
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

  // Lightweight sidebar badge counts (tabs own full lists & lazy-load on visit)
  const [schedulesCount, setSchedulesCount] = createSignal(0);
  const [connectionsCount, setConnectionsCount] = createSignal(0);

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
    auto_compact_enabled: true,
    auto_compact_pct: 80,
    auto_compact_idle: false,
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
  const [globalPromptDraft, setGlobalPromptDraft] = createSignal("");
  const [savingPrompt, setSavingPrompt] = createSignal(false);
  const [promptSavedMsg, setPromptSavedMsg] = createSignal("");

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

  // VCS tools status (shared between VCS tab and Connections tab)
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

  // Secrets Vault loaders & actions
  const loadSecrets = async () => {
    setSecretsLoading(true);
    try {
      setSecretsData(await api.secretsList());
    } catch {
      setSecretsData(null);
    } finally {
      setSecretsLoading(false);
    }
  };

  const saveSecretEntry = async () => {
    const key = secretKey().trim();
    const val = secretVal().trim();
    if (!key || !val) return;
    setSecretBusy(true);
    try {
      const src = val.startsWith("op://") ? "one_password" : secretSource();
      await api.secretsUpsert(key, val, src);
      setSecretKey("");
      setSecretVal("");
      notifyUser(`Saved secret ${key}.`);
      await loadSecrets();
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : "Failed saving secret", false);
    } finally {
      setSecretBusy(false);
    }
  };

  const testSecretEntry = async (key: string, value = "") => {
    setSecretTestingKey(key);
    try {
      const res = await api.secretsTest(key, value);
      setSecretTestResults((prev) => ({ ...prev, [key]: res }));
      notifyUser(
        res.resolved ? `Resolved ${key}: ${res.detail || "OK"}` : `${key}: ${res.detail || "Unresolved"}`,
        Boolean(res.ok && res.resolved),
      );
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : "Secret resolution test failed", false);
    } finally {
      setSecretTestingKey("");
    }
  };

  const deleteSecretEntry = async (key: string) => {
    setConfirmDeleteSecretKey("");
    setSecretBusy(true);
    try {
      await api.secretsDelete(key);
      setSecretTestResults((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      notifyUser(`Deleted secret ${key}.`);
      await loadSecrets();
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : "Failed deleting secret", false);
    } finally {
      setSecretBusy(false);
    }
  };

  // Archive Vault loaders & actions
  let archiveLoadSeq = 0;
  let archiveSearchTimer: number | null = null;
  const clearArchiveSearchTimer = () => {
    if (archiveSearchTimer !== null) {
      window.clearTimeout(archiveSearchTimer);
      archiveSearchTimer = null;
    }
  };
  onCleanup(clearArchiveSearchTimer);

  const loadArchivedRuns = async (q = archiveQuery()) => {
    const seq = ++archiveLoadSeq;
    setArchiveLoading(true);
    try {
      const res = await api.vaultArchivedList(q.trim());
      if (seq !== archiveLoadSeq) return;
      setArchivedRuns((res.runs ?? []) as ArchivedRunItem[]);
    } catch {
      if (seq !== archiveLoadSeq) return;
      setArchivedRuns([]);
    } finally {
      if (seq === archiveLoadSeq) setArchiveLoading(false);
    }
  };

  const handleUnarchiveRun = async (id: string) => {
    setArchiveBusyId(id);
    try {
      await api.vaultUnarchiveRun(id);
      setArchivedRuns((prev) => prev.filter((r) => r.id !== id));
      props.onRefreshRuns?.();
      notifyUser("Restored thread from Archive Vault.");
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : "Failed to unarchive thread", false);
    } finally {
      setArchiveBusyId("");
    }
  };

  const handlePermanentDeleteRun = async (id: string) => {
    setArchiveBusyId(id);
    setArchiveConfirmDeleteId("");
    try {
      await api.deleteRun(id);
      setArchivedRuns((prev) => prev.filter((r) => r.id !== id));
      props.onRefreshRuns?.();
      notifyUser("Permanently deleted archived thread.");
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : "Failed to delete thread", false);
    } finally {
      setArchiveBusyId("");
    }
  };

  // Workflow "Needs you" Decision Queue loaders & actions
  const loadWorkflowQuestions = async () => {
    setWfQuestionsLoading(true);
    try {
      const res = await api.workflowQuestionsList();
      setWfQuestions(res.questions ?? []);
    } catch {
      setWfQuestions([]);
    } finally {
      setWfQuestionsLoading(false);
    }
  };

  const pendingWorkflowQuestions = createMemo(() =>
    wfQuestions().filter((q) => q.status === "pending" || !q.answer_choice),
  );

  const submitWorkflowQuestionAnswer = async (q: WorkflowQuestionRecord) => {
    const choices = parseQuestionChoices(q.choices_json);
    const chosen = wfSelectedChoice()[q.id] || choices[0]?.value || "";
    if (!chosen) return;
    const reason = (wfReasonDraft()[q.id] || "").trim();
    setWfAnsweringId(q.id);
    try {
      await api.workflowQuestionAnswer(q.id, chosen, reason);
      notifyUser(`Answered "${q.title}" with "${chosen}".`);
      await loadWorkflowQuestions();
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : "Failed submitting decision", false);
    } finally {
      setWfAnsweringId("");
    }
  };

  // Scope repo config & external editors loader
  let scopeMetaSeq = 0;
  const loadScopeMetadata = async (scope: string) => {
    const seq = ++scopeMetaSeq;
    if (scope === "global") {
      setScopeRepoConfig(null);
      return;
    }
    const dir = props.workspaceDirs[scope] || ".";
    try {
      const cfg = await api.projectConfig(dir);
      if (seq !== scopeMetaSeq) return;
      setScopeRepoConfig(cfg);
    } catch {
      if (seq !== scopeMetaSeq) return;
      setScopeRepoConfig(null);
    }
  };

  const loadDetectedEditors = async () => {
    try {
      const res = await api.editorsList();
      setDetectedEditors(res.editors ?? []);
    } catch {}
  };

  // Notification 4-state derived helper
  const effectiveNotificationMode = createMemo<"off" | "notifications" | "sound" | "both">(() => {
    if (props.appearance.notificationMode) return props.appearance.notificationMode;
    const notif = props.notifyEnabled;
    const sound = appSettings().sound_enabled !== false;
    if (notif && sound) return "both";
    if (notif) return "notifications";
    if (sound) return "sound";
    return "off";
  });

  const applyNotificationMode = (mode: "off" | "notifications" | "sound" | "both") => {
    const notif = mode === "notifications" || mode === "both";
    const sound = mode === "sound" || mode === "both";
    props.onUpdateAppearance({ notificationMode: mode });
    if (notif !== props.notifyEnabled) {
      props.onToggleNotify(notif);
    }
    if (sound && appSettings().sound_enabled === false) {
      playDoneChime();
    }
    void persistAppSettings({ notify_enabled: notif, sound_enabled: sound });
  };

  const loadVcsTools = async () => {
    try {
      const res = await api.connectionsList();
      setTools(res.tools);
      setConnectionsCount(res.connections.length);
    } catch {}
  };

  const loadAppSettings = async () => {
    try {
      const s = await api.settingsGet();
      lastPersistedSettings = s;
      setAppSettings(s);
      setGlobalPromptDraft(s.system_prompt || "");
    } catch {}
  };

  let lastPersistedSettings: AppSettings = appSettings();
  let pendingSettingsPatch: Partial<AppSettings> | null = null;
  let activeSettingsSavePromise: Promise<boolean> | null = null;
  let settingsSaveVersion = 0;

  let settingsDialogRef: HTMLDivElement | undefined;
  const [confirmRemoveWs, setConfirmRemoveWs] = createSignal("");
  let confirmRemoveWsTimer: number | undefined;
  let searchHighlightTimer: number | undefined;

  onCleanup(() => {
    if (confirmRemoveWsTimer !== undefined) window.clearTimeout(confirmRemoveWsTimer);
    if (searchHighlightTimer !== undefined) window.clearTimeout(searchHighlightTimer);
  });

  const scrollToMatchedSettingSection = (label: string, sub: string) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const root = settingsDialogRef;
        if (!root) return;
        const container = root.querySelector<HTMLElement>(".settings-scroll");
        if (!container) return;
        const cards = Array.from(container.querySelectorAll<HTMLElement>(".settings-section-card"));
        if (cards.length === 0) return;
        const tokens = `${label} ${sub}`
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((t) => t.length >= 3);
        let bestCard: HTMLElement | null = null;
        let bestScore = 0;
        const lowLabel = label.toLowerCase();
        for (const card of cards) {
          const text = (card.textContent || "").toLowerCase();
          let score = text.includes(lowLabel) ? 20 : 0;
          for (const tok of tokens) {
            if (text.includes(tok)) score += 1;
          }
          if (score > bestScore) {
            bestScore = score;
            bestCard = card;
          }
        }
        const target = bestCard ?? cards[0];
        if (!target) return;
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        container.querySelectorAll(".settings-search-flash").forEach((el) => el.classList.remove("settings-search-flash"));
        target.classList.add("settings-search-flash");
        if (searchHighlightTimer !== undefined) window.clearTimeout(searchHighlightTimer);
        searchHighlightTimer = window.setTimeout(() => {
          searchHighlightTimer = undefined;
          target.classList.remove("settings-search-flash");
        }, 1800);
      });
    });
  };

  const persistAppSettings = async (patch: Partial<AppSettings>): Promise<boolean> => {
    const next = { ...appSettings(), ...patch };
    setAppSettings(next);
    pendingSettingsPatch = { ...(pendingSettingsPatch ?? {}), ...patch };
    settingsSaveVersion += 1;
    if (activeSettingsSavePromise) {
      return activeSettingsSavePromise;
    }
    const run = (async (): Promise<boolean> => {
      let allOk = true;
      try {
        while (pendingSettingsPatch) {
          const versionAtStart = settingsSaveVersion;
          const batchPatch = pendingSettingsPatch;
          pendingSettingsPatch = null;
          const snapshot = { ...lastPersistedSettings, ...batchPatch };
          try {
            const saved = await api.settingsSave(snapshot);
            lastPersistedSettings = saved;
            if (settingsSaveVersion === versionAtStart) {
              setAppSettings(saved);
              props.onSettingsChanged?.(saved);
            }
          } catch (err) {
            allOk = false;
            // Restore lastPersistedSettings without discarding newer queued patches (BUG-4)
            const queued = pendingSettingsPatch as Partial<AppSettings> | null;
            setAppSettings(
              queued
                ? { ...lastPersistedSettings, ...queued }
                : lastPersistedSettings,
            );
            setSaveMsg({
              ok: false,
              text: err instanceof Error ? err.message : "Failed saving settings",
            });
          }
        }
        if (allOk) {
          setSaveMsg({ ok: true, text: "Settings saved." });
        }
        return allOk;
      } finally {
        activeSettingsSavePromise = null;
      }
    })();
    activeSettingsSavePromise = run;
    return run;
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (isOpen) {
        const mappedTab = normalizeSettingsTab(props.initialTab);
        if (mappedTab) setTab(mappedTab);
        setSaveMsg(null);
        setConfirmDeleteSecretKey("");
        setConfirmRemoveWs("");
        // Lightweight settings fetch only; heavy tabs lazy-load on visit
        void loadAppSettings();
        if (detectedEditors().length === 0) void loadDetectedEditors();
        return attachModalFocusTrap(settingsDialogRef);
      } else {
        clearArchiveSearchTimer();
        setConfirmDeleteSecretKey("");
        setConfirmRemoveWs("");
      }
    },
  );

  createEffect(
    () => ({ open: props.open, scope: settingsScope() }),
    ({ open, scope }) => {
      if (!open) return;
      void loadScopeMetadata(scope);
    },
  );

  createEffect(
    () => ({ open: props.open, t: tab() }),
    ({ open, t }) => {
      if (!open) return;
      if (t === "prompts") {
        loadAnalyticsAndPrompts();
      } else if (t === "vcs") {
        void loadVcsTools();
      } else if (t === "secrets") {
        void loadSecrets();
      } else if (t === "archive") {
        void loadArchivedRuns();
      } else if (t === "workflows") {
        void loadWorkflowQuestions();
      }
    },
  );

  const setDefaultProviderInConfig = async (provId: string) => {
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
    }
  };

  const tabMeta: Record<SettingsTabId, { title: string; sub: string }> = {
    general: {
      title: "General",
      sub: "Agent defaults, composer behavior, guardrails, auto-settle, notifications, and localization.",
    },
    appearance: {
      title: "Layout & Theme",
      sub: "Visual Theme Studio, appearance mode, column widths, themes, and motion.",
    },
    projects: {
      title: "Workspaces & Projects",
      sub: "Reorder workspaces and bind each to a project root for Chats, Terminals, Files, and Diffs.",
    },
    workflows: {
      title: "Workflows & Decisions",
      sub: "Resolve pending workflow questions and visually design multi-step .dcf pipelines.",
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
      sub: "Providers, multi-instance accounts, MCP servers, remote hosts, webhooks, and detected CLIs.",
    },
    schedules: {
      title: "Scheduled Runs",
      sub: "Interval, weekday, one-shot, and HMAC webhook triggers with pre-run gates and delivery logs.",
    },
    secrets: {
      title: "Secrets Vault",
      sub: "Write-only 0600 local secrets store and 1Password (op://) reference resolver.",
    },
    archive: {
      title: "Archive Vault",
      sub: "Search cold-archived threads, restore them to active workspaces, or permanently delete.",
    },
    diagnostics: {
      title: "Diagnostics & Maintenance",
      sub: "Live /proc resource monitor, SQLite VACUUM, storage cleanup, power policy, CLI PATH, and labs.",
    },
    keys: {
      title: "Keybinds",
      sub: "Rebind primary & alternate chords, configure when-clauses, or export/import JSON.",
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
        <div
          ref={(el) => (settingsDialogRef = el)}
          class="modal-card settings-card glass-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
        >
          <div class="settings-layout">
            {/* Sleek grouped left nav rail with instant full-text search */}
            <aside class="settings-nav">
              <div class="settings-nav-title">Settings</div>
              <div class="settings-search-wrap" style="padding:4px 0 8px 0;margin-bottom:4px;">
                <IconSearch size={12} />
                <input
                  type="text"
                  class="ws-slim-input"
                  style="flex:1;min-width:0;font-size:11.5px;padding:4px 7px;"
                  placeholder="Search settings…"
                  aria-label="Search settings"
                  value={settingsQuery()}
                  onInput={(e) => setSettingsQuery(e.currentTarget.value)}
                />
                <Show when={settingsQuery().trim().length > 0}>
                  <button
                    type="button"
                    class="ws-icon-btn"
                    title="Clear search"
                    onClick={() => setSettingsQuery("")}
                  >
                    ×
                  </button>
                </Show>
              </div>

              <Show when={settingsQuery().trim().length > 0}>
                <div style="display:flex;flex-direction:column;gap:2px;margin-bottom:8px;max-height:175px;overflow-y:auto;padding-bottom:6px;border-bottom:1px solid var(--border);">
                  <Show
                    when={matchingSearchEntries().length > 0}
                    fallback={
                      <div style="font-size:11px;color:var(--text-muted);padding:4px 6px;">
                        No matching settings
                      </div>
                    }
                  >
                    <For each={matchingSearchEntries()}>
                      {(entry) => (
                        <button
                          type="button"
                          class={`settings-nav-btn ${tab() === entry.tab ? "active" : ""}`}
                          style="flex-direction:column;align-items:flex-start;gap:1px;padding:5px 8px;height:auto;"
                          onClick={() => {
                            setTab(entry.tab);
                            scrollToMatchedSettingSection(entry.label, entry.sub);
                          }}
                        >
                          <span style="font-size:11.5px;font-weight:500;line-height:1.25;">
                            {entry.label}
                          </span>
                          <span style="font-size:10px;color:var(--text-muted);">{entry.sub}</span>
                        </button>
                      )}
                    </For>
                  </Show>
                </div>
              </Show>

              <Show
                when={
                  isTabVisibleInNav("general") ||
                  isTabVisibleInNav("appearance") ||
                  isTabVisibleInNav("projects") ||
                  isTabVisibleInNav("workflows") ||
                  isTabVisibleInNav("prompts") ||
                  isTabVisibleInNav("keys")
                }
              >
                <div class="settings-nav-group">Workspace</div>
              </Show>
              <Show when={isTabVisibleInNav("general")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "general" ? "active" : ""}`}
                  onClick={() => setTab("general")}
                >
                  <IconSettings size={13} />
                  <span>General</span>
                </button>
              </Show>
              <Show when={isTabVisibleInNav("appearance")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "appearance" ? "active" : ""}`}
                  onClick={() => setTab("appearance")}
                >
                  <IconSparkles size={13} />
                  <span>Layout &amp; Theme</span>
                </button>
              </Show>
              <Show when={isTabVisibleInNav("projects")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "projects" ? "active" : ""}`}
                  onClick={() => setTab("projects")}
                >
                  <IconFolder size={13} />
                  <span>Workspaces</span>
                </button>
              </Show>
              <Show when={isTabVisibleInNav("workflows")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "workflows" ? "active" : ""}`}
                  onClick={() => setTab("workflows")}
                >
                  <IconSparkles size={13} />
                  <span>Workflows</span>
                  <Show when={pendingWorkflowQuestions().length > 0}>
                    <span class="nav-count" style="background:var(--warn-soft);color:var(--warn);">
                      {pendingWorkflowQuestions().length}
                    </span>
                  </Show>
                </button>
              </Show>
              <Show when={isTabVisibleInNav("prompts")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "prompts" ? "active" : ""}`}
                  onClick={() => setTab("prompts")}
                >
                  <IconFlask size={13} />
                  <span>Prompts &amp; Stats</span>
                </button>
              </Show>
              <Show when={isTabVisibleInNav("keys")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "keys" ? "active" : ""}`}
                  onClick={() => setTab("keys")}
                >
                  <IconKeyboard size={13} />
                  <span>Keybinds</span>
                </button>
              </Show>

              <Show
                when={
                  isTabVisibleInNav("vcs") ||
                  isTabVisibleInNav("connections") ||
                  isTabVisibleInNav("schedules") ||
                  isTabVisibleInNav("secrets")
                }
              >
                <div class="settings-nav-group">Integrations</div>
              </Show>
              <Show when={isTabVisibleInNav("vcs")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "vcs" ? "active" : ""}`}
                  onClick={() => setTab("vcs")}
                >
                  <IconBranch size={13} />
                  <span>VCS</span>
                </button>
              </Show>
              <Show when={isTabVisibleInNav("connections")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "connections" ? "active" : ""}`}
                  onClick={() => setTab("connections")}
                >
                  <IconGlobe size={13} />
                  <span>Connections</span>
                  <Show when={connectionsCount() > 0}>
                    <span class="nav-count">{connectionsCount()}</span>
                  </Show>
                </button>
              </Show>
              <Show when={isTabVisibleInNav("schedules")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "schedules" ? "active" : ""}`}
                  onClick={() => setTab("schedules")}
                >
                  <IconSliders size={13} />
                  <span>Schedules</span>
                  <Show when={schedulesCount() > 0}>
                    <span class="nav-count">{schedulesCount()}</span>
                  </Show>
                </button>
              </Show>
              <Show when={isTabVisibleInNav("secrets")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "secrets" ? "active" : ""}`}
                  onClick={() => setTab("secrets")}
                >
                  <IconLock size={13} />
                  <span>Secrets</span>
                  <Show when={(secretsData()?.secrets.length ?? 0) > 0}>
                    <span class="nav-count">{secretsData()!.secrets.length}</span>
                  </Show>
                </button>
              </Show>

              <Show when={isTabVisibleInNav("archive") || isTabVisibleInNav("diagnostics")}>
                <div class="settings-nav-group">System</div>
              </Show>
              <Show when={isTabVisibleInNav("archive")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "archive" ? "active" : ""}`}
                  onClick={() => setTab("archive")}
                >
                  <IconFolder size={13} />
                  <span>Archive Vault</span>
                </button>
              </Show>
              <Show when={isTabVisibleInNav("diagnostics")}>
                <button
                  type="button"
                  class={`settings-nav-btn ${tab() === "diagnostics" ? "active" : ""}`}
                  onClick={() => setTab("diagnostics")}
                >
                  <IconInfo size={13} />
                  <span>Diagnostics</span>
                </button>
              </Show>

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
                  <div ref={setHeaderActionsSlot} style="display:contents;" />
                  <button
                    type="button"
                    class="settings-close-btn"
                    title="Close (Esc)"
                    aria-label="Close settings"
                    onClick={() => props.onClose()}
                  >
                    ×
                  </button>
                </div>
              </div>

              {/* 3-Axis Scope Header Bar: Built-in -> Global -> Project Override */}
              <div class="settings-scope-bar">
                <span style="font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em;font-size:10px;">
                  Scope
                </span>
                <select
                  class="ws-slim-select"
                  style="font-size:11px;padding:2px 8px;height:24px;"
                  aria-label="Settings scope"
                  value={settingsScope()}
                  onChange={(e) => setSettingsScope(e.currentTarget.value)}
                >
                  <option value="global">Global (All projects)</option>
                  <For each={props.workspaces.filter((w) => w !== "home")}>
                    {(ws) => <option value={ws}>Project: /{ws}</option>}
                  </For>
                </select>
                <Show
                  when={settingsScope() === "global"}
                  fallback={
                    <>
                      <span
                        class="status-pill"
                        style={
                          scopeRepoConfig()?.found ||
                          Boolean(
                            parsedPresets()[settingsScope()]?.dev_cmd ||
                              parsedPresets()[settingsScope()]?.preview_url,
                          )
                            ? "background:var(--accent-soft);color:var(--accent);border-color:var(--focus-border);font-size:10px;"
                            : "background:var(--surface-3);color:var(--text-soft);border-color:var(--border);font-size:10px;"
                        }
                      >
                        {scopeRepoConfig()?.found ||
                        Boolean(
                          parsedPresets()[settingsScope()]?.dev_cmd ||
                            parsedPresets()[settingsScope()]?.preview_url,
                        )
                          ? "Project override"
                          : "Inherits Built-in / Global"}
                      </span>
                      <span
                        style="font-family:var(--mono);font-size:10.5px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                        title={props.workspaceDirs[settingsScope()] || "."}
                      >
                        {props.workspaceDirs[settingsScope()] || "."}
                        <Show when={scopeRepoConfig()?.found}>
                          {" "}
                          · {[
                            scopeRepoConfig()?.provider && `provider=${scopeRepoConfig()!.provider}`,
                            scopeRepoConfig()?.model && `model=${scopeRepoConfig()!.model}`,
                            scopeRepoConfig()?.effort && `effort=${scopeRepoConfig()!.effort}`,
                            scopeRepoConfig()?.permission_policy &&
                              `policy=${scopeRepoConfig()!.permission_policy}`,
                          ]
                            .filter(Boolean)
                            .join(", ") || ".duet config"}
                        </Show>
                      </span>
                    </>
                  }
                >
                  <span
                    class="status-pill"
                    style="background:var(--surface-3);color:var(--text-soft);border-color:var(--border);font-size:10px;"
                  >
                    Built-in / Global
                  </span>
                  <span style="font-size:10.5px;color:var(--text-muted);">
                    Defaults inherited by every workspace unless overridden in project <code>.duet</code>
                  </span>
                </Show>
                <span class="spacer" />
                <Show when={detectedEditors().length > 0}>
                  <span
                    class="tp-tag"
                    title={`Detected editors: ${detectedEditors().map((ed) => ed.label).join(", ")}`}
                  >
                    Editor: {detectedEditors()[0]?.label}
                  </span>
                </Show>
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
                        <strong>Notifications &amp; Chimes</strong>
                        <div class="settings-prov-detail">
                          Choose desktop alerts, whisper-quiet completion chimes, both, or silent mode.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "off", label: "Off" },
                            { id: "notifications", label: "Notifications" },
                            { id: "sound", label: "Sound" },
                            { id: "both", label: "Both" },
                          ] as const
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${effectiveNotificationMode() === opt.id ? "active" : ""}`}
                            onClick={() => applyNotificationMode(opt.id)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>In-app Notifications</strong>
                        <div class="settings-prov-detail">
                          Show subtle in-app toast alerts for background run completions and approvals.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={props.appearance.inAppNotifications !== false}
                        label="In-app Notifications"
                        onChange={() =>
                          props.onUpdateAppearance({
                            inAppNotifications: props.appearance.inAppNotifications === false,
                          })
                        }
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Auto-park Side Chats after Fold</strong>
                        <div class="settings-prov-detail">
                          Automatically tuck a Side Chat into Navigator&apos;s Parked bucket once folded back.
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

                  <div class="menu-section-label">Chat &amp; Composer</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Send Shortcut</strong>
                        <div class="settings-prov-detail">
                          Choose whether pressing Enter sends immediately or requires Mod+Enter.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "enter", label: "Enter" },
                            { id: "mod-enter", label: "⌘/Ctrl+Enter" },
                          ] as const
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${(props.appearance.sendShortcut ?? "enter") === opt.id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ sendShortcut: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Follow-up Mode</strong>
                        <div class="settings-prov-detail">
                          Queue follow-ups until the active turn ends, or steer the running agent immediately.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "queue", label: "Queue" },
                            { id: "steer", label: "Steer" },
                          ] as const
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${(props.appearance.followUpMode ?? "steer") === opt.id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ followUpMode: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Tool Calls in Chat</strong>
                        <div class="settings-prov-detail">
                          Show every tool card, collapse successful reads/checks, or use minimal Zen transcript mode.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "all", label: "Show all" },
                            { id: "hide_ok", label: "Hide successful" },
                            { id: "zen", label: "Zen" },
                          ] as const
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${(props.appearance.toolVisibility ?? "all") === opt.id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ toolVisibility: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Open Threads at Last Message</strong>
                        <div class="settings-prov-detail">
                          Jump directly to the newest turn when focusing an existing conversation.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={props.appearance.openAtLastMessage !== false}
                        label="Open Threads at Last Message"
                        onChange={() =>
                          props.onUpdateAppearance({
                            openAtLastMessage: props.appearance.openAtLastMessage === false,
                          })
                        }
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Render LaTeX Math</strong>
                        <div class="settings-prov-detail">
                          Typeset inline <code>$...$</code> and display <code>$$...$$</code> equations with KaTeX.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={props.appearance.renderMath !== false}
                        label="Render LaTeX Math"
                        onChange={() =>
                          props.onUpdateAppearance({
                            renderMath: props.appearance.renderMath === false,
                          })
                        }
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Suggest Next Prompt</strong>
                        <div class="settings-prov-detail">
                          Show a ghost follow-up prompt chip in the composer after an agent finishes a turn.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={props.appearance.suggestNextPrompt !== false}
                        label="Suggest Next Prompt"
                        onChange={() =>
                          props.onUpdateAppearance({
                            suggestNextPrompt: props.appearance.suggestNextPrompt === false,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div class="menu-section-label">Confirmations &amp; Guardrails</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Confirm Closing Terminals</strong>
                        <div class="settings-prov-detail">
                          Warn before closing an active PTY terminal pane.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={props.appearance.confirmCloseTerminal !== false}
                        label="Confirm Closing Terminals"
                        onChange={() =>
                          props.onUpdateAppearance({
                            confirmCloseTerminal: props.appearance.confirmCloseTerminal === false,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div class="menu-section-label">Auto-Settle Policies</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Days of Inactivity</strong>
                        <div class="settings-prov-detail">
                          Automatically settle idle threads after N days (0 disables auto-settle).
                        </div>
                      </div>
                      <div style="display:flex;align-items:center;gap:6px;">
                        <div class="segmented-group">
                          {[0, 3, 7, 14, 30].map((d) => (
                            <button
                              type="button"
                              class={`seg-btn ${(props.appearance.autoSettleDays ?? 0) === d ? "active" : ""}`}
                              onClick={() => props.onUpdateAppearance({ autoSettleDays: d })}
                            >
                              {d === 0 ? "Off" : `${d}d`}
                            </button>
                          ))}
                        </div>
                        <input
                          type="number"
                          class="settings-path-input tiny"
                          min={0}
                          max={365}
                          aria-label="Custom auto-settle inactivity days"
                          value={props.appearance.autoSettleDays ?? 0}
                          onInput={(e) => {
                            const val = Math.max(0, Math.min(365, Number(e.currentTarget.value) || 0));
                            props.onUpdateAppearance({ autoSettleDays: val });
                          }}
                        />
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Keep Threads with a PR</strong>
                        <div class="settings-prov-detail">
                          Exclude threads linked to an open Pull Request from inactivity auto-settle.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={props.appearance.autoSettleKeepPrs !== false}
                        label="Keep Threads with a PR"
                        onChange={() =>
                          props.onUpdateAppearance({
                            autoSettleKeepPrs: props.appearance.autoSettleKeepPrs === false,
                          })
                        }
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Auto-Settle on Merge</strong>
                        <div class="settings-prov-detail">
                          Automatically settle a thread when its linked PR or worktree is merged.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(props.appearance.autoSettleOnMerge)}
                        label="Auto-Settle on Merge"
                        onChange={() =>
                          props.onUpdateAppearance({
                            autoSettleOnMerge: !props.appearance.autoSettleOnMerge,
                          })
                        }
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Strip AI Agent Credits on Merge</strong>
                        <div class="settings-prov-detail">
                          Remove <code>Co-Authored-By</code> AI agent trailers when squashing or merging PRs.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(props.appearance.stripAgentCreditsOnMerge)}
                        label="Strip AI Agent Credits on Merge"
                        onChange={() =>
                          props.onUpdateAppearance({
                            stripAgentCreditsOnMerge: !props.appearance.stripAgentCreditsOnMerge,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div class="menu-section-label">Localization &amp; Accessibility</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Language</strong>
                        <div class="settings-prov-detail">
                          Interface language across settings, usage telemetry, diagnostics, and dialogs.
                        </div>
                      </div>
                      <select
                        class="settings-select"
                        aria-label="Interface language"
                        value={props.appearance.locale || currentLocale()}
                        onChange={(e) => {
                          const code = e.currentTarget.value;
                          setLocale(code);
                          props.onUpdateAppearance({ locale: code });
                        }}
                      >
                        <For each={SUPPORTED_LOCALES}>
                          {(loc) => (
                            <option value={loc.code}>
                              {loc.nativeLabel} ({loc.label})
                            </option>
                          )}
                        </For>
                      </select>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Time Format</strong>
                        <div class="settings-prov-detail">
                          Clock formatting for timestamps in threads, archives, and diagnostics.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "locale", label: "Locale" },
                            { id: "12h", label: "12h" },
                            { id: "24h", label: "24h" },
                          ] as Array<{ id: TimeFormatPref; label: string }>
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${(props.appearance.timeFormat || currentTimeFormat()) === opt.id ? "active" : ""}`}
                            onClick={() => {
                              setTimeFormat(opt.id);
                              props.onUpdateAppearance({ timeFormat: opt.id });
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Screen Reader Announcements</strong>
                        <div class="settings-prov-detail">
                          Control ARIA live-region verbosity for turn completions and status updates.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "off", label: "Off" },
                            { id: "basic", label: "Basic" },
                            { id: "all", label: "All" },
                          ] as Array<{ id: ScreenReaderMode; label: string }>
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${(props.appearance.screenReaderMode || currentScreenReaderMode()) === opt.id ? "active" : ""}`}
                            onClick={() => {
                              setScreenReaderMode(opt.id);
                              props.onUpdateAppearance({ screenReaderMode: opt.id });
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div class="menu-section-label">Onboarding &amp; Telemetry</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Usage &amp; Quotas Dashboard</strong>
                        <div class="settings-prov-detail">
                          Inspect multi-provider spend, cache savings, custom model pricing, and even-pace quota windows.
                        </div>
                      </div>
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => {
                          if (props.onOpenUsageDashboard) {
                            props.onClose();
                            props.onOpenUsageDashboard();
                          } else {
                            setTab("prompts");
                            loadAnalyticsAndPrompts();
                          }
                        }}
                      >
                        Open Usage &amp; Quotas Dashboard
                      </button>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>First-Run Welcome Wizard</strong>
                        <div class="settings-prov-detail">
                          Re-run agent CLI discovery, project onboarding, and import preferences at any time.
                        </div>
                      </div>
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => {
                          if (props.onOpenWelcome) {
                            props.onClose();
                            props.onOpenWelcome();
                          } else {
                            notifyUser("Welcome wizard is available from the main workspace menu.");
                          }
                        }}
                      >
                        Replay Welcome Wizard
                      </button>
                    </div>
                  </div>

                  <PermissionsPanel
                    settings={appSettings()}
                    providers={props.providers}
                    onUpdate={(patch) => void persistAppSettings(patch)}
                  />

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

                  <div class="menu-section-label">Context &amp; Auto-Compaction</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Auto-Compact at Context Threshold</strong>
                        <div class="settings-prov-detail">
                          Non-destructively summarize prior turns before sending once context fills (keeps full history visible).
                        </div>
                      </div>
                      <button
                        type="button"
                        class={`toggle-pill ${appSettings().auto_compact_enabled !== false ? "on" : ""}`}
                        onClick={() =>
                          void persistAppSettings({
                            auto_compact_enabled: appSettings().auto_compact_enabled === false,
                          })
                        }
                      >
                        {appSettings().auto_compact_enabled !== false ? "On" : "Off"}
                      </button>
                    </div>
                    <div class="settings-opt-row">
                      <div>
                        <strong>Compaction Threshold</strong>
                        <div class="settings-prov-detail">
                          Effective window trigger (200k Claude/Codex · 512k Antigravity/Gemini · 400k Claude 1M).
                        </div>
                      </div>
                      <div class="segmented-group">
                        {[70, 75, 80, 85, 90].map((pct) => (
                          <button
                            type="button"
                            class={`seg-btn ${(appSettings().auto_compact_pct ?? 80) === pct ? "active" : ""}`}
                            onClick={() => void persistAppSettings({ auto_compact_pct: pct })}
                          >
                            {pct}%
                          </button>
                        ))}
                      </div>
                    </div>
                    <div class="settings-opt-row">
                      <div>
                        <strong>Compact Stale Threads (Cache TTL)</strong>
                        <div class="settings-prov-detail">
                          T3-style idle compaction: compact threads over 100k tokens after &gt;1 hour idle before sending.
                        </div>
                      </div>
                      <button
                        type="button"
                        class={`toggle-pill ${appSettings().auto_compact_idle ? "on" : ""}`}
                        onClick={() =>
                          void persistAppSettings({
                            auto_compact_idle: !appSettings().auto_compact_idle,
                          })
                        }
                      >
                        {appSettings().auto_compact_idle ? "On" : "Off"}
                      </button>
                    </div>
                  </div>
                </div>
              </Show>

              {/* Tab 1.5: Layout & Theme */}
              <Show when={tab() === "appearance"}>
                <div class="settings-scroll">
                  <div class="menu-section-label">Theme Studio &amp; Modes</div>
                  <div class="settings-section-card">
                    <div class="settings-opt-row">
                      <div>
                        <strong>Visual Theme Studio &amp; Typography</strong>
                        <div class="settings-prov-detail">
                          Customize surface variables, UI/composer/code/terminal fonts, contrast, glass opacity, VS Code JSON import, and custom CSS.
                        </div>
                      </div>
                      <button
                        type="button"
                        class="primary-btn"
                        style="height:28px;padding:0 12px;font-size:11.5px;white-space:nowrap;"
                        onClick={() => {
                          if (props.onOpenThemeEditor) {
                            props.onClose();
                            props.onOpenThemeEditor();
                          } else {
                            notifyUser("Visual Theme Studio is available from the main workspace menu.");
                          }
                        }}
                      >
                        <IconSparkles size={12} /> Open Visual Theme Studio &amp; Typography…
                      </button>
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Appearance Mode</strong>
                        <div class="settings-prov-detail">
                          Follow OS color scheme automatically or lock to dark or light mode.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "system", label: "System" },
                            { id: "dark", label: "Dark" },
                            { id: "light", label: "Light" },
                          ] as Array<{ id: AppearanceMode; label: string }>
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${(props.appearance.appearanceMode ?? (props.appearance.theme === "paper" ? "light" : "dark")) === opt.id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ appearanceMode: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div class="menu-section-label">Column Layout</div>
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
                          How the workspace strip glides horizontally when focusing columns (<code>center-focused-column</code>).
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
                          Smooth column glides, glass popover springs, and thinking shimmer.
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
                                  <span class="ws-slim-slash">{isHome() ? "" : "/"}</span>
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
                                      class={`ws-icon-btn danger ws-del-btn ${confirmRemoveWs() === ws() ? "confirming" : ""}`}
                                      style={confirmRemoveWs() === ws() ? "width:auto;padding:0 7px;font-size:10.5px;" : undefined}
                                      title={
                                        confirmRemoveWs() === ws()
                                          ? `Click again to remove /${ws()}`
                                          : `Remove /${ws()} (active threads move to Settled)`
                                      }
                                      aria-label={
                                        confirmRemoveWs() === ws()
                                          ? `Confirm remove workspace ${ws()}`
                                          : `Remove workspace ${ws()}`
                                      }
                                      onClick={() => {
                                        const cur = ws();
                                        if (confirmRemoveWs() !== cur) {
                                          setConfirmRemoveWs(cur);
                                          if (confirmRemoveWsTimer !== undefined) window.clearTimeout(confirmRemoveWsTimer);
                                          confirmRemoveWsTimer = window.setTimeout(() => {
                                            confirmRemoveWsTimer = undefined;
                                            setConfirmRemoveWs("");
                                          }, 4000);
                                          return;
                                        }
                                        if (confirmRemoveWsTimer !== undefined) {
                                          window.clearTimeout(confirmRemoveWsTimer);
                                          confirmRemoveWsTimer = undefined;
                                        }
                                        setConfirmRemoveWs("");
                                        props.onRemoveWorkspace?.(cur);
                                      }}
                                    >
                                      {confirmRemoveWs() === ws() ? "Confirm?" : "×"}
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

              {/* Tab 4: Unified Connections Hub (extracted to SettingsConnectionsTab) */}
              <Show when={tab() === "connections"}>
                <SettingsConnectionsTab
                  providers={props.providers}
                  defaultProvider={props.defaultProvider}
                  appSettings={appSettings()}
                  tools={tools()}
                  saveMsg={saveMsg()}
                  headerSlot={headerActionsSlot()}
                  persistAppSettings={persistAppSettings}
                  onSaveMsg={setSaveMsg}
                  onNotify={notifyUser}
                  onToolsLoaded={setTools}
                  onConnectionsCountChange={setConnectionsCount}
                  onConfigReloaded={props.onConfigReloaded}
                  onSetDefaultProvider={setDefaultProviderInConfig}
                  onOpenSshTerminal={props.onOpenSshTerminal}
                  onRunTerminalCommand={props.onRunTerminalCommand}
                  onOpenImport={props.onOpenImport}
                  onClose={props.onClose}
                />
              </Show>

              {/* Tab 5: Scheduled Runs (extracted to SettingsSchedulesTab) */}
              <Show when={tab() === "schedules"}>
                <SettingsSchedulesTab
                  workspaces={props.workspaces}
                  workspaceDirs={props.workspaceDirs}
                  providers={props.providers}
                  defaultProvider={props.defaultProvider}
                  onNotify={notifyUser}
                  onClearSaveMsg={() => setSaveMsg(null)}
                  onRefreshRuns={props.onRefreshRuns}
                  onCountChange={setSchedulesCount}
                />
              </Show>

              {/* Tab 6: Interactive Keybind Recorder (extracted to SettingsKeybindsTab) */}
              <Show when={tab() === "keys"}>
                <SettingsKeybindsTab
                  keybinds={props.keybinds}
                  headerSlot={headerActionsSlot()}
                  onUpdateKeybind={props.onUpdateKeybind}
                  onResetKeybinds={props.onResetKeybinds}
                  onNotify={notifyUser}
                />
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
                          {(w) => <option value={w()}>{w() === "home" ? "Home" : `/${w()}`}</option>}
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
                                        {w().key === "home" ? "Home" : `/${w().key}`}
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

              {/* Workflows Tab + "Needs you" Decision Queue */}
              <Show when={tab() === "workflows"}>
                <div style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;">
                  {/* "Needs you" Workflow Decision Queue */}
                  <div style="padding:10px 14px;border-bottom:1px solid var(--border);background:var(--surface-2);display:flex;flex-direction:column;gap:8px;max-height:260px;overflow-y:auto;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <div style="display:flex;align-items:center;gap:8px;">
                        <strong style="font-size:12px;">Needs you · Workflow Decision Queue</strong>
                        <span
                          class="status-pill"
                          style={
                            pendingWorkflowQuestions().length > 0
                              ? "background:var(--warn-soft);color:var(--warn);border-color:var(--warn-border);font-size:10px;"
                              : "background:var(--surface-3);color:var(--text-muted);border-color:var(--border);font-size:10px;"
                          }
                        >
                          {pendingWorkflowQuestions().length} pending
                        </span>
                      </div>
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={wfQuestionsLoading()}
                        onClick={() => void loadWorkflowQuestions()}
                      >
                        <IconRefresh size={10} /> {wfQuestionsLoading() ? "Checking…" : "Refresh"}
                      </button>
                    </div>

                    <Show
                      when={pendingWorkflowQuestions().length > 0}
                      fallback={
                        <div style="font-size:11.5px;color:var(--text-muted);">
                          All clear — no workflows are waiting for your decision.
                        </div>
                      }
                    >
                      <div style="display:flex;flex-direction:column;gap:8px;">
                        <For each={pendingWorkflowQuestions()} keyed={(q) => q.id}>
                          {(q) => {
                            const choices = () => parseQuestionChoices(q().choices_json);
                            const activeChoice = () =>
                              wfSelectedChoice()[q().id] || choices()[0]?.value || "";
                            const reasonVal = () => wfReasonDraft()[q().id] || "";
                            return (
                              <div style="padding:9px 11px;border-radius:8px;border:1px solid var(--warn-border);background:var(--surface);display:flex;flex-direction:column;gap:6px;">
                                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                  <span class="t-dot warn" />
                                  <strong style="font-size:12px;">{q().title}</strong>
                                  <Show when={q().workflow_name}>
                                    <span class="tp-tag">{q().workflow_name}</span>
                                  </Show>
                                  <Show when={q().kind}>
                                    <span class="tp-tag mono">{q().kind}</span>
                                  </Show>
                                  <span class="spacer" />
                                  <span style="font-size:10.5px;color:var(--text-muted);font-family:var(--mono);">
                                    {formatTimePref(q().created_at, { includeDate: true })}
                                  </span>
                                </div>
                                <Show when={q().body}>
                                  <div style="font-size:11.5px;color:var(--text-soft);white-space:pre-wrap;">
                                    {q().body}
                                  </div>
                                </Show>
                                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                  <For each={choices()}>
                                    {(ch) => (
                                      <button
                                        type="button"
                                        class={`seg-btn ${activeChoice() === ch.value ? "active" : ""}`}
                                        style="border:1px solid var(--border);border-radius:6px;padding:3px 9px;font-size:11.5px;"
                                        onClick={() =>
                                          setWfSelectedChoice((prev) => ({
                                            ...prev,
                                            [q().id]: ch.value,
                                          }))
                                        }
                                      >
                                        {ch.label}
                                      </button>
                                    )}
                                  </For>
                                  <input
                                    type="text"
                                    class="ws-slim-input"
                                    style="flex:1;min-width:150px;font-size:11.5px;"
                                    placeholder="Optional reason or note…"
                                    value={reasonVal()}
                                    onInput={(e) => {
                                      const val = e.currentTarget.value;
                                      setWfReasonDraft((prev) => ({ ...prev, [q().id]: val }));
                                    }}
                                  />
                                  <button
                                    type="button"
                                    class="primary-btn"
                                    style="height:26px;padding:0 11px;font-size:11.5px;"
                                    disabled={wfAnsweringId() === q().id || !activeChoice()}
                                    onClick={() => void submitWorkflowQuestionAnswer(q())}
                                  >
                                    {wfAnsweringId() === q().id ? "Submitting…" : "Submit"}
                                  </button>
                                </div>
                              </div>
                            );
                          }}
                        </For>
                      </div>
                    </Show>
                  </div>

                  <div style="flex:1;min-height:0;overflow:auto;">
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
                  </div>
                </div>
              </Show>

              {/* Secrets Tab: Write-only 0600 Vault + 1Password op:// Manager */}
              <Show when={tab() === "secrets"}>
                <div class="settings-scroll">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      <span class="status-pill" style="background:var(--surface-2);border-color:var(--border);font-size:10.5px;">
                        <IconLock size={11} /> 0600 Write-Only Vault
                      </span>
                      <span
                        class="status-pill"
                        style={
                          secretsData()?.op_available
                            ? "background:var(--accent-soft);color:var(--accent);border-color:var(--focus-border);font-size:10.5px;"
                            : "background:var(--surface-2);color:var(--text-muted);border-color:var(--border);font-size:10.5px;"
                        }
                      >
                        1Password CLI (op): {secretsData()?.op_available ? "Detected" : "Not found"}
                      </span>
                      <Show when={secretsData()?.vault_dir}>
                        <span style="font-family:var(--mono);font-size:10.5px;color:var(--text-muted);">
                          {secretsData()!.vault_dir}
                        </span>
                      </Show>
                    </div>
                    <button
                      type="button"
                      class="mini-btn"
                      disabled={secretsLoading()}
                      onClick={() => void loadSecrets()}
                    >
                      <IconRefresh size={10} /> Refresh
                    </button>
                  </div>

                  <form
                    class="settings-section-card"
                    style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px;"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveSecretEntry();
                    }}
                  >
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                      <strong style="font-size:12.5px;">Add or Rotate Secret</strong>
                      <div class="segmented-group">
                        <button
                          type="button"
                          class={`seg-btn ${secretSource() === "stored" ? "active" : ""}`}
                          onClick={() => setSecretSource("stored")}
                        >
                          Stored (0600)
                        </button>
                        <button
                          type="button"
                          class={`seg-btn ${secretSource() === "one_password" ? "active" : ""}`}
                          onClick={() => setSecretSource("one_password")}
                        >
                          1Password (op://)
                        </button>
                      </div>
                    </div>

                    <div class="conn-form-row2">
                      <label class="ws-preset-field">
                        <span>Environment Key</span>
                        <input
                          class="ws-slim-input mono"
                          type="text"
                          placeholder="e.g. OPENAI_API_KEY, GITHUB_TOKEN"
                          value={secretKey()}
                          onInput={(e) => setSecretKey(e.currentTarget.value)}
                        />
                      </label>
                      <label class="ws-preset-field">
                        <span>
                          {secretSource() === "one_password"
                            ? "1Password Reference (op://vault/item/field)"
                            : "Secret Value (write-only)"}
                        </span>
                        <input
                          class="ws-slim-input mono"
                          type={secretSource() === "one_password" ? "text" : "password"}
                          placeholder={
                            secretSource() === "one_password"
                              ? "op://Engineering/OpenAI/credential"
                              : "sk-… (never echoed back after save)"
                          }
                          value={secretVal()}
                          onInput={(e) => {
                            const v = e.currentTarget.value;
                            setSecretVal(v);
                            setSecretSource(v.trim().startsWith("op://") ? "one_password" : "stored");
                          }}
                        />
                      </label>
                    </div>

                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                      <span class="conn-sec-note">
                        Stored secrets are saved in mode <code>0600</code> and injected at runtime without exposing plaintext to the UI.
                      </span>
                      <div style="display:flex;gap:6px;">
                        <Show when={secretKey().trim() && secretVal().trim()}>
                          <button
                            type="button"
                            class="mini-btn"
                            disabled={secretTestingKey() === secretKey().trim()}
                            onClick={() => void testSecretEntry(secretKey().trim(), secretVal().trim())}
                          >
                            {secretTestingKey() === secretKey().trim() ? "Testing…" : "Test Resolve"}
                          </button>
                        </Show>
                        <button
                          type="submit"
                          class="primary-btn"
                          disabled={secretBusy() || !secretKey().trim() || !secretVal().trim()}
                        >
                          {secretBusy() ? "Saving…" : "Save Secret"}
                        </button>
                      </div>
                    </div>
                  </form>

                  <div class="settings-section-card" style="padding:0;overflow:hidden;">
                    <Show
                      when={!secretsLoading()}
                      fallback={
                        <div style="padding:14px;font-size:12px;color:var(--text-muted);">
                          Loading secrets vault…
                        </div>
                      }
                    >
                      <Show
                        when={(secretsData()?.secrets.length ?? 0) > 0}
                        fallback={
                          <div class="files-empty" style="padding:18px;">
                            No secrets stored yet. Add an API key or <code>op://</code> reference above.
                          </div>
                        }
                      >
                        <div class="conn-list-card" style="border:none;border-radius:0;">
                          <For each={secretsData()?.secrets ?? []} keyed={(s) => s.key}>
                            {(sec) => {
                              const testRes = () => secretTestResults()[sec().key];
                              const isOp = () =>
                                sec().source === "one_password" || Boolean(sec().op_ref?.startsWith("op://"));
                              return (
                                <div class="conn-row-wrap">
                                  <div class="conn-row">
                                    <span class={sec().has_value ? "t-dot ok" : "t-dot"} />
                                    <strong class="conn-name mono">{sec().key}</strong>
                                    <span class="conn-pill">
                                      {isOp() ? "1Password op://" : "0600 stored"}
                                    </span>
                                    <span class="conn-meta mono">
                                      <Show
                                        when={isOp() && sec().op_ref}
                                        fallback={<span>•••••••••••• (write-only)</span>}
                                      >
                                        <RedactedText text={sec().op_ref} mono autoHideMs={15000} />
                                      </Show>
                                    </span>
                                    <Show when={sec().updated_at}>
                                      <span style="font-size:10.5px;color:var(--text-muted);font-family:var(--mono);">
                                        {formatTimePref(sec().updated_at, { includeDate: true })}
                                      </span>
                                    </Show>
                                    <div class="conn-actions">
                                      <button
                                        type="button"
                                        class="conn-act-btn accent"
                                        disabled={secretTestingKey() === sec().key}
                                        onClick={() => void testSecretEntry(sec().key)}
                                      >
                                        {secretTestingKey() === sec().key ? "Testing…" : "Test Resolve"}
                                      </button>
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        onClick={() => {
                                          setSecretKey(sec().key);
                                          setSecretSource(isOp() ? "one_password" : "stored");
                                          setSecretVal(isOp() ? sec().op_ref || "" : "");
                                        }}
                                      >
                                        Rotate
                                      </button>
                                      <Show
                                        when={confirmDeleteSecretKey() === sec().key}
                                        fallback={
                                          <button
                                            type="button"
                                            class="conn-del-btn"
                                            title={`Delete ${sec().key}`}
                                            disabled={secretBusy()}
                                            onClick={() => setConfirmDeleteSecretKey(sec().key)}
                                          >
                                            ×
                                          </button>
                                        }
                                      >
                                        <button
                                          type="button"
                                          class="conn-act-btn"
                                          style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                          disabled={secretBusy()}
                                          onClick={() => void deleteSecretEntry(sec().key)}
                                        >
                                          Confirm?
                                        </button>
                                        <button
                                          type="button"
                                          class="conn-act-btn"
                                          disabled={secretBusy()}
                                          onClick={() => setConfirmDeleteSecretKey("")}
                                        >
                                          Cancel
                                        </button>
                                      </Show>
                                    </div>
                                  </div>
                                  <Show when={testRes()}>
                                    {(tr) => (
                                      <div class={`conn-sub-note ${tr().ok && tr().resolved ? "" : "err"}`}>
                                        {tr().resolved ? "✓ Resolved" : "✗ Unresolved"} ({tr().source}): {tr().detail}
                                      </div>
                                    )}
                                  </Show>
                                </div>
                              );
                            }}
                          </For>
                        </div>
                      </Show>
                    </Show>
                  </div>
                </div>
              </Show>

              {/* Archive Vault Tab: Searchable Cold Archive with Unarchive & Confirmed Delete */}
              <Show when={tab() === "archive"}>
                <div class="settings-scroll">
                  <form
                    style="display:flex;align-items:center;gap:8px;margin-bottom:12px;"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void loadArchivedRuns(archiveQuery());
                    }}
                  >
                    <input
                      type="text"
                      class="settings-input"
                      style="flex:1;"
                      placeholder="Search archived threads by title, prompt, or workspace…"
                      value={archiveQuery()}
                      onInput={(e) => {
                        const q = e.currentTarget.value;
                        setArchiveQuery(q);
                        clearArchiveSearchTimer();
                        archiveSearchTimer = window.setTimeout(() => {
                          archiveSearchTimer = null;
                          void loadArchivedRuns(q);
                        }, 200);
                      }}
                    />
                    <span class="tp-tag">{archivedRuns().length} archived</span>
                    <button
                      type="button"
                      class="mini-btn"
                      disabled={archiveLoading()}
                      onClick={() => void loadArchivedRuns(archiveQuery())}
                    >
                      <IconRefresh size={10} /> Refresh
                    </button>
                  </form>

                  <Show
                    when={!archiveLoading()}
                    fallback={
                      <div style="padding:14px;font-size:12px;color:var(--text-muted);">
                        Loading cold archive…
                      </div>
                    }
                  >
                    <Show
                      when={archivedRuns().length > 0}
                      fallback={
                        <div class="files-empty">
                          No archived threads match your search. Archived &amp; settled threads appear here for cold storage.
                        </div>
                      }
                    >
                      <div style="display:flex;flex-direction:column;gap:8px;">
                        <For each={archivedRuns()} keyed={(r) => r.id}>
                          {(run) => {
                            const confirmingDel = () => archiveConfirmDeleteId() === run().id;
                            const isBusy = () => archiveBusyId() === run().id;
                            return (
                              <div class="settings-prov-card">
                                <div class="settings-prov-top" style="flex-wrap:wrap;gap:6px;">
                                  <strong style="font-size:12.5px;">
                                    {run().title || run().prompt.slice(0, 72) || run().id}
                                  </strong>
                                  <span class="tp-tag">
                                    {run().workspace === "home" ? "Home" : `/${run().workspace}`}
                                  </span>
                                  <span class="tp-tag">{run().status}</span>
                                  <Show when={run().worktree_branch}>
                                    <span class="tp-tag mono">{run().worktree_branch}</span>
                                  </Show>
                                  <span class="spacer" />
                                  <button
                                    type="button"
                                    class="mini-btn"
                                    disabled={isBusy()}
                                    onClick={() => void handleUnarchiveRun(run().id)}
                                  >
                                    {isBusy() ? "Working…" : "Unarchive"}
                                  </button>
                                  <Show
                                    when={confirmingDel()}
                                    fallback={
                                      <button
                                        type="button"
                                        class="mini-btn"
                                        style="color:var(--err);border-color:rgba(251,113,133,0.35);"
                                        disabled={isBusy()}
                                        onClick={() => setArchiveConfirmDeleteId(run().id)}
                                      >
                                        Delete
                                      </button>
                                    }
                                  >
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                      disabled={isBusy()}
                                      onClick={() => void handlePermanentDeleteRun(run().id)}
                                    >
                                      Confirm Delete
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      onClick={() => setArchiveConfirmDeleteId("")}
                                    >
                                      Cancel
                                    </button>
                                  </Show>
                                </div>
                                <Show when={run().prompt}>
                                  <div class="settings-prov-detail">{run().prompt}</div>
                                </Show>
                                <div style="display:flex;align-items:center;gap:12px;margin-top:5px;font-size:10.5px;color:var(--text-muted);font-family:var(--mono);">
                                  <span>
                                    Archived: {formatTimePref(run().vault_archived_at, { includeDate: true })}
                                  </span>
                                  <span>
                                    Created: {formatTimePref(run().created_at, { includeDate: true })}
                                  </span>
                                  <span>ID: {run().id.slice(0, 10)}</span>
                                </div>
                              </div>
                            );
                          }}
                        </For>
                      </div>
                    </Show>
                  </Show>
                </div>
              </Show>

              {/* Diagnostics Tab: Live /proc Resource Monitor, Maintenance, Power Policy, CLI PATH, Licenses & Labs */}
              <Show when={tab() === "diagnostics"}>
                <div class="settings-scroll">
                  <DiagnosticsPanel onToast={(msg) => notifyUser(msg, true)} />
                </div>
              </Show>

            </section>
          </div>
        </div>
      </div>
    </Show>
  );
}
