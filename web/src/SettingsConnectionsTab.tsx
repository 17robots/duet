import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { Portal } from "@solidjs/web";
import { api } from "./api";
import {
  IconCheck,
  IconChevronDown,
  IconFlask,
  IconGlobe,
  IconPlus,
  IconSparkles,
  IconTerminal,
  ProviderIcon,
} from "./icons";
import type {
  AppSettings,
  ConnectionKind,
  ConnectionRecord,
  DiscoveredMcpServer,
  DiscoveredTool,
  ProviderInstanceRecord,
  ProviderStatus,
  VcsToolsStatus,
} from "./types";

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

export interface SettingsConnectionsTabProps {
  providers: ProviderStatus[];
  defaultProvider: string;
  appSettings: AppSettings;
  tools: VcsToolsStatus;
  saveMsg: { ok: boolean; text: string } | null;
  headerSlot?: HTMLDivElement;
  persistAppSettings: (patch: Partial<AppSettings>) => Promise<boolean>;
  onSaveMsg: (msg: { ok: boolean; text: string } | null) => void;
  onNotify: (text: string, ok?: boolean) => void;
  onToolsLoaded: (tools: VcsToolsStatus) => void;
  onConnectionsCountChange?: (count: number) => void;
  onConfigReloaded: (defaultProvider: string, providers: ProviderStatus[]) => void;
  onSetDefaultProvider: (provId: string) => Promise<void>;
  onOpenSshTerminal: (target: string, remotePath: string) => void;
  onRunTerminalCommand?: (cmd: string) => void;
  onOpenImport?: (category?: "projects" | "threads" | "mcps") => void;
  onClose: () => void;
}

export function SettingsConnectionsTab(props: SettingsConnectionsTabProps) {
  const appSettings = () => props.appSettings;
  const tools = () => props.tools;
  const saveMsg = () => props.saveMsg;
  const setSaveMsg = (msg: { ok: boolean; text: string } | null) => props.onSaveMsg(msg);
  const notifyUser = (text: string, ok = true) => props.onNotify(text, ok);
  const persistAppSettings = (patch: Partial<AppSettings>) => props.persistAppSettings(patch);

  const [saving, setSaving] = createSignal(false);
  const [confirmWipeIntegId, setConfirmWipeIntegId] = createSignal("");
  const [confirmDeleteConnId, setConfirmDeleteConnId] = createSignal("");
  const [confirmDeleteProvId, setConfirmDeleteProvId] = createSignal("");
  const [integDraft, setIntegDraft] = createSignal<Partial<AppSettings>>({});
  const [integBusyId, setIntegBusyId] = createSignal("");

  // Multi-instance Providers & Discovered Agent MCPs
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

  // Connections & CLI discovery
  const [connections, setConnections] = createSignal<ConnectionRecord[]>([]);
  const [connFilter, setConnFilter] = createSignal<
    "all" | "issues" | "bridges" | "detected" | ConnectionKind
  >("all");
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

  const refreshProvidersList = async () => {
    try {
      const provs = await api.providers();
      props.onConfigReloaded(props.defaultProvider, provs);
    } catch {}
  };

  const loadConnections = async () => {
    try {
      const res = await api.connectionsList();
      setConnections(res.connections);
      props.onToolsLoaded(res.tools);
      props.onConnectionsCountChange?.(res.connections.length);
    } catch {}
  };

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

  createEffect(
    () => true,
    () => {
      void loadConnections();
      void loadProviderInstances();
      void loadDiscoveredMcps();
      if (discoveredTools().length === 0) void loadDiscovery(false);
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
    try {
      await props.onSetDefaultProvider(provId);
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

  const detectedProviderSpec = (
    dt: DiscoveredTool,
  ): { kind: string; command: string; endpoint: string } | null => {
    if (dt.id === "claude") return { kind: "claude-cli", command: "claude", endpoint: "" };
    if (dt.id === "codex") return { kind: "codex-cli", command: "codex", endpoint: "" };
    if (dt.id === "gemini") return { kind: "gemini-cli", command: "gemini", endpoint: "" };
    if (dt.id === "antigravity") return { kind: "antigravity-cli", command: "agy", endpoint: "" };
    if (dt.id === "opencode") return { kind: "opencode-cli", command: "opencode", endpoint: "" };
    if (dt.id === "pi") return { kind: "pi-cli", command: "pi", endpoint: "" };
    if (dt.id === "ollama")
      return { kind: "openai-http", command: "", endpoint: "http://127.0.0.1:11434/v1/chat/completions" };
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

  return (
    <>
      <Show when={props.headerSlot}>
        <Portal mount={props.headerSlot!}>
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
        </Portal>
      </Show>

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
    </>
  );
}
