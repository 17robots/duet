import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconCheck, IconChevronDown, IconSparkles, ProviderIcon } from "./icons";
import type { ProviderStatus, WorkflowFileInfo } from "./types";

export interface ModelChoice {
  id: string;
  label: string;
  hint?: string;
}

export const MODEL_OPTIONS: Record<string, ModelChoice[]> = {
  claude: [
    { id: "sonnet", label: "Claude Sonnet", hint: "Balanced" },
    { id: "opus", label: "Claude Opus", hint: "Deep" },
    { id: "haiku", label: "Claude Haiku", hint: "Fast" },
    { id: "", label: "Claude Default", hint: "CLI default" },
  ],
  codex: [
    { id: "gpt-5.4", label: "GPT-5.4", hint: "Flagship" },
    { id: "o3", label: "o3", hint: "Reasoning" },
    { id: "", label: "Codex Default", hint: "CLI default" },
  ],
  gemini: [
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Deep" },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", hint: "Fast" },
    { id: "", label: "Gemini Default", hint: "CLI default" },
  ],
  antigravity: [
    { id: "gemini-4-neon", label: "Gemini 4 Neon", hint: "Flagship" },
    { id: "gemini-4-argon", label: "Gemini 4 Argon", hint: "Fast" },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Deep" },
    { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", hint: "Balanced" },
    { id: "claude-opus-4-6", label: "Claude Opus 4.6", hint: "Deep" },
    { id: "", label: "Antigravity Default", hint: "CLI default" },
  ],
  opencode: [
    { id: "", label: "OpenCode Default", hint: "CLI default" },
    { id: "anthropic/claude-sonnet-4-6", label: "Claude Sonnet 4.6", hint: "via OpenCode" },
    { id: "openai/gpt-5.4", label: "GPT-5.4", hint: "via OpenCode" },
    { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "via OpenCode" },
  ],
  pi: [
    { id: "", label: "Pi Default", hint: "CLI default" },
    { id: "anthropic/claude-sonnet-4-6", label: "Claude Sonnet 4.6", hint: "via Pi" },
    { id: "openai/gpt-5.4", label: "GPT-5.4", hint: "via Pi" },
    { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "via Pi" },
  ],
  ollama: [
    { id: "qwen2.5-coder:latest", label: "Qwen 2.5 Coder", hint: "Local" },
    { id: "llama3.2:latest", label: "Llama 3.2", hint: "Local" },
    { id: "", label: "Ollama Default", hint: "duet.dcf" },
  ],
  mock: [{ id: "", label: "Mock Simulator", hint: "Zero-cost" }],
};

function provStatusTag(p: ProviderStatus): string {
  if (p.available) return "";
  if (p.kind === "openai-http") return "Offline";
  return "Not installed";
}

export interface ModelPickerProps {
  providers: ProviderStatus[];
  provider: string;
  model: string;
  onChange: (provider: string, model: string) => void;
}

export function ModelPicker(props: ModelPickerProps) {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  let rootRef: HTMLDivElement | undefined;
  let searchRef: HTMLInputElement | undefined;

  const activeProv = createMemo(
    () => props.providers.find((p) => p.id === props.provider) ?? null,
  );

  const displayLabel = createMemo(() => {
    const p = activeProv();
    const models = MODEL_OPTIONS[props.provider] ?? [];
    if (props.model) {
      const match = models.find((m) => m.id === props.model);
      return match ? match.label : props.model;
    }
    return p?.label ?? props.provider;
  });

  // Sort ready providers first (keeping simulator at the very end), group all models under each provider.
  const groupedProviders = createMemo(() => {
    const q = query().trim().toLowerCase();
    const sorted = [...props.providers].sort((a, b) => {
      const rank = (p: ProviderStatus) => {
        if (p.kind === "mock") return 3;
        if (p.available) return 0;
        return 2;
      };
      return rank(a) - rank(b);
    });

    const groups: Array<{ prov: ProviderStatus; models: ModelChoice[] }> = [];
    for (const prov of sorted) {
      const baseModels = MODEL_OPTIONS[prov.id] ?? [
        { id: "", label: prov.label, hint: prov.kind },
      ];
      const filtered = !q
        ? baseModels
        : baseModels.filter(
            (m) =>
              m.label.toLowerCase().includes(q) ||
              m.id.toLowerCase().includes(q) ||
              (m.hint ?? "").toLowerCase().includes(q) ||
              prov.label.toLowerCase().includes(q) ||
              prov.id.toLowerCase().includes(q),
          );
      if (filtered.length > 0) {
        groups.push({ prov, models: filtered });
      }
    }
    return groups;
  });

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) {
        setQuery("");
        return;
      }
      requestAnimationFrame(() => searchRef?.focus());
      const onDocClick = (e: MouseEvent) => {
        if (rootRef && !rootRef.contains(e.target as Node)) {
          setOpen(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setOpen(false);
      };
      window.addEventListener("mousedown", onDocClick);
      window.addEventListener("keydown", onKey);
      return () => {
        window.removeEventListener("mousedown", onDocClick);
        window.removeEventListener("keydown", onKey);
      };
    },
  );

  return (
    <div ref={rootRef} class="mp-anchor">
      <button
        type="button"
        class={`composer-pill ${open() ? "open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title="Switch model or provider"
      >
        <ProviderIcon
          provider={props.provider}
          kind={activeProv()?.kind}
          model={props.model}
          preferModel={Boolean(props.model)}
          size={13}
        />
        <span class="mp-trigger-label">{displayLabel()}</span>
        <IconChevronDown size={11} class="pill-caret" />
      </button>

      <Show when={open()}>
        <div class="glass-menu mp-popover grouped">
          <div class="mp-search-wrap">
            <input
              ref={searchRef}
              class="mp-search-input"
              type="text"
              placeholder="Search models or type custom slug…"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  const first = groupedProviders()[0];
                  if (first && first.models[0]) {
                    props.onChange(first.prov.id, first.models[0].id);
                    setOpen(false);
                  } else if (query().trim()) {
                    props.onChange(props.provider, query().trim());
                    setOpen(false);
                  }
                }
              }}
            />
          </div>

          <div class="mp-groups-scroll">
            <For each={groupedProviders()}>
              {(group, gIdx) => (
                <div class={`mp-group ${group.prov.available ? "" : "dim"}`}>
                  <Show when={gIdx() > 0}>
                    <div class="menu-divider" />
                  </Show>
                  <div class="mp-group-head" title={group.prov.detail}>
                    <ProviderIcon
                      provider={group.prov.id}
                      kind={group.prov.kind}
                      size={13}
                    />
                    <span class="mp-group-title">{group.prov.label}</span>
                    <span class="spacer" />
                    <Show
                      when={provStatusTag(group.prov)}
                      fallback={<span class="t-dot ok" title="Ready" />}
                    >
                      <span class="mp-group-status">{provStatusTag(group.prov)}</span>
                    </Show>
                  </div>
                  <div class="menu-list">
                    <For each={group.models}>
                      {(m) => {
                        const isSel = () =>
                          props.provider === group.prov.id && props.model === m.id;
                        return (
                          <button
                            type="button"
                            class={`menu-row mp-item ${isSel() ? "active" : ""}`}
                            onClick={() => {
                              props.onChange(group.prov.id, m.id);
                              setOpen(false);
                            }}
                          >
                            <ProviderIcon
                              provider={group.prov.id}
                              kind={group.prov.kind}
                              model={m.id}
                              preferModel={Boolean(m.id)}
                              size={13}
                              class="mp-item-ico"
                            />
                            <span class="menu-row-label">{m.label}</span>
                            <span class="spacer" />
                            <Show when={m.hint}>
                              <span class="menu-row-meta">{m.hint}</span>
                            </Show>
                            <Show when={isSel()}>
                              <span class="menu-check-slot">
                                <IconCheck size={12} />
                              </span>
                            </Show>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </div>
              )}
            </For>

            <Show when={query().trim().length > 0}>
              <div class="menu-divider" />
              <button
                type="button"
                class="menu-subtle-action"
                onClick={() => {
                  props.onChange(props.provider, query().trim());
                  setOpen(false);
                }}
              >
                Use custom model “{query().trim()}” on {activeProv()?.label ?? props.provider}
              </button>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}

export interface ModePickerProps {
  workflow: string;
  workflows: WorkflowFileInfo[];
  onChange: (wf: string) => void;
}

export function ModePicker(props: ModePickerProps) {
  const [open, setOpen] = createSignal(false);
  let rootRef: HTMLDivElement | undefined;

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return;
      const onDocClick = (e: MouseEvent) => {
        if (rootRef && !rootRef.contains(e.target as Node)) setOpen(false);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setOpen(false);
      };
      window.addEventListener("mousedown", onDocClick);
      window.addEventListener("keydown", onKey);
      return () => {
        window.removeEventListener("mousedown", onDocClick);
        window.removeEventListener("keydown", onKey);
      };
    },
  );

  return (
    <div ref={rootRef} class="mp-anchor">
      <button
        type="button"
        class={`composer-pill quiet ${open() ? "open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title="Chat or .dcf Workflow mode"
      >
        <IconSparkles size={12} />
        <span>{props.workflow === "quick" ? "Chat" : props.workflow}</span>
        <IconChevronDown size={11} class="pill-caret" />
      </button>

      <Show when={open()}>
        <div class="glass-menu mp-popover narrow">
          <div class="menu-section-label">Mode</div>
          <div class="menu-list">
            <button
              type="button"
              class={`menu-row ${props.workflow === "quick" ? "active" : ""}`}
              onClick={() => {
                props.onChange("quick");
                setOpen(false);
              }}
            >
              <span class="menu-row-label">Chat</span>
              <span class="spacer" />
              <span class="menu-row-meta">Single agent</span>
              <Show when={props.workflow === "quick"}>
                <span class="menu-check-slot">
                  <IconCheck size={12} />
                </span>
              </Show>
            </button>
          </div>

          <Show when={props.workflows.length > 0}>
            <div class="menu-divider" />
            <div class="menu-section-label">Workflows (.dcf)</div>
            <div class="menu-list">
              <For each={props.workflows} keyed={(w) => w.workflow.name}>
                {(w) => {
                  const isSel = () => props.workflow === w().workflow.name;
                  return (
                    <button
                      type="button"
                      class={`menu-row ${isSel() ? "active" : ""}`}
                      title={w().workflow.description}
                      onClick={() => {
                        props.onChange(w().workflow.name);
                        setOpen(false);
                      }}
                    >
                      <span class="menu-row-label">{w().workflow.name}</span>
                      <span class="spacer" />
                      <span class="menu-row-meta">{w().workflow.steps.length} steps</span>
                      <Show when={isSel()}>
                        <span class="menu-check-slot">
                          <IconCheck size={12} />
                        </span>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

const INTERACTION_MODES = [
  { id: "default", label: "Default", hint: "Direct coding" },
  { id: "conductor", label: "Conductor", hint: "Orchestrate & delegate" },
  { id: "plan", label: "Plan", hint: "Read-only plan" },
  { id: "auto", label: "Auto", hint: "Full auto" },
];

const EFFORT_LEVELS = [
  { id: "", label: "Auto", hint: "Default" },
  { id: "low", label: "Low", hint: "Fast" },
  { id: "medium", label: "Medium", hint: "Balanced" },
  { id: "high", label: "High", hint: "Deep" },
];

export interface EffortModePickerProps {
  mode: string;
  effort: string;
  onChange: (mode: string, effort: string) => void;
}

export function EffortModePicker(props: EffortModePickerProps) {
  const [open, setOpen] = createSignal(false);
  let rootRef: HTMLDivElement | undefined;

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return;
      const onDocClick = (e: MouseEvent) => {
        if (rootRef && !rootRef.contains(e.target as Node)) setOpen(false);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setOpen(false);
      };
      window.addEventListener("mousedown", onDocClick);
      window.addEventListener("keydown", onKey);
      return () => {
        window.removeEventListener("mousedown", onDocClick);
        window.removeEventListener("keydown", onKey);
      };
    },
  );

  const label = () => {
    const m = props.mode && props.mode !== "default" ? props.mode : "";
    const ef = props.effort ? props.effort : "";
    if (m && ef) return `${m} · ${ef}`;
    if (m) return m;
    if (ef) return ef;
    return "Auto";
  };

  return (
    <div ref={rootRef} class="mp-anchor">
      <button
        type="button"
        class={`composer-pill quiet ${open() ? "open" : ""} ${props.mode !== "default" || props.effort ? "tinted" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title="Interaction mode (Default / Conductor / Plan / Auto) & reasoning effort"
      >
        <span>{label()}</span>
        <IconChevronDown size={11} class="pill-caret" />
      </button>

      <Show when={open()}>
        <div class="glass-menu mp-popover narrow">
          <div class="menu-section-label">Interaction Mode</div>
          <div class="menu-list">
            <For each={INTERACTION_MODES}>
              {(m) => {
                const isSel = () => (props.mode || "default") === m.id;
                return (
                  <button
                    type="button"
                    class={`menu-row ${isSel() ? "active" : ""}`}
                    onClick={() => props.onChange(m.id, props.effort)}
                  >
                    <span class="menu-row-label">{m.label}</span>
                    <span class="spacer" />
                    <span class="menu-row-meta">{m.hint}</span>
                    <Show when={isSel()}>
                      <span class="menu-check-slot">
                        <IconCheck size={12} />
                      </span>
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
          <div class="menu-divider" />
          <div class="menu-section-label">Reasoning Effort</div>
          <div class="menu-list">
            <For each={EFFORT_LEVELS}>
              {(e) => {
                const isSel = () => (props.effort || "") === e.id;
                return (
                  <button
                    type="button"
                    class={`menu-row ${isSel() ? "active" : ""}`}
                    onClick={() => {
                      props.onChange(props.mode || "default", e.id);
                      setOpen(false);
                    }}
                  >
                    <span class="menu-row-label">{e.label}</span>
                    <span class="spacer" />
                    <span class="menu-row-meta">{e.hint}</span>
                    <Show when={isSel()}>
                      <span class="menu-check-slot">
                        <IconCheck size={12} />
                      </span>
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}
