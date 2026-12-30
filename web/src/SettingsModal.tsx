import { For, Loading, Show, createEffect, createMemo, createSignal, lazy, onCleanup } from "solid-js";
import type { JSX } from "@solidjs/web";
import { api, getApiTarget, onApiTargetChange } from "./api";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { attachModalFocusTrap } from "./modalFocus";
import { PermissionsPanel } from "./PermissionsPanel";
import { RedactedText } from "./RedactedText";
import { SettingsConnectionsTab } from "./SettingsConnectionsTab";
import { SettingsKeybindsTab } from "./SettingsKeybindsTab";
import {
  SegmentedGroup,
  SettingsConfirmButton,
  SettingsOptRow,
  SettingsSectionCard,
  SettingsSegmentedRow,
  SettingsSelectRow,
  SettingsTextRow,
  SettingsToggleRow,
} from "./SettingsPrimitives";
import { SettingsSchedulesTab } from "./SettingsSchedulesTab";
const WorkflowEditor = lazy(() => import("./WorkflowEditor"), { export: "WorkflowEditor" });
import { playDoneChime } from "./sound";
import { isSpellCheckEnabled } from "./spellcheck";
import {
  type PromptSnippet,
  deletePromptSnippet,
  loadPromptSnippets,
  savePromptSnippet,
} from "./snippets";
import {
  type TimeFormatPref,
  formatTimePref,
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
} from "./icons";
import {
  ACCENTS,
  ALL_WIDTH_PRESETS,
  type AppearanceMode,
  type AppearancePrefs,
  THEMES,
  THREAD_FONT_PRESETS,
  type ThemeId,
  type ThreadLineHeightMode,
  isLightThemeId,
} from "./themes";
import {
  isPowerSettingsTab,
  normalizeInterfaceMode,
  shouldShowSettingsTab,
} from "./progressiveDisclosure";
import {
  PROJECT_COLOR_PRESETS,
  PROJECT_ICON_PRESETS,
} from "./ProjectCreatorModal";
import { workspaceAccentIndex } from "./homeKanban";
import type { KeybindActionId, KeybindMap } from "./keybinds";
import type {
  AppSettings,
  ColumnWidthPreset,
  ExternalEditorItem,
  KnowledgeListResponse,
  ProjectMetaRecord,
  ProviderStatus,
  RepoDuetConfig,
  SecretListResponse,
  SecretTestResponse,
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
  "diagnostics",
  "keys",
]);

function normalizeSettingsTab(raw: string | undefined): SettingsTabId | null {
  if (!raw) return null;
  if (VALID_SETTINGS_TABS.has(raw as SettingsTabId)) return raw as SettingsTabId;
  return null;
}

type GeneralSubTab = "chat" | "safety" | "interface";

interface SettingsSearchEntry {
  id: string;
  tab: SettingsTabId;
  generalSub?: GeneralSubTab;
  label: string;
  sub: string;
  keywords: string;
}

const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  { id: "gen-interface", tab: "general", generalSub: "interface", label: "Interface Mode (Focused / Full)", sub: "General · Interface", keywords: "interface mode focused full simple calm power tools progressive disclosure kanban race worktree" },
  { id: "gen-provider", tab: "general", generalSub: "chat", label: "Default Provider & Effort", sub: "General · Chat", keywords: "provider model default reasoning effort mode plan auto" },
  { id: "gen-chat", tab: "general", generalSub: "chat", label: "Chat & Composer", sub: "General · Chat", keywords: "send shortcut enter mod follow-up queue steer tool calls zen latex math suggest next prompt last message collapse turns wrap code fold lines spell check" },
  { id: "gen-confirm", tab: "general", generalSub: "safety", label: "Confirmations & Guardrails", sub: "General · Safety", keywords: "confirm delete settle terminal unpin quit guard hold double press" },
  { id: "gen-autosettle", tab: "general", generalSub: "safety", label: "Auto-Settle Policies", sub: "General · Safety", keywords: "auto settle inactivity days pr merge strip ai agent credits co-authored" },
  { id: "gen-notify", tab: "general", generalSub: "interface", label: "Notifications & Chimes", sub: "General · Interface", keywords: "notifications sound chime desktop in-app alerts off both" },
  { id: "gen-i18n", tab: "general", generalSub: "interface", label: "Regional & Time", sub: "General · Interface", keywords: "language locale i18n 12h 24h time format screen reader aria" },
  { id: "gen-perms", tab: "general", generalSub: "safety", label: "Permissions & Safety", sub: "General · Safety", keywords: "permissions sandbox dangerous command guard policy allowlist" },
  { id: "gen-prompt", tab: "general", generalSub: "safety", label: "Global System Instructions", sub: "General · Safety", keywords: "system prompt instructions post-edit hook" },
  { id: "gen-compact", tab: "general", generalSub: "interface", label: "Context & Auto-Compaction", sub: "General · Interface", keywords: "compact context threshold stale threads cache ttl" },
  { id: "gen-welcome", tab: "general", generalSub: "interface", label: "Welcome Wizard & Usage Dashboard", sub: "General · Interface", keywords: "onboarding replay welcome wizard usage quotas rate limits spend" },
  { id: "app-studio", tab: "appearance", label: "Visual Theme Studio & Typography", sub: "Layout & Theme", keywords: "theme studio custom css fonts typography contrast glass opacity" },
  { id: "app-mode", tab: "appearance", label: "Appearance Mode", sub: "Layout & Theme", keywords: "system dark light appearance" },
  { id: "app-font-size", tab: "appearance", label: "Reading Ergonomics & Font Sizes", sub: "Layout & Theme", keywords: "font size text thread prose code diff terminal zoom larger smaller compact comfortable scale line height serif reader mode book 640px sepia warm charcoal" },
  { id: "app-layout", tab: "appearance", label: "Column Widths & Color Themes", sub: "Layout & Theme", keywords: "column width presets reading width accent motion scale" },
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
  { id: "diag-mon", tab: "diagnostics", label: "Diagnostics, Resource Monitor & Maintenance", sub: "Diagnostics", keywords: "diagnostics proc cpu ram disk sqlite vacuum worktrees logs browser cache power policy cli path licenses" },
  { id: "keys-bind", tab: "keys", label: "Keybinds, Chords & JSON Export/Import", sub: "Keybinds", keywords: "keybinds shortcuts hotkeys export import json alternate chord unassign when clause" },
];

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

function VcsToolRow(props: {
  available: boolean;
  name: string;
  missingLabel?: string;
  version: string;
  fallbackText: string;
  badgeText: string;
  badgeClass?: string;
}) {
  return (
    <div class="settings-opt-row">
      <div style="min-width:0;">
        <div style="display:flex; align-items:center; gap:7px;">
          <span class={props.available ? "t-dot ok" : "t-dot"} />
          <strong>{props.name}</strong>
          <span class="tp-tag">
            {props.available ? "Detected" : props.missingLabel || "Not found"}
          </span>
        </div>
        <div class="settings-prov-detail vcs-ver-line">
          {props.version || props.fallbackText}
        </div>
      </div>
      <span class={props.badgeClass || "tp-tag"}>{props.badgeText}</span>
    </div>
  );
}

export interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTabId | string;
  focusWorkspace?: string;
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
  onRenameWorkspace?: (oldWs: string, nextName: string) => void;
  onRemoveWorkspace?: (ws: string) => void;
  onMoveWorkspaceOrder: (ws: string, delta: -1 | 1) => void;
  onOpenProjectCreator?: (
    tab?: "open" | "create" | "clone",
    onSelectWorkspace?: (ws: string, dir?: string) => void,
  ) => void;
  onUpdateKeybind: (action: KeybindActionId, chord: string) => void;
  onApplyKeybinds?: (next: KeybindMap) => void;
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

  // Instant full-text settings search, General sub-tab, and per-workspace .duet.dcf status
  const [settingsQuery, setSettingsQuery] = createSignal("");
  const [generalSubTab, setGeneralSubTab] = createSignal<GeneralSubTab>("chat");
  const [repoConfigByWs, setRepoConfigByWs] = createSignal<Record<string, RepoDuetConfig | null>>({});
  const [repoConfigLoadingWs, setRepoConfigLoadingWs] = createSignal<string>("");
  const [detectedEditors, setDetectedEditors] = createSignal<ExternalEditorItem[]>([]);
  const [spellcheckDictHint, setSpellcheckDictHint] = createSignal<string>("");

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      void api
        .health()
        .then((h) => {
          setSpellcheckDictHint(h.spellcheck_dict_available === false ? h.spellcheck_hint || "" : "");
        })
        .catch(() => {});
    },
  );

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

  const [powerTabsExpanded, setPowerTabsExpanded] = createSignal(false);
  const interfaceMode = () => normalizeInterfaceMode(props.appearance.interfaceMode);
  const isTabVisibleInNav = (id: SettingsTabId, badgeCount = 0) => {
    const set = matchingTabSet();
    if (set) return set.has(id);
    return shouldShowSettingsTab({
      tab: id,
      mode: interfaceMode(),
      powerExpanded: powerTabsExpanded(),
      isSearching: Boolean(settingsQuery().trim()),
      activeTab: tab(),
      badgeCount,
    });
  };

  // Workspaces form, inline rename, project metadata & per-row config disclosure
  const [newWsName, setNewWsName] = createSignal("");
  const [newWsDir, setNewWsDir] = createSignal("");
  const [wsAddOpen, setWsAddOpen] = createSignal(false);
  const [expandedWsPreset, setExpandedWsPreset] = createSignal<string | null>(null);
  const [renamingWs, setRenamingWs] = createSignal<string | null>(null);
  const [renamingWsDraft, setRenamingWsDraft] = createSignal("");
  const [projectMetaByWs, setProjectMetaByWs] = createSignal<Record<string, ProjectMetaRecord>>({});

  const loadProjectMeta = async () => {
    try {
      const res = await api.projectMetaList();
      const map: Record<string, ProjectMetaRecord> = {};
      for (const rec of res.projects ?? []) {
        if (rec.workspace) map[rec.workspace] = rec;
      }
      setProjectMetaByWs(map);
    } catch {}
  };

  const updateProjectMeta = (
    ws: string,
    patch: Partial<Pick<ProjectMetaRecord, "icon" | "color" | "worktree_root">>,
  ) => {
    const cur = projectMetaByWs()[ws] ?? {
      workspace: ws,
      icon: "",
      color: "",
      favicon: "",
      pinned: false,
      archived: false,
      custom_title: "",
      scripts_json: "[]",
      defaults_json: "{}",
      worktree_root: "",
    };
    const next: ProjectMetaRecord = { ...cur, ...patch, workspace: ws };
    setProjectMetaByWs((prev) => ({ ...prev, [ws]: next }));
    void api.projectMetaUpsert(next).catch(() => {});
  };

  const commitInlineRenameWs = (oldWs: string) => {
    const raw = renamingWsDraft().trim();
    setRenamingWs(null);
    if (!raw || !props.onRenameWorkspace) return;
    const slug = raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!slug || slug === oldWs) return;
    props.onRenameWorkspace(oldWs, raw);
    if (expandedWsPreset() === oldWs) {
      setExpandedWsPreset(slug);
    }
    const oldMeta = projectMetaByWs()[oldWs];
    if (oldMeta) {
      setProjectMetaByWs((prev) => {
        const next = { ...prev };
        next[slug] = { ...oldMeta, workspace: slug };
        delete next[oldWs];
        return next;
      });
    }
  };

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

  // Workflow "Needs you" Decision Queue
  const [wfQuestions, setWfQuestions] = createSignal<WorkflowQuestionRecord[]>([]);
  const [wfQuestionsLoading, setWfQuestionsLoading] = createSignal(false);
  const [wfSelectedChoice, setWfSelectedChoice] = createSignal<Record<string, string>>({});
  const [wfReasonDraft, setWfReasonDraft] = createSignal<Record<string, string>>({});
  const [wfAnsweringId, setWfAnsweringId] = createSignal("");

  // Prompts library & Arena state
  const [snippets, setSnippets] = createSignal<PromptSnippet[]>(loadPromptSnippets());
  const [snipName, setSnipName] = createSignal("");
  const [snipBody, setSnipBody] = createSignal("");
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
  const loadKnowledgeForWs = async (ws: string, opts?: { preserveMsg?: boolean }) => {
    const seq = ++knowledgeLoadSeq;
    setKnowledgeWs(ws);
    setKnowledgeLoading(true);
    if (!opts?.preserveMsg) setKnowledgeMsg("");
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
      await loadKnowledgeForWs(ws, { preserveMsg: true });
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
    const targetWs = props.workspaces.includes(knowledgeWs())
      ? knowledgeWs()
      : props.workspaces[0] || "home";
    void loadKnowledgeForWs(targetWs);
  };

  // Lightweight sidebar badge counts (tabs own full lists & lazy-load on visit)
  const [schedulesCount, setSchedulesCount] = createSignal(0);
  const [connectionsCount, setConnectionsCount] = createSignal(0);
  const [workflowEditorDirty, setWorkflowEditorDirty] = createSignal(false);

  const confirmLeaveDirtyWorkflow = (actionLabel: string): boolean => {
    if (tab() === "workflows" && workflowEditorDirty()) {
      return window.confirm(
        `You have unsaved workflow edits. Discard them and ${actionLabel}?`,
      );
    }
    return true;
  };

  const requestCloseSettings = () => {
    if (!confirmLeaveDirtyWorkflow("close Settings")) return;
    setWorkflowEditorDirty(false);
    props.onClose();
  };

  const requestSwitchTab = (nextTab: SettingsTabId) => {
    if (nextTab === tab()) return;
    if (!confirmLeaveDirtyWorkflow("switch settings tabs")) return;
    setWorkflowEditorDirty(false);
    setTab(nextTab);
  };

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

  // Read-only per-workspace .duet.dcf config loader & external editors loader
  let repoConfigSeq = 0;
  const loadWorkspaceRepoConfig = async (ws: string | null) => {
    if (!ws || ws === "home") return;
    const seq = ++repoConfigSeq;
    const dir = props.workspaceDirs[ws] || ".";
    setRepoConfigLoadingWs(ws);
    try {
      const cfg = await api.projectConfig(dir);
      if (seq !== repoConfigSeq) return;
      setRepoConfigByWs((prev) => ({ ...prev, [ws]: cfg }));
    } catch {
      if (seq !== repoConfigSeq) return;
      setRepoConfigByWs((prev) => ({ ...prev, [ws]: null }));
    } finally {
      if (seq === repoConfigSeq) setRepoConfigLoadingWs("");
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

  const currentSettingsTargetKey = () => {
    const t = getApiTarget();
    return t ? `${t.id}::${t.url}` : "local";
  };

  let lastPersistedSettings: AppSettings = appSettings();
  let settingsLoaded = false;
  let loadedTargetKey = "";
  let settingsLoadSeq = 0;
  let activeSettingsLoadPromise: Promise<boolean> | null = null;
  let pendingSettingsPatch: Partial<AppSettings> | null = null;
  let activeSettingsSavePromise: Promise<boolean> | null = null;
  let settingsSaveVersion = 0;

  const loadAppSettings = async (): Promise<boolean> => {
    const targetKey = currentSettingsTargetKey();
    const seq = ++settingsLoadSeq;
    const req = (async (): Promise<boolean> => {
      try {
        const s = await api.settingsGet();
        if (seq !== settingsLoadSeq || targetKey !== currentSettingsTargetKey()) {
          return false;
        }
        lastPersistedSettings = s;
        settingsLoaded = true;
        loadedTargetKey = targetKey;
        setAppSettings(pendingSettingsPatch ? { ...s, ...pendingSettingsPatch } : s);
        setGlobalPromptDraft(s.system_prompt || "");
        return true;
      } catch (err) {
        if (seq !== settingsLoadSeq || targetKey !== currentSettingsTargetKey()) {
          return false;
        }
        setSaveMsg({
          ok: false,
          text:
            err instanceof Error
              ? `Failed loading settings: ${err.message}`
              : "Failed loading settings",
        });
        return false;
      } finally {
        if (seq === settingsLoadSeq) {
          activeSettingsLoadPromise = null;
        }
      }
    })();
    activeSettingsLoadPromise = req;
    return req;
  };

  let settingsDialogRef: HTMLDivElement | undefined;
  const [confirmRemoveWs, setConfirmRemoveWs] = createSignal("");
  let confirmRemoveWsTimer: number | undefined;
  let searchHighlightTimer: number | undefined;

  const unsubApiTargetChange = onApiTargetChange(() => {
    settingsLoaded = false;
    loadedTargetKey = "";
    settingsLoadSeq += 1;
    pendingSettingsPatch = null;
    activeSettingsLoadPromise = null;
    if (props.open) {
      void loadAppSettings();
    }
  });

  onCleanup(() => {
    unsubApiTargetChange();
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
    const targetKey = currentSettingsTargetKey();
    if (!settingsLoaded || loadedTargetKey !== targetKey) {
      const loaded = await (activeSettingsLoadPromise ?? loadAppSettings());
      if (!loaded || !settingsLoaded || loadedTargetKey !== currentSettingsTargetKey()) {
        setSaveMsg({
          ok: false,
          text: "Settings could not be loaded from server; save cancelled to avoid overwriting existing secrets.",
        });
        return false;
      }
    }
    const next = { ...appSettings(), ...patch };
    setAppSettings(next);
    pendingSettingsPatch = { ...(pendingSettingsPatch ?? {}), ...patch };
    settingsSaveVersion += 1;
    if (activeSettingsSavePromise) {
      return activeSettingsSavePromise;
    }
    const runTargetKey = currentSettingsTargetKey();
    const run = (async (): Promise<boolean> => {
      let allOk = true;
      try {
        while (pendingSettingsPatch) {
          if (
            !settingsLoaded ||
            loadedTargetKey !== runTargetKey ||
            runTargetKey !== currentSettingsTargetKey()
          ) {
            pendingSettingsPatch = null;
            return false;
          }
          const versionAtStart = settingsSaveVersion;
          const batchPatch = pendingSettingsPatch;
          pendingSettingsPatch = null;
          const snapshot = { ...lastPersistedSettings, ...batchPatch };
          try {
            const saved = await api.settingsSave(snapshot);
            if (runTargetKey !== currentSettingsTargetKey()) {
              return false;
            }
            lastPersistedSettings = saved;
            if (settingsSaveVersion === versionAtStart) {
              setAppSettings(saved);
              props.onSettingsChanged?.(saved);
            }
          } catch (err) {
            allOk = false;
            if (runTargetKey !== currentSettingsTargetKey()) {
              return false;
            }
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
        setExpandedWsPreset(props.focusWorkspace && props.focusWorkspace !== "home" ? props.focusWorkspace : null);
        setRenamingWs(null);
        setSaveMsg(null);
        setConfirmDeleteSecretKey("");
        setConfirmRemoveWs("");
        // Lightweight settings fetch only; heavy tabs lazy-load on visit
        void loadAppSettings();
        if (detectedEditors().length === 0) void loadDetectedEditors();
        const cleanupTrap = attachModalFocusTrap(settingsDialogRef);
        const onRequestCloseSettings = (ev: Event) => {
          if (!confirmLeaveDirtyWorkflow("close Settings")) {
            ev.preventDefault();
          } else {
            setWorkflowEditorDirty(false);
          }
        };
        window.addEventListener("duet:request-close-settings", onRequestCloseSettings);
        return () => {
          window.removeEventListener("duet:request-close-settings", onRequestCloseSettings);
          cleanupTrap();
        };
      } else {
        setWorkflowEditorDirty(false);
        setRenamingWs(null);
        setConfirmDeleteSecretKey("");
        setConfirmRemoveWs("");
      }
    },
  );

  createEffect(
    () => ({ open: props.open, t: tab(), ws: expandedWsPreset() }),
    ({ open, t, ws }) => {
      if (!open || t !== "projects" || !ws || ws === "home") return;
      void loadWorkspaceRepoConfig(ws);
    },
  );

  createEffect(
    () => ({ open: props.open, t: tab() }),
    ({ open, t }) => {
      if (!open) return;
      if (t === "projects") {
        void loadProjectMeta();
      } else if (t === "prompts") {
        loadAnalyticsAndPrompts();
      } else if (t === "vcs") {
        void loadVcsTools();
      } else if (t === "secrets") {
        void loadSecrets();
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
    diagnostics: {
      title: "Diagnostics & Maintenance",
      sub: "Live /proc resource monitor, SQLite VACUUM, storage cleanup, power policy, and CLI PATH.",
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
          if (e.target === e.currentTarget) requestCloseSettings();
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
                            if (entry.tab === "general" && entry.generalSub) {
                              setGeneralSubTab(entry.generalSub);
                            }
                            requestSwitchTab(entry.tab);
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

              <For
                each={
                  [
                    {
                      group: "Essentials",
                      powerGroup: false,
                      items: [
                        { id: "general", label: "General", icon: () => <IconSettings size={13} /> },
                        { id: "appearance", label: "Layout & Theme", icon: () => <IconSparkles size={13} /> },
                        { id: "projects", label: "Workspaces", icon: () => <IconFolder size={13} /> },
                        { id: "connections", label: "Connections", icon: () => <IconGlobe size={13} />, count: connectionsCount },
                        { id: "keys", label: "Keybinds", icon: () => <IconKeyboard size={13} /> },
                      ],
                    },
                    {
                      group: "Power Features",
                      powerGroup: true,
                      items: [
                        {
                          id: "workflows",
                          label: "Workflows",
                          icon: () => <IconSparkles size={13} />,
                          count: () => pendingWorkflowQuestions().length,
                          countStyle: "background:var(--warn-soft);color:var(--warn);",
                        },
                        { id: "schedules", label: "Schedules", icon: () => <IconSliders size={13} />, count: schedulesCount },
                        { id: "prompts", label: "Prompts & Stats", icon: () => <IconFlask size={13} /> },
                        { id: "vcs", label: "VCS", icon: () => <IconBranch size={13} /> },
                        { id: "secrets", label: "Secrets", icon: () => <IconLock size={13} />, count: () => secretsData()?.secrets.length ?? 0 },
                        { id: "diagnostics", label: "Diagnostics", icon: () => <IconInfo size={13} /> },
                      ],
                    },
                  ] as Array<{
                    group: string;
                    powerGroup?: boolean;
                    items: Array<{
                      id: SettingsTabId;
                      label: string;
                      icon: () => JSX.Element;
                      count?: () => number;
                      countStyle?: string;
                    }>;
                  }>
                }
              >
                {(sec) => {
                  const hiddenPowerCount = () =>
                    sec.powerGroup
                      ? sec.items.filter((it) => !isTabVisibleInNav(it.id, it.count ? it.count() : 0)).length
                      : 0;
                  const anyVisible = () =>
                    sec.items.some((it) => isTabVisibleInNav(it.id, it.count ? it.count() : 0));
                  return (
                    <>
                      <Show when={sec.powerGroup && interfaceMode() === "focused" && !matchingTabSet()}>
                        <button
                          type="button"
                          class="settings-nav-disclosure"
                          aria-expanded={powerTabsExpanded() || hiddenPowerCount() === 0 ? "true" : "false"}
                          onClick={() => setPowerTabsExpanded((v) => !v)}
                        >
                          <span>{sec.group}</span>
                          <span class="settings-nav-disclosure-meta">
                            {powerTabsExpanded()
                              ? "▾"
                              : hiddenPowerCount() > 0
                                ? `${hiddenPowerCount()} more ▸`
                                : "▾"}
                          </span>
                        </button>
                      </Show>
                      <Show when={(!sec.powerGroup || interfaceMode() === "full" || Boolean(matchingTabSet())) && anyVisible()}>
                        <div class="settings-nav-group">{sec.group}</div>
                      </Show>
                      <For each={sec.items}>
                        {(it) => (
                          <Show when={isTabVisibleInNav(it.id, it.count ? it.count() : 0)}>
                            <button
                              type="button"
                              class={`settings-nav-btn ${tab() === it.id ? "active" : ""}`}
                              onClick={() => {
                                if (isPowerSettingsTab(it.id)) setPowerTabsExpanded(true);
                                requestSwitchTab(it.id);
                              }}
                            >
                              {it.icon()}
                              <span>{it.label}</span>
                              <Show when={it.count && it.count() > 0}>
                                <span class="nav-count" style={it.countStyle}>
                                  {it.count!()}
                                </span>
                              </Show>
                            </button>
                          </Show>
                        )}
                      </For>
                    </>
                  );
                }}
              </For>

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
                    onClick={() => requestCloseSettings()}
                  >
                    ×
                  </button>
                </div>
              </div>

              {/* Honest Scope Banner: Global Settings vs Per-Project Workspaces tab */}
              <div class="settings-scope-bar">
                <Show
                  when={tab() === "projects"}
                  fallback={
                    <>
                      <span
                        class="status-pill"
                        style="background:var(--surface-3);color:var(--text-soft);border-color:var(--border);font-size:10px;"
                      >
                        Global Settings
                      </span>
                      <span style="font-size:10.5px;color:var(--text-muted);">
                        Applies across all workspaces unless overridden by a repository&apos;s{" "}
                        <code>.duet.dcf</code> file (inspect per workspace in{" "}
                        <button
                          type="button"
                          class="link-inline-btn"
                          style="background:none;border:none;padding:0;color:var(--accent);font:inherit;cursor:pointer;text-decoration:underline;"
                          onClick={() => requestSwitchTab("projects")}
                        >
                          Workspaces
                        </button>
                        ).
                      </span>
                    </>
                  }
                >
                  <span
                    class="status-pill"
                    style="background:var(--accent-soft);color:var(--accent);border-color:var(--focus-border);font-size:10px;"
                  >
                    Per-Project Settings
                  </span>
                  <span style="font-size:10.5px;color:var(--text-muted);">
                    Workspace roots, presets, worktree roots, and read-only repo{" "}
                    <code>.duet.dcf</code> override status.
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

              {/* Tab 1: General (organized into 3 focused sub-tabs) */}
              <Show when={tab() === "general"}>
                <div class="settings-scroll">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;flex-wrap:wrap;">
                    <SegmentedGroup
                      value={generalSubTab()}
                      options={[
                        { id: "chat" as GeneralSubTab, label: "Chat & Composer" },
                        { id: "safety" as GeneralSubTab, label: "Safety & Approvals" },
                        { id: "interface" as GeneralSubTab, label: "Interface & Advanced" },
                      ]}
                      onChange={(id) => setGeneralSubTab(id)}
                    />
                  </div>

                  {/* Sub-tab 1: Chat & Composer */}
                  <Show when={generalSubTab() === "chat"}>
                    <SettingsSectionCard label="Agent Defaults">
                      <SettingsSelectRow
                        title="Default Provider"
                        description="Used automatically for new threads and scheduled runs."
                        value={props.defaultProvider}
                        options={props.providers.map((p) => ({ value: p.id, label: p.label }))}
                        onChange={(val) => void setDefaultProviderInConfig(val)}
                      />
                      <SettingsSegmentedRow
                        title="Default Interaction Mode"
                        description="Plan runs read-only; Auto skips confirmation prompts."
                        value={appSettings().default_mode}
                        options={[
                          { id: "default", label: "Default" },
                          { id: "plan", label: "Plan" },
                          { id: "auto", label: "Auto" },
                        ]}
                        onChange={(m) => void persistAppSettings({ default_mode: m })}
                      />
                      <SettingsSegmentedRow
                        title="Default Reasoning Effort"
                        description={
                          <>Mapped to Claude <code>--effort</code> and Codex reasoning config.</>
                        }
                        value={appSettings().default_effort}
                        options={[
                          { id: "", label: "Auto" },
                          { id: "low", label: "Low" },
                          { id: "medium", label: "Med" },
                          { id: "high", label: "High" },
                        ]}
                        onChange={(ef) => void persistAppSettings({ default_effort: ef })}
                      />
                    </SettingsSectionCard>

                    <SettingsSectionCard label="Chat & Composer">
                      <SettingsSegmentedRow
                        title="Send Shortcut"
                        description="Choose whether pressing Enter sends immediately or requires Mod+Enter."
                        value={props.appearance.sendShortcut ?? "enter"}
                        options={[
                          { id: "enter", label: "Enter" },
                          { id: "mod-enter", label: "⌘/Ctrl+Enter" },
                        ]}
                        onChange={(id) => props.onUpdateAppearance({ sendShortcut: id })}
                      />
                      <SettingsSegmentedRow
                        title="Follow-up Mode"
                        description="Queue follow-ups until the active turn ends, or steer the running agent immediately."
                        value={props.appearance.followUpMode ?? "queue"}
                        options={[
                          { id: "queue", label: "Queue" },
                          { id: "steer", label: "Steer" },
                        ]}
                        onChange={(id) => props.onUpdateAppearance({ followUpMode: id })}
                      />
                      <SettingsToggleRow
                        title="Suggest Next Prompt"
                        description="Show a ghost follow-up prompt chip in the composer after an agent finishes a turn."
                        checked={props.appearance.suggestNextPrompt !== false}
                        onChange={() =>
                          props.onUpdateAppearance({
                            suggestNextPrompt: props.appearance.suggestNextPrompt === false,
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Spell Check"
                        description="Enable native OS/browser spell checking and quick typo fixes in the composer and prose editors (code blocks stay unchecked)."
                        checked={props.appearance.spellcheck !== false}
                        onChange={() =>
                          props.onUpdateAppearance({
                            spellcheck: props.appearance.spellcheck === false,
                          })
                        }
                      />
                      <Show when={props.appearance.spellcheck !== false && spellcheckDictHint()}>
                        <div class="settings-prov-detail" style="margin:-4px 0 8px;padding:6px 10px;border-radius:6px;border:1px solid var(--border);background:var(--surface-2, var(--surface));font-size:11px;">
                          OS dictionary not detected — built-in quick-fix bar is active. {spellcheckDictHint()}
                        </div>
                      </Show>
                    </SettingsSectionCard>

                    <SettingsSectionCard label="Transcript & Code Display">
                      <SettingsSegmentedRow
                        title="Tool Calls in Chat"
                        description="Show every tool card, collapse successful reads/checks, or use minimal Zen transcript mode."
                        value={props.appearance.toolVisibility ?? "all"}
                        options={[
                          { id: "all", label: "Show all" },
                          { id: "hide_ok", label: "Hide successful" },
                          { id: "zen", label: "Zen" },
                        ]}
                        onChange={(id) => props.onUpdateAppearance({ toolVisibility: id })}
                      />
                      <SettingsToggleRow
                        title="Open Threads at Last Message"
                        description="Jump directly to the newest turn when focusing an existing conversation."
                        checked={props.appearance.openAtLastMessage !== false}
                        onChange={() =>
                          props.onUpdateAppearance({
                            openAtLastMessage: props.appearance.openAtLastMessage === false,
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Render LaTeX Math"
                        description={
                          <>Typeset inline <code>$...$</code> and display <code>$$...$$</code> equations with KaTeX.</>
                        }
                        checked={props.appearance.renderMath !== false}
                        onChange={() =>
                          props.onUpdateAppearance({
                            renderMath: props.appearance.renderMath === false,
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Collapse Older Turns"
                        description="Fold earlier completed turns into 1-line summaries so long threads read like an outline (click any turn to expand)."
                        checked={Boolean(props.appearance.autoCollapseOldTurns)}
                        onChange={() =>
                          props.onUpdateAppearance({
                            autoCollapseOldTurns: !props.appearance.autoCollapseOldTurns,
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Wrap Code Blocks by Default"
                        description="Soft-wrap long lines inside markdown code blocks to avoid horizontal scrolling."
                        checked={Boolean(props.appearance.codeWrapDefault)}
                        onChange={() =>
                          props.onUpdateAppearance({
                            codeWrapDefault: !props.appearance.codeWrapDefault,
                          })
                        }
                      />
                      <SettingsSegmentedRow
                        title="Auto-Fold Long Code Blocks"
                        description="Collapse code fences longer than N lines until clicked (Off shows full blocks)."
                        value={props.appearance.codeFoldLines ?? 44}
                        options={[
                          { id: 0, label: "Off" },
                          { id: 24, label: "24L" },
                          { id: 44, label: "44L" },
                          { id: 80, label: "80L" },
                          { id: 120, label: "120L" },
                        ]}
                        onChange={(lines) => props.onUpdateAppearance({ codeFoldLines: lines })}
                      />
                    </SettingsSectionCard>
                  </Show>

                  {/* Sub-tab 2: Safety & Approvals */}
                  <Show when={generalSubTab() === "safety"}>
                    <PermissionsPanel
                      settings={appSettings()}
                      providers={props.providers}
                      onUpdate={(patch) => void persistAppSettings(patch)}
                    />

                    <SettingsSectionCard label="Confirmations & Guardrails">
                      <SettingsToggleRow
                        title="Confirm Closing Terminals"
                        description="Warn before closing an active PTY terminal pane."
                        checked={props.appearance.confirmCloseTerminal !== false}
                        onChange={() =>
                          props.onUpdateAppearance({
                            confirmCloseTerminal: props.appearance.confirmCloseTerminal === false,
                          })
                        }
                      />
                    </SettingsSectionCard>

                    <SettingsSectionCard label="Auto-Settle Policies">
                      <SettingsSegmentedRow
                        title="Days of Inactivity"
                        description="Automatically settle idle threads after N days (0 disables auto-settle)."
                        value={props.appearance.autoSettleDays ?? 0}
                        options={[0, 3, 7, 14, 30].map((d) => ({ id: d, label: d === 0 ? "Off" : `${d}d` }))}
                        onChange={(d) => props.onUpdateAppearance({ autoSettleDays: d })}
                        trailing={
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
                        }
                      />
                      <SettingsToggleRow
                        title="Keep Threads with a PR"
                        description="Exclude threads linked to an open Pull Request from inactivity auto-settle."
                        checked={props.appearance.autoSettleKeepPrs !== false}
                        onChange={() =>
                          props.onUpdateAppearance({
                            autoSettleKeepPrs: props.appearance.autoSettleKeepPrs === false,
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Auto-Settle on Merge"
                        description="Automatically settle a thread when its linked PR or worktree is merged."
                        checked={Boolean(props.appearance.autoSettleOnMerge)}
                        onChange={() =>
                          props.onUpdateAppearance({
                            autoSettleOnMerge: !props.appearance.autoSettleOnMerge,
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Strip AI Agent Credits on Merge"
                        description={
                          <>Remove <code>Co-Authored-By</code> AI agent trailers when squashing or merging PRs.</>
                        }
                        checked={Boolean(props.appearance.stripAgentCreditsOnMerge)}
                        onChange={() =>
                          props.onUpdateAppearance({
                            stripAgentCreditsOnMerge: !props.appearance.stripAgentCreditsOnMerge,
                          })
                        }
                      />
                    </SettingsSectionCard>

                    <SettingsSectionCard label="Global System Instructions" class="sys-prompt-card">
                      <div class="settings-prov-detail" style="margin-bottom:8px;">
                        Appended to every agent run alongside duet&apos;s lightweight host context (interaction mode,
                        project verify command, file links) and repo <code>AGENTS.md</code> / <code>CLAUDE.md</code>{" "}
                        rules — never replaces native CLI prompts.
                      </div>
                      <textarea
                        class="sys-prompt-textarea"
                        rows={4}
                        spellcheck={isSpellCheckEnabled()}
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
                            setPromptSavedMsg("");
                            void persistAppSettings({ system_prompt: globalPromptDraft() })
                              .then((ok) => {
                                if (ok) setPromptSavedMsg("Saved ✓");
                              })
                              .finally(() => {
                                setSavingPrompt(false);
                              });
                          }}
                        >
                          {savingPrompt() ? "Saving…" : "Save"}
                        </button>
                      </div>
                    </SettingsSectionCard>

                    <SettingsSectionCard label="Lifecycle Hooks" labelStyle="margin-top: 14px;">
                      <SettingsOptRow
                        title="Post-Edit Hook Command"
                        description={
                          <>Optional shell command run automatically in the project directory after an agent turn completes (e.g. <code>prettier --write .</code> or <code>deck run check</code>). Leave empty to disable.</>
                        }
                        style="flex-direction:column; align-items:stretch; gap:8px;"
                      >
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
                      </SettingsOptRow>
                      <SettingsToggleRow
                        title="Auto-Audit Conductor Diffs"
                        description="Suggest a cross-model AI diff audit badge when a Conductor finishes edits."
                        variant="pill"
                        checked={Boolean(appSettings().auto_audit_conductor)}
                        onChange={() =>
                          void persistAppSettings({
                            auto_audit_conductor: !appSettings().auto_audit_conductor,
                          })
                        }
                      />
                    </SettingsSectionCard>
                  </Show>

                  {/* Sub-tab 3: Interface & Advanced */}
                  <Show when={generalSubTab() === "interface"}>
                    <SettingsSectionCard label="Interface & Notifications">
                      <SettingsSegmentedRow
                        title="Interface Mode"
                        description="Focused keeps everyday chat serene and tucks Kanban, Race, Worktrees, Workflows & Schedules until needed. Command Palette & shortcuts always work."
                        value={interfaceMode()}
                        options={[
                          { id: "focused", label: "Focused" },
                          { id: "full", label: "Full" },
                        ]}
                        onChange={(m) => props.onUpdateAppearance({ interfaceMode: m })}
                      />
                      <SettingsSegmentedRow
                        title="Notifications & Chimes"
                        description="Choose desktop alerts, whisper-quiet completion chimes, both, or silent mode."
                        value={effectiveNotificationMode()}
                        options={[
                          { id: "off", label: "Off" },
                          { id: "notifications", label: "Notifications" },
                          { id: "sound", label: "Sound" },
                          { id: "both", label: "Both" },
                        ]}
                        onChange={(id) => applyNotificationMode(id)}
                      />
                      <SettingsToggleRow
                        title="In-app Notifications"
                        description="Show subtle in-app toast alerts for background run completions and approvals."
                        checked={props.appearance.inAppNotifications !== false}
                        onChange={() =>
                          props.onUpdateAppearance({
                            inAppNotifications: props.appearance.inAppNotifications === false,
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Auto-park Side Chats after Fold"
                        description="Automatically tuck a Side Chat into Navigator's Parked bucket once folded back."
                        ariaLabel="Auto-minimize Side Chats after Fold"
                        checked={appSettings().auto_minimize_sides}
                        onChange={() =>
                          void persistAppSettings({
                            auto_minimize_sides: !appSettings().auto_minimize_sides,
                          })
                        }
                      />
                    </SettingsSectionCard>

                    <SettingsSectionCard label="Regional & Time">
                      <SettingsSegmentedRow
                        title="Time Format"
                        description="Clock formatting for timestamps in threads, archives, and diagnostics."
                        value={(props.appearance.timeFormat || currentTimeFormat()) as TimeFormatPref}
                        options={[
                          { id: "locale" as TimeFormatPref, label: "Locale" },
                          { id: "12h" as TimeFormatPref, label: "12h" },
                          { id: "24h" as TimeFormatPref, label: "24h" },
                        ]}
                        onChange={(id) => {
                          setTimeFormat(id);
                          props.onUpdateAppearance({ timeFormat: id });
                        }}
                      />
                    </SettingsSectionCard>

                    <SettingsSectionCard label="Context & Auto-Compaction">
                      <SettingsToggleRow
                        title="Auto-Compact at Context Threshold"
                        description="Non-destructively summarize prior turns before sending once context fills (keeps full history visible)."
                        variant="pill"
                        checked={appSettings().auto_compact_enabled !== false}
                        onChange={() =>
                          void persistAppSettings({
                            auto_compact_enabled: appSettings().auto_compact_enabled === false,
                          })
                        }
                      />
                      <SettingsSegmentedRow
                        title="Compaction Threshold"
                        description="Effective window trigger (200k Claude/Codex · 512k Antigravity/Gemini · 400k Claude 1M)."
                        value={appSettings().auto_compact_pct ?? 80}
                        options={[70, 75, 80, 85, 90].map((pct) => ({ id: pct, label: `${pct}%` }))}
                        onChange={(pct) => void persistAppSettings({ auto_compact_pct: pct })}
                      />
                      <SettingsToggleRow
                        title="Compact Stale Threads (Cache TTL)"
                        description="T3-style idle compaction: compact threads over 100k tokens after >1 hour idle before sending."
                        variant="pill"
                        checked={Boolean(appSettings().auto_compact_idle)}
                        onChange={() =>
                          void persistAppSettings({
                            auto_compact_idle: !appSettings().auto_compact_idle,
                          })
                        }
                      />
                    </SettingsSectionCard>

                    <SettingsSectionCard label="Onboarding & Telemetry">
                      <SettingsOptRow
                        title="Usage & Quotas Dashboard"
                        description="Inspect multi-provider spend, cache savings, custom model pricing, and even-pace quota windows."
                      >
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
                      </SettingsOptRow>
                      <SettingsOptRow
                        title="First-Run Welcome Wizard"
                        description="Re-run agent CLI discovery, project onboarding, and import preferences at any time."
                      >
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
                      </SettingsOptRow>
                    </SettingsSectionCard>
                  </Show>
                </div>
              </Show>

              {/* Tab 1.5: Layout & Theme */}
              <Show when={tab() === "appearance"}>
                <div class="settings-scroll">
                  <SettingsSectionCard label="Theme Studio & Modes">
                    <SettingsOptRow
                      title="Visual Theme Studio & Typography"
                      description="Customize surface variables, UI/composer/code/terminal fonts, contrast, glass opacity, VS Code JSON import, and custom CSS."
                    >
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
                    </SettingsOptRow>
                    <SettingsSegmentedRow
                      title="Appearance Mode"
                      description="Follow OS color scheme automatically or lock to dark or light mode."
                      value={
                        (props.appearance.appearanceMode ??
                          (isLightThemeId(props.appearance.theme) ? "light" : "dark")) as AppearanceMode
                      }
                      options={[
                        { id: "system" as AppearanceMode, label: "System" },
                        { id: "dark" as AppearanceMode, label: "Dark" },
                        { id: "light" as AppearanceMode, label: "Light" },
                      ]}
                      onChange={(id) =>
                        props.onUpdateAppearance(
                          id === "light"
                            ? {
                                appearanceMode: "light",
                                theme: isLightThemeId(props.appearance.theme)
                                  ? props.appearance.theme
                                  : props.appearance.preferredLightTheme || "paper",
                              }
                            : id === "dark" && isLightThemeId(props.appearance.theme)
                              ? {
                                  appearanceMode: "dark",
                                  theme: props.appearance.preferredDarkTheme || "codex",
                                }
                              : { appearanceMode: id },
                        )
                      }
                    />
                    <Show when={props.appearance.appearanceMode === "system"}>
                      <SettingsOptRow
                        title="System Day / Night Pair"
                        description="Themes used automatically when your OS switches between light and dark mode."
                      >
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                          <label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--text-muted);">
                            <span>Day</span>
                            <select
                              class="settings-select"
                              aria-label="Preferred light theme"
                              value={
                                props.appearance.preferredLightTheme ||
                                (isLightThemeId(props.appearance.theme)
                                  ? props.appearance.theme
                                  : "paper")
                              }
                              onChange={(e) =>
                                props.onUpdateAppearance({
                                  preferredLightTheme: e.currentTarget.value as ThemeId,
                                })
                              }
                            >
                              <For each={THEMES.filter((t) => t.mode === "light")} keyed={(t) => t.id}>
                                {(t) => <option value={t().id}>{t().name}</option>}
                              </For>
                            </select>
                          </label>
                          <label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--text-muted);">
                            <span>Night</span>
                            <select
                              class="settings-select"
                              aria-label="Preferred dark theme"
                              value={
                                props.appearance.preferredDarkTheme ||
                                (!isLightThemeId(props.appearance.theme)
                                  ? props.appearance.theme
                                  : "codex")
                              }
                              onChange={(e) =>
                                props.onUpdateAppearance({
                                  preferredDarkTheme: e.currentTarget.value as ThemeId,
                                })
                              }
                            >
                              <For each={THEMES.filter((t) => t.mode === "dark")} keyed={(t) => t.id}>
                                {(t) => <option value={t().id}>{t().name}</option>}
                              </For>
                            </select>
                          </label>
                          <button
                            type="button"
                            class="mini-btn"
                            title="Pair Warm Sepia (day) with Warm Charcoal (night)"
                            onClick={() =>
                              props.onUpdateAppearance({
                                appearanceMode: "system",
                                preferredLightTheme: "sepia",
                                preferredDarkTheme: "warm-charcoal",
                              })
                            }
                          >
                            Warm Pair
                          </button>
                        </div>
                      </SettingsOptRow>
                    </Show>
                    <SettingsToggleRow
                      title="Reader Mode"
                      description={
                        <>Tuck the composer and dim header chrome for distraction-free reading; enables <code>j</code>/<code>k</code>, <code>[</code>/<code>]</code>, and <code>g</code>/<code>G</code> reading keys (<code>Alt+Shift+R</code>).</>
                      }
                      checked={Boolean(props.appearance.readerMode)}
                      onChange={() =>
                        props.onUpdateAppearance({ readerMode: !props.appearance.readerMode })
                      }
                    />
                  </SettingsSectionCard>

                  <SettingsSectionCard label="Column Layout">
                    <SettingsSegmentedRow
                      title="Default Chat Width"
                      description={
                        <>Initial width for new chats, forks, and restored threads (<code>default-column-width</code>).</>
                      }
                      value={props.appearance.defaultChatWidth}
                      options={ALL_WIDTH_PRESETS.map((w) => ({
                        id: w.id,
                        label: w.label,
                        title: `${w.label} (${w.pct})`,
                      }))}
                      onChange={(id) => props.onUpdateAppearance({ defaultChatWidth: id })}
                      trailing={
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
                      }
                    />
                    <SettingsSegmentedRow
                      title="Full-Screen Reading Width"
                      description={
                        <>Centered prose column width when a chat is at <code>100%</code> width (<code>640px</code> ≈ 65ch optimal reading measure).</>
                      }
                      value={props.appearance.readingWidth}
                      options={[
                        { id: "book" as const, label: "Book 640px" },
                        { id: "t3" as const, label: "768px" },
                        { id: "balanced" as const, label: "860px" },
                        { id: "wide" as const, label: "Wide" },
                      ]}
                      onChange={(id) => props.onUpdateAppearance({ readingWidth: id })}
                    />
                    <SettingsSegmentedRow
                      title="Default Tool Width"
                      description="Initial width for Terminals, Files, Diff/PR, Preview, and Computer Use panes."
                      value={props.appearance.defaultToolWidth}
                      options={ALL_WIDTH_PRESETS.map((w) => ({
                        id: w.id,
                        label: w.label,
                        title: `${w.label} (${w.pct})`,
                      }))}
                      onChange={(id) => props.onUpdateAppearance({ defaultToolWidth: id })}
                      trailing={
                        <Show when={props.onApplyWidthToOpenTools}>
                          <button
                            type="button"
                            class="mini-btn"
                            title="Resize all open tool panes to this width"
                            onClick={() =>
                              props.onApplyWidthToOpenTools?.(props.appearance.defaultToolWidth)
                            }
                          >
                            Apply
                          </button>
                        </Show>
                      }
                    />
                    <SettingsOptRow
                      title="Toggleable Column Presets"
                      description={
                        <>Widths cycled when pressing <code>Alt+R</code> or clicking a column width badge (<code>preset-column-widths</code>).</>
                      }
                    >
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
                    </SettingsOptRow>
                    <SettingsSegmentedRow
                      title="Center Focused Column"
                      description={
                        <>How the workspace strip glides horizontally when focusing columns (<code>center-focused-column</code>).</>
                      }
                      value={props.appearance.centerFocused}
                      options={[
                        { id: "always" as const, label: "Always" },
                        { id: "on-overflow" as const, label: "Overflow" },
                        { id: "never" as const, label: "Never" },
                      ]}
                      onChange={(id) => props.onUpdateAppearance({ centerFocused: id })}
                    />
                    <SettingsSegmentedRow
                      title="Column Gaps"
                      description="Spacing between tiled columns on the horizontal strip."
                      value={props.appearance.columnGaps}
                      options={[
                        { id: "none" as const, label: "None" },
                        { id: "compact" as const, label: "Compact" },
                        { id: "default" as const, label: "Default" },
                      ]}
                      onChange={(id) => props.onUpdateAppearance({ columnGaps: id })}
                    />
                  </SettingsSectionCard>

                  <div class="menu-section-label">Color Theme</div>
                  <div class="theme-grid">
                    <For each={THEMES} keyed={(t) => t.id}>
                      {(th) => {
                        const active = () => props.appearance.theme === th().id;
                        return (
                          <button
                            type="button"
                            class={`theme-card ${active() ? "active" : ""}`}
                            onClick={() =>
                              props.onUpdateAppearance(
                                th().mode === "light"
                                  ? {
                                      theme: th().id,
                                      appearanceMode: "light",
                                      preferredLightTheme: th().id,
                                    }
                                  : {
                                      theme: th().id,
                                      appearanceMode: "dark",
                                      preferredDarkTheme: th().id,
                                    },
                              )
                            }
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

                  <SettingsSectionCard>
                    <SettingsOptRow
                      title="Accent Color"
                      description="Override the highlight color used for focused columns, links, and active pills."
                    >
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
                    </SettingsOptRow>
                    <SettingsSegmentedRow
                      title="Animations & Motion"
                      description="Smooth column glides, glass popover springs, and thinking shimmer."
                      value={props.appearance.motion}
                      options={[
                        { id: "smooth" as const, label: "Smooth" },
                        { id: "reduced" as const, label: "Reduced" },
                      ]}
                      onChange={(id) => props.onUpdateAppearance({ motion: id })}
                    />
                    <SettingsSegmentedRow
                      title="Interface Scale"
                      description="Adjust text density across threads, diffs, and thought windows."
                      value={props.appearance.fontScale}
                      options={[
                        { id: "compact" as const, label: "Compact" },
                        { id: "default" as const, label: "Default" },
                        { id: "comfortable" as const, label: "Comfortable" },
                      ]}
                      onChange={(id) => props.onUpdateAppearance({ fontScale: id })}
                    />
                    <SettingsOptRow
                      title="Thread Text Font Size"
                      description={
                        <>Adjust prose size inside threads (11–20px). Quick zoom anytime with <code>Ctrl/⌘ + =</code>, <code>−</code>, or <code>0</code>.</>
                      }
                    >
                      {(() => {
                        const effectiveThreadPx = () =>
                          props.appearance.threadFontSize ??
                          props.appearance.uiFontSize ??
                          (props.appearance.fontScale === "compact"
                            ? 12.5
                            : props.appearance.fontScale === "comfortable"
                              ? 14.5
                              : 13.5);
                        const stepThreadPx = (delta: number) => {
                          const next = Math.round(
                            Math.min(20, Math.max(11, effectiveThreadPx() + delta)) * 2,
                          ) / 2;
                          props.onUpdateAppearance({ threadFontSize: next });
                        };
                        return (
                          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
                            <div class="segmented-group">
                              {(
                                [
                                  { px: 12, label: "12" },
                                  { px: 13.5, label: "13.5" },
                                  { px: 15, label: "15" },
                                  { px: 16.5, label: "16.5" },
                                  { px: 18, label: "18" },
                                ] as const
                              ).map((opt) => (
                                <button
                                  type="button"
                                  class={`seg-btn ${Math.abs(effectiveThreadPx() - opt.px) < 0.05 ? "active" : ""}`}
                                  title={`Set thread text size to ${opt.px}px`}
                                  onClick={() =>
                                    props.onUpdateAppearance({ threadFontSize: opt.px })
                                  }
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                            <div style="display:inline-flex;align-items:center;gap:4px;">
                              <button
                                type="button"
                                class="mini-btn"
                                title="Decrease thread text size"
                                disabled={effectiveThreadPx() <= 11}
                                onClick={() => stepThreadPx(-0.5)}
                              >
                                −
                              </button>
                              <span
                                style="min-width:42px;text-align:center;font-family:var(--mono);font-size:11.5px;color:var(--text);"
                              >
                                {effectiveThreadPx()}px
                              </span>
                              <button
                                type="button"
                                class="mini-btn"
                                title="Increase thread text size"
                                disabled={effectiveThreadPx() >= 20}
                                onClick={() => stepThreadPx(0.5)}
                              >
                                +
                              </button>
                              <Show when={props.appearance.threadFontSize !== undefined}>
                                <button
                                  type="button"
                                  class="mini-btn"
                                  title="Reset thread text size to follow Interface Scale"
                                  onClick={() =>
                                    props.onUpdateAppearance({ threadFontSize: undefined })
                                  }
                                >
                                  Reset
                                </button>
                              </Show>
                            </div>
                          </div>
                        );
                      })()}
                    </SettingsOptRow>
                    <SettingsSelectRow
                      title="Thread Reading Font"
                      description="Choose a serif or high-legibility reading font for thread prose while keeping UI chrome crisp."
                      value={props.appearance.threadFont ?? ""}
                      options={(() => {
                        const cur = props.appearance.threadFont ?? "";
                        const hasCur = !cur || THREAD_FONT_PRESETS.some((p) => p.value === cur);
                        return hasCur
                          ? THREAD_FONT_PRESETS
                          : [...THREAD_FONT_PRESETS, { value: cur, label: `Custom: ${cur}` }];
                      })()}
                      ariaLabel="Thread Reading Font"
                      onChange={(val) =>
                        props.onUpdateAppearance({ threadFont: val || undefined })
                      }
                    />
                    <SettingsSegmentedRow
                      title="Thread Line Height"
                      description="Line leading and paragraph breathing room for long reading sessions."
                      value={(props.appearance.threadLineHeight ?? "balanced") as ThreadLineHeightMode}
                      options={[
                        { id: "tight" as ThreadLineHeightMode, label: "Tight" },
                        { id: "balanced" as ThreadLineHeightMode, label: "Balanced" },
                        { id: "airy" as ThreadLineHeightMode, label: "Airy" },
                      ]}
                      onChange={(id) => props.onUpdateAppearance({ threadLineHeight: id })}
                    />
                    <SettingsOptRow
                      title="Code & Diffs Font Size"
                      description="Font size for markdown code blocks, diffs, and file previews (11–18px)."
                    >
                      {(() => {
                        const codePx = () => props.appearance.codeFontSize ?? 12.5;
                        const stepCodePx = (delta: number) => {
                          const next = Math.round(Math.min(18, Math.max(11, codePx() + delta)) * 2) / 2;
                          props.onUpdateAppearance({ codeFontSize: next });
                        };
                        return (
                          <div style="display:inline-flex;align-items:center;gap:4px;">
                            <button
                              type="button"
                              class="mini-btn"
                              title="Decrease code font size"
                              disabled={codePx() <= 11}
                              onClick={() => stepCodePx(-0.5)}
                            >
                              −
                            </button>
                            <span style="min-width:42px;text-align:center;font-family:var(--mono);font-size:11.5px;color:var(--text);">
                              {codePx()}px
                            </span>
                            <button
                              type="button"
                              class="mini-btn"
                              title="Increase code font size"
                              disabled={codePx() >= 18}
                              onClick={() => stepCodePx(0.5)}
                            >
                              +
                            </button>
                            <Show when={props.appearance.codeFontSize !== undefined}>
                              <button
                                type="button"
                                class="mini-btn"
                                onClick={() => props.onUpdateAppearance({ codeFontSize: undefined })}
                              >
                                Reset
                              </button>
                            </Show>
                          </div>
                        );
                      })()}
                    </SettingsOptRow>
                    <SettingsOptRow
                      title="Terminal Font Size"
                      description="Font size for embedded PTY terminals (11–18px)."
                    >
                      {(() => {
                        const termPx = () => props.appearance.terminalFontSize ?? 13;
                        const stepTermPx = (delta: number) => {
                          const next = Math.round(Math.min(18, Math.max(11, termPx() + delta)) * 2) / 2;
                          props.onUpdateAppearance({ terminalFontSize: next });
                        };
                        return (
                          <div style="display:inline-flex;align-items:center;gap:4px;">
                            <button
                              type="button"
                              class="mini-btn"
                              title="Decrease terminal font size"
                              disabled={termPx() <= 11}
                              onClick={() => stepTermPx(-0.5)}
                            >
                              −
                            </button>
                            <span style="min-width:42px;text-align:center;font-family:var(--mono);font-size:11.5px;color:var(--text);">
                              {termPx()}px
                            </span>
                            <button
                              type="button"
                              class="mini-btn"
                              title="Increase terminal font size"
                              disabled={termPx() >= 18}
                              onClick={() => stepTermPx(0.5)}
                            >
                              +
                            </button>
                            <Show when={props.appearance.terminalFontSize !== undefined}>
                              <button
                                type="button"
                                class="mini-btn"
                                onClick={() => props.onUpdateAppearance({ terminalFontSize: undefined })}
                              >
                                Reset
                              </button>
                            </Show>
                          </div>
                        );
                      })()}
                    </SettingsOptRow>
                  </SettingsSectionCard>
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
                          title="Open an existing folder, create a new project, or clone a Git repo"
                          onClick={() => {
                            if (props.onOpenProjectCreator) {
                              props.onOpenProjectCreator("open", (createdWs) => {
                                setExpandedWsPreset(createdWs !== "home" ? createdWs : null);
                                void loadProjectMeta();
                              });
                            } else {
                              setWsAddOpen((v) => !v);
                            }
                          }}
                        >
                          <IconPlus size={11} />
                          <span>Add workspace</span>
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
                          const meta = () => projectMetaByWs()[ws()];
                          const hasPreset = () => Boolean(preset().dev_cmd.trim() || preset().preview_url.trim());
                          const hasConfig = () =>
                            Boolean(
                              hasPreset() ||
                                meta()?.icon?.trim() ||
                                meta()?.color?.trim() ||
                                meta()?.worktree_root?.trim(),
                            );
                          const isExpanded = () => expandedWsPreset() === ws();
                          const isRenaming = () => renamingWs() === ws();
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

                                <Show
                                  when={isRenaming()}
                                  fallback={
                                    <button
                                      type="button"
                                      class={`ws-slim-name ${!isHome() && props.onRenameWorkspace ? "editable" : ""}`}
                                      disabled={isHome() || !props.onRenameWorkspace}
                                      title={
                                        isHome()
                                          ? "Home workspace"
                                          : props.onRenameWorkspace
                                            ? `Click to rename /${ws()}`
                                            : `/${ws()}`
                                      }
                                      onClick={() => {
                                        if (isHome() || !props.onRenameWorkspace) return;
                                        setRenamingWs(ws());
                                        setRenamingWsDraft(ws());
                                      }}
                                    >
                                      <Show
                                        when={meta()?.icon?.trim()}
                                        fallback={
                                          <span
                                            class={`ws-slim-dot ws-accent-${workspaceAccentIndex(ws())}`}
                                            style={meta()?.color ? `background:${meta()?.color};` : undefined}
                                          />
                                        }
                                      >
                                        <span class="ws-slim-emoji">{meta()?.icon}</span>
                                      </Show>
                                      <span class="ws-slim-slash">{isHome() ? "" : "/"}</span>
                                      <span class="ws-slim-name-txt">{isHome() ? "Home" : ws()}</span>
                                    </button>
                                  }
                                >
                                  <input
                                    class="ws-slim-rename-input"
                                    type="text"
                                    autofocus
                                    value={renamingWsDraft()}
                                    onInput={(e) => setRenamingWsDraft(e.currentTarget.value)}
                                    onBlur={() => commitInlineRenameWs(ws())}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        commitInlineRenameWs(ws());
                                      } else if (e.key === "Escape") {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setRenamingWs(null);
                                      }
                                    }}
                                  />
                                </Show>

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
                                      class={`ws-preset-pill ${hasConfig() ? "configured" : ""} ${isExpanded() ? "active" : ""}`}
                                      title="Configure dev command, preview URL, icon, color & worktree root"
                                      onClick={() =>
                                        setExpandedWsPreset(isExpanded() ? null : ws())
                                      }
                                    >
                                      <Show when={hasConfig()}>
                                        <span class="ws-preset-dot" />
                                      </Show>
                                      <span>Configure</span>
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
                                  <label class="ws-preset-field ws-preset-span-2">
                                    <span>Custom worktree root</span>
                                    <input
                                      class="ws-slim-input"
                                      type="text"
                                      placeholder="~/.duet/worktrees/my-app (optional)"
                                      value={meta()?.worktree_root ?? ""}
                                      onChange={(e) =>
                                        updateProjectMeta(ws(), {
                                          worktree_root: e.currentTarget.value.trim(),
                                        })
                                      }
                                    />
                                  </label>
                                  <div class="ws-meta-picker-row ws-preset-span-2">
                                    <span class="ws-meta-picker-label">Icon</span>
                                    <div class="ws-meta-picker-pills">
                                      {PROJECT_ICON_PRESETS.map((em) => (
                                        <button
                                          type="button"
                                          class={`ws-meta-icon-btn ${(meta()?.icon ?? "") === em ? "active" : ""}`}
                                          onClick={() => updateProjectMeta(ws(), { icon: em })}
                                        >
                                          {em || "None"}
                                        </button>
                                      ))}
                                      <input
                                        class="ws-slim-input ws-meta-emoji-input"
                                        type="text"
                                        maxlength={4}
                                        placeholder="•"
                                        value={meta()?.icon ?? ""}
                                        onChange={(e) =>
                                          updateProjectMeta(ws(), { icon: e.currentTarget.value.trim() })
                                        }
                                      />
                                    </div>
                                  </div>
                                  <div class="ws-meta-picker-row ws-preset-span-2">
                                    <span class="ws-meta-picker-label">Color</span>
                                    <div class="ws-meta-picker-pills">
                                      {PROJECT_COLOR_PRESETS.map((hex) => (
                                        <button
                                          type="button"
                                          class={`ws-meta-color-dot ${(meta()?.color ?? "").toLowerCase() === hex ? "active" : ""}`}
                                          title={hex || "Default"}
                                          style={hex ? `background:${hex};` : undefined}
                                          onClick={() => updateProjectMeta(ws(), { color: hex })}
                                        >
                                          {hex ? "" : "×"}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                  <div
                                    class="ws-meta-picker-row ws-preset-span-2"
                                    style="padding-top:6px;border-top:1px solid var(--border);align-items:center;flex-wrap:wrap;gap:6px;"
                                  >
                                    <span class="ws-meta-picker-label">Repo Config</span>
                                    {(() => {
                                      const cfg = () => repoConfigByWs()[ws()];
                                      const loading = () => repoConfigLoadingWs() === ws();
                                      const summary = () => {
                                        const c = cfg();
                                        if (!c?.found) return "";
                                        return [
                                          c.provider && `provider=${c.provider}`,
                                          c.model && `model=${c.model}`,
                                          c.effort && `effort=${c.effort}`,
                                          c.permission_policy && `policy=${c.permission_policy}`,
                                          c.verify_cmd && `verify=${c.verify_cmd}`,
                                        ]
                                          .filter(Boolean)
                                          .join(", ");
                                      };
                                      return (
                                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;min-width:0;flex:1;">
                                          <Show
                                            when={!loading()}
                                            fallback={
                                              <span style="color:var(--text-muted);">
                                                Checking repository <code>.duet.dcf</code>…
                                              </span>
                                            }
                                          >
                                            <Show
                                              when={cfg()?.found}
                                              fallback={
                                                <>
                                                  <span
                                                    class="status-pill"
                                                    style="background:var(--surface-3);color:var(--text-soft);border-color:var(--border);font-size:10px;"
                                                  >
                                                    Inherits Global
                                                  </span>
                                                  <span style="color:var(--text-muted);">
                                                    No <code>.duet.dcf</code> found in{" "}
                                                    <code>{props.workspaceDirs[ws()] || "."}</code>
                                                  </span>
                                                </>
                                              }
                                            >
                                              <span
                                                class="status-pill"
                                                style="background:var(--accent-soft);color:var(--accent);border-color:var(--focus-border);font-size:10px;"
                                              >
                                                Project override (read-only)
                                              </span>
                                              <span
                                                style="font-family:var(--mono);font-size:10.5px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                                                title={cfg()?.path || ".duet.dcf"}
                                              >
                                                {summary() || cfg()?.path || ".duet.dcf"}
                                              </span>
                                            </Show>
                                          </Show>
                                        </div>
                                      );
                                    })()}
                                  </div>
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
                  <SettingsSectionCard>
                    <SettingsSegmentedRow
                      title="Preferred Backend"
                      description={
                        <>Auto detects <code>.jj/</code> first and falls back to Git in Git-only repositories.</>
                      }
                      value={appSettings().vcs_preferred}
                      options={[
                        { id: "auto", label: "Auto" },
                        { id: "jj", label: "jj" },
                        { id: "git", label: "Git" },
                      ]}
                      onChange={(id) => void persistAppSettings({ vcs_preferred: id })}
                    />
                    <SettingsToggleRow
                      title="Auto-cleanup Isolated Workspaces"
                      description={
                        <>Clean up temporary isolated checkouts under <code>.duet/</code> when archiving threads.</>
                      }
                      checked={appSettings().vcs_auto_cleanup}
                      onChange={() =>
                        void persistAppSettings({
                          vcs_auto_cleanup: !appSettings().vcs_auto_cleanup,
                        })
                      }
                    />
                  </SettingsSectionCard>

                  <SettingsSectionCard label="Jujutsu (jj)">
                    <VcsToolRow
                      available={tools().jj_available}
                      name="jj CLI"
                      version={tools().jj_version}
                      fallbackText="Install jj for native workspaces & op-restore rewind."
                      badgeText="jj workspace · op restore"
                      badgeClass="status-pill st-ok"
                    />
                    <SettingsTextRow
                      title="Default Base Revision"
                      description={
                        <>Optional revset passed to <code>jj workspace add -r</code> (e.g. <code>trunk()</code>). Leave blank to branch from <code>@</code>.</>
                      }
                      placeholder="trunk()"
                      value={appSettings().vcs_base_ref}
                      onInput={(val) => setAppSettings((s) => ({ ...s, vcs_base_ref: val }))}
                      onBlur={() => void persistAppSettings({ vcs_base_ref: appSettings().vcs_base_ref })}
                    />
                  </SettingsSectionCard>

                  <SettingsSectionCard label="Git">
                    <VcsToolRow
                      available={tools().git_available}
                      name="Git CLI"
                      version={tools().git_version}
                      fallbackText="git not detected on PATH."
                      badgeText="git worktree · git checkout"
                    />
                    <VcsToolRow
                      available={tools().gh_available}
                      name="GitHub CLI (gh)"
                      missingLabel="Optional"
                      version={tools().gh_version}
                      fallbackText="Install gh to browse & review Pull Requests in Alt+D."
                      badgeText="Pull Requests"
                    />
                  </SettingsSectionCard>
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
                  onApplyKeybinds={props.onApplyKeybinds}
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
                        spellcheck={isSpellCheckEnabled()}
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
                        spellcheck={isSpellCheckEnabled()}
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

                  <Show when={props.onOpenUsageDashboard}>
                    <div class="settings-card-group" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
                      <div>
                        <div class="settings-group-title" style="margin-bottom:2px;">Usage, Quotas &amp; Spend</div>
                        <div class="settings-group-desc" style="margin-bottom:0;">
                          Inspect token spend, provider rate limits, and per-workspace costs in the dedicated dashboard.
                        </div>
                      </div>
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => {
                          props.onClose();
                          props.onOpenUsageDashboard?.();
                        }}
                      >
                        Open Usage Dashboard →
                      </button>
                    </div>
                  </Show>

                  <div class="settings-card-group">
                    <div class="settings-group-title">Compare Arena Win Rates</div>
                    <div class="settings-group-desc">
                      Automatically tracked whenever you pick <strong>Keep Winner</strong> in a side-by-side race (Alt+X).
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
                        onDirtyChange={setWorkflowEditorDirty}
                        onWorkflowsChanged={() => props.onWorkflowsChanged?.()}
                        onRunWorkflow={(wfName) => {
                          setWorkflowEditorDirty(false);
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
                      <SegmentedGroup
                        value={secretSource()}
                        options={[
                          { id: "stored" as const, label: "Stored (0600)" },
                          { id: "one_password" as const, label: "1Password (op://)" },
                        ]}
                        onChange={(id) => setSecretSource(id)}
                      />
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
                                      <SettingsConfirmButton
                                        confirming={confirmDeleteSecretKey() === sec().key}
                                        disabled={secretBusy()}
                                        triggerTitle={`Delete ${sec().key}`}
                                        onRequestConfirm={() => setConfirmDeleteSecretKey(sec().key)}
                                        onConfirm={() => void deleteSecretEntry(sec().key)}
                                        onCancel={() => setConfirmDeleteSecretKey("")}
                                      />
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

              {/* Diagnostics Tab: Live /proc Resource Monitor, Maintenance, Power Policy, CLI PATH & Licenses */}
              <Show when={tab() === "diagnostics"}>
                <div class="settings-scroll">
                  <DiagnosticsPanel
                    powerProfile={props.appearance.powerProfile || "balanced"}
                    onUpdatePowerProfile={(next) => props.onUpdateAppearance({ powerProfile: next })}
                    onToast={(msg) => notifyUser(msg, true)}
                  />
                </div>
              </Show>

            </section>
          </div>
        </div>
      </div>
    </Show>
  );
}
