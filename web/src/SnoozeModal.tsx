import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { IconChevronDown, IconClock } from "./icons";
import { attachModalFocusTrap } from "./modalFocus";
import { api } from "./api";

const SNOOZE_PRESETS_KEY = "duet.snoozePresets.v2";

export type SnoozePresetKind = "relative" | "today_time" | "tomorrow_time" | "weekday_time";

export interface SnoozePreset {
  id: string;
  label: string;
  kind: SnoozePresetKind;
  minutes?: number;
  hour?: number;
  minute?: number;
  weekday?: number; // 0 = Sun, 1 = Mon, ..., 6 = Sat
}

export const DEFAULT_SNOOZE_PRESETS: SnoozePreset[] = [
  { id: "p-30m", label: "+30 min", kind: "relative", minutes: 30 },
  { id: "p-1h", label: "+1 hour", kind: "relative", minutes: 60 },
  { id: "p-3h", label: "+3 hours", kind: "relative", minutes: 180 },
  { id: "p-today-18", label: "Later today", kind: "today_time", hour: 18, minute: 0 },
  { id: "p-tom-09", label: "Tomorrow", kind: "tomorrow_time", hour: 9, minute: 0 },
  { id: "p-mon-09", label: "Next week", kind: "weekday_time", weekday: 1, hour: 9, minute: 0 },
];

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function loadSnoozePresets(): SnoozePreset[] {
  try {
    const raw = localStorage.getItem(SNOOZE_PRESETS_KEY);
    if (!raw) return DEFAULT_SNOOZE_PRESETS.map((p) => ({ ...p }));
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(
        (p): p is SnoozePreset =>
          Boolean(p) && typeof p.id === "string" && typeof p.label === "string" && typeof p.kind === "string",
      );
    }
  } catch {
    // fallback to defaults
  }
  return DEFAULT_SNOOZE_PRESETS.map((p) => ({ ...p }));
}

function saveSnoozePresets(list: SnoozePreset[]): void {
  try {
    localStorage.setItem(SNOOZE_PRESETS_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function resolvePresetTargetMs(preset: SnoozePreset, nowMs = Date.now()): number {
  const now = new Date(nowMs);
  if (preset.kind === "relative") {
    const mins = Math.max(1, preset.minutes ?? 60);
    return nowMs + mins * 60000;
  }
  const hr = Math.min(23, Math.max(0, preset.hour ?? 9));
  const min = Math.min(59, Math.max(0, preset.minute ?? 0));
  if (preset.kind === "today_time") {
    const d = new Date(now);
    d.setHours(hr, min, 0, 0);
    if (d.getTime() <= nowMs + 60000) {
      d.setDate(d.getDate() + 1);
    }
    return d.getTime();
  }
  if (preset.kind === "tomorrow_time") {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(hr, min, 0, 0);
    return d.getTime();
  }
  // weekday_time
  const targetDow = Math.min(6, Math.max(0, preset.weekday ?? 1));
  const d = new Date(now);
  d.setHours(hr, min, 0, 0);
  let delta = (targetDow - d.getDay() + 7) % 7;
  if (delta === 0 && d.getTime() <= nowMs + 60000) {
    delta = 7;
  }
  d.setDate(d.getDate() + delta);
  return d.getTime();
}

export function formatWakeTime(untilMs: number, explicitDate = false): string {
  if (!untilMs || untilMs <= 0) return "";
  const d = new Date(untilMs);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (!explicitDate && sameDay) return `Today ${hh}:${mm}`;
  if (!explicitDate && isTomorrow) return `Tomorrow ${hh}:${mm}`;
  const day = WEEKDAY_NAMES[d.getDay()];
  const mon = d.toLocaleString(undefined, { month: "short" });
  return `${day}, ${mon} ${d.getDate()} · ${hh}:${mm}`;
}

function formatPresetSublabel(preset: SnoozePreset, untilMs: number): string {
  const formatted = formatWakeTime(untilMs, preset.kind === "weekday_time");
  if (formatted.toLowerCase() !== preset.label.trim().toLowerCase()) {
    return formatted;
  }
  const d = new Date(untilMs);
  const day = WEEKDAY_NAMES[d.getDay()];
  const mon = d.toLocaleString(undefined, { month: "short" });
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${day}, ${mon} ${d.getDate()} · ${hh}:${mm}`;
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

function defaultCalendarFields(): { date: string; time: string } {
  const target = new Date(Date.now() + 2 * 3600000);
  target.setMinutes(0, 0, 0);
  const yyyy = target.getFullYear();
  const mm = pad2(target.getMonth() + 1);
  const dd = pad2(target.getDate());
  const hh = pad2(target.getHours());
  const mi = pad2(target.getMinutes());
  return { date: `${yyyy}-${mm}-${dd}`, time: `${hh}:${mi}` };
}

export interface SnoozeModalProps {
  open: boolean;
  runIds: string[];
  runTitle?: string;
  isRateLimited?: boolean;
  onClose: () => void;
  onDone?: (untilMs: number) => void;
}

export function SnoozeModal(props: SnoozeModalProps) {
  const [presets, setPresets] = createSignal<SnoozePreset[]>(loadSnoozePresets());
  const [editingPresets, setEditingPresets] = createSignal(false);
  const [customOpen, setCustomOpen] = createSignal(false);
  const [customMode, setCustomMode] = createSignal<"relative" | "calendar">("relative");
  const [relAmount, setRelAmount] = createSignal("2");
  const [relUnit, setRelUnit] = createSignal<"minutes" | "hours" | "days">("hours");
  const [calDate, setCalDate] = createSignal(defaultCalendarFields().date);
  const [calTime, setCalTime] = createSignal(defaultCalendarFields().time);
  const [limitAutoResume, setLimitAutoResume] = createSignal(false);
  const [submitting, setSubmitting] = createSignal(false);
  const [errMsg, setErrMsg] = createSignal("");
  let dialogRef: HTMLDivElement | undefined;
  let relInputRef: HTMLInputElement | undefined;

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setErrMsg("");
      setEditingPresets(false);
      setCustomOpen(false);
      setPresets(loadSnoozePresets());
      const def = defaultCalendarFields();
      setCalDate(def.date);
      setCalTime(def.time);
      setRelAmount("2");
      setRelUnit("hours");
      setLimitAutoResume(Boolean(props.isRateLimited));
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
          return;
        }
        const ae = document.activeElement as HTMLElement | null;
        const tag = ae?.tagName?.toLowerCase() ?? "";
        const inInput = tag === "input" || tag === "textarea" || tag === "select";

        // Enter submits custom snooze when custom panel is open
        if (e.key === "Enter" && customOpen() && !editingPresets() && !submitting()) {
          if (tag !== "button") {
            const v = computeCustomSnooze(Date.now());
            if (v.valid) {
              e.preventDefault();
              e.stopPropagation();
              void submitSnooze(v.untilMs, v.durationMins);
            }
            return;
          }
        }

        if (inInput || editingPresets() || submitting() || e.metaKey || e.ctrlKey || e.altKey) {
          return;
        }

        // Press 'c' to toggle custom time picker
        if (e.key === "c" || e.key === "C") {
          e.preventDefault();
          e.stopPropagation();
          const next = !customOpen();
          setCustomOpen(next);
          if (next) {
            requestAnimationFrame(() => relInputRef?.focus());
          }
          return;
        }

        // Frictionless 1-key quick snooze: press 1–9
        if (/^[1-9]$/.test(e.key)) {
          const list = presets();
          const chosen = list[Number(e.key) - 1];
          if (chosen) {
            e.preventDefault();
            e.stopPropagation();
            const now = Date.now();
            const ms = resolvePresetTargetMs(chosen, now);
            const mins = Math.max(1, Math.round((ms - now) / 60000));
            void submitSnooze(ms, mins);
          }
        }
      };
      window.addEventListener("keydown", onKey, true);
      const cleanupTrap = attachModalFocusTrap(dialogRef);
      return () => {
        window.removeEventListener("keydown", onKey, true);
        cleanupTrap();
      };
    },
  );

  const computeCustomSnooze = (now = Date.now()) => {
    if (customMode() === "relative") {
      const amt = Number(relAmount().trim());
      if (!Number.isFinite(amt) || amt <= 0) {
        return { valid: false, untilMs: 0, durationMins: 0, error: "Enter a duration greater than 0." };
      }
      const mult = relUnit() === "minutes" ? 1 : relUnit() === "hours" ? 60 : 1440;
      const mins = Math.round(amt * mult);
      if (mins < 1) {
        return { valid: false, untilMs: 0, durationMins: 0, error: "Duration must be at least 1 minute." };
      }
      if (mins > 365 * 1440) {
        return { valid: false, untilMs: 0, durationMins: 0, error: "Duration cannot exceed 365 days." };
      }
      return { valid: true, untilMs: now + mins * 60000, durationMins: mins, error: "" };
    }
    const dStr = calDate().trim();
    const tStr = calTime().trim();
    if (!dStr || !tStr) {
      return { valid: false, untilMs: 0, durationMins: 0, error: "Pick both a date and a time." };
    }
    const parsed = new Date(`${dStr}T${tStr}:00`);
    const ms = parsed.getTime();
    if (!Number.isFinite(ms)) {
      return { valid: false, untilMs: 0, durationMins: 0, error: "Invalid date or time." };
    }
    if (ms <= now + 30000) {
      return { valid: false, untilMs: 0, durationMins: 0, error: "Wake time must be in the future." };
    }
    const mins = Math.max(1, Math.round((ms - now) / 60000));
    return { valid: true, untilMs: ms, durationMins: mins, error: "" };
  };

  const customValidation = createMemo(() => computeCustomSnooze());

  const submitSnooze = async (untilMs: number, durationMins: number) => {
    const ids = props.runIds.filter(Boolean);
    if (ids.length === 0 || submitting()) return;
    setErrMsg("");
    setSubmitting(true);
    try {
      const autoResume = limitAutoResume();
      if (ids.length === 1) {
        await api.snoozeRun(ids[0], {
          until_ms: untilMs,
          duration_mins: durationMins,
          limit_auto_resume: autoResume,
        });
      } else if (autoResume) {
        await Promise.all(
          ids.map((id) =>
            api.snoozeRun(id, {
              until_ms: untilMs,
              duration_mins: durationMins,
              limit_auto_resume: true,
            }),
          ),
        );
      } else {
        await api.bulkTriageRuns({
          run_ids: ids,
          action: "snooze",
          snooze_until_ms: untilMs,
          duration_mins: durationMins,
        });
      }
      props.onDone?.(untilMs);
      props.onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed to snooze thread");
    } finally {
      setSubmitting(false);
    }
  };

  const updatePreset = (id: string, patch: Partial<SnoozePreset>) => {
    setPresets((prev) => {
      const next = prev.map((p) => (p.id === id ? { ...p, ...patch } : p));
      saveSnoozePresets(next);
      return next;
    });
  };

  const removePreset = (id: string) => {
    setPresets((prev) => {
      const next = prev.filter((p) => p.id !== id);
      saveSnoozePresets(next);
      return next;
    });
  };

  const addPreset = () => {
    const id = `p-${Date.now().toString(36)}`;
    setPresets((prev) => {
      const next: SnoozePreset[] = [
        ...prev,
        { id, label: "+30m", kind: "relative", minutes: 30 },
      ];
      saveSnoozePresets(next);
      return next;
    });
  };

  const resetPresets = () => {
    const fresh = DEFAULT_SNOOZE_PRESETS.map((p) => ({ ...p }));
    setPresets(fresh);
    saveSnoozePresets(fresh);
  };

  const headerSub = createMemo(() => {
    const n = props.runIds.length;
    if (n > 1) return `${n} threads`;
    return props.runTitle?.trim() || "";
  });

  return (
    <Show when={props.open}>
      <div
        class="ql-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            props.onClose();
          }
        }}
      >
        <div
          ref={(el) => (dialogRef = el)}
          class="ql-modal proj-modal snooze-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Snooze thread"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div class="snooze-head">
            <div class="snooze-head-title">
              <IconClock size={14} class="snooze-head-ico" />
              <strong>Snooze</strong>
              <Show when={headerSub()}>
                <span class="snooze-head-sep">·</span>
                <span class="snooze-head-sub">{headerSub()}</span>
              </Show>
            </div>
            <button
              type="button"
              class="icon-btn snooze-close-btn"
              title="Close (Esc)"
              aria-label="Close snooze dialog"
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </div>

          {/* Quick Presets Section */}
          <Show
            when={!editingPresets()}
            fallback={
              <div class="snooze-edit-wrap">
                <div class="snooze-edit-head">
                  <span class="menu-section-label">Edit Presets</span>
                  <div class="snooze-edit-acts">
                    <button type="button" class="mini-btn" onClick={addPreset}>
                      + Add
                    </button>
                    <button
                      type="button"
                      class="mini-btn"
                      title="Reset presets to defaults"
                      onClick={resetPresets}
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      class="mini-btn active"
                      onClick={() => setEditingPresets(false)}
                    >
                      Done
                    </button>
                  </div>
                </div>
                <div class="snooze-edit-list">
                  <For each={presets()} keyed={(p) => p.id}>
                    {(p) => {
                      const timeVal = () => `${pad2(p().hour ?? 9)}:${pad2(p().minute ?? 0)}`;
                      return (
                        <div class="snooze-edit-row">
                          <input
                            class="proj-input snooze-edit-input"
                            type="text"
                            value={p().label}
                            placeholder="Label"
                            onInput={(e) => updatePreset(p().id, { label: e.currentTarget.value })}
                          />
                          <select
                            class="proj-input snooze-edit-select"
                            value={p().kind}
                            onChange={(e) => {
                              const k = e.currentTarget.value as SnoozePresetKind;
                              updatePreset(p().id, {
                                kind: k,
                                minutes: k === "relative" ? (p().minutes ?? 60) : undefined,
                                hour: k !== "relative" ? (p().hour ?? 9) : undefined,
                                minute: k !== "relative" ? (p().minute ?? 0) : undefined,
                                weekday: k === "weekday_time" ? (p().weekday ?? 1) : undefined,
                              });
                            }}
                          >
                            <option value="relative">Relative</option>
                            <option value="today_time">Today @</option>
                            <option value="tomorrow_time">Tomorrow @</option>
                            <option value="weekday_time">Weekday @</option>
                          </select>
                          <Show
                            when={p().kind === "relative"}
                            fallback={
                              <>
                                <Show when={p().kind === "weekday_time"}>
                                  <select
                                    class="proj-input snooze-edit-dow"
                                    value={String(p().weekday ?? 1)}
                                    onChange={(e) =>
                                      updatePreset(p().id, { weekday: Number(e.currentTarget.value) })
                                    }
                                  >
                                    {WEEKDAY_NAMES.map((day, idx) => (
                                      <option value={String(idx)}>{day}</option>
                                    ))}
                                  </select>
                                </Show>
                                <input
                                  class="proj-input mono snooze-edit-time"
                                  type="time"
                                  value={timeVal()}
                                  onInput={(e) => {
                                    const [h, m] = e.currentTarget.value.split(":").map(Number);
                                    if (Number.isFinite(h) && Number.isFinite(m)) {
                                      updatePreset(p().id, { hour: h, minute: m });
                                    }
                                  }}
                                />
                              </>
                            }
                          >
                            <input
                              class="proj-input mono snooze-edit-num"
                              type="number"
                              min="1"
                              value={String(p().minutes ?? 60)}
                              title="Duration in minutes"
                              onInput={(e) => {
                                const v = Math.max(1, Number(e.currentTarget.value) || 60);
                                updatePreset(p().id, { minutes: v });
                              }}
                            />
                            <span class="snooze-edit-unit">min</span>
                          </Show>
                          <button
                            type="button"
                            class="icon-btn"
                            title="Remove preset"
                            onClick={() => removePreset(p().id)}
                          >
                            ×
                          </button>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </div>
            }
          >
            <div class="snooze-preset-grid">
              <For each={presets()} keyed={(p) => p.id}>
                {(p, idx) => {
                  const targetMs = () => resolvePresetTargetMs(p());
                  const kbdNum = () => (idx() < 9 ? idx() + 1 : 0);
                  return (
                    <button
                      type="button"
                      class="snooze-preset-card"
                      disabled={submitting()}
                      onClick={() => {
                        const now = Date.now();
                        const ms = resolvePresetTargetMs(p(), now);
                        const mins = Math.max(1, Math.round((ms - now) / 60000));
                        void submitSnooze(ms, mins);
                      }}
                    >
                      <span class="snooze-preset-top">
                        <span class="snooze-preset-label">{p().label}</span>
                        <Show when={kbdNum() > 0}>
                          <span class="snooze-preset-kbd">{kbdNum()}</span>
                        </Show>
                      </span>
                      <span class="snooze-preset-sub">
                        {formatPresetSublabel(p(), targetMs())}
                      </span>
                    </button>
                  );
                }}
              </For>
            </div>
          </Show>

          {/* Rate-limit auto-resume — shown prominently only when thread is rate-limited */}
          <Show when={props.isRateLimited}>
            <label class="snooze-check-row">
              <input
                type="checkbox"
                checked={limitAutoResume()}
                onChange={(e) => setLimitAutoResume(e.currentTarget.checked)}
              />
              <span>Auto-resume when rate limits reset</span>
            </label>
          </Show>

          {/* Expandable Custom Time Picker (tucked away by default for 1-key speed) */}
          <Show when={customOpen()}>
            <div class="snooze-custom-panel">
              <div class="snooze-custom-head">
                <div class="segmented-group compact">
                  <button
                    type="button"
                    class={`seg-btn ${customMode() === "relative" ? "active" : ""}`}
                    onClick={() => setCustomMode("relative")}
                  >
                    In…
                  </button>
                  <button
                    type="button"
                    class={`seg-btn ${customMode() === "calendar" ? "active" : ""}`}
                    onClick={() => setCustomMode("calendar")}
                  >
                    Date &amp; Time
                  </button>
                </div>
                <Show
                  when={customValidation().valid}
                  fallback={
                    <span class="snooze-custom-err">{customValidation().error}</span>
                  }
                >
                  <span class="snooze-custom-wake">
                    Wakes {formatWakeTime(customValidation().untilMs)}
                  </span>
                </Show>
              </div>

              <Show
                when={customMode() === "relative"}
                fallback={
                  <div class="snooze-custom-inputs">
                    <input
                      class="proj-input mono"
                      type="date"
                      style="flex:1;"
                      value={calDate()}
                      onInput={(e) => setCalDate(e.currentTarget.value)}
                    />
                    <input
                      class="proj-input mono"
                      type="time"
                      style="width:124px;"
                      value={calTime()}
                      onInput={(e) => setCalTime(e.currentTarget.value)}
                    />
                  </div>
                }
              >
                <div class="snooze-custom-inputs">
                  <input
                    ref={(el) => (relInputRef = el)}
                    class="proj-input mono"
                    type="number"
                    min="1"
                    step="1"
                    style="width:88px;"
                    value={relAmount()}
                    onInput={(e) => setRelAmount(e.currentTarget.value)}
                  />
                  <div class="segmented-group compact" style="flex:1;">
                    {(
                      [
                        { id: "minutes", label: "Minutes" },
                        { id: "hours", label: "Hours" },
                        { id: "days", label: "Days" },
                      ] as const
                    ).map((u) => (
                      <button
                        type="button"
                        class={`seg-btn ${relUnit() === u.id ? "active" : ""}`}
                        style="flex:1;"
                        onClick={() => setRelUnit(u.id)}
                      >
                        {u.label}
                      </button>
                    ))}
                  </div>
                </div>
              </Show>

              <Show when={!props.isRateLimited}>
                <label class="snooze-check-row subtle">
                  <input
                    type="checkbox"
                    checked={limitAutoResume()}
                    onChange={(e) => setLimitAutoResume(e.currentTarget.checked)}
                  />
                  <span>Auto-resume if rate-limited</span>
                </label>
              </Show>
            </div>
          </Show>

          <Show when={errMsg()}>
            <div class="turn-error">{errMsg()}</div>
          </Show>

          <div class="snooze-foot">
            <div class="snooze-foot-left">
              <button
                type="button"
                class={`snooze-link-btn ${customOpen() ? "active" : ""}`}
                onClick={() => {
                  const next = !customOpen();
                  setCustomOpen(next);
                  if (next) requestAnimationFrame(() => relInputRef?.focus());
                }}
              >
                <span>Custom time</span>
                <span class={`snooze-chev ${customOpen() ? "open" : ""}`}>
                  <IconChevronDown size={11} />
                </span>
                <Show when={!customOpen()}>
                  <span class="snooze-foot-kbd">C</span>
                </Show>
              </button>
              <Show when={!editingPresets()}>
                <button
                  type="button"
                  class="snooze-link-btn muted"
                  onClick={() => setEditingPresets(true)}
                >
                  Edit presets
                </button>
              </Show>
            </div>
            <Show
              when={customOpen()}
              fallback={
                <span class="snooze-foot-hint">Press 1–{Math.min(9, presets().length)} · Esc</span>
              }
            >
              <button
                type="button"
                class="send-btn primary snooze-submit-btn"
                disabled={!customValidation().valid || submitting() || props.runIds.length === 0}
                onClick={() => {
                  const v = computeCustomSnooze(Date.now());
                  if (!v.valid) {
                    setErrMsg(v.error);
                    return;
                  }
                  void submitSnooze(v.untilMs, v.durationMins);
                }}
              >
                {submitting() ? "Snoozing…" : "Snooze ↵"}
              </button>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}
