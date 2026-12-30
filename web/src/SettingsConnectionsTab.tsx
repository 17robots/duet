import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { type JSX, Portal } from "@solidjs/web";
import { api, onApiTargetChange } from "./api";
import { TRACKR_VAULT_MCP_PRESET } from "./day1Presets";
import { safeCssColor } from "./urlSafety";
import {
  ConnGroup,
  SegmentedGroup,
  SettingsConfirmButton,
  ToggleSwitch,
} from "./SettingsPrimitives";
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

export { TRACKR_VAULT_MCP_PRESET };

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
  const [instEnvJson, setInstEnvJson] = createSignal("");
  const [instModel, setInstModel] = createSignal("");
  const [sessionWebhookSecret, setSessionWebhookSecret] = createSignal("");
  const unsubApiTargetChange = onApiTargetChange(() => {
    setSessionWebhookSecret("");
  });
  onCleanup(() => unsubApiTargetChange());
  const isMaskedSecret = (val: string): boolean => {
    const trimmed = val.trim();
    return trimmed === "••••••••" || /^•{4,}$/.test(trimmed);
  };
  const [discoveredMcps, setDiscoveredMcps] = createSignal<DiscoveredMcpServer[]>([]);
  const [adoptingMcpKey, setAdoptingMcpKey] = createSignal("");

  // Connections & CLI discovery
  const [connections, setConnections] = createSignal<ConnectionRecord[]>([]);
  const [connFilter, setConnFilter] = createSignal<
    "provider" | "mcp" | "issues" | "bridges" | "webhook" | "advanced"
  >("provider");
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
    // On focused tabs keep primary sections open; on Advanced allow collapsing groups
    if (connFilter() !== "advanced") return false;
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
  const [connectingTrackr, setConnectingTrackr] = createSignal(false);
  const [discoveredTools, setDiscoveredTools] = createSignal<DiscoveredTool[]>([]);

  const trackrConnected = createMemo(() =>
    connections().some(
      (c) =>
        c.kind === "mcp" &&
        (c.name.toLowerCase() === "trackr" ||
          (c.command.trim() === "trackr" && c.args.trim() === "mcp")),
    ),
  );

  const connectTrackrVault = async () => {
    if (connectingTrackr() || trackrConnected()) return;
    setConnectingTrackr(true);
    try {
      await api.connectionSave(TRACKR_VAULT_MCP_PRESET);
      await loadConnections();
      notifyUser("Connected Trackr Vault MCP (`trackr mcp`).");
    } catch (err) {
      notifyUser(
        err instanceof Error ? err.message : "Failed connecting Trackr Vault MCP",
        false,
      );
    } finally {
      setConnectingTrackr(false);
    }
  };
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
    setInstEnvJson("");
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
    setInstEnvJson(inst.env_json || "");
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
        env_json: instEnvJson(),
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
        setSaveMsg({ ok: true, text: `Updated ${epLabel().trim() || id} provider.` });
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
        setSaveMsg({ ok: true, text: `Removed ${label} provider.` });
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
        setSaveMsg({ ok: true, text: "Provider added." });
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
    if (f === "issues" || f === "bridges") return [];
    if (f === "advanced") return connections().filter((c) => c.kind === "remote");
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
        setSaveMsg({ ok: true, text: `Added ${dt.name} as a provider.` });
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
    const remoteCount = all.filter((c) => c.kind === "remote").length;
    const detectedCount =
      detectedAgents().length + detectedLanguages().length + detectedSystemClis().length;
    return {
      provider:
        builtinProviders().length +
        all.filter((c) => c.kind === "provider").length,
      mcp: all.filter((c) => c.kind === "mcp").length,
      remote: remoteCount,
      webhook: all.filter((c) => c.kind === "webhook").length,
      issues: (ghOn ? 1 : 0) + (linOn ? 1 : 0) + (glOn ? 1 : 0) + (jrOn ? 1 : 0),
      bridges: (tgOn ? 1 : 0) + (dcOn ? 1 : 0) + (whOn ? 1 : 0),
      advanced: providerInstances().length + remoteCount + detectedCount,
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
      if (id === "webhook-trigger" && "webhook_trigger_secret" in patch) {
        const raw = (patch.webhook_trigger_secret || "").trim();
        if (!raw) {
          setSessionWebhookSecret("");
        } else if (!isMaskedSecret(raw)) {
          setSessionWebhookSecret(raw);
        }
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
    setConnFilter(kind === "remote" ? "advanced" : kind);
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
    } else if (preset === "trackr-mcp") {
      setCKind("mcp");
      setCName(TRACKR_VAULT_MCP_PRESET.name);
      setCCommand(TRACKR_VAULT_MCP_PRESET.command);
      setCArgs(TRACKR_VAULT_MCP_PRESET.args);
      setCEndpoint("");
      setCScope(TRACKR_VAULT_MCP_PRESET.scope);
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

  type IntegField = {
    key: keyof AppSettings;
    label: string;
    placeholder: string;
    type?: "text" | "password";
  };

  const renderIntegField = (f: IntegField) => (
    <label class="ws-preset-field">
      <span>{f.label}</span>
      <input
        class="ws-slim-input"
        type={f.type || "text"}
        placeholder={f.placeholder}
        value={String(integDraft()[f.key] ?? "")}
        onInput={(e) => {
          const val = e.currentTarget.value;
          setIntegDraft((prev) => ({ ...prev, [f.key]: val }));
        }}
      />
    </label>
  );

  const IntegrationRow = (cfg: {
    id: string;
    glyph: string;
    glyphClass: string;
    name: string;
    pill: string;
    extraPill?: string;
    isOn: boolean;
    meta: string;
    metaTitle?: string;
    editLabel: string;
    editAccent?: boolean;
    extraActions?: JSX.Element;
    secondaryAction?: { show: boolean; label: string; onClick: () => void };
    clearAction?: {
      show: boolean;
      title: string;
      confirmLabel?: string;
      patch: Partial<AppSettings>;
      note: string;
    };
    fields: IntegField[];
    fieldsLayout?: "conn-form-row2" | "conn-form-row3" | "prov-edit-grid";
    extraField?: IntegField;
    footnote: JSX.Element;
    buildPatch: () => Partial<AppSettings>;
    saveAndAction?: { label: string; busyLabel: string; onClick: (patch: Partial<AppSettings>) => void };
  }) => {
    const isEditing = () => editingIntegId() === cfg.id;
    const isBusy = () => integBusyId() === cfg.id;
    const note = () => integNote()[cfg.id];
    return (
      <div class={`conn-row-wrap ${isEditing() ? "expanded" : ""}`}>
        <div class="conn-row">
          <span class={cfg.isOn ? "t-dot ok" : "t-dot"} />
          <span class={`integ-glyph ${cfg.glyphClass}`}>{cfg.glyph}</span>
          <strong class="conn-name">{cfg.name}</strong>
          <span class="conn-pill">{cfg.pill}</span>
          <Show when={cfg.extraPill}>
            <span class="conn-pill mono">{cfg.extraPill}</span>
          </Show>
          <span class="conn-meta" title={cfg.metaTitle}>
            {cfg.meta}
          </span>
          <div class="conn-actions">
            {cfg.extraActions}
            <button
              type="button"
              class={`conn-act-btn ${isEditing() ? "active" : cfg.editAccent ? "accent" : ""}`}
              onClick={() => openIntegrationDrawer(cfg.id)}
            >
              {isEditing() ? "Done" : cfg.editLabel}
            </button>
            <Show when={cfg.secondaryAction?.show}>
              <button
                type="button"
                class="conn-act-btn quiet"
                disabled={isBusy()}
                onClick={() => cfg.secondaryAction?.onClick()}
              >
                {isBusy() ? "…" : cfg.secondaryAction?.label}
              </button>
            </Show>
            <Show when={cfg.clearAction?.show}>
              <SettingsConfirmButton
                confirming={confirmWipeIntegId() === cfg.id}
                disabled={isBusy()}
                triggerTitle={cfg.clearAction?.title}
                confirmLabel={cfg.clearAction?.confirmLabel || "Confirm?"}
                onRequestConfirm={() => setConfirmWipeIntegId(cfg.id)}
                onConfirm={() => {
                  const clr = cfg.clearAction!;
                  void saveIntegrationPatch(cfg.id, clr.patch, clr.note);
                }}
                onCancel={() => setConfirmWipeIntegId("")}
              />
            </Show>
          </div>
        </div>
        <Show when={note()}>
          {(n) => <div class={`conn-sub-note ${n().ok ? "" : "err"}`}>{n().text}</div>}
        </Show>
        <Show when={isEditing()}>
          <form
            class="prov-edit-drawer"
            onSubmit={(e) => {
              e.preventDefault();
              void saveIntegrationPatch(cfg.id, cfg.buildPatch());
            }}
          >
            <div class={cfg.fieldsLayout || "conn-form-row2"}>
              <For each={cfg.fields}>{(f) => renderIntegField(f)}</For>
            </div>
            <Show when={cfg.extraField}>{(ef) => renderIntegField(ef())}</Show>
            <div class="prov-edit-foot">
              <span class="conn-sec-note">{cfg.footnote}</span>
              <button type="button" class="mini-btn" onClick={() => closeIntegrationDrawer()}>
                Cancel
              </button>
              <Show when={cfg.saveAndAction}>
                {(act) => (
                  <button
                    type="button"
                    class="mini-btn"
                    disabled={isBusy()}
                    onClick={() => act().onClick(cfg.buildPatch())}
                  >
                    {isBusy() ? act().busyLabel : act().label}
                  </button>
                )}
              </Show>
              <button
                type="submit"
                class="primary-btn"
                style="height:26px;padding:0 11px;font-size:11.5px;"
              >
                Save
              </button>
            </div>
          </form>
        </Show>
      </div>
    );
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
        <SegmentedGroup
          value={connFilter()}
          options={[
            { id: "provider" as const, label: "Providers", count: connCounts().provider },
            { id: "mcp" as const, label: "MCP", count: connCounts().mcp },
            { id: "issues" as const, label: "Issues", count: connCounts().issues },
            { id: "bridges" as const, label: "Bridges", count: connCounts().bridges },
            { id: "webhook" as const, label: "Webhooks", count: connCounts().webhook },
            { id: "advanced" as const, label: "Advanced", count: connCounts().advanced },
          ]}
          onChange={(id) => setConnFilter(id)}
        />
        <span class="spacer" />
        <div class="conn-net-flags">
          <Show when={connFilter() === "mcp"}>
            <button
              type="button"
              class={`ws-add-pill ${trackrConnected() ? "active" : ""}`}
              disabled={connectingTrackr() || trackrConnected()}
              title={
                trackrConnected()
                  ? "Trackr Vault MCP (`trackr mcp`) is connected"
                  : "1-click add Trackr Vault MCP server (`trackr mcp`)"
              }
              onClick={() => void connectTrackrVault()}
            >
              <Show when={trackrConnected()} fallback={<span>{connectingTrackr() ? "Connecting…" : "Connect Trackr Vault"}</span>}>
                <IconCheck size={11} />
                <span>Trackr Vault</span>
              </Show>
            </button>
          </Show>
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
            <SegmentedGroup
              value={cKind()}
              options={[
                { id: "provider" as const, label: "Provider" },
                { id: "mcp" as const, label: "MCP" },
                { id: "remote" as const, label: "Remote" },
                { id: "webhook" as const, label: "Webhook" },
              ]}
              onChange={(id) => setCKind(id)}
            />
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
                  onClick={() => applyConnPreset("trackr-mcp")}
                >
                  Trackr Vault
                </button>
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
            <span class="conn-sec-note" title="Credentials are referenced by environment variable name in duet.dcf">
              API keys stay in environment variables — never stored in plaintext.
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
        <ConnGroup
          title={connFilter() === "advanced" ? "Remote SSH & Peer Hosts" : "Configured"}
          meta={filteredConnections().length}
          collapsed={isSectionCollapsed("configured")}
          onToggle={() => toggleConnSection("configured")}
        >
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
                        <SettingsConfirmButton
                          confirming={confirmDeleteConnId() === conn().id}
                          triggerTitle={`Delete ${conn().name}`}
                          onRequestConfirm={() => setConfirmDeleteConnId(conn().id)}
                          onConfirm={() => {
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
                          onCancel={() => setConfirmDeleteConnId("")}
                        />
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
        </ConnGroup>
      </Show>

      {/* Category-specific Slim Empty State */}
      <Show
        when={
          !addingConn() &&
          (connFilter() === "mcp" ||
            connFilter() === "advanced" ||
            connFilter() === "webhook") &&
          filteredConnections().length === 0
        }
      >
        <div class="conn-empty-row">
          <span>
            {connFilter() === "mcp"
              ? "No MCP tool servers configured yet."
              : connFilter() === "advanced"
                ? "No remote SSH hosts or Tailscale duet peers linked yet."
                : "No outgoing webhooks configured yet."}
          </span>
          <div style="display:flex;align-items:center;gap:6px;">
            <Show when={connFilter() === "mcp" && !trackrConnected()}>
              <button
                type="button"
                class="primary-btn"
                style="height:26px;padding:0 10px;font-size:11.5px;"
                disabled={connectingTrackr()}
                onClick={() => void connectTrackrVault()}
              >
                {connectingTrackr() ? "Connecting…" : "Connect Trackr Vault"}
              </button>
            </Show>
            <button
              type="button"
              class="mini-btn"
              onClick={() =>
                openAddForm(connFilter() === "advanced" ? "remote" : (connFilter() as ConnectionKind))
              }
            >
              + Add{" "}
              {connFilter() === "mcp"
                ? "MCP Server"
                : connFilter() === "advanced"
                  ? "Remote Host"
                  : "Webhook"}
            </button>
          </div>
        </div>
      </Show>

      {/* AI Providers — Editable, Reauth-ready, Slim Hairline List */}
      <Show when={connFilter() === "provider" && builtinProviders().length > 0}>
        <ConnGroup
          title="AI Providers"
          meta={`${builtinProviders().filter((p) => !hiddenProviderSet().has(p.id)).length}/${builtinProviders().length} shown in model picker`}
          collapsed={isSectionCollapsed("providers")}
          onToggle={() => toggleConnSection("providers")}
        >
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
                          <SettingsConfirmButton
                            confirming={confirmDeleteProvId() === `builtin:${p().id}`}
                            disabled={saving()}
                            triggerTitle={`Remove ${p().label}`}
                            onRequestConfirm={() => setConfirmDeleteProvId(`builtin:${p().id}`)}
                            onConfirm={() => {
                              setConfirmDeleteProvId("");
                              void deleteBuiltinProvider(p().id, p().label);
                            }}
                            onCancel={() => setConfirmDeleteProvId("")}
                          />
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
                          <span class="conn-sec-note" title="Saved & validated in duet.dcf">
                            Provider ID: <code>{p().id}</code> · saved to local provider config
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
        </ConnGroup>
        <div class="conn-empty-row" style="margin-top:8px;">
          <span>
            Need separate work and personal accounts, remote SSH hosts, or detected CLI details?
          </span>
          <button
            type="button"
            class="mini-btn"
            onClick={() => setConnFilter("advanced")}
          >
            Open Advanced ({connCounts().advanced})
          </button>
        </div>
      </Show>

      {/* Isolated Account Profiles (tucked under Advanced) */}
      <Show when={connFilter() === "advanced"}>
        <div class="conn-group">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <button
              type="button"
              class={`conn-group-head conn-group-toggle ${isSectionCollapsed("providerInstances") ? "collapsed" : ""}`}
              style="flex:1;"
              title="Run separate accounts side-by-side using isolated config directories (shadow_home / CODEX_HOME / CLAUDE_CONFIG_DIR)"
              onClick={() => toggleConnSection("providerInstances")}
            >
              <span class="conn-group-title">
                <IconChevronDown size={11} class="conn-group-chev" />
                <span>Isolated Account Profiles</span>
              </span>
              <span class="conn-group-meta">
                {providerInstances().length} account profile{providerInstances().length === 1 ? "" : "s"}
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
                <span>Add Profile</span>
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
                    {editingInstId() ? "Edit Account Profile" : "New Isolated Account Profile"}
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
                      placeholder="Separate profile folder (e.g. ~/.codex-work)"
                      title="Isolated config directory override (shadow_home / CODEX_HOME / CLAUDE_CONFIG_DIR)"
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
                  <span
                    class="conn-sec-note"
                    title="Sets provider config directory env vars such as CODEX_HOME or CLAUDE_CONFIG_DIR (shadow_home)"
                  >
                    Uses a separate profile folder so multiple accounts stay signed in independently.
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
                    No isolated account profiles yet. Add one (e.g. Codex Work) to run separate accounts side-by-side.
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
                          style={{
                            width: "8px",
                            height: "8px",
                            "border-radius": "999px",
                            "flex-shrink": "0",
                            background: safeCssColor(inst().accent_color) ?? "var(--accent)",
                          }}
                        />
                        <ProviderIcon provider={inst().driver} model={inst().model} size={14} />
                        <strong class="conn-name">{inst().display_name}</strong>
                        <span class="conn-pill">{inst().driver}</span>
                        <Show when={inst().instance_label}>
                          <span
                            class="conn-pill"
                            style={{
                              "border-color": safeCssColor(inst().accent_color) ?? "var(--border)",
                              color: safeCssColor(inst().accent_color) ?? "var(--text-soft)",
                            }}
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
                          {inst().shadow_home || "Default profile folder"}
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
                          <SettingsConfirmButton
                            confirming={confirmDeleteProvId() === `inst:${inst().id}`}
                            disabled={saving()}
                            triggerTitle={`Remove ${inst().display_name}`}
                            onRequestConfirm={() => setConfirmDeleteProvId(`inst:${inst().id}`)}
                            onConfirm={() => {
                              setConfirmDeleteProvId("");
                              void deleteProviderInstance(inst().id, inst().display_name);
                            }}
                            onCancel={() => setConfirmDeleteProvId("")}
                          />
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
      <Show when={connFilter() === "mcp" && discoveredMcps().length > 0}>
        <ConnGroup
          title="Found in your agents"
          meta={`${discoveredMcps().length} discovered MCP${discoveredMcps().length === 1 ? "" : "s"}`}
          collapsed={isSectionCollapsed("discoveredMcps")}
          onToggle={() => toggleConnSection("discoveredMcps")}
        >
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
        </ConnGroup>
      </Show>

      {/* Auto-Discovered Agents & System CLIs — Ultra-Slim Grouped Rows (under Advanced) */}
      <Show when={connFilter() === "advanced" && discoveredTools().length > 0}>
        <ConnGroup
          title="Detected Agents"
          meta={`${detectedAgents().length} ready`}
          collapsed={isSectionCollapsed("detectedAgents")}
          onToggle={() => toggleConnSection("detectedAgents")}
        >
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
                          title={`Add ${dt().name} as a runnable provider (saved to duet.dcf)`}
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
        </ConnGroup>

        {/* Languages & Toolchains + System & Dev CLIs */}
        <For
          each={[
            {
              key: "languages",
              title: "Languages & Toolchains",
              list: detectedLanguages,
              previewCount: 5,
              showAuthStatus: false,
            },
            {
              key: "systemClis",
              title: "System & Dev CLIs",
              list: detectedSystemClis,
              previewCount: 4,
              showAuthStatus: true,
            },
          ]}
        >
          {(grp) => (
            <Show when={grp.list().length > 0}>
              <ConnGroup
                title={grp.title}
                meta={
                  isSectionCollapsed(grp.key)
                    ? `${grp.list().map((t) => t.binary || t.name).slice(0, grp.previewCount).join(" · ")} · ${grp.list().length} ready`
                    : `${grp.list().length} ready`
                }
                collapsed={isSectionCollapsed(grp.key)}
                onToggle={() => toggleConnSection(grp.key)}
              >
                <For each={grp.list()} keyed={(t) => t.id}>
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
                          class={`conn-badge ${grp.showAuthStatus && dt().auth_status === "logged_in" ? "ok" : "muted"}`}
                        >
                          {grp.showAuthStatus && dt().auth_status === "logged_in" ? "Logged in" : "Local"}
                        </span>
                      </div>
                    </div>
                  )}
                </For>
              </ConnGroup>
            </Show>
          )}
        </For>
      </Show>

      {/* Issue Trackers — Slim Hairline List (matching Providers) */}
      <Show when={connFilter() === "issues"}>
        <ConnGroup
          title="Issue Trackers"
          meta={`Home Inbox · ${connCounts().issues}/4 connected`}
          collapsed={isSectionCollapsed("issues")}
          onToggle={() => toggleConnSection("issues")}
        >
          {/* GitHub */}
          {(() => {
            const s = () => appSettings();
            const hasApi = () => Boolean(s().github_token?.trim() || s().github_repos?.trim());
            const isOn = () => Boolean(tools().gh_available || hasApi());
            const repoCount = () =>
              (s().github_repos || "")
                .split(/[,\n]/)
                .map((x) => x.trim())
                .filter(Boolean).length;
            const meta = () => {
              if (repoCount() > 0) {
                return `${repoCount()} API repo(s)${tools().gh_available ? " + local gh CLI" : ""}`;
              }
              return tools().gh_available ? "Local git repos via gh CLI" : "Not connected";
            };
            const buildPatch = () => ({
              github_token: integDraft().github_token || "",
              github_repos: integDraft().github_repos || "",
            });
            return (
              <IntegrationRow
                id="github"
                glyph="GH"
                glyphClass="src-github"
                name="GitHub"
                pill="gh CLI + API"
                isOn={isOn()}
                meta={meta()}
                metaTitle={meta()}
                editLabel={hasApi() ? "Edit" : "Configure"}
                secondaryAction={{
                  show: isOn(),
                  label: "Sync",
                  onClick: () => void syncIssueTracker("github"),
                }}
                clearAction={{
                  show: hasApi(),
                  title: "Clear GitHub API credentials",
                  confirmLabel: "Confirm clear?",
                  patch: { github_token: "", github_repos: "" },
                  note: "Cleared API config",
                }}
                fields={[
                  { key: "github_token", label: "Personal Access Token (optional)", type: "password", placeholder: "ghp_… (for private repos or without gh CLI)" },
                  { key: "github_repos", label: "Repositories (comma-separated)", placeholder: "owner/repo1, owner/repo2" },
                ]}
                footnote={<>Local workspace git repos with <code>gh</code> CLI are detected automatically.</>}
                buildPatch={buildPatch}
                saveAndAction={{
                  label: "Save & Sync",
                  busyLabel: "Syncing…",
                  onClick: (patch) => void syncIssueTracker("github", patch),
                }}
              />
            );
          })()}

          {/* Linear */}
          {(() => {
            const s = () => appSettings();
            const isOn = () => Boolean(s().linear_api_key?.trim());
            const meta = () =>
              isOn()
                ? s().linear_team_key?.trim()
                  ? `Team ${s().linear_team_key!.trim()} · Connected`
                  : "All teams · Connected"
                : "Not connected";
            const buildPatch = () => ({
              linear_api_key: integDraft().linear_api_key || "",
              linear_team_key: integDraft().linear_team_key || "",
            });
            return (
              <IntegrationRow
                id="linear"
                glyph="LIN"
                glyphClass="src-linear"
                name="Linear"
                pill="graphql"
                extraPill={s().linear_team_key?.trim() || undefined}
                isOn={isOn()}
                meta={meta()}
                editLabel={isOn() ? "Edit" : "Connect"}
                editAccent={!isOn()}
                secondaryAction={{
                  show: isOn(),
                  label: "Sync",
                  onClick: () => void syncIssueTracker("linear"),
                }}
                clearAction={{
                  show: isOn(),
                  title: "Disconnect Linear",
                  patch: { linear_api_key: "", linear_team_key: "" },
                  note: "Disconnected",
                }}
                fields={[
                  { key: "linear_api_key", label: "Personal API Key", type: "password", placeholder: "lin_api_…" },
                  { key: "linear_team_key", label: "Team Key (optional)", placeholder: "e.g. ENG" },
                ]}
                footnote="Create a Personal API Key in Linear Settings → Account → API."
                buildPatch={buildPatch}
                saveAndAction={{
                  label: "Save & Sync",
                  busyLabel: "Syncing…",
                  onClick: (patch) => void syncIssueTracker("linear", patch),
                }}
              />
            );
          })()}

          {/* GitLab */}
          {(() => {
            const s = () => appSettings();
            const isOn = () => Boolean(s().gitlab_token?.trim());
            const host = () => (s().gitlab_url || "https://gitlab.com").replace(/^https?:\/\//, "");
            const buildPatch = () => ({
              gitlab_url: integDraft().gitlab_url || "https://gitlab.com",
              gitlab_token: integDraft().gitlab_token || "",
            });
            return (
              <IntegrationRow
                id="gitlab"
                glyph="GL"
                glyphClass="src-gitlab"
                name="GitLab"
                pill="rest v4"
                isOn={isOn()}
                meta={isOn() ? `${host()} · Connected` : "Not connected"}
                editLabel={isOn() ? "Edit" : "Connect"}
                editAccent={!isOn()}
                secondaryAction={{
                  show: isOn(),
                  label: "Sync",
                  onClick: () => void syncIssueTracker("gitlab"),
                }}
                clearAction={{
                  show: isOn(),
                  title: "Disconnect GitLab",
                  patch: { gitlab_token: "" },
                  note: "Disconnected",
                }}
                fields={[
                  { key: "gitlab_url", label: "Instance URL", placeholder: "https://gitlab.com" },
                  { key: "gitlab_token", label: "Personal Access Token", type: "password", placeholder: "glpat-… (read_api scope)" },
                ]}
                footnote={<>Supports gitlab.com or self-hosted instances with <code>read_api</code> scope.</>}
                buildPatch={buildPatch}
                saveAndAction={{
                  label: "Save & Sync",
                  busyLabel: "Syncing…",
                  onClick: (patch) => void syncIssueTracker("gitlab", patch),
                }}
              />
            );
          })()}

          {/* Jira */}
          {(() => {
            const s = () => appSettings();
            const isOn = () => Boolean(s().jira_url?.trim() && s().jira_token?.trim());
            const host = () => (s().jira_url || "").replace(/^https?:\/\//, "");
            const buildPatch = () => ({
              jira_url: integDraft().jira_url || "",
              jira_email: integDraft().jira_email || "",
              jira_token: integDraft().jira_token || "",
            });
            return (
              <IntegrationRow
                id="jira"
                glyph="JR"
                glyphClass="src-jira"
                name="Jira"
                pill="atlassian"
                isOn={isOn()}
                meta={isOn() ? `${host()} · Connected` : "Not connected"}
                editLabel={isOn() ? "Edit" : "Connect"}
                editAccent={!isOn()}
                secondaryAction={{
                  show: isOn(),
                  label: "Sync",
                  onClick: () => void syncIssueTracker("jira"),
                }}
                clearAction={{
                  show: isOn(),
                  title: "Disconnect Jira",
                  patch: { jira_url: "", jira_email: "", jira_token: "" },
                  note: "Disconnected",
                }}
                fieldsLayout="conn-form-row3"
                fields={[
                  { key: "jira_url", label: "Site URL", placeholder: "https://org.atlassian.net" },
                  { key: "jira_email", label: "Account Email", placeholder: "you@company.com" },
                  { key: "jira_token", label: "API Token", type: "password", placeholder: "Atlassian API token" },
                ]}
                footnote="Generate an API token at id.atlassian.com/manage-profile/security/api-tokens."
                buildPatch={buildPatch}
                saveAndAction={{
                  label: "Save & Sync",
                  busyLabel: "Syncing…",
                  onClick: (patch) => void syncIssueTracker("jira", patch),
                }}
              />
            );
          })()}
        </ConnGroup>
      </Show>

      {/* Messaging Bridges — Slim Hairline List (matching Providers) */}
      <Show when={connFilter() === "bridges"}>
        <ConnGroup
          title="Messaging Bridges"
          meta={`Home Conductor · ${connCounts().bridges}/3 connected`}
          collapsed={isSectionCollapsed("bridges")}
          onToggle={() => toggleConnSection("bridges")}
        >
          {/* Telegram */}
          {(() => {
            const s = () => appSettings();
            const isOn = () => Boolean(s().telegram_bot_token?.trim());
            const meta = () =>
              isOn()
                ? s().telegram_chat_id?.trim()
                  ? `Chat ${s().telegram_chat_id!.trim()} · 2-way polling`
                  : "Auto-locks chat ID on first message"
                : "Not connected";
            const buildPatch = () => ({
              telegram_bot_token: integDraft().telegram_bot_token || "",
              telegram_chat_id: integDraft().telegram_chat_id || "",
            });
            return (
              <IntegrationRow
                id="telegram"
                glyph="TG"
                glyphClass="src-telegram"
                name="Telegram"
                pill="2-way bot"
                isOn={isOn()}
                meta={meta()}
                editLabel={isOn() ? "Edit" : "Connect"}
                editAccent={!isOn()}
                secondaryAction={{
                  show: isOn(),
                  label: "Test",
                  onClick: () => void testMessagingBridge("telegram"),
                }}
                clearAction={{
                  show: isOn(),
                  title: "Disconnect Telegram",
                  patch: { telegram_bot_token: "", telegram_chat_id: "" },
                  note: "Disconnected",
                }}
                fields={[
                  { key: "telegram_bot_token", label: "Bot Token", type: "password", placeholder: "123456:ABC… (from @BotFather)" },
                  { key: "telegram_chat_id", label: "Allowed Chat ID (optional)", placeholder: "Auto-learns on first message if blank" },
                ]}
                footnote="Messages to your bot steer your persistent Home Conductor and reply back here."
                buildPatch={buildPatch}
                saveAndAction={{
                  label: "Save & Test",
                  busyLabel: "Testing…",
                  onClick: (patch) => void testMessagingBridge("telegram", patch),
                }}
              />
            );
          })()}

          {/* Discord (2-Way Bot + Outbound Webhook) */}
          {(() => {
            const s = () => appSettings();
            const botOn = () => Boolean(s().discord_bot_token?.trim() && s().discord_channel_id?.trim());
            const whOn = () => Boolean(s().discord_webhook_url?.trim());
            const isOn = () => botOn() || whOn();
            const meta = () =>
              botOn()
                ? `Channel ${s().discord_channel_id} · 2-way Home Conductor`
                : whOn()
                  ? "Mirrors Home Conductor replies"
                  : "Not connected";
            const buildPatch = () => ({
              discord_bot_token: integDraft().discord_bot_token || "",
              discord_channel_id: integDraft().discord_channel_id || "",
              discord_webhook_url: integDraft().discord_webhook_url || "",
            });
            return (
              <IntegrationRow
                id="discord"
                glyph="DC"
                glyphClass="src-discord"
                name="Discord"
                pill={botOn() ? "2-way bot" : "webhook"}
                isOn={isOn()}
                meta={meta()}
                editLabel={isOn() ? "Edit" : "Connect"}
                editAccent={!isOn()}
                secondaryAction={{
                  show: isOn(),
                  label: "Test",
                  onClick: () => void testMessagingBridge("discord"),
                }}
                clearAction={{
                  show: isOn(),
                  title: "Disconnect Discord",
                  patch: { discord_webhook_url: "", discord_bot_token: "", discord_channel_id: "" },
                  note: "Disconnected",
                }}
                fieldsLayout="prov-edit-grid"
                fields={[
                  { key: "discord_bot_token", label: "2-Way Bot Token", type: "password", placeholder: "Bot token (Message Content Intent enabled)" },
                  { key: "discord_channel_id", label: "Channel ID", placeholder: "e.g. 123456789012345678" },
                ]}
                extraField={{
                  key: "discord_webhook_url",
                  label: "Outbound Webhook URL (optional)",
                  type: "password",
                  placeholder: "https://discord.com/api/webhooks/…",
                }}
                footnote="With Bot Token + Channel ID, messages in that channel wake the Home Conductor and stream replies back."
                buildPatch={buildPatch}
                saveAndAction={{
                  label: "Save & Test",
                  busyLabel: "Testing…",
                  onClick: (patch) => void testMessagingBridge("discord", patch),
                }}
              />
            );
          })()}

          {/* Inbound Autonomous Webhook Triggers */}
          {(() => {
            const s = () => appSettings();
            const triggerUrl = () => {
              const origin =
                typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:4321";
              return `${origin}/api/webhooks/trigger`;
            };
            const savedSecret = () => (s().webhook_trigger_secret || "").trim();
            const copyablePlainSecret = () => {
              const sec = savedSecret();
              if (!sec) return "";
              if (!isMaskedSecret(sec)) return sec;
              return sessionWebhookSecret();
            };
            return (
              <IntegrationRow
                id="webhook-trigger"
                glyph="WH"
                glyphClass="src-webhook"
                name="Inbound Triggers"
                pill={savedSecret() ? "secured" : "open"}
                isOn={true}
                meta={`POST /api/webhooks/trigger · label: ${s().webhook_trigger_label || "duet"}`}
                editLabel="Configure"
                extraActions={
                  <>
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
                    <Show when={savedSecret()}>
                      <button
                        type="button"
                        class="conn-act-btn quiet"
                        title={
                          copyablePlainSecret()
                            ? "Copy X-Duet-Secret header"
                            : "Copy X-Duet-Secret header template (saved secret is masked)"
                        }
                        onClick={() => {
                          const plain = copyablePlainSecret();
                          if (plain) {
                            void navigator.clipboard?.writeText(`X-Duet-Secret: ${plain}`);
                            setIntegStatus("webhook-trigger", true, "Copied X-Duet-Secret header ✓");
                          } else {
                            void navigator.clipboard?.writeText("X-Duet-Secret: <your-webhook-secret>");
                            setIntegStatus(
                              "webhook-trigger",
                              true,
                              "Copied header template — saved secret is masked and cannot be read back. Re-enter and save to copy the raw value.",
                            );
                          }
                        }}
                      >
                        Copy Header
                      </button>
                    </Show>
                  </>
                }
                fieldsLayout="prov-edit-grid"
                fields={[
                  { key: "webhook_trigger_label", label: "GitHub / Linear Trigger Label", placeholder: "duet" },
                  { key: "webhook_trigger_secret", label: "Shared Secret (pass via X-Duet-Secret header)", type: "password", placeholder: "Optional shared secret" },
                ]}
                footnote={
                  <>
                    Accepts GitHub issue webhooks, Linear issue webhooks, or generic{" "}
                    <code>{"{\"prompt\": \"…\"}"}</code> JSON and wakes the Home Conductor with Verify Loop.
                  </>
                }
                buildPatch={() => ({
                  webhook_trigger_label: integDraft().webhook_trigger_label || "duet",
                  webhook_trigger_secret: integDraft().webhook_trigger_secret || "",
                })}
              />
            );
          })()}
        </ConnGroup>
      </Show>
    </div>
    </>
  );
}
