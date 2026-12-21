import { For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { IconChevronDown } from "./icons";

export interface SegmentedOption<T extends string | number = string> {
  id: T;
  label: string;
  title?: string;
  count?: number;
}

export function ToggleSwitch(props: {
  checked: boolean;
  label: string;
  size?: "sm" | "md";
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked ? "true" : "false"}
      aria-label={props.label}
      class={`toggle-switch ${props.checked ? "on" : ""} ${props.size === "sm" ? "sm" : ""}`}
      onClick={() => props.onChange()}
    >
      <span class="toggle-thumb" />
    </button>
  );
}

export function SegmentedGroup<T extends string | number>(props: {
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (id: T) => void;
  extra?: JSX.Element;
}) {
  return (
    <div class="segmented-group">
      <For each={props.options}>
        {(opt) => (
          <button
            type="button"
            class={`seg-btn ${props.value === opt.id ? "active" : ""}`}
            title={opt.title}
            onClick={() => props.onChange(opt.id)}
          >
            <Show when={opt.count !== undefined} fallback={opt.label}>
              <span>{opt.label}</span>
              <Show when={(opt.count ?? 0) > 0}>
                <span class="seg-count">{opt.count}</span>
              </Show>
            </Show>
          </button>
        )}
      </For>
      {props.extra}
    </div>
  );
}

export function SettingsSectionCard(props: {
  label?: string;
  labelStyle?: string;
  class?: string;
  style?: string;
  children: JSX.Element;
}) {
  return (
    <>
      <Show when={props.label}>
        <div class="menu-section-label" style={props.labelStyle}>
          {props.label}
        </div>
      </Show>
      <div
        class={props.class ? `settings-section-card ${props.class}` : "settings-section-card"}
        style={props.style}
      >
        {props.children}
      </div>
    </>
  );
}

export function SettingsOptRow(props: {
  title: JSX.Element;
  description?: JSX.Element;
  style?: string;
  children: JSX.Element;
}) {
  return (
    <div class="settings-opt-row" style={props.style}>
      <div>
        <strong>{props.title}</strong>
        <Show when={props.description}>
          <div class="settings-prov-detail">{props.description}</div>
        </Show>
      </div>
      {props.children}
    </div>
  );
}

export function SettingsToggleRow(props: {
  title: JSX.Element;
  description?: JSX.Element;
  checked: boolean;
  ariaLabel?: string;
  variant?: "switch" | "pill";
  onChange: () => void;
}) {
  return (
    <SettingsOptRow title={props.title} description={props.description}>
      <Show
        when={props.variant === "pill"}
        fallback={
          <ToggleSwitch
            checked={props.checked}
            label={props.ariaLabel || (typeof props.title === "string" ? props.title : "")}
            onChange={props.onChange}
          />
        }
      >
        <button
          type="button"
          class={`toggle-pill ${props.checked ? "on" : ""}`}
          onClick={() => props.onChange()}
        >
          {props.checked ? "On" : "Off"}
        </button>
      </Show>
    </SettingsOptRow>
  );
}

export function SettingsSegmentedRow<T extends string | number>(props: {
  title: JSX.Element;
  description?: JSX.Element;
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (id: T) => void;
  extra?: JSX.Element;
  trailing?: JSX.Element;
}) {
  return (
    <SettingsOptRow title={props.title} description={props.description}>
      <Show
        when={props.trailing}
        fallback={
          <SegmentedGroup
            value={props.value}
            options={props.options}
            onChange={props.onChange}
            extra={props.extra}
          />
        }
      >
        <div style="display:flex;align-items:center;gap:6px;">
          <SegmentedGroup
            value={props.value}
            options={props.options}
            onChange={props.onChange}
            extra={props.extra}
          />
          {props.trailing}
        </div>
      </Show>
    </SettingsOptRow>
  );
}

export function SettingsSelectRow(props: {
  title: JSX.Element;
  description?: JSX.Element;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  ariaLabel?: string;
  selectClass?: string;
  onChange: (val: string) => void;
}) {
  return (
    <SettingsOptRow title={props.title} description={props.description}>
      <select
        class={props.selectClass || "settings-select"}
        aria-label={props.ariaLabel}
        value={props.value}
        onChange={(e) => props.onChange(e.currentTarget.value)}
      >
        <For each={props.options}>
          {(opt) => <option value={opt.value}>{opt.label}</option>}
        </For>
      </select>
    </SettingsOptRow>
  );
}

export function SettingsTextRow(props: {
  title: JSX.Element;
  description?: JSX.Element;
  value: string;
  placeholder?: string;
  inputClass?: string;
  ariaLabel?: string;
  onInput: (val: string) => void;
  onBlur?: () => void;
}) {
  return (
    <SettingsOptRow title={props.title} description={props.description}>
      <input
        class={props.inputClass || "settings-path-input small"}
        type="text"
        placeholder={props.placeholder}
        aria-label={props.ariaLabel}
        value={props.value}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        onBlur={() => props.onBlur?.()}
      />
    </SettingsOptRow>
  );
}

export function SettingsConfirmButton(props: {
  confirming: boolean;
  disabled?: boolean;
  triggerClass?: string;
  triggerStyle?: string;
  triggerTitle?: string;
  triggerLabel?: string;
  confirmLabel?: string;
  confirmClass?: string;
  onRequestConfirm: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Show
      when={props.confirming}
      fallback={
        <button
          type="button"
          class={props.triggerClass || "conn-del-btn"}
          style={props.triggerStyle}
          title={props.triggerTitle}
          disabled={props.disabled}
          onClick={() => props.onRequestConfirm()}
        >
          {props.triggerLabel ?? "×"}
        </button>
      }
    >
      <button
        type="button"
        class={props.confirmClass || "conn-act-btn"}
        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
        disabled={props.disabled}
        onClick={() => props.onConfirm()}
      >
        {props.confirmLabel || "Confirm?"}
      </button>
      <button
        type="button"
        class={props.confirmClass || "conn-act-btn"}
        disabled={props.disabled}
        onClick={() => props.onCancel()}
      >
        Cancel
      </button>
    </Show>
  );
}

export function ConnGroup(props: {
  title: string;
  meta: JSX.Element;
  collapsed: boolean;
  onToggle: () => void;
  noCard?: boolean;
  children: JSX.Element;
}) {
  return (
    <div class="conn-group">
      <button
        type="button"
        class={`conn-group-head conn-group-toggle ${props.collapsed ? "collapsed" : ""}`}
        onClick={() => props.onToggle()}
      >
        <span class="conn-group-title">
          <IconChevronDown size={11} class="conn-group-chev" />
          <span>{props.title}</span>
        </span>
        <span class="conn-group-meta">{props.meta}</span>
      </button>
      <Show when={!props.collapsed}>
        <Show when={!props.noCard} fallback={props.children}>
          <div class="conn-list-card">{props.children}</div>
        </Show>
      </Show>
    </div>
  );
}
