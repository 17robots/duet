import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconEye,
  IconPlus,
  IconSparkles,
  IconStar,
  ProviderIcon,
} from "./icons";
import type { ProviderStatus, WorkflowFileInfo } from "./types";

export interface ModelChoice {
  id: string;
  label: string;
  hint?: string;
  isNew?: boolean;
  isCustom?: boolean;
}

const FAVORITES_KEY = "duet.modelFavorites.v1";
const CUSTOM_MODELS_KEY = "duet.customModels.v1";
const HIDDEN_MODELS_KEY = "duet.hiddenModels.v1";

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
  const [activeIdx, setActiveIdx] = createSignal(0);

  let rootRef: HTMLDivElement | undefined;
  let searchRef: HTMLInputElement | undefined;
  let scrollRef: HTMLDivElement | undefined;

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

  type FlatModelEntry =
    | { kind: "model"; prov: ProviderStatus; model: ModelChoice }
    | { kind: "custom"; slug: string };

  const flatEntries = createMemo<FlatModelEntry[]>(() => {
    const out: FlatModelEntry[] = [];
    for (const group of groupedProviders()) {
      for (const m of group.models) {
        out.push({ kind: "model", prov: group.prov, model: m });
      }
    }
    const trimmed = query().trim();
    if (trimmed.length > 0) {
      out.push({ kind: "custom", slug: trimmed });
    }
    return out;
  });

  const flatIndexMap = createMemo(() => {
    const map = new Map<string, number>();
    const entries = flatEntries();
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.kind === "model") {
        map.set(modelCompositeKey(entry.prov.id, entry.model.id), i);
      }
    }
    return map;
  });

  const scrollActiveIntoView = (idx: number) => {
    requestAnimationFrame(() => {
      scrollRef
        ?.querySelector<HTMLElement>(`[data-mp-idx="${idx}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
  };

  const selectFlatEntry = (entry: FlatModelEntry) => {
    if (entry.kind === "model") {
      props.onChange(entry.prov.id, entry.model.id);
    } else {
      props.onChange(props.provider, entry.slug);
    }
    setOpen(false);
  };

  createEffect(
    () => [query(), tab(), showHidden()] as const,
    () => {
      if (!open()) return;
      setActiveIdx(0);
    },
  );

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) {
        setQuery("");
        setAddingCustom(false);
        return;
      }
      setCustomProv(props.provider || props.providers[0]?.id || "");
      const selectedIdx = flatIndexMap().get(modelCompositeKey(props.provider, props.model)) ?? 0;
      setActiveIdx(selectedIdx);
      requestAnimationFrame(() => {
        searchRef?.focus();
        scrollActiveIntoView(selectedIdx);
      });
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
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              placeholder="Search models or type custom slug…"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                const list = flatEntries();
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  if (list.length > 0) {
                    const next = (activeIdx() + 1) % list.length;
                    setActiveIdx(next);
                    scrollActiveIntoView(next);
                  }
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  if (list.length > 0) {
                    const next = (activeIdx() - 1 + list.length) % list.length;
                    setActiveIdx(next);
                    scrollActiveIntoView(next);
                  }
                } else if (e.key === "Home") {
                  e.preventDefault();
                  if (list.length > 0) {
                    setActiveIdx(0);
                    scrollActiveIntoView(0);
                  }
                } else if (e.key === "End") {
                  e.preventDefault();
                  if (list.length > 0) {
                    const last = list.length - 1;
                    setActiveIdx(last);
                    scrollActiveIntoView(last);
                  }
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  if (list.length > 0) {
                    const idx = Math.max(0, Math.min(activeIdx(), list.length - 1));
                    selectFlatEntry(list[idx]);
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

          <div ref={(el) => (scrollRef = el)} class="mp-groups-scroll" role="listbox">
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
                          const rowIdx = () =>
                            flatIndexMap().get(modelCompositeKey(group.prov.id, m.id)) ?? -1;
                          const isKbActive = () => rowIdx() >= 0 && activeIdx() === rowIdx();
                          return (
                            <div
                              class={`menu-row mp-item ${isSel() || isKbActive() ? "active" : ""}`}
                              role="option"
                              tabindex={0}
                              aria-selected={isKbActive() ? "true" : "false"}
                              data-mp-idx={rowIdx()}
                              style={`display:flex;align-items:center;gap:6px;cursor:pointer;${hidden() ? "opacity:0.5;" : ""}${isKbActive() ? "outline:1px solid var(--focus-border);background:rgba(255,255,255,0.085);color:var(--text);" : ""}`}
                              onMouseEnter={() => {
                                const idx = rowIdx();
                                if (idx >= 0) setActiveIdx(idx);
                              }}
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
                role="option"
                data-mp-idx={flatEntries().length - 1}
                aria-selected={activeIdx() === flatEntries().length - 1 ? "true" : "false"}
                class="menu-subtle-action"
                style={
                  activeIdx() === flatEntries().length - 1
                    ? "outline:1px solid var(--focus-border);background:rgba(255,255,255,0.085);color:var(--text);"
                    : undefined
                }
                onMouseEnter={() => setActiveIdx(flatEntries().length - 1)}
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
  { id: "default", label: "Quick", hint: "Single-agent direct coding", danger: false },
  { id: "conductor", label: "Conductor", hint: "Delegates parallel workers", danger: false },
  { id: "plan", label: "Plan", hint: "Read-only architecture & plan", danger: false },
  { id: "auto", label: "Full Auto", hint: "Unrestricted edits & commands", danger: true },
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

  const isFullAuto = () => props.mode === "auto";

  const modeLabel = () => {
    const id = props.mode || "default";
    const found = INTERACTION_MODES.find((m) => m.id === id);
    return found ? found.label : id;
  };

  const effortLabel = () => {
    const id = (props.effort || "").toLowerCase();
    if (!id) return "";
    const found = EFFORT_LEVELS.find((e) => e.id === id);
    return found ? found.label : props.effort;
  };

  const label = () => {
    const m = modeLabel();
    const ef = effortLabel();
    if (ef) return `${m} · ${ef}`;
    return m;
  };

  return (
    <div ref={rootRef} class="mp-anchor">
      <button
        type="button"
        class={`composer-pill quiet ${open() ? "open" : ""} ${!isFullAuto() && (props.mode !== "default" || props.effort) ? "tinted" : ""}`}
        style={
          isFullAuto()
            ? "border-color:rgba(245,158,11,0.55);background:rgba(245,158,11,0.14);color:var(--warn);"
            : undefined
        }
        onClick={() => setOpen((v) => !v)}
        title={
          isFullAuto()
            ? "Full Auto mode active — unrestricted edits & shell commands without approval prompts"
            : `Interaction mode: ${modeLabel()} · Reasoning effort: ${effortLabel() || "Auto"}`
        }
      >
        <Show when={isFullAuto()} fallback={<EffortSignalBars effort={props.effort} />}>
          <IconAlertTriangle size={12} />
        </Show>
        <span>{label()}</span>
        <Show when={isFullAuto()}>
          <span
            style="font-size:9px;padding:0 4px;border-radius:4px;background:rgba(245,158,11,0.22);color:var(--warn);font-weight:700;letter-spacing:0.03em;text-transform:uppercase;"
          >
            Unrestricted
          </span>
        </Show>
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
                    style={m.danger ? "color:var(--warn);" : undefined}
                    onClick={() => props.onChange(m.id, props.effort)}
                  >
                    <Show when={m.danger}>
                      <IconAlertTriangle size={12} />
                    </Show>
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
        </div>
      </Show>
    </div>
  );
}
