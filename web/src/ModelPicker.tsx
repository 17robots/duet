import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { ProviderStatus } from "./types";

export const MODEL_OPTIONS: Record<string, Array<{ id: string; label: string; hint?: string }>> = {
  claude: [
    { id: "", label: "Default", hint: "CLI default" },
    { id: "sonnet", label: "Claude Sonnet", hint: "Balanced" },
    { id: "opus", label: "Claude Opus", hint: "Deep reasoning" },
    { id: "haiku", label: "Claude Haiku", hint: "Fast" },
  ],
  codex: [
    { id: "", label: "Default", hint: "CLI default" },
    { id: "gpt-5.4", label: "GPT-5.4", hint: "Flagship" },
    { id: "o3", label: "o3", hint: "Reasoning" },
  ],
  gemini: [
    { id: "", label: "Default", hint: "CLI default" },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Complex tasks" },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", hint: "Fast" },
  ],
  ollama: [
    { id: "", label: "Config Default", hint: "duet.dcf model" },
    { id: "qwen2.5-coder:latest", label: "Qwen 2.5 Coder", hint: "Local" },
    { id: "llama3.2:latest", label: "Llama 3.2", hint: "Local" },
  ],
};

export interface ModelPickerProps {
  providers: ProviderStatus[];
  provider: string;
  model: string;
  onChange: (provider: string, model: string) => void;
}

export function ModelPicker(props: ModelPickerProps) {
  const [open, setOpen] = createSignal(false);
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
      if (!isOpen) return;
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
        class={`mp-trigger ${open() ? "open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title="Switch provider or model"
      >
        <span class={activeProv()?.available ? "t-dot ok" : "t-dot"} />
        <span class="mp-trigger-label">{displayLabel()}</span>
        <span class="ws-chevron">▾</span>
      </button>

      <Show when={open()}>
        <div class="mp-popover">
          <div class="mp-section-label">Provider</div>
          <div class="mp-prov-list">
            <For each={props.providers} keyed={(p) => p.id}>
              {(p) => {
                const isSel = () => p().id === props.provider;
                return (
                  <button
                    type="button"
                    class={`mp-row ${isSel() ? "active" : ""} ${p().available ? "" : "dim"}`}
                    onClick={() => {
                      props.onChange(p().id, "");
                      setCustomModel("");
                      if (!MODEL_OPTIONS[p().id]) setOpen(false);
                    }}
                  >
                    <span class={p().available ? "t-dot ok" : "t-dot"} />
                    <span class="mp-row-main">
                      <span class="mp-row-name">{p().label}</span>
                      <span class="mp-row-sub">{p().detail}</span>
                    </span>
                    <Show when={isSel()}>
                      <span class="mp-check">✓</span>
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>

          <Show when={modelsForActive().length > 0}>
            <div class="mp-divider" />
            <div class="mp-section-label">Model ({activeProv()?.label ?? props.provider})</div>
            <div class="mp-model-list">
              <For each={modelsForActive()}>
                {(m) => {
                  const isSel = () => props.model === m.id;
                  return (
                    <button
                      type="button"
                      class={`mp-model-row ${isSel() ? "active" : ""}`}
                      onClick={() => {
                        props.onChange(props.provider, m.id);
                        setOpen(false);
                      }}
                    >
                      <span>{m.label}</span>
                      <span class="spacer" />
                      <Show when={m.hint}>
                        <span class="mp-hint">{m.hint}</span>
                      </Show>
                      <Show when={isSel()}>
                        <span class="mp-check">✓</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </div>

            <div class="mp-custom-row">
              <input
                class="mp-custom-input"
                type="text"
                placeholder="Custom model slug…"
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
        </div>
      </Show>
    </div>
  );
}
