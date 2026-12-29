import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconCheck, IconChevronDown, IconEye, IconPlus, IconSparkles, IconStar, ProviderIcon } from "./icons";
import type { ProviderStatus, WorkflowFileInfo } from "./types";

export interface ModelChoice {
  id: string;
  label: string;
  hint?: string;
  isNew?: boolean;
  isCustom?: boolean;
}

export type ServiceTier = "standard" | "fast" | "ultrafast";

const FAVORITES_KEY = "duet.modelFavorites.v1";
const CUSTOM_MODELS_KEY = "duet.customModels.v1";
const HIDDEN_MODELS_KEY = "duet.hiddenModels.v1";
const SERVICE_TIER_KEY = "duet.serviceTier.v1";

export interface SavedCustomModel {
  provider: string;
  id: string;
  label: string;
}

function modelCompositeKey(provider: string, id: string): string {
  return `${provider}::${id}`;
}

function readStringSet(key: string): string[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === "string");
  } catch {}
  return [];
}

function writeStringSet(key: string, list: string[]): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, JSON.stringify(list));
    }
  } catch {}
}

function readCustomModels(): SavedCustomModel[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CUSTOM_MODELS_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is SavedCustomModel =>
        Boolean(m && typeof m.provider === "string" && typeof m.id === "string" && typeof m.label === "string"),
    );
  } catch {}
  return [];
}

function writeCustomModels(list: SavedCustomModel[]): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CUSTOM_MODELS_KEY, JSON.stringify(list));
    }
  } catch {}
}

// Module-level reactive signals shared across all mounted ModelPicker instances
// so editing favorites / hidden / custom models in one column never desyncs or overwrites another.
const [sharedFavorites, setSharedFavorites] = createSignal<string[]>(readStringSet(FAVORITES_KEY));
const [sharedHiddenModels, setSharedHiddenModels] = createSignal<string[]>(readStringSet(HIDDEN_MODELS_KEY));
const [sharedCustomModels, setSharedCustomModels] = createSignal<SavedCustomModel[]>(readCustomModels());

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === FAVORITES_KEY) setSharedFavorites(readStringSet(FAVORITES_KEY));
    else if (e.key === HIDDEN_MODELS_KEY) setSharedHiddenModels(readStringSet(HIDDEN_MODELS_KEY));
    else if (e.key === CUSTOM_MODELS_KEY) setSharedCustomModels(readCustomModels());
  });
}

export function getSavedServiceTier(): ServiceTier {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(SERVICE_TIER_KEY) : null;
    if (raw === "fast" || raw === "ultrafast" || raw === "standard") return raw;
  } catch {}
  return "standard";
}

export function setSavedServiceTier(tier: ServiceTier): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SERVICE_TIER_KEY, tier);
    }
  } catch {}
}

export const MODEL_OPTIONS: Record<string, ModelChoice[]> = {
  claude: [
    { id: "sonnet", label: "Claude Sonnet", hint: "Balanced", isNew: true },
    { id: "opus", label: "Claude Opus", hint: "Deep", isNew: true },
    { id: "haiku", label: "Claude Haiku", hint: "Fast" },
    { id: "", label: "Claude Default", hint: "CLI default" },
  ],
  codex: [
    { id: "gpt-5.4", label: "GPT-5.4", hint: "Flagship", isNew: true },
    { id: "o3", label: "o3", hint: "Reasoning" },
    { id: "", label: "Codex Default", hint: "CLI default" },
  ],
  gemini: [
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Deep", isNew: true },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", hint: "Fast" },
    { id: "", label: "Gemini Default", hint: "CLI default" },
  ],
  antigravity: [
    { id: "gemini-4-neon", label: "Gemini 4 Neon", hint: "Flagship", isNew: true },
    { id: "gemini-4-argon", label: "Gemini 4 Argon", hint: "Fast", isNew: true },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Deep" },
    { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", hint: "Balanced", isNew: true },
    { id: "claude-opus-4-6", label: "Claude Opus 4.6", hint: "Deep", isNew: true },
    { id: "", label: "Antigravity Default", hint: "CLI default" },
  ],
  opencode: [
    { id: "", label: "OpenCode Default", hint: "CLI default" },
    { id: "anthropic/claude-sonnet-4-6", label: "Claude Sonnet 4.6", hint: "via OpenCode", isNew: true },
    { id: "openai/gpt-5.4", label: "GPT-5.4", hint: "via OpenCode", isNew: true },
    { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "via OpenCode" },
  ],
  pi: [
    { id: "", label: "Pi Default", hint: "CLI default" },
    { id: "anthropic/claude-sonnet-4-6", label: "Claude Sonnet 4.6", hint: "via Pi", isNew: true },
    { id: "openai/gpt-5.4", label: "GPT-5.4", hint: "via Pi", isNew: true },
    { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "via Pi" },
  ],
  ollama: [
    { id: "qwen2.5-coder:latest", label: "Qwen 2.5 Coder", hint: "Local" },
    { id: "llama3.2:latest", label: "Llama 3.2", hint: "Local" },
    { id: "", label: "Ollama Default", hint: "duet.dcf" },
  ],
  mock: [{ id: "", label: "Mock Simulator", hint: "Zero-cost" }],
};

const SERVICE_TIERS: Array<{ id: ServiceTier; label: string; hint: string }> = [
  { id: "standard", label: "Standard", hint: "Default throughput" },
  { id: "fast", label: "Fast", hint: "Low latency" },
  { id: "ultrafast", label: "Ultrafast", hint: "Max speed" },
];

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
  serviceTier?: ServiceTier;
  onServiceTierChange?: (tier: ServiceTier) => void;
}

export function ModelPicker(props: ModelPickerProps) {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [tab, setTab] = createSignal<"all" | "favorites">("all");
  const favorites = sharedFavorites;
  const setFavorites = setSharedFavorites;
  const hiddenModels = sharedHiddenModels;
  const setHiddenModels = setSharedHiddenModels;
  const [showHidden, setShowHidden] = createSignal(false);
  const customModels = sharedCustomModels;
  const setCustomModels = setSharedCustomModels;
  const [addingCustom, setAddingCustom] = createSignal(false);
  const [customProv, setCustomProv] = createSignal("");
  const [customId, setCustomId] = createSignal("");
  const [customName, setCustomName] = createSignal("");
  const [localTier, setLocalTier] = createSignal<ServiceTier>(getSavedServiceTier());

  let rootRef: HTMLDivElement | undefined;
  let searchRef: HTMLInputElement | undefined;

  const currentTier = () => props.serviceTier ?? localTier();

  const updateTier = (tier: ServiceTier) => {
    setLocalTier(tier);
    setSavedServiceTier(tier);
    props.onServiceTierChange?.(tier);
  };

  const activeProv = createMemo(
    () => props.providers.find((p) => p.id === props.provider) ?? null,
  );

  const modelsForProvider = (prov: ProviderStatus): ModelChoice[] => {
    const base = MODEL_OPTIONS[prov.id] ?? [{ id: "", label: prov.label, hint: prov.kind }];
    const extras = customModels()
      .filter((c) => c.provider === prov.id)
      .map((c): ModelChoice => ({ id: c.id, label: c.label, hint: "Custom", isCustom: true }));
    const seen = new Set(base.map((m) => m.id));
    return [...base, ...extras.filter((e) => !seen.has(e.id))];
  };

  const displayLabel = createMemo(() => {
    const p = activeProv();
    const baseModels = MODEL_OPTIONS[props.provider] ?? [];
    const custom = customModels().filter((c) => c.provider === props.provider);
    if (props.model) {
      const match =
        baseModels.find((m) => m.id === props.model) ??
        custom.find((c) => c.id === props.model);
      return match ? match.label : props.model;
    }
    return p?.label ?? props.provider;
  });

  const isFavorite = (provId: string, modelId: string) =>
    favorites().includes(modelCompositeKey(provId, modelId));

  const isHidden = (provId: string, modelId: string) =>
    hiddenModels().includes(modelCompositeKey(provId, modelId));

  const toggleFavorite = (provId: string, modelId: string, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const k = modelCompositeKey(provId, modelId);
    const cur = favorites();
    const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
    setFavorites(next);
    writeStringSet(FAVORITES_KEY, next);
  };

  const toggleHidden = (provId: string, modelId: string, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const k = modelCompositeKey(provId, modelId);
    const cur = hiddenModels();
    const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
    setHiddenModels(next);
    writeStringSet(HIDDEN_MODELS_KEY, next);
  };

  const saveCustomModel = () => {
    const prov = (customProv() || props.provider || props.providers[0]?.id || "").trim();
    const id = customId().trim();
    const label = (customName().trim() || id).trim();
    if (!prov || !id) return;
    const next = [
      ...customModels().filter((c) => !(c.provider === prov && c.id === id)),
      { provider: prov, id, label },
    ];
    setCustomModels(next);
    writeCustomModels(next);
    setCustomId("");
    setCustomName("");
    setAddingCustom(false);
    props.onChange(prov, id);
    setOpen(false);
  };

  const deleteCustomModel = (provId: string, modelId: string, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const next = customModels().filter((c) => !(c.provider === provId && c.id === modelId));
    setCustomModels(next);
    writeCustomModels(next);
  };

  // Sort ready providers first (keeping simulator at the very end), group all models under each provider.
  const groupedProviders = createMemo(() => {
    const q = query().trim().toLowerCase();
    const favOnly = tab() === "favorites";
    const includeHidden = showHidden();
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
      const allModels = modelsForProvider(prov);
      const filtered = allModels.filter((m) => {
        const key = modelCompositeKey(prov.id, m.id);
        const hidden = hiddenModels().includes(key);
        const selected = props.provider === prov.id && props.model === m.id;
        if (hidden && !includeHidden && !selected) return false;
        if (favOnly && !favorites().includes(key)) return false;
        if (!q) return true;
        return (
          m.label.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q) ||
          (m.hint ?? "").toLowerCase().includes(q) ||
          prov.label.toLowerCase().includes(q) ||
          prov.id.toLowerCase().includes(q)
        );
      });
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
        setAddingCustom(false);
        return;
      }
      setCustomProv(props.provider || props.providers[0]?.id || "");
      setLocalTier(getSavedServiceTier());
      requestAnimationFrame(() => searchRef?.focus());
      const onDocClick = (e: MouseEvent) => {
        if (rootRef && !rootRef.contains(e.target as Node)) {
          setOpen(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
      };
      window.addEventListener("mousedown", onDocClick);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("mousedown", onDocClick);
        window.removeEventListener("keydown", onKey, true);
      };
    },
  );

  return (
    <div ref={rootRef} class="mp-anchor">
      <button
        type="button"
        class={`composer-pill ${open() ? "open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title={`Switch model or provider (Tier: ${currentTier()})`}
      >
        <ProviderIcon
          provider={props.provider}
          kind={activeProv()?.kind}
          model={props.model}
          preferModel={Boolean(props.model)}
          size={13}
        />
        <span class="mp-trigger-label">{displayLabel()}</span>
        <Show when={currentTier() !== "standard"}>
          <span
            style="font-size:9.5px;padding:0 4px;border-radius:4px;background:var(--accent-soft);color:var(--accent);font-weight:600;text-transform:uppercase;letter-spacing:0.03em;"
            title={`Service Tier: ${currentTier()}`}
          >
            {currentTier() === "ultrafast" ? "Ultra" : "Fast"}
          </span>
        </Show>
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

          <div
            style="display:flex;align-items:center;gap:4px;padding:4px 8px 6px;border-bottom:1px solid var(--border);font-size:11px;"
          >
            <button
              type="button"
              class={`mini-btn ${tab() === "all" ? "active" : ""}`}
              onClick={() => setTab("all")}
            >
              All
            </button>
            <button
              type="button"
              class={`mini-btn ${tab() === "favorites" ? "active" : ""}`}
              onClick={() => setTab("favorites")}
              style="display:inline-flex;align-items:center;gap:3px;"
            >
              <IconStar size={10} filled={tab() === "favorites"} />
              <span>Favorites ({favorites().length})</span>
            </button>
            <span class="spacer" />
            <Show when={hiddenModels().length > 0}>
              <button
                type="button"
                class={`mini-btn ${showHidden() ? "active" : ""}`}
                title="Show or hide hidden models"
                onClick={() => setShowHidden((v) => !v)}
                style="font-size:10.5px;"
              >
                {showHidden() ? "Hide muted" : `Hidden (${hiddenModels().length})`}
              </button>
            </Show>
            <button
              type="button"
              class={`mini-btn ${addingCustom() ? "active" : ""}`}
              title="Save a custom model ID + display name"
              onClick={() => setAddingCustom((v) => !v)}
              style="display:inline-flex;align-items:center;gap:2px;"
            >
              <IconPlus size={10} />
              <span>Custom</span>
            </button>
          </div>

          <Show when={addingCustom()}>
            <div
              style="padding:8px 10px;border-bottom:1px solid var(--border);background:var(--surface-2);display:flex;flex-direction:column;gap:5px;font-size:11.5px;"
            >
              <div style="font-weight:600;color:var(--text-soft);">Add Custom Model</div>
              <select
                value={customProv()}
                onChange={(e) => setCustomProv(e.currentTarget.value)}
                style="background:var(--surface);border:1px solid var(--border);border-radius:5px;padding:4px 6px;font-size:11.5px;color:var(--text);"
              >
                <For each={props.providers}>
                  {(p) => <option value={p.id}>{p.label}</option>}
                </For>
              </select>
              <input
                type="text"
                placeholder="Model ID (e.g. claude-opus-4-6)"
                value={customId()}
                onInput={(e) => setCustomId(e.currentTarget.value)}
                style="background:var(--surface);border:1px solid var(--border);border-radius:5px;padding:4px 6px;font-size:11.5px;"
              />
              <input
                type="text"
                placeholder="Display name (optional)"
                value={customName()}
                onInput={(e) => setCustomName(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    saveCustomModel();
                  }
                }}
                style="background:var(--surface);border:1px solid var(--border);border-radius:5px;padding:4px 6px;font-size:11.5px;"
              />
              <div style="display:flex;justify-content:flex-end;gap:5px;">
                <button type="button" class="mini-btn" onClick={() => setAddingCustom(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  class="mini-btn active"
                  disabled={!customId().trim()}
                  onClick={saveCustomModel}
                >
                  Save model
                </button>
              </div>
            </div>
          </Show>

          <div class="mp-groups-scroll">
            <Show
              when={groupedProviders().length > 0}
              fallback={
                <div style="padding:18px 12px;text-align:center;color:var(--text-muted);font-size:12px;">
                  {tab() === "favorites"
                    ? "No favorite models yet — click the star on any model to pin it here."
                    : "No matching models."}
                </div>
              }
            >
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
                          const fav = () => isFavorite(group.prov.id, m.id);
                          const hidden = () => isHidden(group.prov.id, m.id);
                          return (
                            <div
                              class={`menu-row mp-item ${isSel() ? "active" : ""}`}
                              role="button"
                              tabindex={0}
                              aria-pressed={isSel() ? "true" : "false"}
                              style={`display:flex;align-items:center;gap:6px;cursor:pointer;${hidden() ? "opacity:0.5;" : ""}`}
                              onClick={() => {
                                props.onChange(group.prov.id, m.id);
                                setOpen(false);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  props.onChange(group.prov.id, m.id);
                                  setOpen(false);
                                }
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
                              <Show when={m.isNew}>
                                <span
                                  style="font-size:9.5px;line-height:1.3;padding:1px 5px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-weight:600;letter-spacing:0.02em;"
                                >
                                  New
                                </span>
                              </Show>
                              <span class="spacer" />
                              <Show when={m.hint}>
                                <span class="menu-row-meta">{m.hint}</span>
                              </Show>
                              <button
                                type="button"
                                title={fav() ? "Remove from favorites" : "Add to favorites"}
                                aria-label={fav() ? "Remove from favorites" : "Add to favorites"}
                                onClick={(e) => toggleFavorite(group.prov.id, m.id, e)}
                                style={`background:transparent;border:none;padding:2px;cursor:pointer;display:inline-flex;align-items:center;color:${
                                  fav() ? "var(--warn)" : "var(--text-dim)"
                                };`}
                              >
                                <IconStar size={11} filled={fav()} />
                              </button>
                              <button
                                type="button"
                                title={hidden() ? "Unhide model" : "Hide model from list"}
                                aria-label={hidden() ? "Unhide model" : "Hide model"}
                                onClick={(e) => toggleHidden(group.prov.id, m.id, e)}
                                style={`background:transparent;border:none;padding:2px;cursor:pointer;display:inline-flex;align-items:center;color:${
                                  hidden() ? "var(--accent)" : "var(--text-dim)"
                                };`}
                              >
                                <IconEye size={11} />
                              </button>
                              <Show when={m.isCustom}>
                                <button
                                  type="button"
                                  title="Delete custom model"
                                  onClick={(e) => deleteCustomModel(group.prov.id, m.id, e)}
                                  style="background:transparent;border:none;padding:0 3px;cursor:pointer;color:var(--err);font-size:12px;line-height:1;"
                                >
                                  ×
                                </button>
                              </Show>
                              <Show when={isSel()}>
                                <span class="menu-check-slot">
                                  <IconCheck size={12} />
                                </span>
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </Show>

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

          <div
            style="border-top:1px solid var(--border);padding:7px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;background:var(--surface-2);"
          >
            <span style="font-size:11px;color:var(--text-muted);font-weight:500;">Service Tier</span>
            <div style="display:inline-flex;align-items:center;gap:3px;background:var(--surface);padding:2px;border-radius:7px;border:1px solid var(--border);">
              <For each={SERVICE_TIERS}>
                {(tier) => (
                  <button
                    type="button"
                    title={tier.hint}
                    onClick={() => updateTier(tier.id)}
                    style={`border:none;border-radius:5px;padding:2px 7px;font-size:10.5px;cursor:pointer;font-weight:${
                      currentTier() === tier.id ? "600" : "400"
                    };background:${
                      currentTier() === tier.id ? "var(--accent-soft)" : "transparent"
                    };color:${
                      currentTier() === tier.id ? "var(--accent)" : "var(--text-muted)"
                    };`}
                  >
                    {tier.label}
                  </button>
                )}
              </For>
            </div>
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

  const validWorkflows = createMemo(() =>
    (props.workflows ?? []).filter(
      (w) => Boolean(w && w.workflow && typeof w.workflow.name === "string" && w.workflow.name.trim() && Array.isArray(w.workflow.steps)),
    ),
  );

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return;
      const onDocClick = (e: MouseEvent) => {
        if (rootRef && !rootRef.contains(e.target as Node)) setOpen(false);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
      };
      window.addEventListener("mousedown", onDocClick);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("mousedown", onDocClick);
        window.removeEventListener("keydown", onKey, true);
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

          <Show when={validWorkflows().length > 0}>
            <div class="menu-divider" />
            <div class="menu-section-label">Workflows (.dcf)</div>
            <div class="menu-list">
              <For each={validWorkflows()} keyed={(w) => w.workflow.name}>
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
  { id: "default", label: "Quick", hint: "Single-agent direct coding" },
  { id: "conductor", label: "Conductor", hint: "Delegates parallel workers" },
  { id: "plan", label: "Plan", hint: "Read-only architecture & plan" },
  { id: "auto", label: "Auto", hint: "Full auto edits & commands" },
];

const EFFORT_LEVELS = [
  { id: "", label: "Auto", hint: "Default", bars: 0 },
  { id: "low", label: "Low", hint: "Fast", bars: 1 },
  { id: "medium", label: "Medium", hint: "Balanced", bars: 2 },
  { id: "high", label: "High", hint: "Deep", bars: 3 },
];

function EffortSignalBars(props: { effort: string }) {
  const litCount = () => {
    const e = (props.effort || "").toLowerCase();
    if (e === "low") return 1;
    if (e === "medium") return 2;
    if (e === "high" || e === "max") return 3;
    return 0;
  };
  const heights = [5, 8, 11];
  return (
    <span
      class="effort-signal-bars"
      aria-hidden="true"
      style="display:inline-flex;align-items:flex-end;gap:1.5px;height:11px;margin-right:2px;"
    >
      <For each={heights}>
        {(h, idx) => {
          const lit = () => litCount() === 0 || idx() < litCount();
          const color = () => {
            const c = litCount();
            if (c === 0) return "var(--text-muted)";
            if (!lit()) return "rgba(255,255,255,0.16)";
            if (c === 3) return "var(--accent-indigo)";
            if (c === 2) return "var(--accent)";
            return "var(--ok)";
          };
          return (
            <span
              style={`width:2.5px;height:${h}px;border-radius:1px;background:${color()};opacity:${
                litCount() === 0 ? "0.55" : "1"
              };`}
            />
          );
        }}
      </For>
    </span>
  );
}

export interface EffortModePickerProps {
  mode: string;
  effort: string;
  onChange: (mode: string, effort: string) => void;
  serviceTier?: ServiceTier;
  onServiceTierChange?: (tier: ServiceTier) => void;
}

export function EffortModePicker(props: EffortModePickerProps) {
  const [open, setOpen] = createSignal(false);
  const [localTier, setLocalTier] = createSignal<ServiceTier>(getSavedServiceTier());
  let rootRef: HTMLDivElement | undefined;

  const currentTier = () => props.serviceTier ?? localTier();

  const updateTier = (tier: ServiceTier) => {
    setLocalTier(tier);
    setSavedServiceTier(tier);
    props.onServiceTierChange?.(tier);
  };

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return;
      setLocalTier(getSavedServiceTier());
      const onDocClick = (e: MouseEvent) => {
        if (rootRef && !rootRef.contains(e.target as Node)) setOpen(false);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
      };
      window.addEventListener("mousedown", onDocClick);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("mousedown", onDocClick);
        window.removeEventListener("keydown", onKey, true);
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
        title="Interaction mode (Default / Conductor / Plan / Auto), reasoning effort & service tier"
      >
        <EffortSignalBars effort={props.effort} />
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
                    <EffortSignalBars effort={e.id} />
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
          <div class="menu-divider" />
          <div class="menu-section-label">Service Tier</div>
          <div style="display:flex;gap:4px;padding:4px 8px 6px;">
            <For each={SERVICE_TIERS}>
              {(tier) => (
                <button
                  type="button"
                  title={tier.hint}
                  class={`mini-btn ${currentTier() === tier.id ? "active" : ""}`}
                  style="flex:1;justify-content:center;font-size:11px;"
                  onClick={() => updateTier(tier.id)}
                >
                  {tier.label}
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}
