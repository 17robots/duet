import { For, Show, createEffect } from "solid-js";
import { attachModalFocusTrap } from "./modalFocus";
import { IconBranch, ProviderIcon } from "./icons";
import { type BuiltinSlashCommand, type ContextTag, MentionComposer } from "./MentionMenu";
import { EffortModePicker, ModelPicker } from "./ModelPicker";
import { HOME_WS } from "./stripState";
import type { ProviderStatus } from "./types";

export interface ComparePresetItem {
  key: string;
  provider: string;
  kind: string;
  model: string;
  label: string;
}

export interface QuickLaunchModalProps {
  workspaces: string[];
  activeWorkspace: string;
  quickLaunchWs: string;
  quickLaunchDir: string;
  quickLaunchPrompt: string;
  quickLaunchTags: ContextTag[];
  quickLaunchProvider: string;
  quickLaunchModel: string;
  quickLaunchMode: string;
  quickLaunchEffort: string;
  quickLaunchWorktree: boolean;
  quickLaunchBackground: boolean;
  quickLaunchSending: boolean;
  quickCompareMode: boolean;
  quickCompareKeys: string[];
  quickRaceWorktree: boolean;
  quickRaceAutoVerify: boolean;
  comparePresets: ComparePresetItem[];
  providers: ProviderStatus[];
  defaultProvider: string;
  defaultMode: string;
  defaultEffort: string;
  onClose: () => void;
  onSelectWs: (ws: string) => void;
  onSetCompareMode: (next: boolean) => void;
  onSetCompareKeys: (keys: string[]) => void;
  onToggleComparePreset: (key: string) => void;
  onToggleRaceWorktree: () => void;
  onToggleRaceAutoVerify: () => void;
  onPromptChange: (val: string) => void;
  onTagsChange: (tags: ContextTag[]) => void;
  onPreviewImage: (url: string, name: string) => void;
  onBuiltinCommand: (cmd: BuiltinSlashCommand, arg: string) => void;
  onProviderModelChange: (provider: string, model: string) => void;
  onEffortModeChange: (mode: string, effort: string) => void;
  onToggleWorktree: () => void;
  onToggleBackground: () => void;
  onSubmit: (keepOpen: boolean) => void;
}

export function QuickLaunchModal(props: QuickLaunchModalProps) {
  const isHome = (ws: string) => ws === HOME_WS;
  let dialogRef: HTMLDivElement | undefined;

  createEffect(
    () => true,
    () => attachModalFocusTrap(dialogRef),
  );

  return (
    <div
      class="ql-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div
        ref={(el) => (dialogRef = el)}
        class="ql-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Quick Spin-Up Chat"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            const list = props.workspaces;
            const i = list.indexOf(props.quickLaunchWs);
            const nextWs = list[(i + 1) % list.length] ?? HOME_WS;
            props.onSelectWs(nextWs);
          }
        }}
      >
        <div class="ql-head">
          <div class="ql-ws-pills" role="tablist" aria-label="Target workspace row" style="flex:1;min-width:0;">
            <For each={props.workspaces} keyed={(w) => w}>
              {(wsName) => {
                const selected = () => props.quickLaunchWs === wsName();
                return (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selected() ? "true" : "false"}
                    class={`ql-ws-pill ${selected() ? "active" : ""}`}
                    onClick={() => props.onSelectWs(wsName())}
                  >
                    {isHome(wsName()) ? "Home" : `/${wsName()}`}
                  </button>
                );
              }}
            </For>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <Show when={props.comparePresets.length >= 2}>
              <button
                type="button"
                class={`ql-ws-pill compare-toggle ${props.quickCompareMode ? "active" : ""}`}
                title="Send the same prompt to 2–3 models side-by-side"
                onClick={() => {
                  const next = !props.quickCompareMode;
                  props.onSetCompareMode(next);
                  if (next && props.quickCompareKeys.length < 2) {
                    const seenProv = new Set<string>();
                    const picked: string[] = [];
                    for (const p of props.comparePresets) {
                      if (!seenProv.has(p.provider)) {
                        seenProv.add(p.provider);
                        picked.push(p.key);
                      }
                      if (picked.length === 2) break;
                    }
                    if (picked.length < 2) {
                      for (const p of props.comparePresets) {
                        if (!picked.includes(p.key)) picked.push(p.key);
                        if (picked.length === 2) break;
                      }
                    }
                    props.onSetCompareKeys(picked);
                  }
                }}
              >
                Race
              </button>
            </Show>
            <span class="ql-tab-hint">Tab · Esc</span>
          </div>
        </div>

        <Show when={props.quickCompareMode}>
          <div class="ql-compare-bar">
            <div class="ql-compare-top">
              <span class="ql-compare-label">Race Arena ({props.quickCompareKeys.length}/3)</span>
              <div class="ql-race-opts">
                <Show when={!isHome(props.quickLaunchWs)}>
                  <button
                    type="button"
                    class={`ql-race-opt ${props.quickRaceWorktree ? "active" : ""}`}
                    title="Give each contender its own isolated git/jj worktree so edits never collide"
                    onClick={() => props.onToggleRaceWorktree()}
                  >
                    Isolated worktrees
                  </button>
                </Show>
                <button
                  type="button"
                  class={`ql-race-opt ${props.quickRaceAutoVerify ? "active" : ""}`}
                  title="Auto-run project tests/checks (verify loop) in each contender's workspace"
                  onClick={() => props.onToggleRaceAutoVerify()}
                >
                  ↻ Auto-verify
                </button>
              </div>
            </div>
            <div class="ql-compare-chips">
              <For each={props.comparePresets} keyed={(p) => p.key}>
                {(preset) => {
                  const checked = () => props.quickCompareKeys.includes(preset().key);
                  return (
                    <button
                      type="button"
                      class={`ql-compare-chip ${checked() ? "active" : ""}`}
                      onClick={() => props.onToggleComparePreset(preset().key)}
                    >
                      <ProviderIcon
                        provider={preset().provider}
                        kind={preset().kind}
                        model={preset().model}
                        preferModel={Boolean(preset().model)}
                        size={12}
                      />
                      <span>{preset().label}</span>
                    </button>
                  );
                }}
              </For>
            </div>
          </div>
        </Show>

        <form
          class="tp-composer ql-composer"
          onSubmit={(e) => {
            e.preventDefault();
            props.onSubmit(false);
          }}
        >
          <MentionComposer
            dir={props.quickLaunchDir || "."}
            dataAttr="quick-launch"
            rows={3}
            placeholder={`Spin up a chat in ${isHome(props.quickLaunchWs) ? "Home" : `/${props.quickLaunchWs}`}… / for commands, @ for files`}
            value={props.quickLaunchPrompt}
            tags={props.quickLaunchTags}
            onPreviewImage={(url, name) => props.onPreviewImage(url, name)}
            onValueChange={(val) => props.onPromptChange(val)}
            onTagsChange={(nextTags) => props.onTagsChange(nextTags)}
            onBuiltinCommand={(cmd, arg) => props.onBuiltinCommand(cmd, arg)}
            onSubmit={() => props.onSubmit(false)}
          />
          <div class="tp-composer-foot">
            <Show when={!props.quickCompareMode}>
              <ModelPicker
                providers={props.providers}
                provider={props.quickLaunchProvider || props.defaultProvider}
                model={props.quickLaunchModel}
                onChange={(prov, mod) => props.onProviderModelChange(prov, mod)}
              />
            </Show>
            <EffortModePicker
              mode={props.quickLaunchMode || props.defaultMode}
              effort={props.quickLaunchEffort || props.defaultEffort}
              onChange={(m, ef) => props.onEffortModeChange(m, ef)}
            />
            <Show when={!props.quickCompareMode && !isHome(props.quickLaunchWs)}>
              <button
                type="button"
                class={`composer-pill quiet mono ${props.quickLaunchWorktree ? "tinted" : ""}`}
                title="Isolate this thread in its own Git/jj worktree so parallel threads never collide"
                onClick={() => props.onToggleWorktree()}
              >
                <IconBranch size={11} />
                <span>{props.quickLaunchWorktree ? "Worktree" : "wt"}</span>
              </button>
            </Show>
            <Show when={props.quickLaunchWs !== props.activeWorkspace}>
              <button
                type="button"
                class={`composer-pill quiet ${props.quickLaunchBackground ? "tinted" : ""}`}
                title="Toggle staying on your current row vs jumping to the new chat"
                onClick={() => props.onToggleBackground()}
              >
                {props.quickLaunchBackground ? "Stay here" : "Jump to row"}
              </button>
            </Show>
            <span class="spacer" />
            <button
              type="button"
              class="mini-btn"
              disabled={
                (!props.quickLaunchPrompt.trim() && props.quickLaunchTags.length === 0) ||
                props.quickLaunchSending ||
                (props.quickCompareMode && props.quickCompareKeys.length < 2)
              }
              title="Spin up and keep bar open for another"
              onClick={() => props.onSubmit(true)}
            >
              + Another
            </button>
            <button
              type="submit"
              class="send-btn primary"
              disabled={
                (!props.quickLaunchPrompt.trim() && props.quickLaunchTags.length === 0) ||
                props.quickLaunchSending ||
                (props.quickCompareMode && props.quickCompareKeys.length < 2)
              }
            >
              {props.quickLaunchSending
                ? "…"
                : props.quickCompareMode
                  ? `${props.quickRaceWorktree && !isHome(props.quickLaunchWs) ? "Race" : "Compare"} ${props.quickCompareKeys.length} ↵`
                  : "Spin up ↵"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
