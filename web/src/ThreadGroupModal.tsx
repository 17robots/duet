import { Show, createEffect, createSignal } from "solid-js";
import { api } from "./api";
import type { ThreadGroupRecord } from "./types";
import { safeCssColor } from "./urlSafety";

const GROUP_EMOJIS = [
  "📁", "🔥", "⚡", "🚀", "🐛", "✨", "🎯", "📌",
  "🧪", "🛠️", "💡", "🔍", "📦", "🌐", "🎨", "🔒",
  "📊", "🤖", "📝", "🧩", "🏗️", "⭐", "🔔", "💬",
] as const;

const GROUP_COLORS = [
  "#6366f1",
  "#7dd3fc",
  "#34d399",
  "#fbbf24",
  "#fb7185",
  "#c084fc",
  "#f97316",
  "#14b8a6",
  "#ec4899",
  "#94a3b8",
] as const;

export function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || "").trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(99, 102, 241, ${alpha})`;
}

export interface ThreadGroupModalProps {
  open: boolean;
  group?: ThreadGroupRecord | null;
  onClose: () => void;
  onSaved?: () => void;
  onDeleted?: (id: string) => void;
}

export function ThreadGroupModal(props: ThreadGroupModalProps) {
  const [name, setName] = createSignal("");
  const [icon, setIcon] = createSignal("📁");
  const [color, setColor] = createSignal("#6366f1");
  const [tint, setTint] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [errMsg, setErrMsg] = createSignal("");

  let nameInputRef: HTMLInputElement | undefined;

  createEffect(
    () => ({ open: props.open, group: props.group }),
    ({ open, group }) => {
      if (!open) return;
      setErrMsg("");
      setConfirmDelete(false);
      setName(group?.name ?? "");
      setIcon(group?.icon || "📁");
      setColor(group?.color || "#6366f1");
      setTint(Boolean(group?.tint));
      requestAnimationFrame(() => nameInputRef?.focus());
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey, true);
      return () => window.removeEventListener("keydown", onKey, true);
    },
  );

  const handleSave = async (e: Event) => {
    e.preventDefault();
    const cleanName = name().trim();
    if (!cleanName || saving()) return;
    setErrMsg("");
    setSaving(true);
    try {
      await api.threadGroupsUpsert({
        id: props.group?.id || "",
        name: cleanName,
        icon: icon().trim() || "📁",
        color: color().trim() || "#6366f1",
        tint: tint(),
      });
      props.onSaved?.();
      props.onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed saving thread group");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const id = props.group?.id;
    if (!id || saving()) return;
    if (!confirmDelete()) {
      setConfirmDelete(true);
      return;
    }
    setErrMsg("");
    setSaving(true);
    try {
      await api.threadGroupsDelete(id);
      props.onDeleted?.(id);
      props.onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed deleting thread group");
    } finally {
      setSaving(false);
    }
  };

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
          class="ql-modal proj-modal thread-group-modal"
          role="dialog"
          aria-label={props.group?.id ? "Edit Thread Group" : "New Thread Group"}
          style="width:min(460px, 100%);"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div class="proj-modal-head">
            <strong style="font-size:13.5px;font-weight:600;">
              {props.group?.id ? "Edit Thread Group" : "New Thread Group"}
            </strong>
            <button
              type="button"
              class="icon-btn"
              title="Close (Esc)"
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </div>

          <form class="proj-create-form" onSubmit={(e) => void handleSave(e)}>
            {/* Preview Banner */}
            <div
              style={`display:flex;align-items:center;gap:8px;padding:8px 11px;border-radius:9px;border:1px solid ${hexToRgba(color(), 0.35)};background:${tint() ? hexToRgba(color(), 0.14) : "var(--surface-2)"};border-left:3px solid ${safeCssColor(color()) || "#6366f1"};`}
            >
              <span style="font-size:14px;">{icon() || "📁"}</span>
              <span style="font-size:12.5px;font-weight:560;color:var(--text);">
                {name().trim() || "Group Preview"}
              </span>
              <span
                style={`margin-left:auto;width:8px;height:8px;border-radius:999px;background:${safeCssColor(color()) || "#6366f1"};`}
              />
            </div>

            <div class="proj-field-row">
              <label class="proj-field" style="flex:1;">
                <span>Group name</span>
                <input
                  ref={nameInputRef}
                  class="proj-input"
                  type="text"
                  placeholder="e.g. Urgent, Release v2, Research"
                  value={name()}
                  onInput={(e) => setName(e.currentTarget.value)}
                />
              </label>
              <label class="proj-field" style="width:76px;flex:none;">
                <span>Icon</span>
                <input
                  class="proj-input"
                  style="text-align:center;font-size:15px;"
                  type="text"
                  maxlength={4}
                  value={icon()}
                  onInput={(e) => setIcon(e.currentTarget.value)}
                />
              </label>
            </div>

            {/* Emoji Picker */}
            <div style="display:flex;flex-direction:column;gap:5px;">
              <span style="font-size:11px;color:var(--text-muted);">Choose icon</span>
              <div style="display:grid;grid-template-columns:repeat(12, 1fr);gap:4px;">
                {GROUP_EMOJIS.map((em) => (
                  <button
                    type="button"
                    style={`height:28px;border-radius:7px;border:1px solid ${icon() === em ? "var(--accent)" : "var(--border)"};background:${icon() === em ? "var(--accent-soft)" : "var(--surface-2)"};cursor:pointer;font-size:13px;display:flex;align-items:center;justify-content:center;`}
                    onClick={() => setIcon(em)}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>

            {/* Color Palette */}
            <div style="display:flex;flex-direction:column;gap:5px;">
              <span style="font-size:11px;color:var(--text-muted);">Accent color</span>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                {GROUP_COLORS.map((hex) => (
                  <button
                    type="button"
                    title={hex}
                    style={`width:22px;height:22px;border-radius:999px;border:2px solid ${color().toLowerCase() === hex ? "#fff" : "transparent"};background:${hex};cursor:pointer;box-shadow:0 0 0 1px rgba(255,255,255,0.14);`}
                    onClick={() => setColor(hex)}
                  />
                ))}
                <label style="display:inline-flex;align-items:center;gap:5px;margin-left:auto;font-size:11px;color:var(--text-muted);font-family:var(--mono);cursor:pointer;">
                  <input
                    type="color"
                    value={color()}
                    style="width:22px;height:22px;padding:0;border:none;background:transparent;cursor:pointer;"
                    onInput={(e) => setColor(e.currentTarget.value)}
                  />
                  <span>{color()}</span>
                </label>
              </div>
            </div>

            {/* Tint Toggle */}
            <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-soft);cursor:pointer;padding:7px 9px;border-radius:8px;background:var(--surface-2);border:1px solid var(--border);">
              <input
                type="checkbox"
                checked={tint()}
                onChange={(e) => setTint(e.currentTarget.checked)}
              />
              <span>Tint group background on sidebar thread rows</span>
            </label>

            <Show when={errMsg()}>
              <div class="turn-error">{errMsg()}</div>
            </Show>

            <div class="proj-create-foot">
              <div>
                <Show when={props.group?.id}>
                  <button
                    type="button"
                    class="mini-btn"
                    style={
                      confirmDelete()
                        ? "color:#fff;background:var(--err);border-color:var(--err);"
                        : "color:var(--err);border-color:rgba(251,113,133,0.35);"
                    }
                    disabled={saving()}
                    onClick={() => void handleDelete()}
                  >
                    {confirmDelete() ? "Confirm delete?" : "Delete group"}
                  </button>
                </Show>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => props.onClose()}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  class="send-btn primary"
                  disabled={!name().trim() || saving()}
                >
                  {saving() ? "Saving…" : props.group?.id ? "Save Group ↵" : "Create Group ↵"}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </Show>
  );
}
