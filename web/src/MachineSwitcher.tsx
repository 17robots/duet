import { For, Show } from "solid-js";
import { IconCheck, IconChevronDown, IconGlobe } from "./icons";
import type { LinkedRemoteHost } from "./types";

export interface MachineSwitcherProps {
  open: boolean;
  switching: boolean;
  activeRemote: { id: string; name: string; url: string } | null;
  linkedRemotes: LinkedRemoteHost[];
  onToggle: () => void;
  onSwitchMachine: (hostId: string | null) => void;
  onOpenConnect: () => void;
}

export function MachineSwitcher(props: MachineSwitcherProps) {
  return (
    <div class="machine-menu-anchor">
      <button
        type="button"
        class={`machine-pill ${props.activeRemote ? "remote" : ""} ${props.open ? "open" : ""}`}
        title={
          props.activeRemote
            ? `Connected to remote computer: ${props.activeRemote.name} (${props.activeRemote.url})`
            : "Connected to this computer (Local) — click to switch computers or connect online"
        }
        onClick={(e) => {
          e.stopPropagation();
          props.onToggle();
        }}
      >
        <span class={`machine-dot ${props.activeRemote ? "remote" : "local"}`} />
        <span class="machine-pill-name">
          {props.switching ? "Switching…" : props.activeRemote ? props.activeRemote.name : "Local"}
        </span>
        <IconChevronDown size={10} />
      </button>

      <Show when={props.open}>
        <div class="glass-menu machine-popover" onMouseDown={(e) => e.stopPropagation()}>
          <div class="menu-section-label">Active Computer</div>
          <div class="menu-list">
            <button
              type="button"
              class={`menu-row ${!props.activeRemote ? "active" : ""}`}
              onClick={() => props.onSwitchMachine(null)}
            >
              <span class="machine-dot local" />
              <span class="menu-row-stack">
                <span class="menu-row-label">This Computer (Local)</span>
                <span class="menu-row-path">127.0.0.1</span>
              </span>
              <span class="spacer" />
              <Show when={!props.activeRemote}>
                <IconCheck size={12} />
              </Show>
            </button>

            <For each={props.linkedRemotes} keyed={(r) => r.id}>
              {(host) => {
                const isCur = () => props.activeRemote?.id === host().id;
                return (
                  <button
                    type="button"
                    class={`menu-row ${isCur() ? "active" : ""}`}
                    onClick={() => props.onSwitchMachine(host().id)}
                  >
                    <span class="machine-dot remote" />
                    <span class="menu-row-stack">
                      <span class="menu-row-label">{host().name}</span>
                      <span class="menu-row-path">{host().url}</span>
                    </span>
                    <span class="spacer" />
                    <Show when={isCur()}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
          <div class="menu-divider" />
          <button
            type="button"
            class="menu-row"
            onClick={() => props.onOpenConnect()}
          >
            <IconGlobe size={12} />
            <span class="menu-row-label">Pair Machine / Online Relay…</span>
          </button>
        </div>
      </Show>
    </div>
  );
}
