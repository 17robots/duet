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
            <strong style="font-size:13.5px;color:var(--text);">Keyboard Shortcuts &amp; Gestures</strong>
            <span class="ql-tab-hint">Alt+0–9 Workspaces · Ctrl+1–9 Threads · Hold Alt/Ctrl to Peek</span>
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
                        {formatChord(props.keybinds[def.id] ?? def.defaultChord) || "—"}
                      </kbd>
                    </div>
                  )}
                </For>
              </div>
            </div>
          ))}
        </div>

        <div class="shortcuts-gestures-sec">
          <div class="shortcuts-col-title">Spatial HUDs, Mouse &amp; Desktop</div>
          <div class="shortcuts-gestures-grid">
            <div class="shortcuts-row">
              <span class="shortcuts-label">Switch workspace rows</span>
              <kbd class="kbd">Alt+0–9</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Jump to thread/pane 1–9 (instant)</span>
              <kbd class="kbd">Ctrl+1–9</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Peek Navigator &amp; workspace keycaps</span>
              <kbd class="kbd">Hold Alt</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Peek Navigator &amp; 1–9 thread badges</span>
              <kbd class="kbd">Hold Ctrl</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Filter active threads only</span>
              <kbd class="kbd">Alt+A</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Overview: jump workspace / count move</span>
              <kbd class="kbd">: / 5j / Alt+0–9</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Overview: toggle compact ↔ cards</span>
              <kbd class="kbd">Alt+M</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Horizontal pan on workspace strip</span>
              <kbd class="kbd">Shift+Wheel</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Custom column width (dbl-click reset)</span>
              <kbd class="kbd">Drag edge</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Toggle 50% ↔ 100% column width</span>
              <kbd class="kbd">Header Dbl-click</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Park column / tab to Parked bucket</span>
              <kbd class="kbd">Middle-click</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Workspace &amp; column actions menu</span>
              <kbd class="kbd">Right-click</kbd>
            </div>
            <div class="shortcuts-row">
              <span class="shortcuts-label">Desktop UI zoom &amp; fullscreen</span>
              <kbd class="kbd">Ctrl+=/-/0 · F11</kbd>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
