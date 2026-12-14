import { For } from "solid-js";
import { KEYBIND_DEFS, KEYBIND_GROUPS, formatChord, type KeybindMap } from "./keybinds";

export interface CheatsheetModalProps {
  keybinds: KeybindMap;
  onClose: () => void;
  onCustomize: () => void;
}

export function CheatsheetModal(props: CheatsheetModalProps) {
  return (
    <div
      class="ql-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div
        class="ql-modal shortcuts-modal"
        role="dialog"
        aria-label="Keyboard Shortcuts Cheatsheet"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div class="proj-modal-head">
          <div style="display:flex;align-items:center;gap:8px;">
            <strong style="font-size:13.5px;color:var(--text);">Keyboard Shortcuts</strong>
            <span class="ql-tab-hint">Alt+0 Home · Alt+1–9 Projects · Alt+. Stop</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="mini-btn" onClick={() => props.onCustomize()}>
              Customize…
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Close (Esc)"
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </div>
        </div>

        <div class="shortcuts-grid">
          {KEYBIND_GROUPS.map((grp) => (
            <div class="shortcuts-col">
              <div class="shortcuts-col-title">{grp}</div>
              <div class="shortcuts-list">
                <For each={KEYBIND_DEFS.filter((d) => d.group === grp)}>
                  {(def) => (
                    <div class="shortcuts-row">
                      <span class="shortcuts-label">{def.label}</span>
                      <kbd class="kbd">
                        {formatChord(props.keybinds[def.id] ?? def.defaultChord)}
                      </kbd>
                    </div>
                  )}
                </For>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
