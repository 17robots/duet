import { For, Show, createEffect, createSignal } from "solid-js";
import { api } from "./api";
import { IconFileCode, IconFolder, IconKeyboard, IconSliders, IconSparkles } from "./icons";
import {
  KEYBIND_DEFS,
  type KeybindActionId,
  type KeybindMap,
  eventToChord,
  formatChord,
} from "./keybinds";
import type { ConfigResponse, ProviderStatus, ScheduleRecord } from "./types";

const KEYBIND_GROUPS: Array<"Workspaces" | "Columns" | "Open & Views"> = [
  "Workspaces",
  "Columns",
  "Open & Views",
];

export interface SettingsModalProps {
  open: boolean;
  initialTab?: "projects" | "providers" | "schedules" | "config" | "keys";
  providers: ProviderStatus[];
  defaultProvider: string;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  keybinds: KeybindMap;
  notifyEnabled: boolean;
  onToggleNotify: (enabled: boolean) => void;
  onClose: () => void;
  onSetWorkspaceDir: (ws: string, dir: string) => void;
  onCreateWorkspace: (name: string, dir: string) => void;
  onMoveWorkspaceOrder: (ws: string, delta: -1 | 1) => void;
  onUpdateKeybind: (action: KeybindActionId, chord: string) => void;
  onResetKeybinds: () => void;
  onConfigReloaded: (defaultProvider: string, providers: ProviderStatus[]) => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const [tab, setTab] = createSignal<"projects" | "providers" | "schedules" | "config" | "keys">("projects");
  const [cfg, setCfg] = createSignal<ConfigResponse | null>(null);
  const [cfgSource, setCfgSource] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [saveMsg, setSaveMsg] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [newWsName, setNewWsName] = createSignal("");
  const [newWsDir, setNewWsDir] = createSignal("");
  const [recordingId, setRecordingId] = createSignal<KeybindActionId | null>(null);
  const [schedules, setSchedules] = createSignal<ScheduleRecord[]>([]);
  const [schName, setSchName] = createSignal("");
  const [schPrompt, setSchPrompt] = createSignal("");
  const [schMins, setSchMins] = createSignal(60);

  const loadSchedules = async () => {
    try {
      setSchedules(await api.schedulesList());
    } catch {}
  };

  const loadConfig = async () => {
    try {
      const data = await api.configGet();
      setCfg(data);
      setCfgSource(data.source);
    } catch {
      // Ignore transient error
    }
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (isOpen) {
        if (props.initialTab) setTab(props.initialTab);
        setSaveMsg(null);
        setRecordingId(null);
        void loadConfig();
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
            {/* Sleek left nav rail */}
            <aside class="settings-nav">
              <div class="settings-nav-title">Settings</div>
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
                class={`settings-nav-btn ${tab() === "providers" ? "active" : ""}`}
                onClick={() => setTab("providers")}
              >
                <IconSparkles size={13} />
                <span>Providers</span>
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
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "config" ? "active" : ""}`}
                onClick={() => setTab("config")}
              >
                <IconFileCode size={13} />
                <span>duet.dcf</span>
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "keys" ? "active" : ""}`}
                onClick={() => setTab("keys")}
              >
                <IconKeyboard size={13} />
                <span>Keybinds</span>
              </button>
              <div class="spacer" />
              <div class="settings-foot-meta">
                <span>{cfg()?.path || "duet.dcf"}</span>
                <span>:{cfg()?.port || 4321}</span>
              </div>
            </aside>

            {/* Right content pane */}
            <section class="settings-body">
              <div class="settings-head">
                <div>
                  <div class="modal-title">
                    {tab() === "projects"
                      ? "Workspaces & Projects"
                      : tab() === "providers"
                        ? "Providers & Models"
                        : tab() === "schedules"
                          ? "Scheduled Runs & Alerts"
                          : tab() === "config"
                            ? "Typed DCF Config"
                            : "Keybinds"}
                  </div>
                  <div class="modal-sub">
                    {tab() === "projects"
                      ? "Reorder workspaces and bind each to a project root for Chats, Terminals, Files, and Diffs."
                      : tab() === "providers"
                        ? "Detected local CLIs and OpenAI-compatible HTTP endpoints."
                        : tab() === "schedules"
                          ? "Recurring background agent runs persisted in SQLite + desktop notifications."
                          : tab() === "config"
                            ? "Validated via schemas/providers.schema.dcf with zero-restart hot reload."
                            : "Click any shortcut to rebind it (saved automatically). Alt+1–9 also jumps to workspaces."}
                  </div>
                </div>
                <div style="display:flex; gap:6px; align-items:center;">
                  <Show when={tab() === "keys"}>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => props.onResetKeybinds()}
                    >
                      Reset defaults
                    </button>
                  </Show>
                  <button type="button" class="icon-btn" onClick={() => props.onClose()}>
                    Esc
                  </button>
                </div>
              </div>

              <Show when={saveMsg()}>
                {(m) => (
                  <div class={m().ok ? "dcf-ok-box" : "turn-error"}>{m().text}</div>
                )}
              </Show>

              {/* Tab 1: Workspaces & Project Roots + Reordering */}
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

              {/* Tab 2: Providers & Models */}
              <Show when={tab() === "providers"}>
                <div class="settings-scroll">
                  <div class="settings-prov-grid">
                    <For each={props.providers} keyed={(p) => p.id}>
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
                </div>
              </Show>

              {/* Tab 2.5: Scheduled Runs & Desktop Notifications */}
              <Show when={tab() === "schedules"}>
                <div class="settings-scroll">
                  <div class="settings-prov-card">
                    <div class="settings-prov-top">
                      <strong>Desktop Notifications</strong>
                      <span class="spacer" />
                      <button
                        type="button"
                        class={`mini-btn ${props.notifyEnabled ? "active-pill" : ""}`}
                        onClick={() => props.onToggleNotify(!props.notifyEnabled)}
                      >
                        {props.notifyEnabled ? "Enabled" : "Disabled"}
                      </button>
                    </div>
                    <div class="settings-prov-detail">
                      Notify when a background thread completes or pauses at an approval gate.
                    </div>
                  </div>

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

              {/* Tab 3: Raw duet.dcf editor */}
              <Show when={tab() === "config"}>
                <div class="settings-config-wrap">
                  <textarea
                    class="dcf-editor settings-dcf-editor"
                    spellcheck={false}
                    value={cfgSource()}
                    onInput={(e) => setCfgSource(e.currentTarget.value)}
                  />
                  <div class="settings-config-foot">
                    <span class="tp-tag">schemas/providers.schema.dcf</span>
                    <div class="spacer" />
                    <button
                      type="button"
                      class="chrome-btn"
                      onClick={() => void loadConfig()}
                    >
                      Revert
                    </button>
                    <button
                      type="button"
                      class="primary-btn"
                      disabled={saving()}
                      onClick={() => void saveConfigSource(cfgSource())}
                    >
                      {saving() ? "Validating…" : "Validate & Save"}
                    </button>
                  </div>
                </div>
              </Show>

              {/* Tab 4: Interactive Keybind Recorder */}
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
