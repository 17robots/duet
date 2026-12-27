import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { attachModalFocusTrap } from "./modalFocus";
import { IconDownload, IconFolder, IconPlus } from "./icons";
import type { DiscoveredProject } from "./types";

const PARENT_DIR_KEY = "duet.projectParentDir.v1";

export const PROJECT_ICON_PRESETS = ["", "🚀", "⚡", "🛠️", "📦", "🌐", "🤖", "🔬", "🎨", "📱", "🔒", "📊"] as const;
export const PROJECT_COLOR_PRESETS = ["", "#6366f1", "#7dd3fc", "#34d399", "#fbbf24", "#fb7185", "#c084fc", "#f97316", "#14b8a6"] as const;

function deriveSlugFromGitUrl(rawUrl: string): string {
  const clean = rawUrl.trim().replace(/\/+$/, "");
  if (!clean) return "";
  const last = clean.split(/[/:]/).filter(Boolean).pop() || "";
  return last.replace(/\.git$/i, "");
}

export interface ProjectCreatorModalProps {
  open: boolean;
  initialTab?: "open" | "create" | "clone";
  initialQuery?: string;
  selectMode?: boolean;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  onClose: () => void;
  onOpenProject: (name: string, dir: string) => void;
  onSwitchWorkspace: (ws: string) => void;
  onOpenImport?: () => void;
  onCreated?: (name: string, dir: string) => void;
}

function readSavedParentDir(): string {
  try {
    return localStorage.getItem(PARENT_DIR_KEY) || "";
  } catch {
    return "";
  }
}

export function ProjectCreatorModal(props: ProjectCreatorModalProps) {
  const [tab, setTab] = createSignal<"open" | "create" | "clone">("open");
  const [query, setQuery] = createSignal("");
  const [projects, setProjects] = createSignal<DiscoveredProject[]>([]);
  const [loading, setLoading] = createSignal(false);

  const [newName, setNewName] = createSignal("");
  const [parentDir, setParentDir] = createSignal(readSavedParentDir());
  const [vcs, setVcs] = createSignal<"none" | "git" | "jj">("git");
  const [creating, setCreating] = createSignal(false);
  const [errMsg, setErrMsg] = createSignal("");

  // Clone Git Repo state
  const [cloneUrl, setCloneUrl] = createSignal("");
  const [cloneDest, setCloneDest] = createSignal("");
  const [cloneWs, setCloneWs] = createSignal("");
  const [cloning, setCloning] = createSignal(false);
  const [cloneOutput, setCloneOutput] = createSignal("");

  // Optional Project Meta (Icon, Color, Worktree root)
  const [showMetaOpts, setShowMetaOpts] = createSignal(false);
  const [metaIcon, setMetaIcon] = createSignal("");
  const [metaColor, setMetaColor] = createSignal("");
  const [metaWorktreeRoot, setMetaWorktreeRoot] = createSignal("");

  let searchInputRef: HTMLInputElement | undefined;
  let dialogRef: HTMLDivElement | undefined;
  let nameInputRef: HTMLInputElement | undefined;
  let cloneUrlRef: HTMLInputElement | undefined;

  const existingByPath = createMemo(() => {
    const map = new Map<string, string>();
    for (const ws of props.workspaces) {
      const d = (props.workspaceDirs[ws] || "").replace(/\/+$/, "");
      if (d && d !== ".") map.set(d, ws);
    }
    return map;
  });

  const derivedCloneSlug = createMemo(() => deriveSlugFromGitUrl(cloneUrl()));

  const resolvedPreviewPath = createMemo(() => {
    const p = parentDir().trim().replace(/\/+$/, "");
    const n = newName().trim();
    if (!p) return n || "(default parent)";
    if (!n) return `${p}/…`;
    return `${p}/${n}`;
  });

  const resolvedClonePreviewPath = createMemo(() => {
    const customDest = cloneDest().trim().replace(/\/+$/, "");
    const slug = derivedCloneSlug();
    if (customDest) return customDest;
    const p = parentDir().trim().replace(/\/+$/, "") || "~/projects";
    return slug ? `${p}/${slug}` : `${p}/…`;
  });

  let discoverSeq = 0;
  const loadDiscover = async (q: string) => {
    const seq = ++discoverSeq;
    setLoading(true);
    try {
      const res = await api.projectsDiscover(q);
      if (seq !== discoverSeq) return;
      setProjects(res.projects ?? []);
      if (!parentDir().trim() && res.default_parent) {
        setParentDir(res.default_parent);
      }
    } catch {
      if (seq !== discoverSeq) return;
      setProjects([]);
    } finally {
      if (seq === discoverSeq) setLoading(false);
    }
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      const startTab = props.initialTab ?? "open";
      const seed = (props.initialQuery ?? "").trim();
      setErrMsg("");
      setQuery(seed);
      setNewName(seed && !seed.includes("/") && !seed.startsWith("~") ? seed : "");
      setCloneUrl("");
      setCloneDest("");
      setCloneWs("");
      setCloneOutput("");
      setShowMetaOpts(false);
      setMetaIcon("");
      setMetaColor("");
      setMetaWorktreeRoot("");
      setTab(startTab);
      if (startTab !== "open") {
        void loadDiscover("");
      }
      requestAnimationFrame(() => {
        if (startTab === "create") nameInputRef?.focus();
        else if (startTab === "clone") cloneUrlRef?.focus();
        else searchInputRef?.focus();
      });
      return attachModalFocusTrap(dialogRef, {
        initialFocus: () =>
          startTab === "create" ? nameInputRef : startTab === "clone" ? cloneUrlRef : searchInputRef,
      });
    },
  );

  let queryTimer: ReturnType<typeof setTimeout> | null = null;
  createEffect(
    () => ({ open: props.open, tab: tab(), q: query() }),
    ({ open, tab: curTab, q }) => {
      if (!open || curTab !== "open") return;
      if (queryTimer) clearTimeout(queryTimer);
      queryTimer = setTimeout(() => {
        queryTimer = null;
        void loadDiscover(q);
      }, 120);
      return () => {
        if (queryTimer) {
          clearTimeout(queryTimer);
          queryTimer = null;
        }
      };
    },
  );

  const persistOptionalProjectMeta = async (workspaceName: string) => {
    const ic = metaIcon().trim();
    const col = metaColor().trim();
    const wtRoot = metaWorktreeRoot().trim();
    if (!workspaceName || (!ic && !col && !wtRoot)) return;
    try {
      await api.projectMetaUpsert({
        workspace: workspaceName,
        icon: ic,
        color: col,
        worktree_root: wtRoot,
      });
    } catch {
      // Non-fatal: workspace creation already succeeded
    }
  };

  const openOrJumpProject = (proj: DiscoveredProject) => {
    const cleanPath = proj.path.replace(/\/+$/, "");
    const existingWs = existingByPath().get(cleanPath);
    if (existingWs) {
      props.onSwitchWorkspace(existingWs);
      props.onClose();
      return;
    }
    props.onOpenProject(proj.name, cleanPath);
    props.onClose();
  };

  const openTypedPath = () => {
    const raw = query().trim().replace(/\/+$/, "");
    if (!raw) return;
    const match = projects()[0];
    if (match && !raw.startsWith("/") && !raw.startsWith("~")) {
      openOrJumpProject(match);
      return;
    }
    const existingWs = existingByPath().get(raw);
    if (existingWs) {
      props.onSwitchWorkspace(existingWs);
      props.onClose();
      return;
    }
    const base = raw.split("/").filter(Boolean).pop() || "project";
    props.onOpenProject(base, raw);
    props.onClose();
  };

  const handleCreateProject = async (e: Event) => {
    e.preventDefault();
    const name = newName().trim();
    const parent = parentDir().trim();
    if (!name || creating()) return;
    setErrMsg("");
    setCreating(true);
    try {
      const res = await api.projectsCreate({
        name,
        parent_dir: parent,
        vcs: vcs(),
      });
      if (!res.ok) {
        setErrMsg(res.error || "Failed creating project");
        return;
      }
      if (parent) {
        try {
          localStorage.setItem(PARENT_DIR_KEY, parent);
        } catch {
          // ignore
        }
      }
      const wsName = res.name || name;
      await persistOptionalProjectMeta(wsName);
      props.onCreated?.(wsName, res.path);
      props.onOpenProject(wsName, res.path);
      props.onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed creating project");
    } finally {
      setCreating(false);
    }
  };

  const handleCloneRepo = async (e: Event) => {
    e.preventDefault();
    const url = cloneUrl().trim();
    if (!url || cloning()) return;
    setErrMsg("");
    setCloneOutput("");
    setCloning(true);
    try {
      const dest = cloneDest().trim() || (parentDir().trim() ? `${parentDir().trim().replace(/\/+$/, "")}/${derivedCloneSlug()}` : "");
      const ws = cloneWs().trim();
      const res = await api.gitClone(url, dest, ws);
      if (res.output) setCloneOutput(res.output);
      if (!res.ok) {
        setErrMsg(res.error || "Git clone failed");
        return;
      }
      const wsName = res.workspace || ws || derivedCloneSlug() || "repo";
      const clonedPath = res.path || dest;
      await persistOptionalProjectMeta(wsName);
      props.onCreated?.(wsName, clonedPath);
      props.onOpenProject(wsName, clonedPath);
      props.onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Git clone failed");
    } finally {
      setCloning(false);
    }
  };

  const renderProjectMetaSection = () => (
    <div style="display:flex;flex-direction:column;gap:8px;padding-top:6px;border-top:1px solid var(--border);">
      <button
        type="button"
        class="mini-btn"
        style="align-self:flex-start;font-size:11px;"
        onClick={() => setShowMetaOpts((v) => !v)}
      >
        {showMetaOpts() ? "▾ Hide project icon, color & worktree root" : "▸ Customize icon, color & worktree root (optional)"}
      </button>
      <Show when={showMetaOpts()}>
        <div style="display:flex;flex-direction:column;gap:8px;padding:8px 10px;border-radius:9px;background:var(--surface-2);border:1px solid var(--border);">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:11px;color:var(--text-muted);width:48px;">Icon</span>
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;flex:1;">
              {PROJECT_ICON_PRESETS.map((em) => (
                <button
                  type="button"
                  style={`height:24px;min-width:24px;padding:0 5px;border-radius:6px;border:1px solid ${metaIcon() === em ? "var(--accent)" : "var(--border)"};background:${metaIcon() === em ? "var(--accent-soft)" : "transparent"};font-size:12px;cursor:pointer;color:var(--text-soft);`}
                  onClick={() => setMetaIcon(em)}
                >
                  {em || "None"}
                </button>
              ))}
              <input
                class="proj-input"
                style="height:24px;width:44px;padding:0 4px;text-align:center;font-size:12px;"
                type="text"
                maxlength={4}
                placeholder="✨"
                value={metaIcon()}
                onInput={(e) => setMetaIcon(e.currentTarget.value)}
              />
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:11px;color:var(--text-muted);width:48px;">Color</span>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
              {PROJECT_COLOR_PRESETS.map((hex) => (
                <button
                  type="button"
                  title={hex || "Default"}
                  style={`width:20px;height:20px;border-radius:999px;border:2px solid ${metaColor().toLowerCase() === hex ? "#fff" : "transparent"};background:${hex || "var(--surface-3)"};cursor:pointer;box-shadow:0 0 0 1px var(--border-strong);font-size:9px;color:var(--text-muted);display:flex;align-items:center;justify-content:center;`}
                  onClick={() => setMetaColor(hex)}
                >
                  {hex ? "" : "×"}
                </button>
              ))}
            </div>
          </div>

          <label class="proj-field" style="gap:3px;">
            <span style="font-size:11px;color:var(--text-muted);">Custom worktree root (optional)</span>
            <input
              class="proj-input mono"
              style="height:30px;font-size:11.5px;"
              type="text"
              placeholder="~/.duet/worktrees/my-app"
              value={metaWorktreeRoot()}
              onInput={(e) => setMetaWorktreeRoot(e.currentTarget.value)}
            />
          </label>
        </div>
      </Show>
    </div>
  );

  return (
    <Show when={props.open}>
      <div
        class="ql-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            props.onClose();
          }
        }}
      >
        <div
          ref={(el) => (dialogRef = el)}
          class="ql-modal proj-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Open, Create, or Clone Project"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div class="proj-modal-head">
            <div class="segmented-group">
              <button
                type="button"
                class={`seg-btn ${tab() === "open" ? "active" : ""}`}
                onClick={() => {
                  setTab("open");
                  setErrMsg("");
                  requestAnimationFrame(() => searchInputRef?.focus());
                }}
              >
                <IconFolder size={12} />
                <span>Open Existing</span>
              </button>
              <button
                type="button"
                class={`seg-btn ${tab() === "create" ? "active" : ""}`}
                onClick={() => {
                  setTab("create");
                  setErrMsg("");
                  requestAnimationFrame(() => nameInputRef?.focus());
                }}
              >
                <IconPlus size={12} />
                <span>Create New</span>
              </button>
              <button
                type="button"
                class={`seg-btn ${tab() === "clone" ? "active" : ""}`}
                onClick={() => {
                  setTab("clone");
                  setErrMsg("");
                  requestAnimationFrame(() => cloneUrlRef?.focus());
                }}
              >
                <IconDownload size={12} />
                <span>Clone Git Repo</span>
              </button>
            </div>
            <button
              type="button"
              class="icon-btn"
              title="Close (Esc)"
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </div>

          <Show when={tab() === "open"}>
            <div class="proj-open-wrap">
              <div class="proj-search-row">
                <input
                  ref={searchInputRef}
                  class="proj-input mono"
                  type="text"
                  placeholder="Filter nearby repos or type a path (~/17robots/…)"
                  value={query()}
                  onInput={(e) => setQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      openTypedPath();
                    }
                  }}
                />
                <Show when={query().trim().startsWith("/") || query().trim().startsWith("~")}>
                  <button
                    type="button"
                    class="send-btn primary"
                    onClick={() => openTypedPath()}
                  >
                    {props.selectMode ? "Select ↵" : "Open ↵"}
                  </button>
                </Show>
              </div>

              <div class="proj-list">
                <Show
                  when={projects().length > 0}
                  fallback={
                    <div class="proj-empty">
                      {loading()
                        ? "Scanning nearby folders…"
                        : "No matching folders found. Type a full path above, switch to Create New, or Clone Git Repo."}
                    </div>
                  }
                >
                  <For each={projects()} keyed={(p) => p.path}>
                    {(proj) => {
                      const alreadyWs = () => existingByPath().get(proj().path.replace(/\/+$/, ""));
                      return (
                        <button
                          type="button"
                          class="proj-item"
                          onClick={() => openOrJumpProject(proj())}
                        >
                          <IconFolder size={14} class="proj-item-ico" />
                          <span class="proj-item-copy">
                            <span class="proj-item-name">{proj().name}</span>
                            <span class="proj-item-path">{proj().path}</span>
                          </span>
                          <span class="spacer" />
                          <Show when={proj().vcs}>
                            <span class={`proj-vcs-pill ${proj().vcs}`}>{proj().vcs}</span>
                          </Show>
                          <Show when={alreadyWs()}>
                            <span class="proj-open-pill">/{alreadyWs()}</span>
                          </Show>
                        </button>
                      );
                    }}
                  </For>
                </Show>
              </div>
              <Show when={props.onOpenImport}>
                <div class="proj-import-foot">
                  <span>Already use T3 Code, Claude Code, Codex, or OpenCode?</span>
                  <button
                    type="button"
                    class="import-link-btn"
                    onClick={() => {
                      props.onClose();
                      props.onOpenImport?.();
                    }}
                  >
                    Import projects &amp; threads…
                  </button>
                </div>
              </Show>
            </div>
          </Show>

          <Show when={tab() === "create"}>
            <form class="proj-create-form" onSubmit={(e) => void handleCreateProject(e)}>
              <div class="proj-field-row">
                <label class="proj-field">
                  <span>Project name</span>
                  <input
                    ref={nameInputRef}
                    class="proj-input"
                    type="text"
                    placeholder="my-app"
                    value={newName()}
                    onInput={(e) => setNewName(e.currentTarget.value)}
                  />
                </label>
                <label class="proj-field">
                  <span>Parent folder</span>
                  <input
                    class="proj-input mono"
                    type="text"
                    placeholder="~/projects"
                    value={parentDir()}
                    onInput={(e) => setParentDir(e.currentTarget.value)}
                  />
                </label>
              </div>

              <div class="proj-preview-bar">
                <IconFolder size={12} />
                <span class="mono">{resolvedPreviewPath()}</span>
              </div>

              <div class="proj-vcs-row">
                <span class="proj-vcs-label">Initialize VCS</span>
                <div class="segmented-group compact">
                  {(
                    [
                      { id: "none", label: "None" },
                      { id: "git", label: "Git" },
                      { id: "jj", label: "Jujutsu (jj)" },
                    ] as const
                  ).map((opt) => (
                    <button
                      type="button"
                      class={`seg-btn ${vcs() === opt.id ? "active" : ""}`}
                      onClick={() => setVcs(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {renderProjectMetaSection()}

              <Show when={errMsg()}>
                <div class="turn-error">{errMsg()}</div>
              </Show>

              <div class="proj-create-foot">
                <span class="proj-hint">
                  {props.selectMode
                    ? "Creates directory on disk and selects it for this thread"
                    : "Creates directory on disk and opens a fresh workspace row"}
                </span>
                <button
                  type="submit"
                  class="send-btn primary"
                  disabled={!newName().trim() || creating()}
                >
                  {creating() ? "Creating…" : props.selectMode ? "Create & Select ↵" : "Create & Open ↵"}
                </button>
              </div>
            </form>
          </Show>

          <Show when={tab() === "clone"}>
            <form class="proj-create-form" onSubmit={(e) => void handleCloneRepo(e)}>
              <label class="proj-field">
                <span>Git repository URL</span>
                <input
                  ref={cloneUrlRef}
                  class="proj-input mono"
                  type="text"
                  placeholder="https://github.com/org/repo.git or git@github.com:org/repo.git"
                  value={cloneUrl()}
                  disabled={cloning()}
                  onInput={(e) => setCloneUrl(e.currentTarget.value)}
                />
              </label>

              <div class="proj-field-row">
                <label class="proj-field">
                  <span>Destination directory (optional)</span>
                  <input
                    class="proj-input mono"
                    type="text"
                    placeholder={resolvedClonePreviewPath()}
                    value={cloneDest()}
                    disabled={cloning()}
                    onInput={(e) => setCloneDest(e.currentTarget.value)}
                  />
                </label>
                <label class="proj-field" style="max-width:190px;">
                  <span>Workspace name (optional)</span>
                  <input
                    class="proj-input"
                    type="text"
                    placeholder={derivedCloneSlug() || "repo-name"}
                    value={cloneWs()}
                    disabled={cloning()}
                    onInput={(e) => setCloneWs(e.currentTarget.value)}
                  />
                </label>
              </div>

              <div class="proj-preview-bar">
                <IconDownload size={12} />
                <span class="mono">{resolvedClonePreviewPath()}</span>
              </div>

              {renderProjectMetaSection()}

              <Show when={cloning()}>
                <div style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;background:var(--accent-soft);border:1px solid var(--focus-border);font-size:12px;color:var(--accent);">
                  <span class="mini-spinner" />
                  <span>Cloning repository (including submodules)…</span>
                </div>
              </Show>

              <Show when={cloneOutput()}>
                <pre style="margin:0;padding:8px 10px;max-height:120px;overflow:auto;border-radius:8px;background:rgba(0,0,0,0.3);border:1px solid var(--border);font-family:var(--mono);font-size:11px;color:var(--text-soft);white-space:pre-wrap;word-break:break-word;">
                  {cloneOutput()}
                </pre>
              </Show>

              <Show when={errMsg()}>
                <div class="turn-error">{errMsg()}</div>
              </Show>

              <div class="proj-create-foot">
                <span class="proj-hint">
                  {props.selectMode
                    ? "Clones via git and selects the repository workspace for this thread"
                    : "Clones via git and opens the repository as a workspace"}
                </span>
                <button
                  type="submit"
                  class="send-btn primary"
                  disabled={!cloneUrl().trim() || cloning()}
                >
                  {cloning() ? "Cloning…" : props.selectMode ? "Clone & Select ↵" : "Clone & Open ↵"}
                </button>
              </div>
            </form>
          </Show>
        </div>
      </div>
    </Show>
  );
}
