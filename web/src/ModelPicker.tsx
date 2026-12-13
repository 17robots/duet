import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconCheck, IconChevronDown, IconSparkles } from "./icons";
import type { ProviderStatus, WorkflowFileInfo } from "./types";

export const MODEL_OPTIONS: Record<string, Array<{ id: string; label: string; hint?: string }>> = {
  claude: [
    { id: "", label: "Default", hint: "CLI default" },
    { id: "sonnet", label: "Sonnet", hint: "Balanced" },
    { id: "opus", label: "Opus", hint: "Deep" },
    { id: "haiku", label: "Haiku", hint: "Fast" },
  ],
  codex: [
    { id: "", label: "Default", hint: "CLI default" },
    { id: "gpt-5.4", label: "GPT-5.4", hint: "Flagship" },
    { id: "o3", label: "o3", hint: "Reasoning" },
  ],
  gemini: [
    { id: "", label: "Default", hint: "CLI default" },
    { id: "gemini-2.5-pro", label: "2.5 Pro", hint: "Deep" },
    { id: "gemini-2.5-flash", label: "2.5 Flash", hint: "Fast" },
  ],
  ollama: [
    { id: "", label: "Config Default", hint: "duet.dcf" },
    { id: "qwen2.5-coder:latest", label: "Qwen 2.5 Coder", hint: "Local" },
    { id: "llama3.2:latest", label: "Llama 3.2", hint: "Local" },
  ],
};

function shortProvStatus(p: ProviderStatus): string {
  if (p.kind === "mock") return "Simulator";
  if (p.available) return "Ready";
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
  const [customOpen, setCustomOpen] = createSignal(false);
  const [customModel, setCustomModel] = createSignal("");
  let rootRef: HTMLDivElement | undefined;

  const activeProv = createMemo(
    () => props.providers.find((p) => p.id === props.provider) ?? null,
  );

  const modelsForActive = createMemo(() => MODEL_OPTIONS[props.provider] ?? []);

  const displayLabel = createMemo(() => {
    const p = activeProv();
    const provName = p?.label ?? props.provider;
    if (props.model) {
      const preset = modelsForActive().find((m) => m.id === props.model);
      return `${provName} · ${preset ? preset.label : props.model}`;
    }
    return provName;
  });

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) {
        setCustomOpen(false);
        return;
      }
      setCustomModel(props.model);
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
        title="Switch provider or model"
      >
        <span class={activeProv()?.available ? "t-dot ok" : "t-dot"} />
        <span class="mp-trigger-label">{displayLabel()}</span>
        <IconChevronDown size={11} class="pill-caret" />
      </button>

      <Show when={open()}>
        <div class="glass-menu mp-popover">
          <div class="menu-section-label">Provider</div>
          <div class="menu-list">
            <For each={props.providers} keyed={(p) => p.id}>
              {(p) => {
                const isSel = () => p().id === props.provider;
                return (
                  <button
                    type="button"
                    class={`menu-row ${isSel() ? "active" : ""} ${p().available ? "" : "dim"}`}
                    title={p().detail}
                    onClick={() => {
                      props.onChange(p().id, "");
                      setCustomModel("");
                      if (!MODEL_OPTIONS[p().id]) setOpen(false);
                    }}
                  >
                    <span class={p().available ? "t-dot ok" : "t-dot"} />
                    <span class="menu-row-label">{p().label}</span>
                    <span class="spacer" />
                    <span class="menu-row-meta">{shortProvStatus(p())}</span>
                    <span class="menu-check-slot">
                      <Show when={isSel()}>
                        <IconCheck size={12} />
                      </Show>
                    </span>
                  </button>
                );
              }}
            </For>
          </div>

          <Show when={modelsForActive().length > 0}>
            <div class="menu-divider" />
            <div class="menu-section-label">Model</div>
            <div class="menu-list">
              <For each={modelsForActive()}>
                {(m) => {
                  const isSel = () => props.model === m.id;
                  return (
                    <button
                      type="button"
                      class={`menu-row ${isSel() ? "active" : ""}`}
                      onClick={() => {
                        props.onChange(props.provider, m.id);
                        setOpen(false);
                      }}
                    >
                      <span class="menu-row-label">{m.label}</span>
                      <span class="spacer" />
                      <Show when={m.hint}>
                        <span class="menu-row-meta">{m.hint}</span>
                      </Show>
                      <span class="menu-check-slot">
                        <Show when={isSel()}>
                          <IconCheck size={12} />
                        </Show>
                      </span>
                    </button>
                  );
                }}
              </For>
            </div>

            <Show
              when={customOpen()}
              fallback={
                <button
                  type="button"
                  class="menu-subtle-action"
                  onClick={() => setCustomOpen(true)}
                >
                  + Custom model slug…
                </button>
              }
            >
              <div class="mp-custom-row">
                <input
                  class="mp-custom-input"
                  type="text"
                  placeholder="e.g. claude-opus-4-6"
                  value={customModel()}
                  onInput={(e) => setCustomModel(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      props.onChange(props.provider, customModel().trim());
                      setOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => {
                    props.onChange(props.provider, customModel().trim());
                    setOpen(false);
                  }}
                >
                  Use
                </button>
              </div>
            </Show>
          </Show>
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
              <span class="menu-check-slot">
                <Show when={props.workflow === "quick"}>
                  <IconCheck size={12} />
                </Show>
              </span>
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
                      <span class="menu-check-slot">
                        <Show when={isSel()}>
                          <IconCheck size={12} />
                        </Show>
                      </span>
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
