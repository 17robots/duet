import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { Portal } from "@solidjs/web";
import { IconDownload } from "./icons";
import {
  KEYBIND_DEFS,
  KEYBIND_GROUPS,
  type KeybindActionId,
  type KeybindMap,
  addExtraBinding,
  eventToChord,
  exportKeybindsJson,
  findKeybindConflicts,
  formatChord,
  getChordsForAction,
  getWhenClause,
  importKeybindsJson,
  loadKeybindsV2,
  removeExtraBinding,
  setWhenClause,
  unassignAction,
} from "./keybinds";

export interface SettingsKeybindsTabProps {
  keybinds: KeybindMap;
  headerSlot?: HTMLDivElement;
  onUpdateKeybind: (action: KeybindActionId, chord: string) => void;
  onResetKeybinds: () => void;
  onNotify: (text: string, ok?: boolean) => void;
}

export function SettingsKeybindsTab(props: SettingsKeybindsTabProps) {
  const [recordingId, setRecordingId] = createSignal<KeybindActionId | null>(null);
  const [recordingExtraId, setRecordingExtraId] = createSignal<KeybindActionId | null>(null);
  const [keyFilter, setKeyFilter] = createSignal("");
  const [kbVersion, setKbVersion] = createSignal(0);
  const [kbImportOpen, setKbImportOpen] = createSignal(false);
  const [kbImportDraft, setKbImportDraft] = createSignal("");
  const [kbImportError, setKbImportError] = createSignal("");
  const [kbWhenOpenId, setKbWhenOpenId] = createSignal<KeybindActionId | null>(null);
  const [confirmResetKb, setConfirmResetKb] = createSignal(false);
  let confirmResetKbTimer: number | undefined;

  onCleanup(() => {
    if (confirmResetKbTimer !== undefined) {
      window.clearTimeout(confirmResetKbTimer);
      confirmResetKbTimer = undefined;
    }
  });

  const keyConflicts = createMemo(() => {
    kbVersion();
    return findKeybindConflicts(props.keybinds, loadKeybindsV2().extraBindings);
  });

  const handleExportKeybinds = () => {
    const json = exportKeybindsJson(props.keybinds);
    try {
      void navigator.clipboard?.writeText(json);
    } catch {}
    try {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "duet-keybinds.json";
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {}
    props.onNotify("Exported keybinds JSON (downloaded & copied to clipboard).");
  };

  const handleImportKeybinds = () => {
    const res = importKeybindsJson(kbImportDraft());
    if (!res.ok || !res.config) {
      setKbImportError(res.error || "Invalid keybinds JSON");
      return;
    }
    for (const def of KEYBIND_DEFS) {
      const nextChord = res.config.bindings[def.id];
      if (typeof nextChord === "string") {
        props.onUpdateKeybind(def.id, nextChord);
      }
    }
    setKbVersion((v) => v + 1);
    setKbImportError("");
    setKbImportOpen(false);
    setKbImportDraft("");
    props.onNotify("Imported keybinds configuration.");
  };

  // Capture key chord when recording a custom primary or alternate keybind
  createEffect(
    () => ({ primary: recordingId(), extra: recordingExtraId() }),
    ({ primary, extra }) => {
      const activeId = primary || extra;
      if (!activeId) return;
      const isExtra = Boolean(!primary && extra);
      const onCapture = (e: KeyboardEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (e.key === "Escape") {
          setRecordingId(null);
          setRecordingExtraId(null);
          return;
        }
        const chord = eventToChord(e);
        if (!chord) return;
        if (isExtra) {
          addExtraBinding(activeId, chord);
          setKbVersion((v) => v + 1);
          setRecordingExtraId(null);
        } else {
          props.onUpdateKeybind(activeId, chord);
          setKbVersion((v) => v + 1);
          setRecordingId(null);
        }
      };
      window.addEventListener("keydown", onCapture, true);
      return () => window.removeEventListener("keydown", onCapture, true);
    },
  );

  return (
    <>
      <Show when={props.headerSlot}>
        <Portal mount={props.headerSlot!}>
          <button
            type="button"
            class="mini-btn"
            onClick={() => handleExportKeybinds()}
          >
            <IconDownload size={11} /> Export JSON
          </button>
          <button
            type="button"
            class={`mini-btn ${kbImportOpen() ? "active" : ""}`}
            onClick={() => {
              setKbImportOpen((v) => !v);
              setKbImportError("");
            }}
          >
            Import JSON
          </button>
          <button
            type="button"
            class={`mini-btn ${confirmResetKb() ? "danger-text" : ""}`}
            onClick={() => {
              if (!confirmResetKb()) {
                setConfirmResetKb(true);
                if (confirmResetKbTimer !== undefined) window.clearTimeout(confirmResetKbTimer);
                confirmResetKbTimer = window.setTimeout(() => {
                  confirmResetKbTimer = undefined;
                  setConfirmResetKb(false);
                }, 4000);
                return;
              }
              if (confirmResetKbTimer !== undefined) {
                window.clearTimeout(confirmResetKbTimer);
                confirmResetKbTimer = undefined;
              }
              setConfirmResetKb(false);
              props.onResetKeybinds();
              setKbVersion((v) => v + 1);
            }}
          >
            {confirmResetKb() ? "Confirm reset?" : "Reset defaults"}
          </button>
        </Portal>
      </Show>

      <div
        class="settings-scroll"
        data-recording-keybind={recordingId() || recordingExtraId() ? "true" : undefined}
      >
        <Show when={kbImportOpen()}>
          <div
            class="settings-section-card"
            style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px;"
          >
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong style="font-size:12px;">Import Keybinds JSON</strong>
              <label class="mini-btn" style="cursor:pointer;">
                Load .json file
                <input
                  type="file"
                  accept=".json,application/json"
                  style="display:none;"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    if (!file) return;
                    void file.text().then((txt) => {
                      setKbImportDraft(txt);
                      setKbImportError("");
                    });
                  }}
                />
              </label>
            </div>
            <textarea
              class="ws-slim-input mono"
              rows={5}
              placeholder='Paste exported keybinds JSON (version 2 or { "newChat": "Alt+N", ... })'
              value={kbImportDraft()}
              onInput={(e) => {
                setKbImportDraft(e.currentTarget.value);
                setKbImportError("");
              }}
            />
            <Show when={kbImportError()}>
              <div class="turn-error">{kbImportError()}</div>
            </Show>
            <div style="display:flex;justify-content:flex-end;gap:6px;">
              <button
                type="button"
                class="mini-btn"
                onClick={() => {
                  setKbImportOpen(false);
                  setKbImportError("");
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                class="primary-btn"
                disabled={!kbImportDraft().trim()}
                onClick={() => handleImportKeybinds()}
              >
                Apply Import
              </button>
            </div>
          </div>
        </Show>

        <div class="keybind-toolbar">
          <input
            type="text"
            class="settings-input keybind-search"
            placeholder="Filter keybinds by action or key (e.g. voice, turn, Alt+N)…"
            value={keyFilter()}
            onInput={(e) => setKeyFilter(e.currentTarget.value)}
          />
          <Show when={keyConflicts().size > 0}>
            <span class="keybind-conflict-summary">
              {keyConflicts().size} conflicting
            </span>
          </Show>
        </div>
        <For each={KEYBIND_GROUPS}>
          {(group) => {
            const items = createMemo(() => {
              kbVersion();
              const q = keyFilter().trim().toLowerCase();
              return KEYBIND_DEFS.filter((d) => {
                if (d.group !== group) return false;
                if (!q) return true;
                const allChords = getChordsForAction(d.id, props.keybinds).join(" ").toLowerCase();
                const whenStr = getWhenClause(d.id).toLowerCase();
                return (
                  d.label.toLowerCase().includes(q) ||
                  allChords.includes(q) ||
                  formatChord(props.keybinds[d.id] ?? d.defaultChord).toLowerCase().includes(q) ||
                  whenStr.includes(q)
                );
              });
            });
            return (
              <Show when={items().length > 0}>
                <div class="keybind-group">
                  <div class="menu-section-label">{group}</div>
                  <div class="keys-grid">
                    <For each={items()}>
                      {(def) => {
                        const isRec = () => recordingId() === def.id;
                        const isRecExtra = () => recordingExtraId() === def.id;
                        const chord = () => props.keybinds[def.id] ?? def.defaultChord;
                        const extraChords = () => {
                          kbVersion();
                          const primary = chord().trim();
                          return getChordsForAction(def.id, props.keybinds).filter(
                            (c) => c !== primary,
                          );
                        };
                        const whenVal = () => {
                          kbVersion();
                          return getWhenClause(def.id);
                        };
                        const isCustom = () => chord() !== def.defaultChord;
                        const conflictIds = () => keyConflicts().get(def.id) ?? [];
                        const hasConflict = () => conflictIds().length > 0;
                        const whenOpen = () => kbWhenOpenId() === def.id || Boolean(whenVal());
                        return (
                          <div
                            class={`key-row ${isRec() || isRecExtra() ? "recording" : ""} ${hasConflict() ? "conflict" : ""}`}
                            style="flex-direction:column;align-items:stretch;gap:5px;"
                          >
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                              <div class="key-desc-wrap">
                                <span class="key-desc">{def.label}</span>
                                <Show when={hasConflict()}>
                                  <span
                                    class="key-conflict-pill"
                                    title={`Conflicts with: ${conflictIds()
                                      .map((cid) => KEYBIND_DEFS.find((x) => x.id === cid)?.label || cid)
                                      .join(", ")}`}
                                  >
                                    Conflict
                                  </span>
                                </Show>
                              </div>
                              <div class="key-actions" style="flex-wrap:wrap;">
                                <Show when={isCustom()}>
                                  <button
                                    type="button"
                                    class="keybind-reset-one"
                                    title={`Reset to default (${formatChord(def.defaultChord)})`}
                                    onClick={() => {
                                      props.onUpdateKeybind(def.id, def.defaultChord);
                                      setKbVersion((v) => v + 1);
                                    }}
                                  >
                                    ↺
                                  </button>
                                </Show>
                                <button
                                  type="button"
                                  class={`keybind-btn ${isRec() ? "recording" : ""} ${isCustom() ? "custom" : ""} ${hasConflict() ? "conflict" : ""}`}
                                  title="Click and press a new key combination"
                                  onClick={() => {
                                    setRecordingExtraId(null);
                                    setRecordingId(isRec() ? null : def.id);
                                  }}
                                >
                                  {isRec() ? "Press keys…" : formatChord(chord())}
                                </button>
                                <For each={extraChords()}>
                                  {(altChord) => (
                                    <span
                                      class="tp-tag mono"
                                      style="display:inline-flex;align-items:center;gap:4px;"
                                    >
                                      <span>{formatChord(altChord)}</span>
                                      <button
                                        type="button"
                                        style="background:none;border:none;color:inherit;cursor:pointer;padding:0;line-height:1;"
                                        title={`Remove alternate chord ${formatChord(altChord)}`}
                                        onClick={() => {
                                          removeExtraBinding(def.id, altChord);
                                          setKbVersion((v) => v + 1);
                                        }}
                                      >
                                        ×
                                      </button>
                                    </span>
                                  )}
                                </For>
                                <button
                                  type="button"
                                  class={`mini-btn ${isRecExtra() ? "active" : ""}`}
                                  style="font-size:10.5px;padding:2px 6px;"
                                  title="Record an additional alternate chord for this action"
                                  onClick={() => {
                                    setRecordingId(null);
                                    setRecordingExtraId(isRecExtra() ? null : def.id);
                                  }}
                                >
                                  {isRecExtra() ? "Press alt…" : "+ Alt"}
                                </button>
                                <Show when={Boolean(chord().trim()) || extraChords().length > 0}>
                                  <button
                                    type="button"
                                    class="mini-btn"
                                    style="font-size:10.5px;padding:2px 6px;"
                                    title="Unassign all chords for this action"
                                    onClick={() => {
                                      unassignAction(def.id, props.keybinds);
                                      props.onUpdateKeybind(def.id, "");
                                      setKbVersion((v) => v + 1);
                                    }}
                                  >
                                    Unassign
                                  </button>
                                </Show>
                                <button
                                  type="button"
                                  class={`mini-btn ${whenOpen() ? "active" : ""}`}
                                  style="font-size:10.5px;padding:2px 6px;"
                                  title="Edit optional `when` condition (e.g. !inInput && hasFocusedThread)"
                                  onClick={() =>
                                    setKbWhenOpenId(kbWhenOpenId() === def.id ? null : def.id)
                                  }
                                >
                                  When
                                </button>
                              </div>
                            </div>
                            <Show when={whenOpen()}>
                              <div style="display:flex;align-items:center;gap:6px;">
                                <span style="font-size:10.5px;color:var(--text-muted);font-family:var(--mono);">
                                  when:
                                </span>
                                <input
                                  type="text"
                                  class="ws-slim-input mono"
                                  style="flex:1;font-size:11px;padding:3px 7px;"
                                  placeholder="e.g. !inInput && hasFocusedThread"
                                  value={whenVal()}
                                  onBlur={(e) => {
                                    setWhenClause(def.id, e.currentTarget.value);
                                    setKbVersion((v) => v + 1);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      setWhenClause(def.id, e.currentTarget.value);
                                      setKbVersion((v) => v + 1);
                                      e.currentTarget.blur();
                                    }
                                  }}
                                />
                              </div>
                            </Show>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </Show>
            );
          }}
        </For>
      </div>
    </>
  );
}
