import { For, Show } from "solid-js";
import { useAppContext } from "./AppContext";
import { IconBranch, IconFolder, IconHome, IconPaperclip } from "./icons";
import { formatChord } from "./keybinds";
import { MentionComposer, tagsToParsedAttachments } from "./MentionMenu";
import { EffortModePicker, ModePicker, ModelPicker } from "./ModelPicker";
import { type DraftState, HOME_WS } from "./stripState";
import type { ColumnWidthPreset } from "./types";
import { UserMessageBubble } from "./UserMessageBubble";
import { VoiceInputButton } from "./VoiceInput";

export interface DraftPaneProps {
  draft: DraftState;
  rid: string;
  colId: string;
  colWidth: ColumnWidthPreset;
  ws: string;
  isFocusedPane: boolean;
  isZen: boolean;
}

export function DraftPane(props: DraftPaneProps) {
  const app = useAppContext();
  const isHome = () => props.ws === HOME_WS;
  const projMenuOpen = () => app.draftProjMenuId() === props.rid;
  const editingCwd = () => app.editingCwdDraft() === props.rid;
  const rawDir = () => (props.draft.cwd || app.workspaceDirOf(props.ws) || "").replace(/\/+$/, "");
  const baseName = () => {
    if (isHome()) return "Home";
    const d = rawDir();
    if (!d || d === ".") return props.ws;
    return d.split("/").filter(Boolean).pop() || props.ws;
  };
  const updateDraft = (updater: (prev: DraftState) => DraftState) =>
    app.setDrafts((p) => (p[props.rid] ? { ...p, [props.rid]: updater(p[props.rid]) } : p));
  const launch = () => void app.launchDraftInPlace(props.colId, props.rid, props.ws);

  return (
    <article
      class={`thread-pane draft-pane ${props.draft.sideOf ? "side-pane" : ""} ${props.isFocusedPane ? "focused" : ""} ${props.isZen ? "zen-pane" : ""}`}
    >
      <header class={`tp-header ${projMenuOpen() ? "has-menu" : ""}`}>
        <div class="tp-header-left">
          <Show when={!props.isZen}>
            <span
              class="tp-drag-grip"
              title="Drag to reorder or drop onto a workspace"
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                app.startDesktopPointerDrag(e, {
                  kind: "strip-col",
                  colId: props.colId,
                  fromWs: props.ws,
                  label: "New chat",
                  immediate: true,
                });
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
                      const parent = app.runsById().get(side().parentRunId);
                      if (parent) app.jumpToRun(parent);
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
              class={`tp-tag proj-tag ${isHome() ? "home" : "tp-quiet-meta"} ${projMenuOpen() ? "active" : ""}`}
              title={
                isHome()
                  ? "Home · click to move draft to a project"
                  : `Project: ${rawDir() || `/${props.ws}`} — click for Files or Move`
              }
              onClick={(e) => {
                e.stopPropagation();
                app.setDraftProjMenuId((cur) => (cur === props.rid ? null : props.rid));
              }}
            >
              <Show when={!isHome()} fallback={<IconHome size={11} />}>
                <IconFolder size={11} />
              </Show>
              <span>{baseName()}</span>
            </button>
            <Show when={projMenuOpen()}>
              <div
                class="glass-menu proj-move-popover"
                onMouseDown={(e) => e.stopPropagation()}
              >
                <Show when={!isHome()}>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      app.setDraftProjMenuId(null);
                      app.spawnFilesColumn(props.ws, rawDir() || ".");
                    }}
                  >
                    <IconFolder size={12} />
                    <span class="menu-row-label">Open Files</span>
                  </button>
                  <div class="menu-divider" />
                </Show>
                <div class="menu-section-label">Move Draft to Row</div>
                <div class="menu-list">
                  <For each={app.workspaces().filter((w) => w !== props.ws)} keyed={(w) => w}>
                    {(targetWs) => (
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          app.setDraftProjMenuId(null);
                          app.retargetDraftWorkspace(props.rid, props.colId, props.ws, targetWs());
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
              onClick={() => app.minimizeSideChat(props.rid, props.ws)}
            >
              —
            </button>
          </Show>
          <Show when={!props.draft.sideOf && !props.isZen}>
            <button
              type="button"
              class="icon-btn tp-hover-only"
              title={`Collapse to spine (${formatChord(app.keybinds().toggleCollapse)}) · Shift+click to park`}
              onClick={(e) => {
                if (e.shiftKey) app.minimizeThreadToDock(props.rid, props.ws);
                else app.toggleCollapseColumn(props.colId, props.ws);
              }}
            >
              —
            </button>
          </Show>
          <button
            type="button"
            class={`icon-btn tp-hover-only ${props.isZen ? "active" : ""}`}
            title="Toggle focus mode (Alt+F)"
            onClick={() => app.setZenFocusMode((v) => !v)}
          >
            {props.isZen ? "⤡" : "⤢"}
          </button>
          <Show when={!props.isZen}>
            <button
              type="button"
              class="icon-btn tp-hover-only"
              title="Cycle width (Alt+R)"
              onClick={() => app.cycleColumnWidth(props.colId, props.ws)}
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
              onClick={() => app.closePane(props.colId, props.rid, props.ws)}
            >
              ×
            </button>
          </Show>
        </div>
      </header>

      {/* Calm, uncluttered empty chat canvas — or instant optimistic message slide-in while launching */}
      <Show
        when={props.draft.launching}
        fallback={
          <div class="empty-chat-canvas">
            <Show
              when={props.draft.sideOf}
              fallback={
                <div class="empty-chat-mark">
                  <span class="brand-glyph lg">
                    {isHome() ? <IconHome size={20} /> : "d"}
                  </span>
                  <div class="empty-chat-sub">
                    {isHome() ? "Home · no project" : `/${props.ws}`}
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
        }
      >
        <div class="tp-stream draft-launching-stream">
          <div class={props.isZen ? "zen-inner-col" : "stream-inner-col"}>
            <div class="turn-block optimistic-turn">
              <UserMessageBubble
                text={props.draft.submittedPrompt || props.draft.prompt}
                attachments={tagsToParsedAttachments(props.draft.submittedTags || props.draft.tags)}
                onOpenImage={(src, alt) => app.setLightboxImage({ url: src, name: alt || "image" })}
              />
              <div class="optimistic-think">
                <span class="wave-dots" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <span class="shimmer-text">Thinking…</span>
              </div>
            </div>
          </div>
        </div>
      </Show>

      <div class={props.isZen ? "zen-composer-wrap" : "strip-composer-wrap"}>
        <form
          class="tp-composer"
          onSubmit={(e) => {
            e.preventDefault();
            launch();
          }}
        >
          <MentionComposer
            dir={props.draft.cwd}
            dataAttr={props.rid}
            rows={2}
            disabled={props.draft.launching}
            placeholder={
              props.draft.sideOf
                ? "Ask a side question… / for commands & skills, @ for files"
                : "Ask anything… / for commands & skills, @ for files"
            }
            value={props.draft.prompt}
            tags={props.draft.tags}
            attachPulse={app.draftAttachPulse()[props.rid] ?? 0}
            voiceInterim={app.draftVoiceInterim()[props.rid] ?? ""}
            onPreviewImage={(url, name) => app.setLightboxImage({ url, name })}
            onOpenFileRef={(path, line) => app.spawnFilesColumn(props.ws, rawDir() || ".", path, line)}
            onValueChange={(val) => updateDraft((prev) => ({ ...prev, prompt: val }))}
            onTagsChange={(nextTags) => updateDraft((prev) => ({ ...prev, tags: nextTags }))}
            onBuiltinCommand={(cmd, arg) =>
              app.executeSlashCommand(cmd, arg, props.draft.sideOf?.parentRunId, props.ws)
            }
            onSubmit={launch}
          />
          <div class="tp-composer-foot">
            <ModelPicker
              providers={app.pickerProviders()}
              provider={props.draft.provider}
              model={props.draft.model}
              onChange={(prov, mod) => {
                app.rememberWsModelPref(props.ws, { provider: prov, model: mod });
                updateDraft((prev) => ({ ...prev, provider: prov, model: mod }));
              }}
            />

            <ModePicker
              workflow={props.draft.workflow}
              workflows={app.validWorkflows()}
              onChange={(wf) => updateDraft((prev) => ({ ...prev, workflow: wf }))}
            />

            <EffortModePicker
              mode={props.draft.mode}
              effort={props.draft.effort}
              onChange={(m, ef) => {
                app.rememberWsModelPref(props.ws, { mode: m, effort: ef });
                updateDraft((prev) => ({ ...prev, mode: m, effort: ef }));
              }}
            />

            <Show when={!isHome()}>
              <button
                type="button"
                class={`composer-pill quiet mono ${props.draft.useWorktree ? "tinted" : ""}`}
                title="Isolate this thread in its own Git/jj worktree (remembered per workspace · Alt+Shift+W)"
                onClick={() => {
                  const nextWt = !props.draft.useWorktree;
                  if (!props.draft.sideOf) {
                    app.rememberWsModelPref(props.ws, { defaultWorktree: nextWt });
                  }
                  updateDraft((prev) => ({ ...prev, useWorktree: nextWt }));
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
              onClick={() =>
                app.setDraftAttachPulse((prev) => ({
                  ...prev,
                  [props.rid]: (prev[props.rid] ?? 0) + 1,
                }))
              }
            >
              <IconPaperclip size={12} />
            </button>
            <VoiceInputButton
              soundEnabled={app.soundEnabled()}
              activeShortcut={props.isFocusedPane && !app.overviewMode()}
              shortcutChord={app.keybinds().toggleVoice}
              onTranscript={(txt) =>
                updateDraft((prev) => ({
                  ...prev,
                  prompt: prev.prompt.trim() ? `${prev.prompt.trim()} ${txt}` : txt,
                }))
              }
              onStatusChange={(st) =>
                app.setDraftVoiceInterim((prev) => ({ ...prev, [props.rid]: st.interim }))
              }
              onError={(msg) => app.showToast(msg)}
            />

            <Show
              when={editingCwd()}
              fallback={
                <button
                  type="button"
                  class="composer-pill quiet mono"
                  title={`Working directory: ${props.draft.cwd} (click to change)`}
                  onClick={() => app.setEditingCwdDraft(props.rid)}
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
                onBlur={() => app.setEditingCwdDraft("")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "Escape") {
                    e.preventDefault();
                    app.setEditingCwdDraft("");
                  }
                }}
                onInput={(e) => {
                  const val = e.currentTarget.value;
                  updateDraft((prev) => ({ ...prev, cwd: val }));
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
