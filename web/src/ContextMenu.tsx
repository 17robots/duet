import { For, Show } from "solid-js";

export interface ContextMenuItem {
  label: string;
  hint?: string;
  danger?: boolean;
  sep?: boolean;
  onSelect: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  title: string;
  items: ContextMenuItem[];
}

export function ContextMenu(props: {
  menu: ContextMenuState | null;
  onClose: () => void;
}) {
  return (
    <Show when={props.menu}>
      {(m) => (
        <div
          class="glass-menu duet-ctx-menu"
          style={`left:${m().x}px; top:${m().y}px;`}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div class="ctx-menu-head">{m().title}</div>
          <div class="menu-list">
            <For each={m().items}>
              {(item) => (
                <>
                  <Show when={item.sep}>
                    <div class="menu-divider" />
                  </Show>
                  <button
                    type="button"
                    class={`menu-row ${item.danger ? "danger" : ""}`}
                    onClick={() => {
                      const fn = item.onSelect;
                      props.onClose();
                      fn();
                    }}
                  >
                    <span class="menu-row-label">{item.label}</span>
                    <Show when={item.hint}>
                      <span class="spacer" />
                      <span class="kbd">{item.hint}</span>
                    </Show>
                  </button>
                </>
              )}
            </For>
          </div>
        </div>
      )}
    </Show>
  );
}
