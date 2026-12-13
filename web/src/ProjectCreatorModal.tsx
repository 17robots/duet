import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconFolder, IconPlus } from "./icons";
import type { DiscoveredProject } from "./types";

const PARENT_DIR_KEY = "duet.projectParentDir.v1";

export interface ProjectCreatorModalProps {
  open: boolean;
  initialTab?: "open" | "create";
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  onClose: () => void;
  onOpenProject: (name: string, dir: string) => void;
  onSwitchWorkspace: (ws: string) => void;
  onOpenImport?: () => void;
}

export function ProjectCreatorModal(props: ProjectCreatorModalProps) {
  const [tab, setTab] = createSignal<"open" | "create">("open");
  const [query, setQuery] = createSignal("");
  const [projects, setProjects] = createSignal<DiscoveredProject[]>([]);
  const [loading, setLoading] = createSignal(false);

  const [newName, setNewName] = createSignal("");
  const [parentDir, setParentDir] = createSignal(localStorage.getItem(PARENT_DIR_KEY) || "");
  const [vcs, setVcs] = createSignal<"none" | "git" | "jj">("git");
  const [creating, setCreating] = createSignal(false);
  const [errMsg, setErrMsg] = createSignal("");

  let searchInputRef: HTMLInputElement | undefined;
  let nameInputRef: HTMLInputElement | undefined;

  const existingByPath = createMemo(() => {
    const map = new Map<string, string>();
    for (const ws of props.workspaces) {
      const d = (props.workspaceDirs[ws] || "").replace(/\/+$/, "");
      if (d && d !== ".") map.set(d, ws);
    }
    return map;
  });

  const loadDiscover = async (q: string) => {
    setLoading(true);
    try {
      const res = await api.projectsDiscover(q);
      setProjects(res.projects ?? []);
      if (!parentDir().trim() && res.default_parent) {
        setParentDir(res.default_parent);
      }
    } catch {
      setProjects([]);
    } finally {
      setLoading(false);
    }
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setErrMsg("");
      setQuery("");
      setNewName("");
      setTab(props.initialTab ?? "open");
      void loadDiscover("");
      requestAnimationFrame(() => {
        if ((props.initialTab ?? "open") === "create") nameInputRef?.focus();
        else searchInputRef?.focus();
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

  const openOrJumpProject = (proj: DiscoveredProject) => {
    const cleanPath = proj.path.replace(/\/+$/, "");
    const existingWs = existingByPath().get(cleanPath);
    if (existingWs) {
      props.onClose();
      props.onSwitchWorkspace(existingWs);
      return;
    }
    props.onClose();
    props.onOpenProject(proj.name, cleanPath);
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
      props.onClose();
      props.onSwitchWorkspace(existingWs);
      return;
    }
    const base = raw.split("/").filter(Boolean).pop() || "project";
    props.onClose();
    props.onOpenProject(base, raw);
  };

  const resolvedPreviewPath = createMemo(() => {
    const p = parentDir().trim().replace(/\/+$/, "");
    const n = newName().trim();
    if (!p) return n || "(default parent)";
    if (!n) return `${p}/…`;
    return `${p}/${n}`;
  });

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
      props.onClose();
      props.onOpenProject(res.name || name, res.path);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed creating project");
    } finally {
      setCreating(false);
    }
  };

  return (
    <Show when={props.open}>
      <div
        class="ql-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          class="ql-modal proj-modal"
          role="dialog"
          aria-label="Open or Create Project"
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

          <Show
            when={tab() === "open"}
            fallback={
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

                <Show when={errMsg()}>
                  <div class="turn-error">{errMsg()}</div>
                </Show>

                <div class="proj-create-foot">
                  <span class="proj-hint">
                    Creates directory on disk and opens a fresh workspace row
                  </span>
                  <button
                    type="submit"
                    class="send-btn primary"
                    disabled={!newName().trim() || creating()}
                  >
                    {creating() ? "Creating…" : "Create & Open ↵"}
                  </button>
                </div>
              </form>
            }
          >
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
                    Open ↵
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
                        : "No matching folders found. Type a full path above or switch to Create New."}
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
        </div>
      </div>
    </Show>
  );
}
