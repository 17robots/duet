import { For, Loading, Show, createEffect, createMemo, createSignal, lazy, onCleanup } from "solid-js";
import { api } from "./api";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { attachModalFocusTrap } from "./modalFocus";
import { PermissionsPanel } from "./PermissionsPanel";
import { RedactedText } from "./RedactedText";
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
  IconCheck,
  IconChevronDown,
  IconDownload,
  IconFileCode,
  IconFlask,
  IconFolder,
  IconGlobe,
  IconInfo,
  IconKeyboard,
  IconLock,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSliders,
  IconSparkles,
  IconTerminal,
  ProviderIcon,
} from "./icons";
import {
  ACCENTS,
  ALL_WIDTH_PRESETS,
  type AppearanceMode,
  type AppearancePrefs,
  THEMES,
} from "./themes";
import {
  KEYBIND_DEFS,
  KEYBIND_GROUPS,
  type KeybindActionId,
  type KeybindMap,
  addExtraBinding,
  eventToChord,
  exportKeybindsJson,
  findKeybindConflicts,
  formatChord,
  getChordsForAction,
  getWhenClause,
  importKeybindsJson,
  loadKeybindsV2,
  removeExtraBinding,
  setWhenClause,
  unassignAction,
} from "./keybinds";
import type {
  AnalyticsResponse,
  AppSettings,
  ColumnWidthPreset,
  ConnectionKind,
  ConnectionRecord,
  DiscoveredMcpServer,
  DiscoveredTool,
  ExternalEditorItem,
  KnowledgeListResponse,
  ProviderInstanceRecord,
  ProviderStatus,
  RepoDuetConfig,
  ScheduleRecord,
  SecretListResponse,
  SecretTestResponse,
  UsageSummaryResponse,
  VcsToolsStatus,
  WorkflowFileInfo,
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
  { id: "app-mode", tab: "appearance", label: "Appearance Mode & Sidebar Mode", sub: "Layout & Theme", keywords: "system dark light appearance sidebar inbox projects" },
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

type ScheduleTypeMode = "interval" | "time" | "once" | "webhook";
type ScheduleThreadMode = "new" | "continue" | "fresh";
type ScheduleWorkspaceMode = "checkout" | "worktree";

interface ScheduleExtendedFields {
  schedule_type?: ScheduleTypeMode | string;
  weekdays?: string;
  run_at?: string;
  gate_script?: string;
  thread_mode?: ScheduleThreadMode | string;
  target_run_id?: string;
  workspace_mode?: ScheduleWorkspaceMode | string;
  webhook_secret?: string;
  webhook_filter?: string;
  coalesce_secs?: number;
}

type RichScheduleRecord = ScheduleRecord & ScheduleExtendedFields;

interface ScheduleDeliveryItem {
  id: number;
  status: string;
  signature_ok: boolean;
  payload_preview: string;
  rendered_prompt: string;
  run_id: string;
  created_at: number;
}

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

const SCHEDULE_WEEKDAYS: Array<{ code: string; label: string }> = [
  { code: "Su", label: "Su" },
  { code: "Mo", label: "Mo" },
  { code: "Tu", label: "Tu" },
  { code: "We", label: "We" },
  { code: "Th", label: "Th" },
  { code: "Fr", label: "Fr" },
  { code: "Sa", label: "Sa" },
];

const SCHEDULE_STARTER_TEMPLATES: Array<{
  id: string;
  label: string;
  name: string;
  schedule_type: ScheduleTypeMode;
  interval_mins: number;
  weekdays: string;
  run_at: string;
  gate_script: string;
  thread_mode: ScheduleThreadMode;
  workspace_mode: ScheduleWorkspaceMode;
  webhook_filter: string;
  coalesce_secs: number;
  prompt: string;
}> = [
  {
    id: "daily-pr-triage",
    label: "Daily PR Triage",
    name: "Daily PR Triage",
    schedule_type: "time",
    interval_mins: 1440,
    weekdays: "Mo,Tu,We,Th,Fr",
    run_at: "09:00",
    gate_script: "gh pr list --state open --json number | grep -q number",
    thread_mode: "new",
    workspace_mode: "checkout",
    webhook_filter: "",
    coalesce_secs: 0,
    prompt:
      "Review all open Pull Requests in this repository, summarize failing CI checks, identify stale reviews, and suggest prioritized next actions.",
  },
  {
    id: "nightly-test-sweep",
    label: "Nightly Test Sweep",
    name: "Nightly Test Sweep",
    schedule_type: "time",
    interval_mins: 1440,
    weekdays: "Su,Mo,Tu,We,Th,Fr,Sa",
    run_at: "02:00",
    gate_script: "",
    thread_mode: "fresh",
    workspace_mode: "worktree",
    webhook_filter: "",
    coalesce_secs: 0,
    prompt:
      "Run the full test suite and typechecker, diagnose any regressions or flaky tests, and propose a minimal verified fix.",
  },
  {
    id: "ci-failure-watcher",
    label: "CI Failure Watcher",
    name: "CI Failure Watcher",
    schedule_type: "webhook",
    interval_mins: 60,
    weekdays: "",
    run_at: "",
    gate_script: "",
    thread_mode: "new",
    workspace_mode: "worktree",
    webhook_filter: "conclusion==failure",
    coalesce_secs: 45,
    prompt:
      "Inspect the failing CI workflow run from the webhook payload, reproduce the failure locally, and draft a targeted fix with verification output.",
  },
];

const SCHEDULE_META_STORAGE_KEY = "duet.schedules.meta.v1";

function loadScheduleMetaCache(): Record<string, ScheduleExtendedFields> {
  try {
    const raw = localStorage.getItem(SCHEDULE_META_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, ScheduleExtendedFields>;
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {}
  return {};
}

function saveScheduleMetaCache(map: Record<string, ScheduleExtendedFields>): void {
  try {
    localStorage.setItem(SCHEDULE_META_STORAGE_KEY, JSON.stringify(map));
  } catch {}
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
  const [saving, setSaving] = createSignal(false);
  const [saveMsg, setSaveMsg] = createSignal<{ ok: boolean; text: string } | null>(null);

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

  // Keybinds recorder, V2 chords/when-clauses & JSON export/import
  const [recordingId, setRecordingId] = createSignal<KeybindActionId | null>(null);
  const [recordingExtraId, setRecordingExtraId] = createSignal<KeybindActionId | null>(null);
  const [keyFilter, setKeyFilter] = createSignal("");
  const [kbVersion, setKbVersion] = createSignal(0);
  const [kbImportOpen, setKbImportOpen] = createSignal(false);
  const [kbImportDraft, setKbImportDraft] = createSignal("");
  const [kbImportError, setKbImportError] = createSignal("");
  const [kbWhenOpenId, setKbWhenOpenId] = createSignal<KeybindActionId | null>(null);
  const keyConflicts = createMemo(() => {
    kbVersion();
    return findKeybindConflicts(props.keybinds, loadKeybindsV2().extraBindings);
  });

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
  const [confirmWipeIntegId, setConfirmWipeIntegId] = createSignal("");
  const [confirmDeleteConnId, setConfirmDeleteConnId] = createSignal("");
  const [confirmDeleteProvId, setConfirmDeleteProvId] = createSignal("");
  const [confirmDeleteSchId, setConfirmDeleteSchId] = createSignal("");
  const [integDraft, setIntegDraft] = createSignal<Partial<AppSettings>>({});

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

  // Multi-Instance Providers & Discovered Agent MCPs (Connections tab)
  const [providerInstances, setProviderInstances] = createSignal<ProviderInstanceRecord[]>([]);
  const [addingInstance, setAddingInstance] = createSignal(false);
  const [editingInstId, setEditingInstId] = createSignal("");
  const [instDriver, setInstDriver] = createSignal("codex");
  const [instName, setInstName] = createSignal("");
  const [instLabel, setInstLabel] = createSignal("");
  const [instColor, setInstColor] = createSignal("#38bdf8");
  const [instShadowHome, setInstShadowHome] = createSignal("");
  const [instCliArgs, setInstCliArgs] = createSignal("");
  const [instModel, setInstModel] = createSignal("");
  const [discoveredMcps, setDiscoveredMcps] = createSignal<DiscoveredMcpServer[]>([]);
  const [adoptingMcpKey, setAdoptingMcpKey] = createSignal("");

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

  // Schedules (rich builder, editor, starter templates & webhook deliveries inspector)
  const [schedules, setSchedules] = createSignal<RichScheduleRecord[]>([]);
  const [schExtendedCache, setSchExtendedCache] = createSignal<Record<string, ScheduleExtendedFields>>(
    loadScheduleMetaCache(),
  );
  const [editingSchId, setEditingSchId] = createSignal<string | null>(null);
  const [schName, setSchName] = createSignal("");
  const [schWorkspace, setSchWorkspace] = createSignal<string>(props.workspaces[0] || "main");
  const [schProvider, setSchProvider] = createSignal<string>("");
  const [schModel, setSchModel] = createSignal<string>("");
  const [schWorkflow, setSchWorkflow] = createSignal<string>("quick");
  const [schPrompt, setSchPrompt] = createSignal("");
  const [schType, setSchType] = createSignal<ScheduleTypeMode>("interval");
  const [schMins, setSchMins] = createSignal(60);
  const [schWeekdays, setSchWeekdays] = createSignal<string>("Mo,Tu,We,Th,Fr");
  const [schRunAt, setSchRunAt] = createSignal<string>("09:00");
  const [schGateScript, setSchGateScript] = createSignal<string>("");
  const [schThreadMode, setSchThreadMode] = createSignal<ScheduleThreadMode>("new");
  const [schTargetRunId, setSchTargetRunId] = createSignal<string>("");
  const [schWorkspaceMode, setSchWorkspaceMode] = createSignal<ScheduleWorkspaceMode>("checkout");
  const [schWebhookSecret, setSchWebhookSecret] = createSignal<string>("");
  const [schWebhookFilter, setSchWebhookFilter] = createSignal<string>("");
  const [schCoalesceSecs, setSchCoalesceSecs] = createSignal<number>(0);
  const [schSaving, setSchSaving] = createSignal(false);
  const [workflowsList, setWorkflowsList] = createSignal<WorkflowFileInfo[]>([]);
  const [deliveriesSchId, setDeliveriesSchId] = createSignal<string | null>(null);
  const [deliveriesMap, setDeliveriesMap] = createSignal<Record<string, ScheduleDeliveryItem[]>>({});
  const [deliveriesLoading, setDeliveriesLoading] = createSignal(false);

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

  const mergeScheduleWithMeta = (item: RichScheduleRecord): RichScheduleRecord => {
    const cached = schExtendedCache()[item.id];
    if (!cached) return item;
    return {
      ...cached,
      ...item,
      schedule_type: item.schedule_type || cached.schedule_type || "interval",
      weekdays: item.weekdays ?? cached.weekdays ?? "",
      run_at: item.run_at ?? cached.run_at ?? "",
      gate_script: item.gate_script ?? cached.gate_script ?? "",
      thread_mode: item.thread_mode || cached.thread_mode || "new",
      target_run_id: item.target_run_id ?? cached.target_run_id ?? "",
      workspace_mode: item.workspace_mode || cached.workspace_mode || "checkout",
      webhook_secret: item.webhook_secret ?? cached.webhook_secret ?? "",
      webhook_filter: item.webhook_filter ?? cached.webhook_filter ?? "",
      coalesce_secs: item.coalesce_secs ?? cached.coalesce_secs ?? 0,
    };
  };

  const loadSchedules = async () => {
    try {
      const list = (await api.schedulesList()) as RichScheduleRecord[];
      setSchedules(list.map(mergeScheduleWithMeta));
    } catch {}
  };

  const loadWorkflowsList = async () => {
    try {
      setWorkflowsList(await api.workflows());
    } catch {}
  };

  const resetScheduleForm = () => {
    setEditingSchId(null);
    setSchName("");
    setSchWorkspace(props.workspaces[0] || "main");
    setSchProvider("");
    setSchModel("");
    setSchWorkflow("quick");
    setSchPrompt("");
    setSchType("interval");
    setSchMins(60);
    setSchWeekdays("Mo,Tu,We,Th,Fr");
    setSchRunAt("09:00");
    setSchGateScript("");
    setSchThreadMode("new");
    setSchTargetRunId("");
    setSchWorkspaceMode("checkout");
    setSchWebhookSecret("");
    setSchWebhookFilter("");
    setSchCoalesceSecs(0);
  };

  const startEditSchedule = (raw: RichScheduleRecord) => {
    const s = mergeScheduleWithMeta(raw);
    setEditingSchId(s.id);
    setSchName(s.name || "");
    setSchWorkspace(s.workspace || props.workspaces[0] || "main");
    setSchProvider(s.provider || "");
    setSchModel(s.model || "");
    setSchWorkflow(s.workflow || "quick");
    setSchPrompt(s.prompt || "");
    const st = (s.schedule_type as ScheduleTypeMode) || "interval";
    setSchType(st === "time" || st === "once" || st === "webhook" ? st : "interval");
    setSchMins(Math.max(1, s.interval_mins || 60));
    setSchWeekdays(s.weekdays || "Mo,Tu,We,Th,Fr");
    setSchRunAt(s.run_at || (st === "time" ? "09:00" : ""));
    setSchGateScript(s.gate_script || "");
    const tm = (s.thread_mode as ScheduleThreadMode) || "new";
    setSchThreadMode(tm === "continue" || tm === "fresh" ? tm : "new");
    setSchTargetRunId(s.target_run_id || "");
    setSchWorkspaceMode(s.workspace_mode === "worktree" ? "worktree" : "checkout");
    setSchWebhookSecret(s.webhook_secret || "");
    setSchWebhookFilter(s.webhook_filter || "");
    setSchCoalesceSecs(Number(s.coalesce_secs || 0));
  };

  const toggleScheduleWeekday = (code: string) => {
    const current = schWeekdays()
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const has = current.includes(code);
    const next = has ? current.filter((x) => x !== code) : [...current, code];
    const ordered = SCHEDULE_WEEKDAYS.map((d) => d.code).filter((c) => next.includes(c));
    setSchWeekdays(ordered.join(","));
  };

  const applyScheduleTemplate = (tplId: string) => {
    const tpl = SCHEDULE_STARTER_TEMPLATES.find((x) => x.id === tplId);
    if (!tpl) return;
    setEditingSchId(null);
    setSchName(tpl.name);
    setSchType(tpl.schedule_type);
    setSchMins(tpl.interval_mins);
    setSchWeekdays(tpl.weekdays);
    setSchRunAt(tpl.run_at);
    setSchGateScript(tpl.gate_script);
    setSchThreadMode(tpl.thread_mode);
    setSchWorkspaceMode(tpl.workspace_mode);
    setSchWebhookFilter(tpl.webhook_filter);
    setSchCoalesceSecs(tpl.coalesce_secs);
    setSchPrompt(tpl.prompt);
  };

  const submitScheduleForm = async () => {
    if (!schPrompt().trim()) return;
    setSchSaving(true);
    setSaveMsg(null);
    const ws = schWorkspace() || props.workspaces[0] || "main";
    const cwd = props.workspaceDirs[ws] || ".";
    const provider = schProvider().trim() || props.defaultProvider;
    const extended: ScheduleExtendedFields = {
      schedule_type: schType(),
      weekdays: schType() === "time" ? schWeekdays() : "",
      run_at: schType() === "time" || schType() === "once" ? schRunAt().trim() : "",
      gate_script: schGateScript().trim(),
      thread_mode: schThreadMode(),
      target_run_id: schThreadMode() === "continue" ? schTargetRunId().trim() : "",
      workspace_mode: schWorkspaceMode(),
      webhook_secret: schType() === "webhook" ? schWebhookSecret().trim() : "",
      webhook_filter: schType() === "webhook" ? schWebhookFilter().trim() : "",
      coalesce_secs: schType() === "webhook" ? Math.max(0, Number(schCoalesceSecs()) || 0) : 0,
    };
    const fullPayload = {
      name: schName().trim() || "Recurring Check",
      workspace: ws,
      workflow: schWorkflow().trim() || "quick",
      provider,
      model: schModel().trim(),
      prompt: schPrompt().trim(),
      cwd,
      interval_mins: Math.max(1, Number(schMins()) || 60),
      ...extended,
    };
    try {
      const editId = editingSchId();
      const cacheEntry: ScheduleExtendedFields = { ...extended, webhook_secret: "" };
      if (editId) {
        await api.scheduleUpdate(editId, fullPayload);
        const nextCache = { ...schExtendedCache(), [editId]: cacheEntry };
        setSchExtendedCache(nextCache);
        saveScheduleMetaCache(nextCache);
        notifyUser(`Updated schedule "${fullPayload.name}".`);
      } else {
        const created = await api.scheduleCreate({
          name: fullPayload.name,
          workspace: fullPayload.workspace,
          workflow: fullPayload.workflow,
          provider: fullPayload.provider,
          model: fullPayload.model,
          prompt: fullPayload.prompt,
          cwd: fullPayload.cwd,
          interval_mins: fullPayload.interval_mins,
        });
        if (created?.id) {
          await api.scheduleUpdate(created.id, fullPayload);
          const nextCache = { ...schExtendedCache(), [created.id]: cacheEntry };
          setSchExtendedCache(nextCache);
          saveScheduleMetaCache(nextCache);
        }
        notifyUser(`Created schedule "${fullPayload.name}".`);
      }
      resetScheduleForm();
      await loadSchedules();
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : "Failed saving schedule", false);
    } finally {
      setSchSaving(false);
    }
  };

  const toggleScheduleDeliveries = async (id: string) => {
    if (deliveriesSchId() === id) {
      setDeliveriesSchId(null);
      return;
    }
    setDeliveriesSchId(id);
    setDeliveriesLoading(true);
    try {
      const res = await api.scheduleDeliveries(id);
      setDeliveriesMap((prev) => ({
        ...prev,
        [id]: (res.deliveries ?? []) as ScheduleDeliveryItem[],
      }));
    } catch {
      setDeliveriesMap((prev) => ({ ...prev, [id]: [] }));
    } finally {
      setDeliveriesLoading(false);
    }
  };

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

  // Multi-Instance Providers & Discovered Agent MCP loaders & actions
  const loadProviderInstances = async () => {
    try {
      const res = await api.providerInstancesList();
      setProviderInstances(res.instances ?? []);
    } catch {}
  };

  const resetInstanceForm = () => {
    setEditingInstId("");
    setInstDriver("codex");
    setInstName("");
    setInstLabel("");
    setInstColor("#38bdf8");
    setInstShadowHome("");
    setInstCliArgs("");
    setInstModel("");
  };

  const startEditInstance = (inst: ProviderInstanceRecord) => {
    setEditingInstId(inst.id);
    setInstDriver(inst.driver || "codex");
    setInstName(inst.display_name || "");
    setInstLabel(inst.instance_label || "");
    setInstColor(inst.accent_color || "#38bdf8");
    setInstShadowHome(inst.shadow_home || "");
    setInstCliArgs(inst.cli_args || "");
    setInstModel(inst.model || "");
    setAddingInstance(true);
  };

  const submitProviderInstance = async () => {
    if (!instName().trim()) return;
    setSaving(true);
    try {
      await api.providerInstancesUpsert({
        id: editingInstId() || undefined,
        driver: instDriver(),
        display_name: instName().trim(),
        instance_label: instLabel().trim(),
        accent_color: instColor().trim(),
        shadow_home: instShadowHome().trim(),
        cli_args: instCliArgs().trim(),
        model: instModel().trim(),
      });
      notifyUser(
        editingInstId()
          ? `Updated provider instance "${instName().trim()}".`
          : `Added provider instance "${instName().trim()}".`,
      );
      resetInstanceForm();
      setAddingInstance(false);
      await loadProviderInstances();
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : "Failed saving provider instance", false);
    } finally {
      setSaving(false);
    }
  };

  const deleteProviderInstance = async (id: string, name: string) => {
    setSaving(true);
    try {
      await api.providerInstancesDelete(id);
      notifyUser(`Removed provider instance "${name}".`);
      await loadProviderInstances();
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : "Failed removing provider instance", false);
    } finally {
      setSaving(false);
    }
  };

  const loadDiscoveredMcps = async () => {
    try {
      const res = await api.mcpDiscovered();
      setDiscoveredMcps(res.servers ?? []);
    } catch {}
  };

  const adoptDiscoveredMcp = async (srv: DiscoveredMcpServer) => {
    const key = `${srv.source}:${srv.name}`;
    setAdoptingMcpKey(key);
    try {
      await api.connectionSave({
        kind: "mcp",
        name: srv.name,
        enabled: true,
        command: srv.command || "",
        args: srv.args || "",
        endpoint: srv.endpoint || "",
        scope: "global",
      });
      await loadConnections();
      notifyUser(`Adopted MCP server "${srv.name}" from ${srv.source}.`);
    } catch (err) {
      notifyUser(err instanceof Error ? err.message : `Failed adopting ${srv.name}`, false);
    } finally {
      setAdoptingMcpKey("");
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

  // Keybinds Export / Import helpers
  const handleExportKeybinds = () => {
    const json = exportKeybindsJson(props.keybinds);
    try {
      void navigator.clipboard?.writeText(json);
    } catch {}
    try {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "duet-keybinds.json";
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {}
    notifyUser("Exported keybinds JSON (downloaded & copied to clipboard).");
  };

  const handleImportKeybinds = () => {
    const res = importKeybindsJson(kbImportDraft());
    if (!res.ok || !res.config) {
      setKbImportError(res.error || "Invalid keybinds JSON");
      return;
    }
    for (const def of KEYBIND_DEFS) {
      const nextChord = res.config.bindings[def.id];
      if (typeof nextChord === "string") {
        props.onUpdateKeybind(def.id, nextChord);
      }
    }
    setKbVersion((v) => v + 1);
    setKbImportError("");
    setKbImportOpen(false);
    setKbImportDraft("");
    notifyUser("Imported keybinds configuration.");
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
  const [confirmResetKb, setConfirmResetKb] = createSignal(false);
  let confirmRemoveWsTimer: number | undefined;
  let confirmResetKbTimer: number | undefined;
  let searchHighlightTimer: number | undefined;

  onCleanup(() => {
    if (confirmRemoveWsTimer !== undefined) window.clearTimeout(confirmRemoveWsTimer);
    if (confirmResetKbTimer !== undefined) window.clearTimeout(confirmResetKbTimer);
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
        const mappedTab = normalizeSettingsTab(props.initialTab);
        if (mappedTab) setTab(mappedTab);
        setSaveMsg(null);
        setRecordingId(null);
        setRecordingExtraId(null);
        setAddingConn(false);
        setAddMenuOpen(false);
        setEditingIntegId("");
        setIntegDraft({});
        setConfirmDeleteSecretKey("");
        setConfirmWipeIntegId("");
        setConfirmDeleteConnId("");
        setConfirmDeleteProvId("");
        setConfirmDeleteSchId("");
        setConfirmRemoveWs("");
        setConfirmResetKb(false);
        // Lightweight settings fetch only; heavy tabs lazy-load on visit
        void loadAppSettings();
        if (detectedEditors().length === 0) void loadDetectedEditors();
        return attachModalFocusTrap(settingsDialogRef);
      } else {
        clearArchiveSearchTimer();
        setRecordingId(null);
        setRecordingExtraId(null);
        setEditingIntegId("");
        setIntegDraft({});
        setConfirmDeleteSecretKey("");
        setConfirmWipeIntegId("");
        setConfirmDeleteConnId("");
        setConfirmDeleteProvId("");
        setConfirmDeleteSchId("");
        setConfirmRemoveWs("");
        setConfirmResetKb(false);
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
        void loadConnections();
      } else if (t === "connections") {
        void loadConnections();
        void loadProviderInstances();
        void loadDiscoveredMcps();
        if (discoveredTools().length === 0) void loadDiscovery(false);
      } else if (t === "schedules") {
        void loadSchedules();
        void loadWorkflowsList();
      } else if (t === "secrets") {
        void loadSecrets();
      } else if (t === "archive") {
        void loadArchivedRuns();
      } else if (t === "workflows") {
        void loadWorkflowQuestions();
      }
    },
  );

  // Capture key chord when recording a custom primary or alternate keybind
  createEffect(
    () => ({ primary: recordingId(), extra: recordingExtraId() }),
    ({ primary, extra }) => {
      const activeId = primary || extra;
      if (!activeId) return;
      const isExtra = Boolean(!primary && extra);
      const onCapture = (e: KeyboardEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (e.key === "Escape") {
          setRecordingId(null);
          setRecordingExtraId(null);
          return;
        }
        const chord = eventToChord(e);
        if (!chord) return;
        if (isExtra) {
          addExtraBinding(activeId, chord);
          setKbVersion((v) => v + 1);
          setRecordingExtraId(null);
        } else {
          props.onUpdateKeybind(activeId, chord);
          setKbVersion((v) => v + 1);
          setRecordingId(null);
        }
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

      const wasEditing = Boolean(editingConnId());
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
      setSaveMsg({ ok: true, text: wasEditing ? "Connection updated." : "Connection saved." });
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
      provider:
        builtinProviders().length +
        all.filter((c) => c.kind === "provider").length +
        providerInstances().length,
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

  const closeIntegrationDrawer = () => {
    setEditingIntegId("");
    setIntegDraft({});
  };

  const openIntegrationDrawer = (id: string) => {
    if (editingIntegId() === id) {
      closeIntegrationDrawer();
      return;
    }
    const s = appSettings();
    setConfirmWipeIntegId("");
    if (id === "github") {
      setIntegDraft({ github_token: s.github_token || "", github_repos: s.github_repos || "" });
    } else if (id === "linear") {
      setIntegDraft({ linear_api_key: s.linear_api_key || "", linear_team_key: s.linear_team_key || "" });
    } else if (id === "gitlab") {
      setIntegDraft({ gitlab_url: s.gitlab_url || "https://gitlab.com", gitlab_token: s.gitlab_token || "" });
    } else if (id === "jira") {
      setIntegDraft({ jira_url: s.jira_url || "", jira_email: s.jira_email || "", jira_token: s.jira_token || "" });
    } else if (id === "telegram") {
      setIntegDraft({ telegram_bot_token: s.telegram_bot_token || "", telegram_chat_id: s.telegram_chat_id || "" });
    } else if (id === "discord") {
      setIntegDraft({
        discord_bot_token: s.discord_bot_token || "",
        discord_channel_id: s.discord_channel_id || "",
        discord_webhook_url: s.discord_webhook_url || "",
      });
    } else if (id === "webhook-trigger") {
      setIntegDraft({
        webhook_trigger_label: s.webhook_trigger_label || "duet",
        webhook_trigger_secret: s.webhook_trigger_secret || "",
      });
    } else {
      setIntegDraft({});
    }
    setEditingIntegId(id);
  };

  const saveIntegrationPatch = async (id: string, patch: Partial<AppSettings>, note = "Saved ✓") => {
    setIntegBusyId(id);
    setConfirmWipeIntegId("");
    try {
      const ok = await persistAppSettings(patch);
      if (!ok) {
        setIntegStatus(id, false, saveMsg()?.text || "Save failed");
        return;
      }
      setIntegStatus(id, true, note);
      closeIntegrationDrawer();
    } catch (err) {
      setIntegStatus(id, false, err instanceof Error ? err.message : "Save failed");
    } finally {
      setIntegBusyId("");
    }
  };

  const syncIssueTracker = async (id: string, patch?: Partial<AppSettings>) => {
    setIntegBusyId(id);
    try {
      if (patch) {
        const ok = await persistAppSettings(patch);
        if (!ok) {
          setIntegStatus(id, false, saveMsg()?.text || "Save failed");
          return;
        }
      }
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
      if (patch) {
        const ok = await persistAppSettings(patch);
        if (!ok) {
          setIntegStatus(id, false, saveMsg()?.text || "Save failed");
          return;
        }
      }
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
      sub: "Agent defaults, composer behavior, guardrails, auto-settle, notifications, and localization.",
    },
    appearance: {
      title: "Layout & Theme",
      sub: "Visual Theme Studio, appearance mode, sidebar mode, column widths, themes, and motion.",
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
          data-recording-keybind={recordingId() || recordingExtraId() ? "true" : undefined}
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
                  <Show when={connections().length > 0}>
                    <span class="nav-count">{connections().length}</span>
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
                  <Show when={schedules().length > 0}>
                    <span class="nav-count">{schedules().length}</span>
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
                  <Show when={tab() === "connections"}>
                    <button
                      type="button"
                      class="mini-btn"
                      title="Re-probe provider availability and auth status"
                      onClick={() => {
                        void refreshProvidersList();
                        void loadDiscovery(false, true);
                        void loadProviderInstances();
                        void loadDiscoveredMcps();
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
                      onClick={() => handleExportKeybinds()}
                    >
                      <IconDownload size={11} /> Export JSON
                    </button>
                    <button
                      type="button"
                      class={`mini-btn ${kbImportOpen() ? "active" : ""}`}
                      onClick={() => {
                        setKbImportOpen((v) => !v);
                        setKbImportError("");
                      }}
                    >
                      Import JSON
                    </button>
                    <button
                      type="button"
                      class={`mini-btn ${confirmResetKb() ? "danger-text" : ""}`}
                      onClick={() => {
                        if (!confirmResetKb()) {
                          setConfirmResetKb(true);
                          if (confirmResetKbTimer !== undefined) window.clearTimeout(confirmResetKbTimer);
                          confirmResetKbTimer = window.setTimeout(() => {
                            confirmResetKbTimer = undefined;
                            setConfirmResetKb(false);
                          }, 4000);
                          return;
                        }
                        if (confirmResetKbTimer !== undefined) {
                          window.clearTimeout(confirmResetKbTimer);
                          confirmResetKbTimer = undefined;
                        }
                        setConfirmResetKb(false);
                        props.onResetKeybinds();
                        setKbVersion((v) => v + 1);
                      }}
                    >
                      {confirmResetKb() ? "Confirm reset?" : "Reset defaults"}
                    </button>
                  </Show>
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
                        <strong>Confirm Thread Deletion</strong>
                        <div class="settings-prov-detail">
                          Ask for confirmation before permanently deleting a thread and its history.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={props.appearance.confirmDeleteThread !== false}
                        label="Confirm Thread Deletion"
                        onChange={() =>
                          props.onUpdateAppearance({
                            confirmDeleteThread: props.appearance.confirmDeleteThread === false,
                          })
                        }
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Confirm Settling</strong>
                        <div class="settings-prov-detail">
                          Prompt before settling a thread and cleaning up its temporary worktree.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(props.appearance.confirmSettleThread)}
                        label="Confirm Settling"
                        onChange={() =>
                          props.onUpdateAppearance({
                            confirmSettleThread: !props.appearance.confirmSettleThread,
                          })
                        }
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Confirm Closing Terminals</strong>
                        <div class="settings-prov-detail">
                          Warn before closing an active PTY terminal pane.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(props.appearance.confirmCloseTerminal)}
                        label="Confirm Closing Terminals"
                        onChange={() =>
                          props.onUpdateAppearance({
                            confirmCloseTerminal: !props.appearance.confirmCloseTerminal,
                          })
                        }
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Confirm Unpinning</strong>
                        <div class="settings-prov-detail">
                          Require confirmation before unpinning a pinned thread from the top rail.
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(props.appearance.confirmUnpinThread)}
                        label="Confirm Unpinning"
                        onChange={() =>
                          props.onUpdateAppearance({
                            confirmUnpinThread: !props.appearance.confirmUnpinThread,
                          })
                        }
                      />
                    </div>

                    <div class="settings-opt-row">
                      <div>
                        <strong>Quit Guard</strong>
                        <div class="settings-prov-detail">
                          Protect against accidental app exits while background runs are active.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "direct", label: "Direct" },
                            { id: "hold", label: "Hold" },
                            { id: "double", label: "Double-press" },
                          ] as const
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${(props.appearance.quitGuard ?? "direct") === opt.id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ quitGuard: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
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

                    <div class="settings-opt-row">
                      <div>
                        <strong>Sidebar Mode</strong>
                        <div class="settings-prov-detail">
                          Organize the left threads sidebar as a unified triage Inbox or grouped by Projects.
                        </div>
                      </div>
                      <div class="segmented-group">
                        {(
                          [
                            { id: "inbox", label: "Inbox" },
                            { id: "projects", label: "Projects" },
                          ] as const
                        ).map((opt) => (
                          <button
                            type="button"
                            class={`seg-btn ${(props.appearance.sidebarMode ?? "projects") === opt.id ? "active" : ""}`}
                            onClick={() => props.onUpdateAppearance({ sidebarMode: opt.id })}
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
                                        void api
                                          .connectionToggle(conn().id)
                                          .then(async () => {
                                            await loadConnections();
                                            if (conn().kind === "provider") await refreshProvidersList();
                                          })
                                          .catch((err) =>
                                            notifyUser(
                                              err instanceof Error ? err.message : "Failed toggling connection",
                                              false,
                                            ),
                                          )
                                      }
                                    />
                                    <Show
                                      when={confirmDeleteConnId() === conn().id}
                                      fallback={
                                        <button
                                          type="button"
                                          class="conn-del-btn"
                                          title={`Delete ${conn().name}`}
                                          onClick={() => setConfirmDeleteConnId(conn().id)}
                                        >
                                          ×
                                        </button>
                                      }
                                    >
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                        onClick={() => {
                                          const id = conn().id;
                                          const kind = conn().kind;
                                          setConfirmDeleteConnId("");
                                          void api
                                            .connectionDelete(id)
                                            .then(async () => {
                                              await loadConnections();
                                              if (kind === "provider") await refreshProvidersList();
                                            })
                                            .catch((err) =>
                                              notifyUser(
                                                err instanceof Error ? err.message : "Failed deleting connection",
                                                false,
                                              ),
                                            );
                                        }}
                                      >
                                        Confirm?
                                      </button>
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        onClick={() => setConfirmDeleteConnId("")}
                                      >
                                        Cancel
                                      </button>
                                    </Show>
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
                                      <Show
                                        when={confirmDeleteProvId() === `builtin:${p().id}`}
                                        fallback={
                                          <button
                                            type="button"
                                            class="conn-del-btn"
                                            title={`Remove ${p().label}`}
                                            disabled={saving()}
                                            onClick={() => setConfirmDeleteProvId(`builtin:${p().id}`)}
                                          >
                                            ×
                                          </button>
                                        }
                                      >
                                        <button
                                          type="button"
                                          class="conn-act-btn"
                                          style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                          disabled={saving()}
                                          onClick={() => {
                                            setConfirmDeleteProvId("");
                                            void deleteBuiltinProvider(p().id, p().label);
                                          }}
                                        >
                                          Confirm?
                                        </button>
                                        <button
                                          type="button"
                                          class="conn-act-btn"
                                          disabled={saving()}
                                          onClick={() => setConfirmDeleteProvId("")}
                                        >
                                          Cancel
                                        </button>
                                      </Show>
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

                  {/* Multi-Instance Providers (Isolated shadow_home / CODEX_HOME profiles) */}
                  <Show when={connFilter() === "all" || connFilter() === "provider"}>
                    <div class="conn-group">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                        <button
                          type="button"
                          class={`conn-group-head conn-group-toggle ${isSectionCollapsed("providerInstances") ? "collapsed" : ""}`}
                          style="flex:1;"
                          onClick={() => toggleConnSection("providerInstances")}
                        >
                          <span class="conn-group-title">
                            <IconChevronDown size={11} class="conn-group-chev" />
                            <span>Multi-Instance Providers</span>
                          </span>
                          <span class="conn-group-meta">
                            {providerInstances().length} isolated profile{providerInstances().length === 1 ? "" : "s"}
                          </span>
                        </button>
                        <button
                          type="button"
                          class="ws-add-pill"
                          onClick={() => {
                            if (addingInstance()) {
                              setAddingInstance(false);
                              resetInstanceForm();
                            } else {
                              resetInstanceForm();
                              setAddingInstance(true);
                            }
                          }}
                        >
                          <Show when={!addingInstance()} fallback={<span>Cancel</span>}>
                            <IconPlus size={11} />
                            <span>Add Instance</span>
                          </Show>
                        </button>
                      </div>
                      <Show when={!isSectionCollapsed("providerInstances")}>
                        <Show when={addingInstance()}>
                          <form
                            class="conn-add-card compact"
                            style="margin-top:6px;margin-bottom:8px;"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void submitProviderInstance();
                            }}
                          >
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                              <strong style="font-size:12px;">
                                {editingInstId() ? "Edit Provider Instance" : "New Multi-Instance Provider"}
                              </strong>
                              <div class="conn-presets">
                                <button
                                  type="button"
                                  class="preset-chip"
                                  onClick={() => {
                                    setInstDriver("codex");
                                    setInstName("Codex Work");
                                    setInstLabel("work");
                                    setInstColor("#38bdf8");
                                    setInstShadowHome("~/.codex-work");
                                  }}
                                >
                                  Codex Work
                                </button>
                                <button
                                  type="button"
                                  class="preset-chip"
                                  onClick={() => {
                                    setInstDriver("claude");
                                    setInstName("Claude Personal");
                                    setInstLabel("personal");
                                    setInstColor("#a78bfa");
                                    setInstShadowHome("~/.claude-personal");
                                  }}
                                >
                                  Claude Personal
                                </button>
                              </div>
                            </div>
                            <div class="conn-form-grid">
                              <div class="conn-form-row3">
                                <select
                                  class="settings-select slim"
                                  aria-label="Provider driver"
                                  value={instDriver()}
                                  onChange={(e) => setInstDriver(e.currentTarget.value)}
                                >
                                  <option value="codex">codex</option>
                                  <option value="claude">claude</option>
                                  <option value="gemini">gemini</option>
                                  <option value="antigravity">antigravity</option>
                                  <option value="opencode">opencode</option>
                                  <option value="pi">pi</option>
                                </select>
                                <input
                                  class="settings-path-input slim"
                                  type="text"
                                  placeholder="Display name (e.g. Codex Work)"
                                  value={instName()}
                                  onInput={(e) => setInstName(e.currentTarget.value)}
                                />
                                <input
                                  class="settings-path-input slim"
                                  type="text"
                                  placeholder="Label badge (e.g. work)"
                                  value={instLabel()}
                                  onInput={(e) => setInstLabel(e.currentTarget.value)}
                                />
                              </div>
                              <div class="conn-form-row2">
                                <input
                                  class="settings-path-input slim mono"
                                  type="text"
                                  placeholder="Isolated shadow_home / CODEX_HOME (e.g. ~/.codex-work)"
                                  value={instShadowHome()}
                                  onInput={(e) => setInstShadowHome(e.currentTarget.value)}
                                />
                                <input
                                  class="settings-path-input slim"
                                  type="text"
                                  placeholder="Extra CLI args (optional)"
                                  value={instCliArgs()}
                                  onInput={(e) => setInstCliArgs(e.currentTarget.value)}
                                />
                              </div>
                              <div class="conn-form-row2">
                                <input
                                  class="settings-path-input slim"
                                  type="text"
                                  placeholder="Default model override (optional)"
                                  value={instModel()}
                                  onInput={(e) => setInstModel(e.currentTarget.value)}
                                />
                                <div style="display:flex;align-items:center;gap:6px;">
                                  <span style="font-size:11px;color:var(--text-muted);">Accent</span>
                                  {["#38bdf8", "#a78bfa", "#34d399", "#fbbf24", "#fb7185"].map((hex) => (
                                    <button
                                      type="button"
                                      aria-label={`Accent ${hex}`}
                                      style={`width:18px;height:18px;border-radius:999px;background:${hex};border:2px solid ${
                                        instColor() === hex ? "var(--text)" : "transparent"
                                      };cursor:pointer;`}
                                      onClick={() => setInstColor(hex)}
                                    />
                                  ))}
                                  <input
                                    class="settings-path-input slim mono"
                                    style="width:86px;"
                                    type="text"
                                    value={instColor()}
                                    onInput={(e) => setInstColor(e.currentTarget.value)}
                                  />
                                </div>
                              </div>
                            </div>
                            <div class="conn-add-foot">
                              <span class="conn-sec-note">
                                Runs the driver CLI with an isolated config directory (<code>CODEX_HOME</code> / <code>CLAUDE_CONFIG_DIR</code>) for multi-account auth.
                              </span>
                              <div style="display:flex;gap:6px;">
                                <button
                                  type="button"
                                  class="mini-btn"
                                  onClick={() => {
                                    setAddingInstance(false);
                                    resetInstanceForm();
                                  }}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  class="primary-btn"
                                  disabled={saving() || !instName().trim()}
                                >
                                  {editingInstId() ? "Update Instance" : "Save Instance"}
                                </button>
                              </div>
                            </div>
                          </form>
                        </Show>
                        <Show
                          when={providerInstances().length > 0}
                          fallback={
                            <div class="conn-empty-row">
                              <span>
                                No multi-instance provider profiles yet. Add one (e.g. Codex Work) to run separate accounts side-by-side.
                              </span>
                            </div>
                          }
                        >
                          <div class="conn-list-card">
                            <For each={providerInstances()} keyed={(inst) => inst.id}>
                              {(inst) => (
                                <div class="conn-row-wrap">
                                  <div class="conn-row">
                                    <span
                                      style={`width:8px;height:8px;border-radius:999px;flex-shrink:0;background:${
                                        inst().accent_color || "var(--accent)"
                                      };`}
                                    />
                                    <ProviderIcon provider={inst().driver} model={inst().model} size={14} />
                                    <strong class="conn-name">{inst().display_name}</strong>
                                    <span class="conn-pill">{inst().driver}</span>
                                    <Show when={inst().instance_label}>
                                      <span
                                        class="conn-pill"
                                        style={`border-color:${inst().accent_color || "var(--border)"};color:${
                                          inst().accent_color || "var(--text-soft)"
                                        };`}
                                      >
                                        {inst().instance_label}
                                      </span>
                                    </Show>
                                    <Show when={inst().model}>
                                      <span class="conn-pill mono">{inst().model}</span>
                                    </Show>
                                    <span
                                      class="conn-meta mono"
                                      title={[inst().shadow_home, inst().cli_args].filter(Boolean).join(" · ")}
                                    >
                                      {inst().shadow_home || "default home"}
                                      {inst().cli_args ? ` · ${inst().cli_args}` : ""}
                                    </span>
                                    <div class="conn-actions">
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        onClick={() => startEditInstance(inst())}
                                      >
                                        Edit
                                      </button>
                                      <Show
                                        when={confirmDeleteProvId() === `inst:${inst().id}`}
                                        fallback={
                                          <button
                                            type="button"
                                            class="conn-del-btn"
                                            title={`Remove ${inst().display_name}`}
                                            disabled={saving()}
                                            onClick={() => setConfirmDeleteProvId(`inst:${inst().id}`)}
                                          >
                                            ×
                                          </button>
                                        }
                                      >
                                        <button
                                          type="button"
                                          class="conn-act-btn"
                                          style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                          disabled={saving()}
                                          onClick={() => {
                                            setConfirmDeleteProvId("");
                                            void deleteProviderInstance(inst().id, inst().display_name);
                                          }}
                                        >
                                          Confirm?
                                        </button>
                                        <button
                                          type="button"
                                          class="conn-act-btn"
                                          disabled={saving()}
                                          onClick={() => setConfirmDeleteProvId("")}
                                        >
                                          Cancel
                                        </button>
                                      </Show>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </For>
                          </div>
                        </Show>
                      </Show>
                    </div>
                  </Show>

                  {/* Found in your agents — 1-click MCP Server Adoption */}
                  <Show when={(connFilter() === "all" || connFilter() === "mcp") && discoveredMcps().length > 0}>
                    <div class="conn-group">
                      <button
                        type="button"
                        class={`conn-group-head conn-group-toggle ${isSectionCollapsed("discoveredMcps") ? "collapsed" : ""}`}
                        onClick={() => toggleConnSection("discoveredMcps")}
                      >
                        <span class="conn-group-title">
                          <IconChevronDown size={11} class="conn-group-chev" />
                          <span>Found in your agents</span>
                        </span>
                        <span class="conn-group-meta">
                          {discoveredMcps().length} discovered MCP{discoveredMcps().length === 1 ? "" : "s"}
                        </span>
                      </button>
                      <Show when={!isSectionCollapsed("discoveredMcps")}>
                        <div class="conn-list-card">
                          <For each={discoveredMcps()}>
                            {(srv) => {
                              const key = `${srv.source}:${srv.name}`;
                              const alreadyAdopted = () =>
                                connections().some(
                                  (c) =>
                                    c.kind === "mcp" &&
                                    c.name.trim().toLowerCase() === srv.name.trim().toLowerCase(),
                                );
                              const summary = () =>
                                srv.endpoint || `${srv.command} ${srv.args}`.trim();
                              return (
                                <div class="conn-row-wrap">
                                  <div class="conn-row">
                                    <span class={alreadyAdopted() ? "t-dot ok" : "t-dot"} />
                                    <strong class="conn-name">{srv.name}</strong>
                                    <span class="conn-pill">{srv.source}</span>
                                    <Show when={srv.transport}>
                                      <span class="conn-pill mono">{srv.transport}</span>
                                    </Show>
                                    <span class="conn-meta mono" title={summary()}>
                                      {summary()}
                                    </span>
                                    <div class="conn-actions">
                                      <Show
                                        when={!alreadyAdopted()}
                                        fallback={
                                          <span class="conn-badge ok">
                                            <IconCheck size={11} /> Adopted
                                          </span>
                                        }
                                      >
                                        <button
                                          type="button"
                                          class="conn-act-btn accent"
                                          disabled={adoptingMcpKey() === key}
                                          onClick={() => void adoptDiscoveredMcp(srv)}
                                        >
                                          {adoptingMcpKey() === key ? "Adopting…" : "Adopt"}
                                        </button>
                                      </Show>
                                    </div>
                                  </div>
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
                                    onClick={() => openIntegrationDrawer("github")}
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
                                    <Show
                                      when={confirmWipeIntegId() === "github"}
                                      fallback={
                                        <button
                                          type="button"
                                          class="conn-del-btn"
                                          title="Clear GitHub API credentials"
                                          onClick={() => setConfirmWipeIntegId("github")}
                                        >
                                          ×
                                        </button>
                                      }
                                    >
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                        disabled={integBusyId() === "github"}
                                        onClick={() =>
                                          void saveIntegrationPatch(
                                            "github",
                                            { github_token: "", github_repos: "" },
                                            "Cleared API config",
                                          )
                                        }
                                      >
                                        Confirm clear?
                                      </button>
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        onClick={() => setConfirmWipeIntegId("")}
                                      >
                                        Cancel
                                      </button>
                                    </Show>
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
                                      github_token: integDraft().github_token || "",
                                      github_repos: integDraft().github_repos || "",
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
                                        value={integDraft().github_token || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                        value={integDraft().github_repos || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                      onClick={() => closeIntegrationDrawer()}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "github"}
                                      onClick={() =>
                                        void syncIssueTracker("github", {
                                          github_token: integDraft().github_token || "",
                                          github_repos: integDraft().github_repos || "",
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
                                    onClick={() => openIntegrationDrawer("linear")}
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
                                    <Show
                                      when={confirmWipeIntegId() === "linear"}
                                      fallback={
                                        <button
                                          type="button"
                                          class="conn-del-btn"
                                          title="Disconnect Linear"
                                          onClick={() => setConfirmWipeIntegId("linear")}
                                        >
                                          ×
                                        </button>
                                      }
                                    >
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                        disabled={integBusyId() === "linear"}
                                        onClick={() =>
                                          void saveIntegrationPatch(
                                            "linear",
                                            { linear_api_key: "", linear_team_key: "" },
                                            "Disconnected",
                                          )
                                        }
                                      >
                                        Confirm?
                                      </button>
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        onClick={() => setConfirmWipeIntegId("")}
                                      >
                                        Cancel
                                      </button>
                                    </Show>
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
                                      linear_api_key: integDraft().linear_api_key || "",
                                      linear_team_key: integDraft().linear_team_key || "",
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
                                        value={integDraft().linear_api_key || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                        value={integDraft().linear_team_key || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                      onClick={() => closeIntegrationDrawer()}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "linear"}
                                      onClick={() =>
                                        void syncIssueTracker("linear", {
                                          linear_api_key: integDraft().linear_api_key || "",
                                          linear_team_key: integDraft().linear_team_key || "",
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
                                    onClick={() => openIntegrationDrawer("gitlab")}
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
                                    <Show
                                      when={confirmWipeIntegId() === "gitlab"}
                                      fallback={
                                        <button
                                          type="button"
                                          class="conn-del-btn"
                                          title="Disconnect GitLab"
                                          onClick={() => setConfirmWipeIntegId("gitlab")}
                                        >
                                          ×
                                        </button>
                                      }
                                    >
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                        disabled={integBusyId() === "gitlab"}
                                        onClick={() =>
                                          void saveIntegrationPatch(
                                            "gitlab",
                                            { gitlab_token: "" },
                                            "Disconnected",
                                          )
                                        }
                                      >
                                        Confirm?
                                      </button>
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        onClick={() => setConfirmWipeIntegId("")}
                                      >
                                        Cancel
                                      </button>
                                    </Show>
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
                                      gitlab_url: integDraft().gitlab_url || "https://gitlab.com",
                                      gitlab_token: integDraft().gitlab_token || "",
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
                                        value={integDraft().gitlab_url || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                        value={integDraft().gitlab_token || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                      onClick={() => closeIntegrationDrawer()}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "gitlab"}
                                      onClick={() =>
                                        void syncIssueTracker("gitlab", {
                                          gitlab_url: integDraft().gitlab_url || "https://gitlab.com",
                                          gitlab_token: integDraft().gitlab_token || "",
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
                                    onClick={() => openIntegrationDrawer("jira")}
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
                                    <Show
                                      when={confirmWipeIntegId() === "jira"}
                                      fallback={
                                        <button
                                          type="button"
                                          class="conn-del-btn"
                                          title="Disconnect Jira"
                                          onClick={() => setConfirmWipeIntegId("jira")}
                                        >
                                          ×
                                        </button>
                                      }
                                    >
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                        disabled={integBusyId() === "jira"}
                                        onClick={() =>
                                          void saveIntegrationPatch(
                                            "jira",
                                            { jira_url: "", jira_email: "", jira_token: "" },
                                            "Disconnected",
                                          )
                                        }
                                      >
                                        Confirm?
                                      </button>
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        onClick={() => setConfirmWipeIntegId("")}
                                      >
                                        Cancel
                                      </button>
                                    </Show>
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
                                      jira_url: integDraft().jira_url || "",
                                      jira_email: integDraft().jira_email || "",
                                      jira_token: integDraft().jira_token || "",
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
                                        value={integDraft().jira_url || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                        value={integDraft().jira_email || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                        value={integDraft().jira_token || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                      onClick={() => closeIntegrationDrawer()}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "jira"}
                                      onClick={() =>
                                        void syncIssueTracker("jira", {
                                          jira_url: integDraft().jira_url || "",
                                          jira_email: integDraft().jira_email || "",
                                          jira_token: integDraft().jira_token || "",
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
                        <span class="conn-group-meta">Home Conductor · {connCounts().bridges}/3 connected</span>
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
                                    onClick={() => openIntegrationDrawer("telegram")}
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
                                    <Show
                                      when={confirmWipeIntegId() === "telegram"}
                                      fallback={
                                        <button
                                          type="button"
                                          class="conn-del-btn"
                                          title="Disconnect Telegram"
                                          onClick={() => setConfirmWipeIntegId("telegram")}
                                        >
                                          ×
                                        </button>
                                      }
                                    >
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                        disabled={integBusyId() === "telegram"}
                                        onClick={() =>
                                          void saveIntegrationPatch(
                                            "telegram",
                                            { telegram_bot_token: "", telegram_chat_id: "" },
                                            "Disconnected",
                                          )
                                        }
                                      >
                                        Confirm?
                                      </button>
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        onClick={() => setConfirmWipeIntegId("")}
                                      >
                                        Cancel
                                      </button>
                                    </Show>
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
                                      telegram_bot_token: integDraft().telegram_bot_token || "",
                                      telegram_chat_id: integDraft().telegram_chat_id || "",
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
                                        value={integDraft().telegram_bot_token || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                        value={integDraft().telegram_chat_id || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                      onClick={() => closeIntegrationDrawer()}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "telegram"}
                                      onClick={() =>
                                        void testMessagingBridge("telegram", {
                                          telegram_bot_token: integDraft().telegram_bot_token || "",
                                          telegram_chat_id: integDraft().telegram_chat_id || "",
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
                                    onClick={() => openIntegrationDrawer("discord")}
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
                                    <Show
                                      when={confirmWipeIntegId() === "discord"}
                                      fallback={
                                        <button
                                          type="button"
                                          class="conn-del-btn"
                                          title="Disconnect Discord"
                                          onClick={() => setConfirmWipeIntegId("discord")}
                                        >
                                          ×
                                        </button>
                                      }
                                    >
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                        disabled={integBusyId() === "discord"}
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
                                        Confirm?
                                      </button>
                                      <button
                                        type="button"
                                        class="conn-act-btn"
                                        onClick={() => setConfirmWipeIntegId("")}
                                      >
                                        Cancel
                                      </button>
                                    </Show>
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
                                      discord_bot_token: integDraft().discord_bot_token || "",
                                      discord_channel_id: integDraft().discord_channel_id || "",
                                      discord_webhook_url: integDraft().discord_webhook_url || "",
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
                                        value={integDraft().discord_bot_token || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                        value={integDraft().discord_channel_id || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                      type="password"
                                      placeholder="https://discord.com/api/webhooks/…"
                                      value={integDraft().discord_webhook_url || ""}
                                      onInput={(e) =>
                                        setIntegDraft((prev) => ({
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
                                      onClick={() => closeIntegrationDrawer()}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      class="mini-btn"
                                      disabled={integBusyId() === "discord"}
                                      onClick={() =>
                                        void testMessagingBridge("discord", {
                                          discord_bot_token: integDraft().discord_bot_token || "",
                                          discord_channel_id: integDraft().discord_channel_id || "",
                                          discord_webhook_url: integDraft().discord_webhook_url || "",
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
                            return `${origin}/api/webhooks/trigger`;
                          };
                          const secretHeaderLine = () => {
                            const sec = (s().webhook_trigger_secret || "").trim();
                            return sec ? `X-Duet-Secret: ${sec}` : "";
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
                                  <Show when={secretHeaderLine()}>
                                    <button
                                      type="button"
                                      class="conn-act-btn quiet"
                                      title="Copy X-Duet-Secret header"
                                      onClick={() => {
                                        void navigator.clipboard?.writeText(secretHeaderLine());
                                        setIntegStatus("webhook-trigger", true, "Copied X-Duet-Secret header ✓");
                                      }}
                                    >
                                      Copy Header
                                    </button>
                                  </Show>
                                  <button
                                    type="button"
                                    class={`conn-act-btn ${isEditing() ? "active" : ""}`}
                                    onClick={() => openIntegrationDrawer("webhook-trigger")}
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
                                      webhook_trigger_label: integDraft().webhook_trigger_label || "duet",
                                      webhook_trigger_secret: integDraft().webhook_trigger_secret || "",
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
                                        value={integDraft().webhook_trigger_label || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
                                            ...prev,
                                            webhook_trigger_label: e.currentTarget.value,
                                          }))
                                        }
                                      />
                                    </label>
                                    <label class="ws-preset-field">
                                      <span>Shared Secret (pass via X-Duet-Secret header)</span>
                                      <input
                                        class="ws-slim-input"
                                        type="password"
                                        placeholder="Optional shared secret"
                                        value={integDraft().webhook_trigger_secret || ""}
                                        onInput={(e) =>
                                          setIntegDraft((prev) => ({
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
                                      onClick={() => closeIntegrationDrawer()}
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

              {/* Tab 5: Scheduled Runs (Rich Builder, Editor, Starter Templates & Deliveries Inspector) */}
              <Show when={tab() === "schedules"}>
                <div class="settings-scroll">
                  {/* Starter Templates */}
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
                    <span style="font-size:11px;color:var(--text-muted);font-weight:500;">
                      Starter templates:
                    </span>
                    <For each={SCHEDULE_STARTER_TEMPLATES}>
                      {(tpl) => (
                        <button
                          type="button"
                          class="preset-chip"
                          onClick={() => applyScheduleTemplate(tpl.id)}
                        >
                          + {tpl.label}
                        </button>
                      )}
                    </For>
                  </div>

                  {/* Create / Edit Schedule Form */}
                  <form
                    class="settings-section-card"
                    style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px;"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitScheduleForm();
                    }}
                  >
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <strong style="font-size:12.5px;">
                        {editingSchId() ? "Edit Schedule" : "New Scheduled Run"}
                      </strong>
                      <Show when={editingSchId()}>
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() => resetScheduleForm()}
                        >
                          Cancel Edit
                        </button>
                      </Show>
                    </div>

                    <div class="conn-form-row3">
                      <label class="ws-preset-field">
                        <span>Name</span>
                        <input
                          class="ws-slim-input"
                          type="text"
                          placeholder="e.g. Daily PR Triage"
                          value={schName()}
                          onInput={(e) => setSchName(e.currentTarget.value)}
                        />
                      </label>
                      <label class="ws-preset-field">
                        <span>Workspace</span>
                        <select
                          class="settings-select slim"
                          value={schWorkspace()}
                          onChange={(e) => setSchWorkspace(e.currentTarget.value)}
                        >
                          <For each={props.workspaces}>
                            {(ws) => (
                              <option value={ws}>{ws === "home" ? "Home" : `/${ws}`}</option>
                            )}
                          </For>
                        </select>
                      </label>
                      <label class="ws-preset-field">
                        <span>Workflow</span>
                        <select
                          class="settings-select slim"
                          value={schWorkflow()}
                          onChange={(e) => setSchWorkflow(e.currentTarget.value)}
                        >
                          <option value="quick">quick (Single turn)</option>
                          <For
                            each={workflowsList().filter(
                              (w) => w.valid && w.workflow?.name && w.workflow.name !== "quick",
                            )}
                          >
                            {(wf) => (
                              <option value={wf.workflow.name}>{wf.workflow.name}</option>
                            )}
                          </For>
                        </select>
                      </label>
                    </div>

                    <div class="conn-form-row2">
                      <label class="ws-preset-field">
                        <span>Provider</span>
                        <select
                          class="settings-select slim"
                          value={schProvider()}
                          onChange={(e) => setSchProvider(e.currentTarget.value)}
                        >
                          <option value="">Default ({props.defaultProvider})</option>
                          <For each={props.providers}>
                            {(p) => <option value={p.id}>{p.label}</option>}
                          </For>
                        </select>
                      </label>
                      <label class="ws-preset-field">
                        <span>Model (optional override)</span>
                        <input
                          class="ws-slim-input mono"
                          type="text"
                          placeholder="Provider default model"
                          value={schModel()}
                          onInput={(e) => setSchModel(e.currentTarget.value)}
                        />
                      </label>
                    </div>

                    {/* Schedule Trigger Type */}
                    <div style="display:flex;flex-direction:column;gap:8px;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                        <span style="font-size:11.5px;font-weight:500;color:var(--text-soft);">
                          Schedule Type
                        </span>
                        <div class="segmented-group">
                          {(
                            [
                              { id: "interval", label: "Every interval" },
                              { id: "time", label: "At a time" },
                              { id: "once", label: "Once" },
                              { id: "webhook", label: "On webhook" },
                            ] as Array<{ id: ScheduleTypeMode; label: string }>
                          ).map((opt) => (
                            <button
                              type="button"
                              class={`seg-btn ${schType() === opt.id ? "active" : ""}`}
                              onClick={() => setSchType(opt.id)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <Show when={schType() === "interval"}>
                        <div style="display:flex;align-items:center;gap:8px;">
                          <span style="font-size:11.5px;color:var(--text-muted);">Run every</span>
                          <input
                            class="settings-path-input tiny"
                            type="number"
                            min={1}
                            value={schMins()}
                            onInput={(e) => setSchMins(Math.max(1, Number(e.currentTarget.value) || 60))}
                          />
                          <span class="tp-tag">minutes</span>
                        </div>
                      </Show>

                      <Show when={schType() === "time"}>
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                          <div style="display:flex;align-items:center;gap:4px;">
                            <For each={SCHEDULE_WEEKDAYS}>
                              {(day) => {
                                const active = () =>
                                  schWeekdays()
                                    .split(",")
                                    .map((x) => x.trim())
                                    .includes(day.code);
                                return (
                                  <button
                                    type="button"
                                    class={`seg-btn ${active() ? "active" : ""}`}
                                    style="border:1px solid var(--border);border-radius:6px;padding:2px 7px;font-size:11px;"
                                    onClick={() => toggleScheduleWeekday(day.code)}
                                  >
                                    {day.label}
                                  </button>
                                );
                              }}
                            </For>
                          </div>
                          <div style="display:flex;align-items:center;gap:6px;">
                            <span style="font-size:11px;color:var(--text-muted);">At</span>
                            <input
                              type="time"
                              class="ws-slim-input mono"
                              style="width:110px;"
                              value={schRunAt() || "09:00"}
                              onInput={(e) => setSchRunAt(e.currentTarget.value)}
                            />
                          </div>
                        </div>
                      </Show>

                      <Show when={schType() === "once"}>
                        <div style="display:flex;align-items:center;gap:8px;">
                          <span style="font-size:11.5px;color:var(--text-muted);">Run once at</span>
                          <input
                            type="datetime-local"
                            class="ws-slim-input mono"
                            style="max-width:220px;"
                            value={schRunAt()}
                            onInput={(e) => setSchRunAt(e.currentTarget.value)}
                          />
                        </div>
                      </Show>

                      <Show when={schType() === "webhook"}>
                        <div class="conn-form-row3">
                          <label class="ws-preset-field">
                            <span>HMAC Secret</span>
                            <input
                              class="ws-slim-input mono"
                              type="password"
                              placeholder="Optional HMAC-SHA256 secret"
                              value={schWebhookSecret()}
                              onInput={(e) => setSchWebhookSecret(e.currentTarget.value)}
                            />
                          </label>
                          <label class="ws-preset-field">
                            <span>JSON Filter</span>
                            <input
                              class="ws-slim-input mono"
                              type="text"
                              placeholder="e.g. conclusion==failure"
                              value={schWebhookFilter()}
                              onInput={(e) => setSchWebhookFilter(e.currentTarget.value)}
                            />
                          </label>
                          <label class="ws-preset-field">
                            <span>Coalesce (secs)</span>
                            <input
                              class="ws-slim-input mono"
                              type="number"
                              min={0}
                              value={schCoalesceSecs()}
                              onInput={(e) =>
                                setSchCoalesceSecs(Math.max(0, Number(e.currentTarget.value) || 0))
                              }
                            />
                          </label>
                        </div>
                        <Show when={schWebhookSecret().trim()}>
                          <div style="font-size:11px;color:var(--text-muted);display:flex;align-items:center;gap:6px;">
                            <span>HMAC secret set:</span>
                            <span class="mono">•••••••••••• (masked)</span>
                          </div>
                        </Show>
                      </Show>
                    </div>

                    {/* Gate Script, Thread Destination & Workspace Mode */}
                    <div class="conn-form-row2">
                      <label class="ws-preset-field">
                        <span>Pre-run Gate Script (optional)</span>
                        <input
                          class="ws-slim-input mono"
                          type="text"
                          placeholder="e.g. git status --porcelain | grep -q ."
                          value={schGateScript()}
                          onInput={(e) => setSchGateScript(e.currentTarget.value)}
                        />
                      </label>
                      <div style="display:flex;flex-direction:column;gap:4px;">
                        <span style="font-size:11px;color:var(--text-muted);">Workspace Mode</span>
                        <div class="segmented-group">
                          {(
                            [
                              { id: "checkout", label: "Checkout" },
                              { id: "worktree", label: "New worktree" },
                            ] as Array<{ id: ScheduleWorkspaceMode; label: string }>
                          ).map((opt) => (
                            <button
                              type="button"
                              class={`seg-btn ${schWorkspaceMode() === opt.id ? "active" : ""}`}
                              onClick={() => setSchWorkspaceMode(opt.id)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span style="font-size:11px;color:var(--text-muted);">Thread Destination</span>
                        <div class="segmented-group">
                          {(
                            [
                              { id: "new", label: "New thread" },
                              { id: "continue", label: "Continue thread" },
                              { id: "fresh", label: "Fresh session" },
                            ] as Array<{ id: ScheduleThreadMode; label: string }>
                          ).map((opt) => (
                            <button
                              type="button"
                              class={`seg-btn ${schThreadMode() === opt.id ? "active" : ""}`}
                              onClick={() => setSchThreadMode(opt.id)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <Show when={schThreadMode() === "continue"}>
                        <input
                          class="ws-slim-input mono"
                          style="width:200px;"
                          type="text"
                          placeholder="Target run ID (optional)"
                          value={schTargetRunId()}
                          onInput={(e) => setSchTargetRunId(e.currentTarget.value)}
                        />
                      </Show>
                    </div>

                    <label class="ws-preset-field">
                      <span>Prompt</span>
                      <textarea
                        class="ws-slim-input"
                        rows={3}
                        placeholder="Prompt to execute automatically when triggered…"
                        value={schPrompt()}
                        onInput={(e) => setSchPrompt(e.currentTarget.value)}
                      />
                    </label>

                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <span class="conn-sec-note">
                        Dir: <code>{props.workspaceDirs[schWorkspace()] || "."}</code>
                      </span>
                      <div style="display:flex;gap:6px;">
                        <Show when={editingSchId()}>
                          <button
                            type="button"
                            class="mini-btn"
                            onClick={() => resetScheduleForm()}
                          >
                            Cancel
                          </button>
                        </Show>
                        <button
                          type="submit"
                          class="primary-btn"
                          disabled={schSaving() || !schPrompt().trim()}
                        >
                          {schSaving()
                            ? "Saving…"
                            : editingSchId()
                              ? "Save Changes"
                              : "Add Schedule"}
                        </button>
                      </div>
                    </div>
                  </form>

                  {/* Configured Schedules List */}
                  <div class="settings-prov-grid">
                    <For
                      each={schedules()}
                      keyed={(s) => s.id}
                      fallback={
                        <div class="files-empty">
                          No scheduled runs yet. Pick a starter template or create one above.
                        </div>
                      }
                    >
                      {(sch) => {
                        const triggerBadge = () => {
                          const s = sch();
                          if (s.schedule_type === "time") {
                            return `${s.weekdays || "Daily"} @ ${s.run_at || "09:00"}`;
                          }
                          if (s.schedule_type === "once") {
                            return `Once ${s.run_at || ""}`.trim();
                          }
                          if (s.schedule_type === "webhook") {
                            return s.webhook_filter ? `Webhook (${s.webhook_filter})` : "On webhook";
                          }
                          return `every ${s.interval_mins}m`;
                        };
                        const deliveriesOpen = () => deliveriesSchId() === sch().id;
                        const deliveries = () => deliveriesMap()[sch().id] ?? [];
                        return (
                          <div class={`settings-prov-card ${sch().enabled ? "active" : ""}`}>
                            <div class="settings-prov-top" style="flex-wrap:wrap;gap:6px;">
                              <span class={sch().enabled ? "t-dot ok" : "t-dot"} />
                              <strong>{sch().name}</strong>
                              <span class="tp-tag">{triggerBadge()}</span>
                              <span class="tp-tag">/{sch().workspace}</span>
                              <Show when={sch().provider}>
                                <span class="tp-tag">{sch().provider}</span>
                              </Show>
                              <Show when={sch().model}>
                                <span class="tp-tag mono">{sch().model}</span>
                              </Show>
                              <Show when={sch().workflow && sch().workflow !== "quick"}>
                                <span class="tp-tag">wf:{sch().workflow}</span>
                              </Show>
                              <Show when={sch().workspace_mode === "worktree"}>
                                <span class="tp-tag">worktree</span>
                              </Show>
                              <Show when={sch().gate_script}>
                                <span class="tp-tag" title={`Gate: ${sch().gate_script}`}>
                                  gate
                                </span>
                              </Show>
                              <span class="spacer" />
                              <button
                                type="button"
                                class="mini-btn"
                                title="Trigger this scheduled prompt immediately"
                                onClick={() => {
                                  const s = sch();
                                  const rawDir = (s.cwd || "").trim();
                                  const dir =
                                    rawDir && rawDir !== "."
                                      ? rawDir
                                      : (props.workspaceDirs[s.workspace] || "").trim();
                                  void api
                                    .createRun({
                                      workflow: s.workflow || "quick",
                                      prompt: s.prompt,
                                      provider: s.provider || props.defaultProvider,
                                      model: s.model || "",
                                      workspace: s.workspace || "main",
                                      cwd: dir,
                                      use_worktree: s.workspace_mode === "worktree",
                                    })
                                    .then(() => {
                                      props.onRefreshRuns?.();
                                      notifyUser(`Triggered "${s.name}" now.`);
                                      void loadSchedules();
                                    })
                                    .catch(() => {});
                                }}
                              >
                                <IconPlay size={10} /> Run now
                              </button>
                              <button
                                type="button"
                                class={`mini-btn ${editingSchId() === sch().id ? "active" : ""}`}
                                onClick={() => startEditSchedule(sch())}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                class={`mini-btn ${deliveriesOpen() ? "active" : ""}`}
                                onClick={() => void toggleScheduleDeliveries(sch().id)}
                              >
                                Deliveries
                              </button>
                              <button
                                type="button"
                                class="mini-btn"
                                onClick={() =>
                                  void api
                                    .scheduleToggle(sch().id)
                                    .then(() => loadSchedules())
                                    .catch((err) =>
                                      notifyUser(
                                        err instanceof Error ? err.message : "Failed toggling schedule",
                                        false,
                                      ),
                                    )
                                }
                              >
                                {sch().enabled ? "Pause" : "Resume"}
                              </button>
                              <Show
                                when={confirmDeleteSchId() === sch().id}
                                fallback={
                                  <button
                                    type="button"
                                    class="mini-btn"
                                    onClick={() => setConfirmDeleteSchId(sch().id)}
                                  >
                                    Delete
                                  </button>
                                }
                              >
                                <button
                                  type="button"
                                  class="mini-btn"
                                  style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                  onClick={() => {
                                    const delId = sch().id;
                                    setConfirmDeleteSchId("");
                                    void api
                                      .scheduleDelete(delId)
                                      .then(() => {
                                        const nextCache = { ...schExtendedCache() };
                                        delete nextCache[delId];
                                        setSchExtendedCache(nextCache);
                                        saveScheduleMetaCache(nextCache);
                                        if (editingSchId() === delId) resetScheduleForm();
                                        void loadSchedules();
                                      })
                                      .catch((err) =>
                                        notifyUser(
                                          err instanceof Error ? err.message : "Failed deleting schedule",
                                          false,
                                        ),
                                      );
                                  }}
                                >
                                  Confirm delete?
                                </button>
                                <button
                                  type="button"
                                  class="mini-btn"
                                  onClick={() => setConfirmDeleteSchId("")}
                                >
                                  Cancel
                                </button>
                              </Show>
                            </div>
                            <div class="settings-prov-detail">{sch().prompt}</div>

                            {/* Webhook Deliveries Inspector */}
                            <Show when={deliveriesOpen()}>
                              <div style="margin-top:8px;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);display:flex;flex-direction:column;gap:6px;">
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                                  <strong style="font-size:11.5px;">Webhook Deliveries Inspector</strong>
                                  <button
                                    type="button"
                                    class="mini-btn"
                                    onClick={() => {
                                      setDeliveriesSchId(null);
                                      void toggleScheduleDeliveries(sch().id);
                                    }}
                                  >
                                    <IconRefresh size={10} /> Refresh
                                  </button>
                                </div>
                                <Show
                                  when={!deliveriesLoading()}
                                  fallback={
                                    <div style="font-size:11px;color:var(--text-muted);">
                                      Loading deliveries…
                                    </div>
                                  }
                                >
                                  <Show
                                    when={deliveries().length > 0}
                                    fallback={
                                      <div style="font-size:11px;color:var(--text-muted);">
                                        No webhook deliveries recorded for this schedule yet.
                                      </div>
                                    }
                                  >
                                    <For each={deliveries()}>
                                      {(d) => (
                                        <div style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:var(--surface);display:flex;flex-direction:column;gap:3px;font-size:11px;">
                                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                            <span class={`t-dot ${d.status === "ok" || d.status === "dispatched" ? "ok" : "err"}`} />
                                            <strong>#{d.id}</strong>
                                            <span class="tp-tag">{d.status}</span>
                                            <span class={`tp-tag ${d.signature_ok ? "" : "err"}`}>
                                              HMAC: {d.signature_ok ? "valid" : "unverified"}
                                            </span>
                                            <Show when={d.run_id}>
                                              <span class="tp-tag mono">run:{d.run_id.slice(0, 8)}</span>
                                            </Show>
                                            <span class="spacer" />
                                            <span style="color:var(--text-muted);font-family:var(--mono);font-size:10px;">
                                              {formatTimePref(d.created_at, { includeDate: true, includeSeconds: true })}
                                            </span>
                                          </div>
                                          <Show when={d.payload_preview}>
                                            <div style="font-family:var(--mono);font-size:10.5px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                              {d.payload_preview}
                                            </div>
                                          </Show>
                                        </div>
                                      )}
                                    </For>
                                  </Show>
                                </Show>
                              </div>
                            </Show>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </Show>

              {/* Tab 6: Interactive Keybind Recorder (V2: Export/Import JSON, Unassign, Alt Chords, When Clauses) */}
              <Show when={tab() === "keys"}>
                <div class="settings-scroll">
                  <Show when={kbImportOpen()}>
                    <div
                      class="settings-section-card"
                      style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px;"
                    >
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                        <strong style="font-size:12px;">Import Keybinds JSON</strong>
                        <label class="mini-btn" style="cursor:pointer;">
                          Load .json file
                          <input
                            type="file"
                            accept=".json,application/json"
                            style="display:none;"
                            onChange={(e) => {
                              const file = e.currentTarget.files?.[0];
                              if (!file) return;
                              void file.text().then((txt) => {
                                setKbImportDraft(txt);
                                setKbImportError("");
                              });
                            }}
                          />
                        </label>
                      </div>
                      <textarea
                        class="ws-slim-input mono"
                        rows={5}
                        placeholder='Paste exported keybinds JSON (version 2 or { "newChat": "Alt+N", ... })'
                        value={kbImportDraft()}
                        onInput={(e) => {
                          setKbImportDraft(e.currentTarget.value);
                          setKbImportError("");
                        }}
                      />
                      <Show when={kbImportError()}>
                        <div class="turn-error">{kbImportError()}</div>
                      </Show>
                      <div style="display:flex;justify-content:flex-end;gap:6px;">
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() => {
                            setKbImportOpen(false);
                            setKbImportError("");
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          class="primary-btn"
                          disabled={!kbImportDraft().trim()}
                          onClick={() => handleImportKeybinds()}
                        >
                          Apply Import
                        </button>
                      </div>
                    </div>
                  </Show>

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
                        kbVersion();
                        const q = keyFilter().trim().toLowerCase();
                        return KEYBIND_DEFS.filter((d) => {
                          if (d.group !== group) return false;
                          if (!q) return true;
                          const allChords = getChordsForAction(d.id, props.keybinds).join(" ").toLowerCase();
                          const whenStr = getWhenClause(d.id).toLowerCase();
                          return (
                            d.label.toLowerCase().includes(q) ||
                            allChords.includes(q) ||
                            formatChord(props.keybinds[d.id] ?? d.defaultChord).toLowerCase().includes(q) ||
                            whenStr.includes(q)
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
                                  const isRecExtra = () => recordingExtraId() === def.id;
                                  const chord = () => props.keybinds[def.id] ?? def.defaultChord;
                                  const extraChords = () => {
                                    kbVersion();
                                    const primary = chord().trim();
                                    return getChordsForAction(def.id, props.keybinds).filter(
                                      (c) => c !== primary,
                                    );
                                  };
                                  const whenVal = () => {
                                    kbVersion();
                                    return getWhenClause(def.id);
                                  };
                                  const isCustom = () => chord() !== def.defaultChord;
                                  const conflictIds = () => keyConflicts().get(def.id) ?? [];
                                  const hasConflict = () => conflictIds().length > 0;
                                  const whenOpen = () => kbWhenOpenId() === def.id || Boolean(whenVal());
                                  return (
                                    <div
                                      class={`key-row ${isRec() || isRecExtra() ? "recording" : ""} ${hasConflict() ? "conflict" : ""}`}
                                      style="flex-direction:column;align-items:stretch;gap:5px;"
                                    >
                                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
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
                                        <div class="key-actions" style="flex-wrap:wrap;">
                                          <Show when={isCustom()}>
                                            <button
                                              type="button"
                                              class="keybind-reset-one"
                                              title={`Reset to default (${formatChord(def.defaultChord)})`}
                                              onClick={() => {
                                                props.onUpdateKeybind(def.id, def.defaultChord);
                                                setKbVersion((v) => v + 1);
                                              }}
                                            >
                                              ↺
                                            </button>
                                          </Show>
                                          <button
                                            type="button"
                                            class={`keybind-btn ${isRec() ? "recording" : ""} ${isCustom() ? "custom" : ""} ${hasConflict() ? "conflict" : ""}`}
                                            title="Click and press a new key combination"
                                            onClick={() => {
                                              setRecordingExtraId(null);
                                              setRecordingId(isRec() ? null : def.id);
                                            }}
                                          >
                                            {isRec() ? "Press keys…" : formatChord(chord())}
                                          </button>
                                          <For each={extraChords()}>
                                            {(altChord) => (
                                              <span
                                                class="tp-tag mono"
                                                style="display:inline-flex;align-items:center;gap:4px;"
                                              >
                                                <span>{formatChord(altChord)}</span>
                                                <button
                                                  type="button"
                                                  style="background:none;border:none;color:inherit;cursor:pointer;padding:0;line-height:1;"
                                                  title={`Remove alternate chord ${formatChord(altChord)}`}
                                                  onClick={() => {
                                                    removeExtraBinding(def.id, altChord);
                                                    setKbVersion((v) => v + 1);
                                                  }}
                                                >
                                                  ×
                                                </button>
                                              </span>
                                            )}
                                          </For>
                                          <button
                                            type="button"
                                            class={`mini-btn ${isRecExtra() ? "active" : ""}`}
                                            style="font-size:10.5px;padding:2px 6px;"
                                            title="Record an additional alternate chord for this action"
                                            onClick={() => {
                                              setRecordingId(null);
                                              setRecordingExtraId(isRecExtra() ? null : def.id);
                                            }}
                                          >
                                            {isRecExtra() ? "Press alt…" : "+ Alt"}
                                          </button>
                                          <Show when={Boolean(chord().trim()) || extraChords().length > 0}>
                                            <button
                                              type="button"
                                              class="mini-btn"
                                              style="font-size:10.5px;padding:2px 6px;"
                                              title="Unassign all chords for this action"
                                              onClick={() => {
                                                unassignAction(def.id, props.keybinds);
                                                props.onUpdateKeybind(def.id, "");
                                                setKbVersion((v) => v + 1);
                                              }}
                                            >
                                              Unassign
                                            </button>
                                          </Show>
                                          <button
                                            type="button"
                                            class={`mini-btn ${whenOpen() ? "active" : ""}`}
                                            style="font-size:10.5px;padding:2px 6px;"
                                            title="Edit optional `when` condition (e.g. !inInput && hasFocusedThread)"
                                            onClick={() =>
                                              setKbWhenOpenId(kbWhenOpenId() === def.id ? null : def.id)
                                            }
                                          >
                                            When
                                          </button>
                                        </div>
                                      </div>
                                      <Show when={whenOpen()}>
                                        <div style="display:flex;align-items:center;gap:6px;">
                                          <span style="font-size:10.5px;color:var(--text-muted);font-family:var(--mono);">
                                            when:
                                          </span>
                                          <input
                                            type="text"
                                            class="ws-slim-input mono"
                                            style="flex:1;font-size:11px;padding:3px 7px;"
                                            placeholder="e.g. !inInput && hasFocusedThread"
                                            value={whenVal()}
                                            onBlur={(e) => {
                                              setWhenClause(def.id, e.currentTarget.value);
                                              setKbVersion((v) => v + 1);
                                            }}
                                            onKeyDown={(e) => {
                                              if (e.key === "Enter") {
                                                setWhenClause(def.id, e.currentTarget.value);
                                                setKbVersion((v) => v + 1);
                                                e.currentTarget.blur();
                                              }
                                            }}
                                          />
                                        </div>
                                      </Show>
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
