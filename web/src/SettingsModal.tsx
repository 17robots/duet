import { For, Show, createEffect, createSignal } from "solid-js";
import { api } from "./api";
import type { ConfigResponse, ProviderStatus } from "./types";

const SHORTCUTS: Array<{ keys: string; desc: string }> = [
  { keys: "Alt+H / Alt+L", desc: "Glide focus left / right across columns" },
  { keys: "Alt+Shift+H / L", desc: "Reorder focused column left / right" },
  { keys: "Alt+K / Alt+J", desc: "Switch vertical workspace up / down" },
  { keys: "Alt+N", desc: "New Chat column" },
  { keys: "Alt+T", desc: "New native PTY Terminal column" },
  { keys: "Alt+P", desc: "Open Files Viewer column" },
  { keys: "Alt+D", desc: "Open PR & Git Diff column" },
  { keys: "Alt+V", desc: "Open Live Dev Preview column" },
  { keys: "Alt+B", desc: "Open Polyglot Code Lab" },
  { keys: "Alt+F", desc: "Toggle single-thread Zen Focus Mode" },
  { keys: "Alt+O", desc: "Toggle frameless Niri Overview" },
  { keys: "Alt+R", desc: "Cycle column width (⅓ · ½ · ⅔ · 1)" },
  { keys: "Alt+C / Alt+E", desc: "Stack right column / expel pane" },
  { keys: "Alt+W", desc: "Archive / close focused pane" },
  { keys: "Alt+,", desc: "Open Settings" },
  { keys: "⌘K / Ctrl+K", desc: "Command Palette" },
];

export interface SettingsModalProps {
  open: boolean;
  providers: ProviderStatus[];
  defaultProvider: string;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  onClose: () => void;
  onSetWorkspaceDir: (ws: string, dir: string) => void;
  onCreateWorkspace: (name: string, dir: string) => void;
  onConfigReloaded: (defaultProvider: string, providers: ProviderStatus[]) => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const [tab, setTab] = createSignal<"projects" | "providers" | "config" | "keys">("projects");
  const [cfg, setCfg] = createSignal<ConfigResponse | null>(null);
  const [cfgSource, setCfgSource] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [saveMsg, setSaveMsg] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [newWsName, setNewWsName] = createSignal("");
  const [newWsDir, setNewWsDir] = createSignal("");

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
        setSaveMsg(null);
        void loadConfig();
      }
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
        <div class="modal-card settings-card">
          <div class="settings-layout">
            {/* Quiet left nav rail */}
            <aside class="settings-nav">
              <div class="settings-nav-title">Settings</div>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "projects" ? "active" : ""}`}
                onClick={() => setTab("projects")}
              >
                Projects &amp; Workspaces
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "providers" ? "active" : ""}`}
                onClick={() => setTab("providers")}
              >
                Providers &amp; Models
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "config" ? "active" : ""}`}
                onClick={() => setTab("config")}
              >
                Config (duet.dcf)
              </button>
              <button
                type="button"
                class={`settings-nav-btn ${tab() === "keys" ? "active" : ""}`}
                onClick={() => setTab("keys")}
              >
                Keybindings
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
                      ? "Projects & Workspaces"
                      : tab() === "providers"
                        ? "Providers & Models"
                        : tab() === "config"
                          ? "Typed DCF Config"
                          : "Niri & Duet Keybindings"}
                  </div>
                  <div class="modal-sub">
                    {tab() === "projects"
                      ? "Bind each workspace to a project directory — Chats, Terminals, Files, and PR/Diff open there automatically."
                      : tab() === "providers"
                        ? "Live health of local CLI agents and OpenAI-compatible HTTP endpoints from duet.dcf."
                        : tab() === "config"
                          ? "Validated against schemas/providers.schema.dcf and hot-reloaded with zero restart."
                          : "Keyboard-first navigation styled after niri."}
                  </div>
                </div>
                <button type="button" class="icon-btn" onClick={() => props.onClose()}>
                  Esc
                </button>
              </div>

              <Show when={saveMsg()}>
                {(m) => (
                  <div class={m().ok ? "dcf-ok-box" : "turn-error"}>{m().text}</div>
                )}
              </Show>

              {/* Tab 1: Workspaces & Project Roots */}
              <Show when={tab() === "projects"}>
                <div class="settings-scroll">
                  <div class="settings-list">
                    <For each={props.workspaces} keyed={(ws) => ws}>
                      {(ws) => (
                        <div class="settings-ws-row">
                          <span class="settings-ws-name">/ {ws()}</span>
                          <input
                            class="settings-path-input"
                            type="text"
                            placeholder=". (current server directory)"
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
                    <span class="tp-tag">schema: schemas/providers.schema.dcf</span>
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

              {/* Tab 4: Shortcuts */}
              <Show when={tab() === "keys"}>
                <div class="settings-scroll">
                  <div class="keys-grid">
                    {SHORTCUTS.map((s) => (
                      <div class="key-row">
                        <span class="key-desc">{s.desc}</span>
                        <span class="kbd">{s.keys}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </Show>
            </section>
          </div>
        </div>
      </div>
    </Show>
  );
}
