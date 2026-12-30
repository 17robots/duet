import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { useAppContext } from "./AppContext";
import { buildDefaultDuetDcf } from "./day1Presets";
import { workspaceAccentIndex } from "./homeKanban";
import {
  IconBranch,
  IconCheck,
  IconChevronDown,
  IconFileCode,
  IconFolder,
  IconHome,
  IconPaperclip,
  IconPlus,
  IconRefresh,
  IconSliders,
  ProviderIcon,
} from "./icons";
import { formatChord } from "./keybinds";
import { MentionComposer, tagsToParsedAttachments } from "./MentionMenu";
import { EffortModePicker, ModePicker, ModelPicker } from "./ModelPicker";
import {
  normalizeInterfaceMode,
  shouldShowDraftRaceControls,
  shouldShowDraftWorktreeControls,
} from "./progressiveDisclosure";
import { type DraftState, HOME_WS } from "./stripState";
import type { ColumnWidthPreset, ProjectContextResponse, RepoDuetConfig } from "./types";
import { UserMessageBubble } from "./UserMessageBubble";
import { VoiceInputButton } from "./VoiceInput";

const draftProjCtxCache = new Map<string, Promise<ProjectContextResponse | null>>();
const draftRepoCfgCache = new Map<string, Promise<RepoDuetConfig | null>>();

function getCachedDraftProjectContext(dir: string): Promise<ProjectContextResponse | null> {
  const key = (dir || "").trim();
  if (!key) return Promise.resolve(null);
  let p = draftProjCtxCache.get(key);
  if (!p) {
    p = api.projectsContext(key).catch(() => null);
    draftProjCtxCache.set(key, p);
  }
  return p;
}

function getCachedDraftRepoConfig(dir: string, force = false): Promise<RepoDuetConfig | null> {
  const key = (dir || "").trim();
  if (!key) return Promise.resolve(null);
  if (force) draftRepoCfgCache.delete(key);
  let p = draftRepoCfgCache.get(key);
  if (!p) {
    p = api.projectConfig(key).catch(() => null);
    draftRepoCfgCache.set(key, p);
  }
  return p;
}

export { buildDefaultDuetDcf };

export interface DraftPaneProps {
  draft: DraftState;
  rid: string;
  colId: string;
  colWidth: ColumnWidthPreset;
  ws: string;
  isFocusedPane: boolean;
  isZen: boolean;
  isBoardPeek?: boolean;
  onLaunchDraft?: () => void;
  onRetargetDraft?: (targetWs: string, targetDir?: string) => void;
  onQueueAndClose?: () => void;
  onDiscardDraft?: () => void;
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
  const hasCustomCwd = () => {
    const cur = (props.draft.cwd || "").trim();
    const wsDir = (app.workspaceDirOf(props.ws) || "").trim();
    return Boolean(cur && cur !== "." && cur !== wsDir);
  };
  const [wsPickerOpen, setWsPickerOpen] = createSignal(false);
  const [wsPickerQuery, setWsPickerQuery] = createSignal("");
  const [wsPickerIdx, setWsPickerIdx] = createSignal(0);
  const [projCtx, setProjCtx] = createSignal<ProjectContextResponse | null>(null);
  const [repoCfg, setRepoCfg] = createSignal<RepoDuetConfig | null>(null);
  const [verifyEditorOpen, setVerifyEditorOpen] = createSignal(false);
  const [creatingDcf, setCreatingDcf] = createSignal(false);
  const [showMoreModes, setShowMoreModes] = createSignal(false);
  let submitComposer: (() => void) | null = null;
  const interfaceMode = () => normalizeInterfaceMode(app.appearance().interfaceMode);
  const showRaceControls = () =>
    shouldShowDraftRaceControls({
      mode: interfaceMode(),
      compareModeActive: Boolean(props.draft.compareMode),
      canCompare: app.comparePresets().length >= 2,
      isSideChat: Boolean(props.draft.sideOf),
      expanded: showMoreModes(),
    });
  const showWorktreeControls = () =>
    shouldShowDraftWorktreeControls({
      mode: interfaceMode(),
      worktreeActive: Boolean(props.draft.useWorktree),
      isHome: isHome(),
      expanded: showMoreModes(),
    });
  const hasHiddenDraftModes = () =>
    interfaceMode() === "focused" &&
    !showMoreModes() &&
    ((!props.draft.sideOf && app.comparePresets().length >= 2 && !props.draft.compareMode) ||
      (!isHome() && !props.draft.useWorktree));
  let articleRef: HTMLElement | undefined;
  let wsPickerRef: HTMLDivElement | undefined;
  let wsSearchInputRef: HTMLInputElement | undefined;

  const activeContextDir = createMemo(() => {
    if (isHome()) return "";
    const d = rawDir();
    return d && d !== "." ? d : "";
  });

  createEffect(
    () => activeContextDir(),
    (dir) => {
      if (!dir) {
        setProjCtx(null);
        setRepoCfg(null);
        setVerifyEditorOpen(false);
        return;
      }
      let cancelled = false;
      void getCachedDraftProjectContext(dir).then((ctx) => {
        if (!cancelled) setProjCtx(ctx);
      });
      void getCachedDraftRepoConfig(dir).then((cfg) => {
        if (!cancelled) setRepoCfg(cfg);
      });
      return () => {
        cancelled = true;
      };
    },
  );

  const detectedVerifyCmd = createMemo(
    () => (repoCfg()?.verify_cmd || projCtx()?.verify_cmd || "").trim(),
  );
  const effectiveVerifyCmd = createMemo(
    () => (props.draft.verifyLoopCmd ?? "").trim() || detectedVerifyCmd(),
  );
  const effectiveVerifyLabel = createMemo(() => {
    const custom = (props.draft.verifyLoopCmd ?? "").trim();
    if (custom) return custom.length > 26 ? `${custom.slice(0, 24)}…` : custom;
    if (repoCfg()?.verify_cmd) {
      const vc = repoCfg()!.verify_cmd.trim();
      return vc.length > 26 ? `${vc.slice(0, 24)}…` : vc;
    }
    return projCtx()?.verify_label || projCtx()?.verify_cmd || "";
  });
  const verifyLoopArmed = () => (props.draft.verifyLoopMax ?? 0) > 0;

  const handleToggleVerifyLoop = () => {
    const detected = effectiveVerifyCmd();
    if (verifyLoopArmed()) {
      setVerifyEditorOpen((v) => !v);
    } else {
      updateDraft((prev) => ({
        ...prev,
        verifyLoopMax: 3,
        verifyLoopCmd: (prev.verifyLoopCmd ?? "").trim() || detected,
      }));
      setVerifyEditorOpen(true);
    }
  };

  const handleCreateDuetDcf = async () => {
    const dir = activeContextDir();
    if (!dir || creatingDcf()) return;
    setCreatingDcf(true);
    try {
      const content = buildDefaultDuetDcf(
        props.draft.provider || app.defaultProvider(),
        effectiveVerifyCmd(),
      );
      const res = await api.filesWrite(dir, ".duet.dcf", content);
      if (res.ok === false) {
        app.showToast(res.error || "Could not create .duet.dcf");
        return;
      }
      const fresh = await getCachedDraftRepoConfig(dir, true);
      setRepoCfg(fresh);
      app.showToast("Created .duet.dcf");
      app.spawnFilesColumn(props.ws, dir, ".duet.dcf");
    } catch (err) {
      app.showToast(err instanceof Error ? err.message : "Could not create .duet.dcf");
    } finally {
      setCreatingDcf(false);
    }
  };

  const isBoardNewDraft = () => Boolean(props.isBoardPeek && !props.draft.sideOf);
  const workspaceOptions = createMemo(() => {
    const set = new Set<string>([HOME_WS, ...app.workspaces()]);
    if (props.ws) set.add(props.ws);
    return Array.from(set);
  });
  const filteredWorkspaces = createMemo(() => {
    const q = wsPickerQuery().trim().toLowerCase();
    const list = workspaceOptions();
    if (!q) return list;
    return list.filter((w) => {
      const label = w === HOME_WS ? "home" : w.toLowerCase();
      const dir = (app.workspaceDirOf(w) || "").toLowerCase();
      return label.includes(q) || dir.includes(q);
    });
  });

  const focusDraftComposer = () => {
    requestAnimationFrame(() => {
      const ta = articleRef?.querySelector(
        `textarea[data-draft-input="${CSS.escape(props.rid)}"]`,
      ) as HTMLTextAreaElement | null;
      if (ta && ta.isConnected && !ta.disabled) {
        ta.focus({ preventScroll: true });
      }
    });
  };

  const selectWorkspace = (targetWs: string, targetDir?: string) => {
    setWsPickerOpen(false);
    setWsPickerQuery("");
    setWsPickerIdx(0);
    if (targetWs !== props.ws || (targetDir && targetDir.trim() && targetDir.trim() !== (props.draft.cwd || "").trim())) {
      if (props.onRetargetDraft) {
        props.onRetargetDraft(targetWs, targetDir);
      } else {
        app.retargetDraftWorkspace(props.rid, props.colId, props.ws, targetWs, targetDir);
      }
    }
    focusDraftComposer();
  };

  const openAddWorkspaceForDraft = () => {
    const initialQuery = wsPickerQuery().trim();
    setWsPickerOpen(false);
    setWsPickerQuery("");
    setWsPickerIdx(0);
    app.openProjectCreator("open", {
      initialQuery: initialQuery || undefined,
      onSelectWorkspace: (targetWs, targetDir) => {
        selectWorkspace(targetWs, targetDir);
      },
    });
  };

  createEffect(
    () => wsPickerOpen(),
    (isOpen) => {
      if (!isOpen) return;
      setWsPickerQuery("");
      setWsPickerIdx(0);
      if (workspaceOptions().length > 6) {
        requestAnimationFrame(() => wsSearchInputRef?.focus({ preventScroll: true }));
      }
      const onDocClick = (e: MouseEvent) => {
        if (wsPickerRef && !wsPickerRef.contains(e.target as Node)) {
          setWsPickerOpen(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setWsPickerOpen(false);
          focusDraftComposer();
        }
      };
      window.addEventListener("mousedown", onDocClick);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("mousedown", onDocClick);
        window.removeEventListener("keydown", onKey, true);
      };
    },
  );

  const updateDraft = (updater: (prev: DraftState) => DraftState) =>
    app.setDrafts((p) => (p[props.rid] ? { ...p, [props.rid]: updater(p[props.rid]) } : p));
  const launch = () => {
    if (props.onLaunchDraft) {
      props.onLaunchDraft();
    } else {
      void app.launchDraftInPlace(props.colId, props.rid, props.ws);
    }
  };

  const toggleRaceMode = () => {
    const presets = app.comparePresets();
    updateDraft((prev) => {
      const next = !prev.compareMode;
      let keys = prev.compareKeys ?? [];
      if (next && keys.length < 2) {
        const seenProv = new Set<string>();
        const picked: string[] = [];
        for (const p of presets) {
          if (!seenProv.has(p.provider)) {
            seenProv.add(p.provider);
            picked.push(p.key);
          }
          if (picked.length === 2) break;
        }
        if (picked.length < 2) {
          for (const p of presets) {
            if (!picked.includes(p.key)) picked.push(p.key);
            if (picked.length === 2) break;
          }
        }
        keys = picked;
      }
      return {
        ...prev,
        compareMode: next,
        compareKeys: keys,
        useWorktree: next && !isHome() ? true : prev.useWorktree,
        raceAutoVerify: prev.raceAutoVerify ?? true,
      };
    });
  };

  const toggleContender = (key: string) => {
    updateDraft((prev) => {
      const cur = prev.compareKeys ?? [];
      const nextKeys = cur.includes(key)
        ? cur.filter((k) => k !== key)
        : cur.length >= 3
          ? [...cur.slice(1), key]
          : [...cur, key];
      return { ...prev, compareKeys: nextKeys };
    });
  };

  return (
    <article
      ref={articleRef}
      class={`thread-pane draft-pane ${props.draft.sideOf ? "side-pane" : ""} ${props.isFocusedPane ? "focused" : ""} ${props.isZen ? "zen-pane" : ""}`}
    >
      <header class={`tp-header ${projMenuOpen() ? "has-menu" : ""}`}>
        <div class="tp-header-left">
          <Show when={!props.isZen && !props.isBoardPeek}>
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
          <Show when={(!props.isBoardPeek && isHome()) || projMenuOpen() || hasCustomCwd()}>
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
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      app.setDraftProjMenuId(null);
                      app.setEditingCwdDraft(props.rid);
                    }}
                  >
                    <span class="menu-glyph">⌘</span>
                    <span class="menu-row-label">Change folder…</span>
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
                          if (props.onRetargetDraft) {
                            props.onRetargetDraft(targetWs());
                          } else {
                            app.retargetDraftWorkspace(props.rid, props.colId, props.ws, targetWs());
                          }
                        }}
                        onContextMenu={(e) => {
                          app.setDraftProjMenuId(null);
                          app.openWorkspaceContextMenu(e, targetWs());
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
                <div class="menu-divider" />
                <button
                  type="button"
                  class="menu-row kb-draft-ws-add-row"
                  onClick={() => {
                    app.setDraftProjMenuId(null);
                    openAddWorkspaceForDraft();
                  }}
                >
                  <IconPlus size={12} />
                  <span class="menu-row-label">Add workspace…</span>
                </button>
                <button
                  type="button"
                  class="menu-row"
                  onClick={() => {
                    app.setDraftProjMenuId(null);
                    app.openWorkspaceSettings(isHome() ? "" : props.ws);
                  }}
                >
                  <IconSliders size={12} />
                  <span class="menu-row-label">Manage workspaces…</span>
                </button>
              </div>
            </Show>
          </div>
          </Show>
          <Show when={props.draft.workflow !== "quick"}>
            <span class="tp-tag">{props.draft.workflow}</span>
          </Show>
        </div>
        <div class="tp-actions">
          <Show when={showRaceControls()}>
            <button
              type="button"
              class={`icon-btn ${props.draft.compareMode ? "active" : "tp-hover-only"}`}
              title="Race 2–3 models side-by-side (Alt+X)"
              onClick={() => toggleRaceMode()}
            >
              Race
            </button>
          </Show>
          <Show when={!props.isZen && !props.isBoardPeek}>
            <button
              type="button"
              class="icon-btn tp-hover-only"
              title={`Minimize column (${formatChord(app.keybinds().toggleCollapse)})`}
              onClick={() => app.toggleCollapseColumn(props.colId, props.ws)}
            >
              —
            </button>
          </Show>
          <Show when={!props.isBoardPeek}>
            <button
              type="button"
              class={`icon-btn tp-hover-only ${props.isZen ? "active" : ""}`}
              title="Toggle focus mode (Alt+F)"
              onClick={() => app.setZenFocusMode((v) => !v)}
            >
              {props.isZen ? "⤡" : "⤢"}
            </button>
          </Show>
          <Show when={!props.isZen && !props.isBoardPeek}>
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
          <Show when={props.isBoardPeek && props.onDiscardDraft}>
            <button
              type="button"
              class="icon-btn"
              title="Discard queued draft"
              onClick={() => props.onDiscardDraft?.()}
            >
              Discard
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
                <Show
                  when={isBoardNewDraft()}
                  fallback={
                    <div class="empty-chat-mark">
                      <span class="brand-glyph lg">
                        {isHome() ? <IconHome size={20} /> : "d"}
                      </span>
                      <div class="empty-chat-sub">
                        {isHome() ? "Home · no project" : `/${props.ws}`}
                      </div>
                      <div class="draft-mode-guide" role="group" aria-label="Thread launch mode">
                        <button
                          type="button"
                          class={`draft-mode-pill ${!props.draft.compareMode && (props.draft.mode || "default") !== "conductor" ? "active" : ""}`}
                          onClick={() =>
                            updateDraft((prev) => ({
                              ...prev,
                              compareMode: false,
                              mode: prev.mode === "conductor" ? "default" : prev.mode || "default",
                            }))
                          }
                        >
                          <strong>Quick</strong>
                          <span>Direct single-agent chat</span>
                        </button>
                        <button
                          type="button"
                          class={`draft-mode-pill ${!props.draft.compareMode && props.draft.mode === "conductor" ? "active" : ""}`}
                          onClick={() =>
                            updateDraft((prev) => ({
                              ...prev,
                              compareMode: false,
                              mode: prev.mode === "conductor" ? "default" : "conductor",
                            }))
                          }
                        >
                          <strong>Conductor</strong>
                          <span>Delegates parallel workers</span>
                        </button>
                        <Show when={showRaceControls()}>
                          <button
                            type="button"
                            class={`draft-mode-pill ${props.draft.compareMode ? "active" : ""}`}
                            onClick={() => toggleRaceMode()}
                          >
                            <strong>Race</strong>
                            <span>Compare multiple models</span>
                          </button>
                        </Show>
                        <Show when={showWorktreeControls()}>
                          <button
                            type="button"
                            class={`draft-mode-pill ${props.draft.useWorktree ? "active" : ""}`}
                            onClick={() => {
                              const nextWt = !props.draft.useWorktree;
                              app.rememberWsModelPref(props.ws, { defaultWorktree: nextWt });
                              updateDraft((prev) => ({ ...prev, useWorktree: nextWt }));
                            }}
                          >
                            <strong>Worktree</strong>
                            <span>Isolated git branch</span>
                          </button>
                        </Show>
                        <Show when={hasHiddenDraftModes()}>
                          <button
                            type="button"
                            class="draft-mode-pill subtle"
                            title="Reveal Race Arena & Git Worktree options (or switch to Full Mode in Settings)"
                            onClick={() => setShowMoreModes(true)}
                          >
                            <strong>More…</strong>
                            <span>Race &amp; worktree</span>
                          </button>
                        </Show>
                      </div>
                    </div>
                  }
                >
                  <div class="kb-draft-ws-stage">
                    <div class="empty-chat-mark">
                      <span class="brand-glyph lg">
                        {isHome() ? <IconHome size={20} /> : "d"}
                      </span>
                      <div class="empty-chat-sub">
                        {isHome()
                          ? "Home · no project"
                          : rawDir() && rawDir() !== "."
                            ? `/${props.ws} · ${rawDir()}`
                            : `/${props.ws}`}
                      </div>
                    </div>
                    <div class="kb-draft-ws-picker" role="group" aria-label="Choose workspace">
                      <div class="kb-draft-ws-picker-label">Workspace</div>
                      <div class="kb-draft-ws-chips">
                        <For each={workspaceOptions()} keyed={(w) => w}>
                          {(w) => {
                            const isSel = () => w() === props.ws;
                            const wsDir = () => app.workspaceDirOf(w());
                            return (
                              <button
                                type="button"
                                class={`kb-draft-ws-chip ${isSel() ? "active" : ""}`}
                                aria-pressed={isSel() ? "true" : "false"}
                                title={
                                  w() === HOME_WS
                                    ? "Home · no project folder (right-click for options)"
                                    : `${wsDir() || `/${w()}`} · right-click to rename, configure, or remove`
                                }
                                onClick={() => selectWorkspace(w())}
                                onContextMenu={(e) => app.openWorkspaceContextMenu(e, w())}
                              >
                                <span
                                  class={`kb-ws-dot ws-accent-${workspaceAccentIndex(w())}`}
                                />
                                <span>{w() === HOME_WS ? "Home" : `/${w()}`}</span>
                                <Show when={isSel()}>
                                  <IconCheck size={11} />
                                </Show>
                              </button>
                            );
                          }}
                        </For>
                        <button
                          type="button"
                          class="kb-draft-ws-chip kb-draft-ws-add"
                          title="Open an existing folder, create a new project, or clone a Git repo"
                          onClick={() => openAddWorkspaceForDraft()}
                        >
                          <IconPlus size={11} />
                          <span>Add workspace</span>
                        </button>
                        <button
                          type="button"
                          class="kb-draft-ws-chip kb-draft-ws-manage"
                          title="Rename, configure, reorder, or remove workspaces"
                          onClick={() => app.openWorkspaceSettings(isHome() ? "" : props.ws)}
                        >
                          <span>Manage</span>
                        </button>
                      </div>
                    </div>
                    <div class="kb-draft-hint">
                      Type a prompt to <strong>Send now</strong>, or press <kbd>Esc</kbd> to save it in <strong>Queued</strong> for later.
                    </div>
                  </div>
                </Show>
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
                onOpenThread={(runId) => app.focusRunById(runId)}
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
        <Show
          when={
            !props.draft.launching &&
            !props.draft.sideOf &&
            activeContextDir() &&
            (projCtx() || repoCfg())
          }
        >
          <div
            class="draft-active-context"
            aria-label="Active project context"
            style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin:0 0 6px;padding:0 2px;"
          >
            <For each={projCtx()?.rules_files ?? []}>
              {(fileName) => (
                <button
                  type="button"
                  class="composer-pill quiet"
                  style="font-size:11px;padding:2px 8px;height:22px;"
                  title={`Auto-loaded project instructions (${fileName}) — click to open`}
                  onClick={() => app.spawnFilesColumn(props.ws, activeContextDir(), fileName)}
                >
                  <IconFileCode size={11} />
                  <span>{fileName}</span>
                </button>
              )}
            </For>

            <Show when={effectiveVerifyCmd() || verifyLoopArmed()}>
              <button
                type="button"
                class={`composer-pill ${verifyLoopArmed() ? "tinted" : "quiet"}`}
                style="font-size:11px;padding:2px 8px;height:22px;"
                title={
                  verifyLoopArmed()
                    ? `Loop until green armed (${props.draft.verifyLoopMax}× · ${effectiveVerifyCmd() || "auto"}) — click to edit or disarm`
                    : `Detected verify command: ${effectiveVerifyCmd()} — click to arm Loop until green`
                }
                onClick={() => handleToggleVerifyLoop()}
              >
                <Show when={verifyLoopArmed()} fallback={<IconCheck size={11} />}>
                  <IconRefresh size={11} />
                </Show>
                <span>
                  {verifyLoopArmed()
                    ? `Loop ${props.draft.verifyLoopMax}× · ${effectiveVerifyLabel() || "verify"}`
                    : effectiveVerifyLabel() || "verify"}
                </span>
              </button>
            </Show>

            <Show
              when={repoCfg()?.found}
              fallback={
                <button
                  type="button"
                  class="composer-pill quiet"
                  style="font-size:11px;padding:2px 8px;height:22px;opacity:0.82;"
                  disabled={creatingDcf()}
                  title="Generate a project-local .duet.dcf with detected verify_cmd & preferred provider"
                  onClick={() => void handleCreateDuetDcf()}
                >
                  <IconPlus size={10} />
                  <span>{creatingDcf() ? "Creating…" : "Add .duet.dcf"}</span>
                </button>
              }
            >
              <button
                type="button"
                class="composer-pill quiet"
                style="font-size:11px;padding:2px 8px;height:22px;"
                title={`Active project config (${repoCfg()?.path || ".duet.dcf"}) — click to open`}
                onClick={() => {
                  const cfgPath = repoCfg()?.path || "";
                  const rel = cfgPath.endsWith(".duet/config.dcf") ? ".duet/config.dcf" : ".duet.dcf";
                  app.spawnFilesColumn(props.ws, activeContextDir(), rel);
                }}
              >
                <IconSliders size={10} />
                <span>.duet.dcf</span>
              </button>
            </Show>
          </div>

          <Show when={verifyEditorOpen()}>
            <div
              style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 6px;padding:6px 8px;border-radius:8px;border:1px solid var(--border);background:var(--surface-elevated);font-size:11.5px;"
            >
              <span style="color:var(--text-muted);font-weight:500;white-space:nowrap;">
                Loop until green:
              </span>
              <input
                type="text"
                class="ws-slim-input mono"
                style="flex:1;min-width:140px;height:24px;font-size:11px;padding:2px 7px;"
                placeholder="e.g. deck run check && deck run test"
                value={props.draft.verifyLoopCmd ?? detectedVerifyCmd()}
                onInput={(e) => {
                  const val = e.currentTarget.value;
                  updateDraft((prev) => ({
                    ...prev,
                    verifyLoopCmd: val,
                    verifyLoopMax: prev.verifyLoopMax && prev.verifyLoopMax > 0 ? prev.verifyLoopMax : 3,
                  }));
                }}
              />
              <select
                class="settings-select slim"
                style="height:24px;font-size:11px;padding:0 6px;"
                title="Max auto-fix rounds"
                value={String(props.draft.verifyLoopMax ?? 3)}
                onChange={(e) => {
                  const n = Number(e.currentTarget.value) || 0;
                  updateDraft((prev) => ({ ...prev, verifyLoopMax: n }));
                }}
              >
                <option value="1">1×</option>
                <option value="2">2×</option>
                <option value="3">3×</option>
                <option value="5">5×</option>
              </select>
              <button
                type="button"
                class="mini-btn"
                style="height:24px;font-size:10.5px;padding:0 7px;"
                onClick={() => {
                  updateDraft((prev) => ({ ...prev, verifyLoopMax: 0 }));
                  setVerifyEditorOpen(false);
                }}
              >
                Disarm
              </button>
              <button
                type="button"
                class="primary-btn"
                style="height:24px;font-size:10.5px;padding:0 8px;"
                onClick={() => setVerifyEditorOpen(false)}
              >
                Done
              </button>
            </div>
          </Show>
        </Show>

        <Show when={props.draft.compareMode && !props.draft.sideOf}>
          <div class="ql-compare-bar" style="margin:0 0 6px;border-radius:10px;border:1px solid var(--border);">
            <div class="ql-compare-top">
              <span class="ql-compare-label">
                Race Arena ({(props.draft.compareKeys ?? []).length}/3)
              </span>
              <div class="ql-race-opts">
                <button
                  type="button"
                  class={`ql-race-opt ${props.draft.raceAutoVerify !== false ? "active" : ""}`}
                  title="Auto-run project verification after each contender finishes"
                  onClick={() =>
                    updateDraft((prev) => ({
                      ...prev,
                      raceAutoVerify: prev.raceAutoVerify === false,
                    }))
                  }
                >
                  Auto-verify
                </button>
              </div>
            </div>
            <div class="ql-compare-grid">
              <For each={app.comparePresets()} keyed={(p) => p.key}>
                {(preset) => {
                  const checked = () => (props.draft.compareKeys ?? []).includes(preset().key);
                  return (
                    <button
                      type="button"
                      class={`ql-compare-chip ${checked() ? "active" : ""}`}
                      onClick={() => toggleContender(preset().key)}
                    >
                      <ProviderIcon kind={preset().kind} size={12} />
                      <span>{preset().label}</span>
                    </button>
                  );
                }}
              </For>
            </div>
          </div>
        </Show>
        <form
          class="tp-composer"
          onSubmit={(e) => {
            e.preventDefault();
            if (submitComposer) submitComposer();
            else launch();
          }}
        >
          <MentionComposer
            dir={props.draft.cwd}
            dataAttr={props.rid}
            rows={2}
            sendShortcut={app.appearance().sendShortcut || "enter"}
            disabled={props.draft.launching}
            threads={app.mentionThreads()}
            placeholder={
              props.draft.sideOf
                ? "Ask a side question…"
                : "Ask anything…"
            }
            value={props.draft.prompt}
            tags={props.draft.tags}
            attachPulse={app.draftAttachPulse()[props.rid] ?? 0}
            voiceInterim={app.draftVoiceInterim()[props.rid] ?? ""}
            onPreviewImage={(url, name) => app.setLightboxImage({ url, name })}
            onOpenFileRef={(path, line) => app.spawnFilesColumn(props.ws, rawDir() || ".", path, line)}
            onOpenThreadRef={(runId) => app.focusRunById(runId)}
            onValueChange={(val) => updateDraft((prev) => ({ ...prev, prompt: val }))}
            onTagsChange={(nextTags) => updateDraft((prev) => ({ ...prev, tags: nextTags }))}
            onBuiltinCommand={(cmd, arg) =>
              app.executeSlashCommand(cmd, arg, props.draft.sideOf?.parentRunId, props.ws)
            }
            onSubmit={launch}
            submitRef={(fn) => {
              submitComposer = fn;
            }}
          />
          <div class="tp-composer-foot">
            <Show when={isBoardNewDraft()}>
              <div ref={wsPickerRef} class="mp-anchor">
                <button
                  type="button"
                  class={`composer-pill quiet kb-draft-ws-btn ${wsPickerOpen() ? "open" : ""} ${!isHome() ? "tinted" : ""}`}
                  title={
                    isHome()
                      ? "Workspace: Home · click to choose workspace"
                      : `Workspace: /${props.ws} · click to change`
                  }
                  aria-haspopup="listbox"
                  aria-expanded={wsPickerOpen() ? "true" : "false"}
                  onClick={() => setWsPickerOpen((v) => !v)}
                >
                  <span class={`kb-ws-dot ws-accent-${workspaceAccentIndex(props.ws)}`} />
                  <span>{isHome() ? "Home" : `/${props.ws}`}</span>
                  <IconChevronDown size={11} class="pill-caret" />
                </button>

                <Show when={wsPickerOpen()}>
                  <div class="glass-menu mp-popover narrow kb-draft-ws-popover" role="listbox">
                    <div class="menu-section-label">Send to Workspace</div>
                    <Show when={workspaceOptions().length > 6}>
                      <div class="kb-draft-ws-search-wrap">
                        <input
                          ref={wsSearchInputRef}
                          type="text"
                          class="kb-draft-ws-search"
                          placeholder="Filter workspaces…"
                          value={wsPickerQuery()}
                          onInput={(e) => {
                            setWsPickerQuery(e.currentTarget.value);
                            setWsPickerIdx(0);
                          }}
                          onKeyDown={(e) => {
                            const list = filteredWorkspaces();
                            if (e.key === "ArrowDown" && list.length > 0) {
                              e.preventDefault();
                              setWsPickerIdx((i) => (i + 1) % list.length);
                            } else if (e.key === "ArrowUp" && list.length > 0) {
                              e.preventDefault();
                              setWsPickerIdx((i) => (i - 1 + list.length) % list.length);
                            } else if (e.key === "Enter" && list.length > 0) {
                              e.preventDefault();
                              const pick = list[Math.min(wsPickerIdx(), list.length - 1)];
                              if (pick) selectWorkspace(pick);
                            }
                          }}
                        />
                      </div>
                    </Show>
                    <div class="menu-list kb-draft-ws-menu-list">
                      <For
                        each={filteredWorkspaces()}
                        keyed={(w) => w}
                        fallback={<div class="kb-draft-ws-empty">No matching workspaces</div>}
                      >
                        {(w, idx) => {
                          const isSel = () => w() === props.ws;
                          const isHi = () =>
                            workspaceOptions().length > 6 && idx() === wsPickerIdx();
                          const canManageRow = () => w() !== HOME_WS;
                          return (
                            <div
                              class={`kb-draft-ws-row ${isSel() ? "active" : ""} ${isHi() ? "kb-ws-hi" : ""}`}
                              onContextMenu={(e) => {
                                setWsPickerOpen(false);
                                app.openWorkspaceContextMenu(e, w());
                              }}
                            >
                              <button
                                type="button"
                                role="option"
                                aria-selected={isSel() ? "true" : "false"}
                                class={`menu-row kb-draft-ws-row-main ${isSel() ? "active" : ""} ${isHi() ? "kb-ws-hi" : ""}`}
                                title={
                                  w() === HOME_WS
                                    ? "Home"
                                    : `${app.workspaceDirOf(w()) || `/${w()}`} · right-click for actions`
                                }
                                onClick={() => selectWorkspace(w())}
                              >
                                <span
                                  class={`kb-ws-dot ws-accent-${workspaceAccentIndex(w())}`}
                                />
                                <span class="menu-row-label">
                                  {w() === HOME_WS ? "Home" : `/${w()}`}
                                </span>
                                <span class="spacer" />
                                <Show when={isSel()}>
                                  <span class="menu-check-slot">
                                    <IconCheck size={12} />
                                  </span>
                                </Show>
                              </button>
                              <Show when={canManageRow()}>
                                <button
                                  type="button"
                                  class="kb-draft-ws-row-more"
                                  title={`Actions for /${w()} (rename, settings, remove)`}
                                  aria-label={`Workspace actions for /${w()}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setWsPickerOpen(false);
                                    app.openWorkspaceContextMenu(e, w());
                                  }}
                                >
                                  ⋯
                                </button>
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                    <div class="menu-divider" />
                    <button
                      type="button"
                      class="menu-row kb-draft-ws-add-row"
                      onClick={() => openAddWorkspaceForDraft()}
                    >
                      <IconPlus size={12} />
                      <span class="menu-row-label">Add workspace…</span>
                    </button>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setWsPickerOpen(false);
                        app.openWorkspaceSettings(isHome() ? "" : props.ws);
                      }}
                    >
                      <IconSliders size={12} />
                      <span class="menu-row-label">Manage workspaces…</span>
                    </button>
                    <Show when={!isHome()}>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setWsPickerOpen(false);
                          app.setEditingCwdDraft(props.rid);
                        }}
                      >
                        <span class="menu-glyph">⌘</span>
                        <span class="menu-row-label">Change folder…</span>
                      </button>
                    </Show>
                  </div>
                </Show>
              </div>
            </Show>

            <Show when={!props.draft.compareMode}>
              <ModelPicker
                providers={app.pickerProviders()}
                provider={props.draft.provider}
                model={props.draft.model}
                onChange={(prov, mod) => {
                  app.rememberWsModelPref(props.ws, { provider: prov, model: mod });
                  updateDraft((prev) => ({ ...prev, provider: prov, model: mod }));
                }}
              />
            </Show>

            <EffortModePicker
              mode={props.draft.mode}
              effort={props.draft.effort}
              onChange={(m, ef) => {
                app.rememberWsModelPref(props.ws, { mode: m, effort: ef });
                updateDraft((prev) => ({ ...prev, mode: m, effort: ef }));
              }}
            />

            <Show when={props.draft.workflow !== "quick"}>
              <ModePicker
                workflow={props.draft.workflow}
                workflows={app.validWorkflows()}
                onChange={(wf) => updateDraft((prev) => ({ ...prev, workflow: wf }))}
              />
            </Show>

            <Show when={showWorktreeControls()}>
              <button
                type="button"
                class={`composer-pill quiet ${props.draft.useWorktree ? "tinted" : ""}`}
                title={
                  props.draft.useWorktree
                    ? "Isolated Git/jj worktree enabled (click to disable)"
                    : "Isolate in a new Git/jj worktree (Alt+Shift+W)"
                }
                aria-label="Toggle isolated worktree"
                onClick={() => {
                  const nextWt = !props.draft.useWorktree;
                  if (!props.draft.sideOf) {
                    app.rememberWsModelPref(props.ws, { defaultWorktree: nextWt });
                  }
                  updateDraft((prev) => ({ ...prev, useWorktree: nextWt }));
                }}
              >
                <IconBranch size={11} />
                <Show when={props.draft.useWorktree}>
                  <span>Worktree</span>
                </Show>
              </button>
            </Show>

            <Show when={editingCwd() || hasCustomCwd()}>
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
            </Show>

            <div class="spacer" />
            <button
              type="button"
              class="composer-pill quiet"
              title="Attach any file or image from disk (or drag & drop)"
              aria-label="Attach file or image"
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
            <Show when={props.isBoardPeek && props.onQueueAndClose}>
              <button
                type="button"
                class="composer-pill quiet kb-queue-save-btn"
                disabled={props.draft.launching}
                title="Save in Queued column without sending yet (Esc)"
                onClick={() => props.onQueueAndClose?.()}
              >
                Queue
              </button>
            </Show>
            <button
              type="submit"
              class="send-btn primary"
              disabled={
                props.draft.launching ||
                (!props.draft.prompt.trim() &&
                  props.draft.workflow === "quick" &&
                  props.draft.tags.length === 0) ||
                (Boolean(props.draft.compareMode) && (props.draft.compareKeys ?? []).length < 2)
              }
              title={
                app.appearance().sendShortcut === "mod-enter"
                  ? "Send (Ctrl/Cmd+Enter)"
                  : "Send (Enter)"
              }
            >
              {props.draft.launching
                ? "…"
                : props.draft.compareMode
                  ? `Race ${(props.draft.compareKeys ?? []).length} ↑`
                  : "↑"}
            </button>
          </div>
        </form>
      </div>
    </article>
  );
}
