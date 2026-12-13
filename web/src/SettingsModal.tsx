import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import {
  IconBranch,
  IconFileCode,
  IconFolder,
  IconGlobe,
  IconKeyboard,
  IconSettings,
  IconSliders,
  IconSparkles,
} from "./icons";
import {
  ACCENTS,
  type AppearancePrefs,
  THEMES,
} from "./themes";
import {
  KEYBIND_DEFS,
  type KeybindActionId,
  type KeybindMap,
  eventToChord,
  formatChord,
} from "./keybinds";
import type {
  AppSettings,
  ConfigResponse,
  ConnectionKind,
  ConnectionRecord,
  DiscoveredTool,
  ProviderStatus,
  ScheduleRecord,
  VcsToolsStatus,
} from "./types";

export type SettingsTabId =
  | "general"
  | "appearance"
  | "projects"
  | "vcs"
  | "connections"
  | "schedules"
  | "keys";

const KEYBIND_GROUPS: Array<"Workspaces" | "Columns" | "Open & Views"> = [
  "Workspaces",
  "Columns",
  "Open & Views",
];

function ToggleSwitch(props: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked ? "true" : "false"}
      aria-label={props.label}
      class={`toggle-switch ${props.checked ? "on" : ""}`}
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
  onMoveWorkspaceOrder: (ws: string, delta: -1 | 1) => void;
  onUpdateKeybind: (action: KeybindActionId, chord: string) => void;
  onResetKeybinds: () => void;
  onConfigReloaded: (defaultProvider: string, providers: ProviderStatus[]) => void;
  onOpenSshTerminal: (target: string, remotePath: string) => void;
  onSettingsChanged?: (settings: AppSettings) => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const [tab, setTab] = createSignal<SettingsTabId>("general");
  const [cfg, setCfg] = createSignal<ConfigResponse | null>(null);
  const [cfgSource, setCfgSource] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [saveMsg, setSaveMsg] = createSignal<{ ok: boolean; text: string } | null>(null);

  // Workspaces form
  const [newWsName, setNewWsName] = createSignal("");
  const [newWsDir, setNewWsDir] = createSignal("");

  // Keybinds recorder
  const [recordingId, setRecordingId] = createSignal<KeybindActionId | null>(null);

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
  });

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
  const [connFilter, setConnFilter] = createSignal<"all" | "detected" | ConnectionKind>("all");
  const [addingConn, setAddingConn] = createSignal(false);
  const [testingId, setTestingId] = createSignal("");
  const [discoveredTools, setDiscoveredTools] = createSignal<DiscoveredTool[]>([]);
  const [checkingUpdates, setCheckingUpdates] = createSignal(false);
  const [updatingToolId, setUpdatingToolId] = createSignal("");

  // Add Connection Form Fields
  const [cKind, setCKind] = createSignal<ConnectionKind>("provider");
  const [cName, setCName] = createSignal("");
  const [cEndpoint, setCEndpoint] = createSignal("");
  const [cCommand, setCCommand] = createSignal("");
  const [cArgs, setCArgs] = createSignal("");
  const [cModel, setCModel] = createSignal("");
  const [cApiKeyEnv, setCApiKeyEnv] = createSignal("");
  const [cTarget, setCTarget] = createSignal("");
  const [cScope, setCScope] = createSignal("global");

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

  const loadDiscovery = async (checkUpdates = false) => {
    if (checkUpdates) setCheckingUpdates(true);
    try {
      const res = checkUpdates ? await api.discoveryCheckUpdates() : await api.discovery();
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
    } catch {}
  };

  const loadConfig = async () => {
    try {
      const data = await api.configGet();
      setCfg(data);
      setCfgSource(data.source);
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
        void loadConfig();
        void loadAppSettings();
        void loadConnections();
        void loadDiscovery(false);
        void loadSchedules();
      } else {
        setRecordingId(null);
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

  const saveConfigSource = async (source: string) => {
    setSaving(true);
    setSaveMsg(null);
    try {
      const res = await api.configSave(source);
      if (res.ok) {
        setCfgSource(source);
        setSaveMsg({ ok: true, text: "Validated with dcf & hot-reloaded." });
        props.onConfigReloaded(res.default_provider, res.providers);
      } else {
        setSaveMsg({ ok: false, text: res.error || "Config validation failed" });
      }
    } catch (err) {
      setSaveMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Failed to save config",
      });
    } finally {
      setSaving(false);
    }
  };

  const setDefaultProviderInConfig = async (provId: string) => {
    const src = cfgSource();
    if (!src) return;
    const updated = /^default_provider\s*=.*$/m.test(src)
      ? src.replace(/^default_provider\s*=.*$/m, `default_provider = ${provId}`)
      : `default_provider = ${provId}\n${src}`;
    await saveConfigSource(updated);
  };

  const submitConnection = async () => {
    if (!cName().trim()) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      await api.connectionSave({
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
      setCName("");
      setCEndpoint("");
      setCCommand("");
      setCArgs("");
      setCModel("");
      setCApiKeyEnv("");
      setCTarget("");
      setAddingConn(false);
      await loadConnections();
      if (cKind() === "provider") await refreshProvidersList();
      setSaveMsg({ ok: true, text: "Connection saved." });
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
    if (f === "detected") return [];
    if (f === "all") return connections();
    return connections().filter((c) => c.kind === f);
  });

  const tabMeta: Record<SettingsTabId, { title: string; sub: string }> = {
    general: {
      title: "General",
      sub: "Default agent behavior, reasoning effort, interaction mode, and notifications.",
    },
    appearance: {
      title: "Appearance & Motion",
      sub: "Switch themes instantaneously, customize accent color, font scale, and Niri animations.",
    },
    projects: {
      title: "Workspaces & Projects",
      sub: "Reorder workspaces and bind each to a project root for Chats, Terminals, Files, and Diffs.",
    },
    vcs: {
      title: "VCS",
      sub: "Configure version control isolation workspaces, base revisions, and per-turn rewind.",
    },
    connections: {
      title: "Connections",
      sub: "Manage AI Providers, MCP servers, Remote SSH / duet peers, and Webhooks with live health checks.",
    },
    schedules: {
      title: "Scheduled Runs",
      sub: "Recurring background agent runs persisted in SQLite.",
    },
    keys: {
      title: "Keybinds",
      sub: "Click any shortcut to rebind it (saved automatically). Alt+1–9 also jumps to workspaces.",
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
                <span>Appearance</span>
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
                title={`Open ${cfg()?.path || "duet.dcf"} in your text editor`}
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
                      disabled={checkingUpdates()}
                      onClick={() => void loadDiscovery(true)}
                    >
                      {checkingUpdates() ? "Checking…" : "Check Updates"}
                    </button>
                    <button
                      type="button"
                      class="primary-btn"
                      onClick={() => setAddingConn((v) => !v)}
                    >
                      {addingConn() ? "Cancel" : "+ Add Connection"}
                    </button>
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
                </div>
              </Show>

              {/* Tab 1.5: Appearance & Motion */}
              <Show when={tab() === "appearance"}>
                <div class="settings-scroll">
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

              {/* Tab 2: Workspaces & Project Roots */}
              <Show when={tab() === "projects"}>
                <div class="settings-scroll">
                  <div class="settings-list">
                    <For each={props.workspaces} keyed={(ws) => ws}>
                      {(ws, i) => (
                        <div class="settings-ws-row">
                          <div class="ws-order-controls">
                            <button
                              type="button"
                              class="ws-ord-btn"
                              disabled={i() === 0}
                              title="Move workspace up"
                              onClick={() => props.onMoveWorkspaceOrder(ws(), -1)}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              class="ws-ord-btn"
                              disabled={i() === props.workspaces.length - 1}
                              title="Move workspace down"
                              onClick={() => props.onMoveWorkspaceOrder(ws(), 1)}
                            >
                              ↓
                            </button>
                          </div>
                          <span class="settings-ws-name">/ {ws()}</span>
                          <input
                            class="settings-path-input"
                            type="text"
                            placeholder=". (server root)"
                            value={props.workspaceDirs[ws()] ?? "."}
                            onInput={(e) =>
                              props.onSetWorkspaceDir(ws(), e.currentTarget.value)
                            }
                          />
                        </div>
                      )}
                    </For>
                  </div>

                  <form
                    class="settings-add-ws"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newWsName().trim()) return;
                      props.onCreateWorkspace(newWsName().trim(), newWsDir().trim() || ".");
                      setNewWsName("");
                      setNewWsDir("");
                    }}
                  >
                    <input
                      class="settings-path-input small"
                      type="text"
                      placeholder="Name (e.g. dyn)"
                      value={newWsName()}
                      onInput={(e) => setNewWsName(e.currentTarget.value)}
                    />
                    <input
                      class="settings-path-input"
                      type="text"
                      placeholder="Project directory (e.g. /home/mdray/17robots/dyn)"
                      value={newWsDir()}
                      onInput={(e) => setNewWsDir(e.currentTarget.value)}
                    />
                    <button type="submit" class="primary-btn">
                      Add
                    </button>
                  </form>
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

              {/* Tab 4: Unified Connections Hub (Providers, MCP Servers, Remote SSH/Peers, Webhooks) */}
              <Show when={tab() === "connections"}>
                <div class="settings-scroll">
                  {/* Compact single-row segmented filter bar */}
                  <div class="conn-filter-bar">
                    <div class="segmented-group">
                      {(
                        [
                          { id: "all", label: "All" },
                          { id: "detected", label: "Discovered" },
                          { id: "provider", label: "Providers" },
                          { id: "mcp", label: "MCP" },
                          { id: "remote", label: "Remote" },
                          { id: "webhook", label: "Webhooks" },
                        ] as const
                      ).map((pill) => (
                        <button
                          type="button"
                          class={`seg-btn ${connFilter() === pill.id ? "active" : ""}`}
                          onClick={() => setConnFilter(pill.id)}
                        >
                          {pill.label}
                        </button>
                      ))}
                    </div>
                    <span class="spacer" />
                    <Show when={tools().tailscale_available}>
                      <span class="tp-tag wt-tag">Tailscale</span>
                    </Show>
                    <Show when={tools().ssh_available}>
                      <span class="tp-tag">SSH</span>
                    </Show>
                  </div>

                  {/* Auto-Discovered Binaries, Login Status & Updates */}
                  <Show when={(connFilter() === "all" || connFilter() === "detected") && discoveredTools().length > 0}>
                    <div class="menu-section-label">
                      Auto-Discovered Binaries · Auth &amp; Updates
                    </div>
                    <div class="discovery-grid">
                      <For
                        each={discoveredTools().filter((t) => t.found || t.category === "agent")}
                        keyed={(t) => t.id}
                      >
                        {(dt) => {
                          const authCls = () => {
                            const st = dt().auth_status;
                            if (st === "logged_in" || st === "api_key" || st === "local") return "st-ok";
                            if (st === "not_logged_in") return "st-warn";
                            return "st-muted";
                          };
                          const authText = () => {
                            const st = dt().auth_status;
                            if (st === "logged_in") return "Logged in";
                            if (st === "api_key") return "API key";
                            if (st === "local") return "Local";
                            if (st === "not_logged_in") return "Sign in";
                            return "Not installed";
                          };
                          return (
                            <div class={`discovery-card ${dt().found ? "found" : "missing"}`}>
                              <div class="discovery-top">
                                <span class={dt().found ? "t-dot ok" : "t-dot"} />
                                <strong>{dt().name}</strong>
                                <Show when={dt().version}>
                                  <span class="tp-tag">v{dt().version}</span>
                                </Show>
                                <span class="spacer" />
                                <span class={`status-pill ${authCls()}`}>{authText()}</span>
                              </div>
                              <div class="discovery-sub" title={dt().path || dt().auth_detail}>
                                {dt().auth_detail}
                                <Show when={dt().path}>
                                  {" · "}
                                  <span class="discovery-path">{dt().path}</span>
                                </Show>
                              </div>
                              <Show when={dt().update_available}>
                                <div class="discovery-update-row">
                                  <span class="tp-tag wt-tag">
                                    Update: v{dt().version} → v{dt().latest_version}
                                  </span>
                                  <span class="spacer" />
                                  <button
                                    type="button"
                                    class="mini-btn active-pill"
                                    disabled={updatingToolId() === dt().id}
                                    onClick={() => void updateDiscoveredTool(dt().id)}
                                  >
                                    {updatingToolId() === dt().id ? "Updating…" : "Update"}
                                  </button>
                                </div>
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </Show>

                  {/* Inline Add Connection Drawer */}
                  <Show when={addingConn()}>
                    <form
                      class="conn-add-card"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitConnection();
                      }}
                    >
                      <div class="conn-add-head">
                        <strong>New Connection</strong>
                        <div class="segmented-group">
                          {(
                            [
                              { id: "provider", label: "Provider" },
                              { id: "mcp", label: "MCP Server" },
                              { id: "remote", label: "Remote SSH / Peer" },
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
                      </div>

                      <div class="conn-form-grid">
                        <input
                          class="settings-path-input"
                          type="text"
                          placeholder={
                            cKind() === "provider"
                              ? "Name (e.g. OpenRouter, LM Studio)"
                              : cKind() === "mcp"
                                ? "MCP name (e.g. trackr, postgres, github)"
                                : cKind() === "remote"
                                  ? "Machine name (e.g. GPU Box, Prod VPS)"
                                  : "Webhook name (e.g. Discord alerts)"
                          }
                          value={cName()}
                          onInput={(e) => setCName(e.currentTarget.value)}
                        />

                        <Show when={cKind() === "provider"}>
                          <input
                            class="settings-path-input"
                            type="text"
                            placeholder="HTTP Endpoint (e.g. https://openrouter.ai/api/v1/chat/completions)"
                            value={cEndpoint()}
                            onInput={(e) => setCEndpoint(e.currentTarget.value)}
                          />
                          <div class="conn-form-row2">
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="Default model (e.g. anthropic/claude-sonnet-4)"
                              value={cModel()}
                              onInput={(e) => setCModel(e.currentTarget.value)}
                            />
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="API key env var (e.g. OPENROUTER_API_KEY)"
                              value={cApiKeyEnv()}
                              onInput={(e) => setCApiKeyEnv(e.currentTarget.value)}
                            />
                          </div>
                          <input
                            class="settings-path-input"
                            type="text"
                            placeholder="Or local CLI command (optional, e.g. claude / codex)"
                            value={cCommand()}
                            onInput={(e) => setCCommand(e.currentTarget.value)}
                          />
                        </Show>

                        <Show when={cKind() === "mcp"}>
                          <div class="conn-form-row2">
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="stdio command (e.g. npx, uvx, bunx)"
                              value={cCommand()}
                              onInput={(e) => setCCommand(e.currentTarget.value)}
                            />
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="Args (e.g. -y @modelcontextprotocol/server-github)"
                              value={cArgs()}
                              onInput={(e) => setCArgs(e.currentTarget.value)}
                            />
                          </div>
                          <div class="conn-form-row2">
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="Or HTTP/SSE MCP URL (optional)"
                              value={cEndpoint()}
                              onInput={(e) => setCEndpoint(e.currentTarget.value)}
                            />
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="Scope (global or workspace name)"
                              value={cScope()}
                              onInput={(e) => setCScope(e.currentTarget.value)}
                            />
                          </div>
                        </Show>

                        <Show when={cKind() === "remote"}>
                          <div class="conn-form-row2">
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="SSH target (e.g. mdray@gpu-box.ts.net)"
                              value={cTarget()}
                              onInput={(e) => setCTarget(e.currentTarget.value)}
                            />
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="Or remote duet URL (e.g. http://100.x.y.z:4321)"
                              value={cEndpoint()}
                              onInput={(e) => setCEndpoint(e.currentTarget.value)}
                            />
                          </div>
                          <input
                            class="settings-path-input"
                            type="text"
                            placeholder="Default remote repo path (e.g. ~/projects/app)"
                            value={cScope()}
                            onInput={(e) => setCScope(e.currentTarget.value)}
                          />
                        </Show>

                        <Show when={cKind() === "webhook"}>
                          <div class="conn-form-row2">
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="Webhook URL (https://...)"
                              value={cEndpoint()}
                              onInput={(e) => setCEndpoint(e.currentTarget.value)}
                            />
                            <input
                              class="settings-path-input"
                              type="text"
                              placeholder="Events (completed,failed,approval)"
                              value={cScope()}
                              onInput={(e) => setCScope(e.currentTarget.value)}
                            />
                          </div>
                        </Show>
                      </div>

                      <div class="conn-add-foot">
                        <span class="settings-prov-detail">
                          API keys are referenced by env var name — never stored plaintext in <code>duet.dcf</code>.
                        </span>
                        <button type="submit" class="primary-btn" disabled={saving()}>
                          Save Connection
                        </button>
                      </div>
                    </form>
                  </Show>

                  {/* Saved Connections List */}
                  <Show when={filteredConnections().length > 0}>
                    <div class="menu-section-label">Configured Connections</div>
                    <div class="settings-prov-grid">
                      <For each={filteredConnections()} keyed={(c) => c.id}>
                        {(conn) => (
                          <div class={`settings-prov-card ${conn().enabled ? "active" : ""}`}>
                            <div class="settings-prov-top">
                              <span
                                class={
                                  conn().status === "error"
                                    ? "t-dot err"
                                    : conn().enabled
                                      ? "t-dot ok"
                                      : "t-dot"
                                }
                              />
                              <strong>{conn().name}</strong>
                              <span class="tp-tag">{conn().kind}</span>
                              <Show when={conn().model}>
                                <span class="tp-tag">{conn().model}</span>
                              </Show>
                              <Show when={conn().scope && conn().scope !== "global"}>
                                <span class="tp-tag">{conn().scope}</span>
                              </Show>
                              <span class="spacer" />
                              <Show when={conn().kind === "remote" && conn().target}>
                                <button
                                  type="button"
                                  class="mini-btn"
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
                                class="mini-btn"
                                disabled={testingId() === conn().id}
                                onClick={() => void testConnection(conn().id)}
                              >
                                {testingId() === conn().id ? "Testing…" : "Test"}
                              </button>
                              <button
                                type="button"
                                class="mini-btn"
                                onClick={() =>
                                  void api.connectionToggle(conn().id).then(async () => {
                                    await loadConnections();
                                    if (conn().kind === "provider") await refreshProvidersList();
                                  })
                                }
                              >
                                {conn().enabled ? "Pause" : "Enable"}
                              </button>
                              <button
                                type="button"
                                class="mini-btn danger-text"
                                onClick={() =>
                                  void api.connectionDelete(conn().id).then(async () => {
                                    await loadConnections();
                                    if (conn().kind === "provider") await refreshProvidersList();
                                  })
                                }
                              >
                                Delete
                              </button>
                            </div>
                            <div class="settings-prov-detail">
                              {conn().target
                                ? `ssh ${conn().target}`
                                : conn().command
                                  ? `${conn().command} ${conn().args}`.trim()
                                  : conn().endpoint}
                              {conn().api_key_env ? ` · $${conn().api_key_env}` : ""}
                              {conn().detail ? ` — ${conn().detail}` : ""}
                            </div>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  {/* Built-in duet.dcf Providers */}
                  <Show when={connFilter() === "all" || connFilter() === "provider"}>
                    <div class="menu-section-label" style="margin-top: 6px;">
                      Built-in Providers (duet.dcf)
                    </div>
                    <div class="settings-prov-grid">
                      <For
                        each={props.providers.filter(
                          (p) => !connections().some((c) => c.id === p.id),
                        )}
                        keyed={(p) => p.id}
                      >
                        {(p) => {
                          const isDef = () => p().id === props.defaultProvider;
                          return (
                            <div class={`settings-prov-card ${isDef() ? "active" : ""}`}>
                              <div class="settings-prov-top">
                                <span class={p().available ? "t-dot ok" : "t-dot"} />
                                <strong>{p().label}</strong>
                                <span class="tp-tag">{p().kind}</span>
                                <div class="spacer" />
                                <Show
                                  when={!isDef()}
                                  fallback={<span class="status-pill st-ok">Default</span>}
                                >
                                  <button
                                    type="button"
                                    class="mini-btn"
                                    disabled={saving()}
                                    onClick={() => void setDefaultProviderInConfig(p().id)}
                                  >
                                    Set default
                                  </button>
                                </Show>
                              </div>
                              <div class="settings-prov-detail">{p().detail}</div>
                            </div>
                          );
                        }}
                      </For>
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
                  <For each={KEYBIND_GROUPS}>
                    {(group) => (
                      <div class="keybind-group">
                        <div class="menu-section-label">{group}</div>
                        <div class="keys-grid">
                          <For each={KEYBIND_DEFS.filter((d) => d.group === group)}>
                            {(def) => {
                              const isRec = () => recordingId() === def.id;
                              const chord = () => props.keybinds[def.id] ?? def.defaultChord;
                              const isCustom = () => chord() !== def.defaultChord;
                              return (
                                <div class={`key-row ${isRec() ? "recording" : ""}`}>
                                  <span class="key-desc">{def.label}</span>
                                  <button
                                    type="button"
                                    class={`keybind-btn ${isRec() ? "recording" : ""} ${isCustom() ? "custom" : ""}`}
                                    title="Click and press a new key combination"
                                    onClick={() => setRecordingId(isRec() ? null : def.id)}
                                  >
                                    {isRec() ? "Press keys…" : formatChord(chord())}
                                  </button>
                                </div>
                              );
                            }}
                          </For>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </section>
          </div>
        </div>
      </div>
    </Show>
  );
}
