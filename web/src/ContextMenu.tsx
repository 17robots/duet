import { For, Show, createEffect } from "solid-js";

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
  let menuRef: HTMLDivElement | undefined;

  createEffect(
    () => props.menu,
    (active) => {
      if (!active) return;
      const raf = requestAnimationFrame(() => {
        const first = menuRef?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
        first?.focus();
      });
      return () => cancelAnimationFrame(raf);
    },
  );

  const handleMenuKeyDown = (e: KeyboardEvent) => {
    const items = Array.from(
      menuRef?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [],
    );
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      props.onClose();
      return;
    }
    if (items.length === 0) return;
    const curIdx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(curIdx + 1 + items.length) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(curIdx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  return (
    <Show when={props.menu}>
      {(m) => (
        <div
          ref={(el) => (menuRef = el)}
          role="menu"
          aria-label={m().title}
          class="glass-menu duet-ctx-menu"
          style={`left:${m().x}px; top:${m().y}px;`}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={handleMenuKeyDown}
        >
          <div class="ctx-menu-head" role="presentation">{m().title}</div>
          <div class="menu-list" role="presentation">
            <For each={m().items}>
              {(item) => (
                <>
                  <Show when={item.sep}>
                    <div class="menu-divider" role="separator" />
                  </Show>
                  <button
                    type="button"
                    role="menuitem"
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
