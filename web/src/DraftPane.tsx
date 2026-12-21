import { For, Show } from "solid-js";
import { IconBranch, IconFolder, IconHome, IconPaperclip } from "./icons";
import { formatChord } from "./keybinds";
import { type BuiltinSlashCommand, MentionComposer } from "./MentionMenu";
import { EffortModePicker, ModePicker, ModelPicker } from "./ModelPicker";
import { type DraftState, HOME_WS, type WsModelPref } from "./stripState";
import type { ColumnWidthPreset, ProviderStatus, WorkflowFileInfo } from "./types";
import { VoiceInputButton } from "./VoiceInput";

export interface DraftPaneProps {
  draft: DraftState;
  rid: string;
  colId: string;
  colWidth: ColumnWidthPreset;
  ws: string;
  isHome: boolean;
  workspaceDir: string;
  otherWorkspaces: string[];
  isFocusedPane: boolean;
  isZen: boolean;
  overviewMode: boolean;
  projMenuOpen: boolean;
  editingCwd: boolean;
  attachPulse: number;
  voiceInterim: string;
  pickerProviders: ProviderStatus[];
  validWorkflows: WorkflowFileInfo[];
  soundEnabled: boolean;
  toggleCollapseChord: string;
  toggleVoiceChord: string;
  onStartDrag: (e: PointerEvent) => void;
  onJumpToParent: (parentRunId: string) => void;
  onToggleProjMenu: () => void;
  onCloseProjMenu: () => void;
  onOpenFiles: (dir: string) => void;
  onRetargetWorkspace: (targetWs: string) => void;
  onMinimizeSideChat: () => void;
  onMinimizeToDock: () => void;
  onToggleCollapse: () => void;
  onToggleZen: () => void;
  onCycleWidth: () => void;
  onClosePane: () => void;
  onLaunch: () => void;
  onPreviewImage: (url: string, name: string) => void;
  onUpdateDraft: (updater: (prev: DraftState) => DraftState) => void;
  onRememberWsModelPref: (patch: Partial<WsModelPref>) => void;
  onBuiltinCommand: (cmd: BuiltinSlashCommand, arg: string) => void;
  onTriggerAttach: () => void;
  onVoiceInterimChange: (interim: string) => void;
  onVoiceError: (msg: string) => void;
  onSetEditingCwd: (editing: boolean) => void;
}

export function DraftPane(props: DraftPaneProps) {
  const rawDir = () => (props.draft.cwd || props.workspaceDir || "").replace(/\/+$/, "");
  const baseName = () => {
    if (props.isHome) return "Home";
    const d = rawDir();
    if (!d || d === ".") return props.ws;
    return d.split("/").filter(Boolean).pop() || props.ws;
  };

  return (
    <article
      class={`thread-pane draft-pane ${props.draft.sideOf ? "side-pane" : ""} ${props.isFocusedPane ? "focused" : ""} ${props.isZen ? "zen-pane" : ""}`}
    >
      <header class={`tp-header ${props.projMenuOpen ? "has-menu" : ""}`}>
        <div class="tp-header-left">
          <Show when={!props.isZen}>
            <span
              class="tp-drag-grip"
              title="Drag to reorder or drop onto a workspace"
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                props.onStartDrag(e);
              }}
            >
              ⋮⋮
            </span>
          </Show>
          <Show
            when={props.draft.sideOf}
            fallback={
              <>
                <span class="t-dot" />
                <span class="tp-title">New chat</span>
              </>
            }
          >
            {(side) => (
              <>
                <button
                  type="button"
                  class="side-badge-pill"
                  title={
                    side().parentRunId
                      ? `Jump back to "${side().parentTitle}"`
                      : "Side scratchpad"
                  }
                  onClick={() => {
                    if (side().parentRunId) {
                      props.onJumpToParent(side().parentRunId);
                    }
                  }}
                >
                  <IconBranch size={11} />
                  <span>Side</span>
                </button>
                <span class="tp-title" title={side().parentTitle}>
                  ↳ {side().parentTitle}
                </span>
              </>
            )}
          </Show>
          <div class="menu-anchor">
            <button
              type="button"
              class={`tp-tag proj-tag ${props.isHome ? "home" : "tp-quiet-meta"} ${props.projMenuOpen ? "active" : ""}`}
              title={
                props.isHome
                  ? "Home · click to move draft to a project"
                  : `Project: ${rawDir() || `/${props.ws}`} — click for Files or Move`
              }
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleProjMenu();
              }}
            >
              <Show when={!props.isHome} fallback={<IconHome size={11} />}>
                <IconFolder size={11} />
              </Show>
              <span>{baseName()}</span>
            </button>
            <Show when={props.projMenuOpen}>
              <div
                class="glass-menu proj-move-popover"
                onMouseDown={(e) => e.stopPropagation()}
              >
                <Show when={!props.isHome}>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      props.onCloseProjMenu();
                      props.onOpenFiles(rawDir() || ".");
                    }}
                  >
                    <IconFolder size={12} />
                    <span class="menu-row-label">Open Files</span>
                  </button>
                  <div class="menu-divider" />
                </Show>
                <div class="menu-section-label">Move Draft to Row</div>
                <div class="menu-list">
                  <For each={props.otherWorkspaces} keyed={(w) => w}>
                    {(targetWs) => (
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          props.onCloseProjMenu();
                          props.onRetargetWorkspace(targetWs());
                        }}
                      >
                        <span class="menu-glyph">
                          {targetWs() === HOME_WS ? <IconHome size={11} /> : "/"}
                        </span>
                        <span class="menu-row-label">
                          {targetWs() === HOME_WS ? "Home" : targetWs()}
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>
          <Show when={props.draft.workflow !== "quick"}>
            <span class="tp-tag">{props.draft.workflow}</span>
          </Show>
        </div>
        <div class="tp-actions">
          <Show when={props.draft.sideOf}>
            <button
              type="button"
              class="icon-btn tp-hover-only"
              title="Park side chat in Navigator"
              onClick={() => props.onMinimizeSideChat()}
            >
              —
            </button>
          </Show>
          <Show when={!props.draft.sideOf && !props.isZen}>
            <button
              type="button"
              class="icon-btn tp-hover-only"
              title={`Collapse to spine (${formatChord(props.toggleCollapseChord)}) · Shift+click to park`}
              onClick={(e) => {
                if (e.shiftKey) props.onMinimizeToDock();
                else props.onToggleCollapse();
              }}
            >
              —
            </button>
          </Show>
          <button
            type="button"
            class={`icon-btn tp-hover-only ${props.isZen ? "active" : ""}`}
            title="Toggle focus mode (Alt+F)"
            onClick={() => props.onToggleZen()}
          >
            {props.isZen ? "⤡" : "⤢"}
          </button>
          <Show when={!props.isZen}>
            <button
              type="button"
              class="icon-btn tp-hover-only"
              title="Cycle width (Alt+R)"
              onClick={() => props.onCycleWidth()}
            >
              {props.colWidth === "narrow"
                ? "⅓"
                : props.colWidth === "wide"
                  ? "⅔"
                  : props.colWidth === "full"
                    ? "1"
                    : "½"}
            </button>
            <button
              type="button"
              class="icon-btn tp-hover-only"
              title="Close column"
              onClick={() => props.onClosePane()}
            >
              ×
            </button>
          </Show>
        </div>
      </header>

      {/* Calm, uncluttered empty chat canvas — or sleek Side Chat handoff note */}
      <div class="empty-chat-canvas">
        <Show
          when={props.draft.sideOf}
          fallback={
            <div class="empty-chat-mark">
              <span class="brand-glyph lg">
                {props.isHome ? <IconHome size={20} /> : "d"}
              </span>
              <div class="empty-chat-sub">
                {props.isHome ? "Home · no project" : `/${props.ws}`}
              </div>
            </div>
          }
        >
          {(side) => (
            <div class="side-canvas-note">
              <span class="side-badge-pill lg">
                <IconBranch size={13} />
                <span>Side Chat</span>
              </span>
              <div class="side-canvas-parent">↳ {side().parentTitle}</div>
              <p>
                Context from the parent thread is attached automatically. Explore a
                tangent or ask another model without cluttering your main thread.
              </p>
            </div>
          )}
        </Show>
      </div>

      <div class={props.isZen ? "zen-composer-wrap" : "strip-composer-wrap"}>
        <form
          class="tp-composer"
          onSubmit={(e) => {
            e.preventDefault();
            props.onLaunch();
          }}
        >
          <MentionComposer
            dir={props.draft.cwd}
            dataAttr={props.rid}
            rows={2}
            placeholder={
              props.draft.sideOf
                ? "Ask a side question… / for commands & skills, @ for files"
                : "Ask anything… / for commands & skills, @ for files"
            }
            value={props.draft.prompt}
            tags={props.draft.tags}
            attachPulse={props.attachPulse}
            voiceInterim={props.voiceInterim}
            onPreviewImage={(url, name) => props.onPreviewImage(url, name)}
            onValueChange={(val) => props.onUpdateDraft((prev) => ({ ...prev, prompt: val }))}
            onTagsChange={(nextTags) => props.onUpdateDraft((prev) => ({ ...prev, tags: nextTags }))}
            onBuiltinCommand={(cmd, arg) => props.onBuiltinCommand(cmd, arg)}
            onSubmit={() => props.onLaunch()}
          />
          <div class="tp-composer-foot">
            <ModelPicker
              providers={props.pickerProviders}
              provider={props.draft.provider}
              model={props.draft.model}
              onChange={(prov, mod) => {
                props.onRememberWsModelPref({ provider: prov, model: mod });
                props.onUpdateDraft((prev) => ({ ...prev, provider: prov, model: mod }));
              }}
            />

            <ModePicker
              workflow={props.draft.workflow}
              workflows={props.validWorkflows}
              onChange={(wf) => props.onUpdateDraft((prev) => ({ ...prev, workflow: wf }))}
            />

            <EffortModePicker
              mode={props.draft.mode}
              effort={props.draft.effort}
              onChange={(m, ef) => {
                props.onRememberWsModelPref({ mode: m, effort: ef });
                props.onUpdateDraft((prev) => ({ ...prev, mode: m, effort: ef }));
              }}
            />

            <Show when={!props.isHome}>
              <button
                type="button"
                class={`composer-pill quiet mono ${props.draft.useWorktree ? "tinted" : ""}`}
                title="Isolate this thread in its own Git/jj worktree (remembered per workspace · Alt+Shift+W)"
                onClick={() => {
                  const nextWt = !props.draft.useWorktree;
                  if (!props.draft.sideOf) {
                    props.onRememberWsModelPref({ defaultWorktree: nextWt });
                  }
                  props.onUpdateDraft((prev) => ({ ...prev, useWorktree: nextWt }));
                }}
              >
                <IconBranch size={11} />
                <span>{props.draft.useWorktree ? "Worktree" : "wt"}</span>
              </button>
            </Show>
            <button
              type="button"
              class="composer-pill quiet"
              title="Attach any file or image from disk (or drag & drop)"
              onClick={() => props.onTriggerAttach()}
            >
              <IconPaperclip size={12} />
            </button>
            <VoiceInputButton
              soundEnabled={props.soundEnabled}
              activeShortcut={props.isFocusedPane && !props.overviewMode}
              shortcutChord={props.toggleVoiceChord}
              onTranscript={(txt) =>
                props.onUpdateDraft((prev) => ({
                  ...prev,
                  prompt: prev.prompt.trim() ? `${prev.prompt.trim()} ${txt}` : txt,
                }))
              }
              onStatusChange={(st) => props.onVoiceInterimChange(st.interim)}
              onError={(msg) => props.onVoiceError(msg)}
            />

            <Show
              when={props.editingCwd}
              fallback={
                <button
                  type="button"
                  class="composer-pill quiet mono"
                  title={`Working directory: ${props.draft.cwd} (click to change)`}
                  onClick={() => props.onSetEditingCwd(true)}
                >
                  <IconFolder size={12} />
                  <span>
                    {props.draft.cwd === "."
                      ? "./"
                      : props.draft.cwd.split("/").filter(Boolean).pop() || props.draft.cwd}
                  </span>
                </button>
              }
            >
              <input
                class="cwd-mini"
                type="text"
                title="Working directory"
                value={props.draft.cwd}
                autofocus
                onBlur={() => props.onSetEditingCwd(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "Escape") {
                    e.preventDefault();
                    props.onSetEditingCwd(false);
                  }
                }}
                onInput={(e) => {
                  const val = e.currentTarget.value;
                  props.onUpdateDraft((prev) => ({ ...prev, cwd: val }));
                }}
              />
            </Show>
            <div class="spacer" />
            <button
              type="submit"
              class="send-btn primary"
              disabled={
                props.draft.launching ||
                (!props.draft.prompt.trim() &&
                  props.draft.workflow === "quick" &&
                  props.draft.tags.length === 0)
              }
              title="Send (Enter)"
            >
              {props.draft.launching ? "…" : "↑"}
            </button>
          </div>
        </form>
      </div>
    </article>
  );
}
