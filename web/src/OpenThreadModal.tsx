import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { attachModalFocusTrap } from "./modalFocus";
import { IconDownload, IconMessage, IconRefresh, ProviderIcon } from "./icons";
import {
  importSourceLabel,
  type ImportScanResponse,
  type ImportThreadItem,
  type ImportedRunInfo,
  type RunRecord,
} from "./types";

export interface OpenThreadModalProps {
  open: boolean;
  initialQuery?: string;
  initialTab?: "all" | "working" | "settled" | "external";
  runs: RunRecord[];
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  activeWorkspace: string;
  openRunIds: Set<string>;
  onClose: () => void;
  onOpenRun: (run: RunRecord) => void;
  onStackRun: (run: RunRecord) => void;
  onImportProjects: (projects: Array<{ name: string; path: string }>) => void;
  onImportAndOpen: (run: ImportedRunInfo) => void;
}

type FilterTab = "all" | "working" | "settled" | "external";

type PickerEntry =
  | { kind: "local"; key: string; run: RunRecord; title: string; sourceLabel: string }
  | { kind: "external"; key: string; thread: ImportThreadItem; sourceLabel: string };

function sourceLabelFromId(src: string): string {
  if (src === "t3code") return "T3 Code";
  if (src === "codex") return "Codex";
  if (src === "claude") return "Claude Code";
  if (src === "opencode") return "OpenCode";
  return src;
}

function formatRelTime(ms: number): string {
  if (!ms || ms <= 0) return "";
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
}

function cleanTitle(run: RunRecord): string {
  const stripXml = (raw: string) =>
    raw
      .replace(/<command-message>([\s\S]*?)<\/command-message>/gi, "/$1")
      .replace(/<command-name>([\s\S]*?)<\/command-name>/gi, "$1")
      .replace(/<\/?[a-zA-Z][a-zA-Z0-9_-]*(?:\s[^>]*)?>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const t = stripXml(run.title || "");
  if (t) return t;
  const p = stripXml(run.prompt || "");
  return p ? p.slice(0, 76) : "Untitled thread";
}

export function OpenThreadModal(props: OpenThreadModalProps) {
  const [query, setQuery] = createSignal("");
  const [tab, setTab] = createSignal<FilterTab>("all");
  const [wsFilter, setWsFilter] = createSignal<string>("__all__");
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [scan, setScan] = createSignal<ImportScanResponse | null>(null);
  const [scanning, setScanning] = createSignal(false);
  const [openingKey, setOpeningKey] = createSignal<string>("");
  const [errorMsg, setErrorMsg] = createSignal("");

  let inputRef: HTMLInputElement | undefined;
  let dialogRef: HTMLDivElement | undefined;
  let listRef: HTMLDivElement | undefined;

  const loadExternalScan = async () => {
    setScanning(true);
    try {
      const res = await api.importScan();
      setScan(res);
    } catch {
      // Non-fatal: local threads still work even if external scan fails
    } finally {
      setScanning(false);
    }
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setQuery(props.initialQuery || "");
      setTab(props.initialTab || "all");
      setWsFilter("__all__");
      setSelectedIdx(0);
      setOpeningKey("");
      setErrorMsg("");
      void loadExternalScan();
      queueMicrotask(() => {
        inputRef?.focus();
        if (!props.initialQuery) inputRef?.select();
      });
      return attachModalFocusTrap(dialogRef, { initialFocus: () => inputRef });
    },
  );

  // Strictly top-down memos (SolidJS 2.0 eager memo safe)
  const existingWsByPath = createMemo(() => {
    const map = new Map<string, string>();
    for (const ws of props.workspaces) {
      const dir = (props.workspaceDirs[ws] || "").replace(/\/+$/, "");
      if (dir && dir !== ".") map.set(dir, ws);
    }
    return map;
  });

  const importedRefSet = createMemo(() => {
    const set = new Set<string>();
    for (const r of props.runs) {
      if (r.external_ref) set.add(r.external_ref);
    }
    return set;
  });

  const localRuns = createMemo(() =>
    props.runs
      .filter((r) => r.thread_kind !== "subagent")
      .map((run) => {
        const title = cleanTitle(run);
        const sourceLabel = importSourceLabel(run.external_ref, run.workflow_name);
        return {
          run,
          title,
          titleLow: title.toLowerCase(),
          sourceLabel,
          sourceLabelLow: sourceLabel.toLowerCase(),
        };
      }),
  );

  const counts = createMemo(() => {
    const all = localRuns();
    let working = 0;
    let settled = 0;
    for (const item of all) {
      if (item.run.archived) settled += 1;
      else working += 1;
    }
    const extRefs = importedRefSet();
    const ext = (scan()?.threads ?? []).filter(
      (t) => !t.already_imported && !extRefs.has(t.external_ref),
    ).length;
    return { all: all.length, working, settled, external: ext };
  });

  const workspaceOptions = createMemo(() => {
    const set = new Set<string>();
    for (const item of localRuns()) {
      set.add(item.run.workspace || "main");
    }
    const list = Array.from(set);
    list.sort((a, b) => {
      if (a === props.activeWorkspace) return -1;
      if (b === props.activeWorkspace) return 1;
      return a.localeCompare(b);
    });
    return list;
  });

  const unimportedExternalThreads = createMemo(() => {
    const extRefs = importedRefSet();
    return (scan()?.threads ?? []).filter(
      (t) => !t.already_imported && !extRefs.has(t.external_ref),
    );
  });

  const filteredEntries = createMemo<PickerEntry[]>(() => {
    const q = query().trim().toLowerCase();
    const activeTab = tab();
    const wsf = wsFilter();
    const curWs = props.activeWorkspace;
    const out: PickerEntry[] = [];

    if (activeTab !== "external") {
      const matchingLocal = localRuns()
        .filter((item) => {
          const r = item.run;
          if (activeTab === "working" && r.archived) return false;
          if (activeTab === "settled" && !r.archived) return false;
          const ws = r.workspace || "main";
          if (wsf !== "__all__" && ws !== wsf) return false;
          if (!q) return true;
          return (
            item.titleLow.includes(q) ||
            ws.toLowerCase().includes(q) ||
            (r.worktree_branch || "").toLowerCase().includes(q) ||
            (r.workflow_name || "").toLowerCase().includes(q) ||
            (r.settle_note || "").toLowerCase().includes(q) ||
            item.sourceLabelLow.includes(q)
          );
        })
        .sort((a, b) => {
          // Boost active (non-settled) and current workspace when browsing without a query
          if (!q && activeTab === "all") {
            if (!!a.run.archived !== !!b.run.archived) return a.run.archived ? 1 : -1;
            const aHere = (a.run.workspace || "main") === curWs ? 1 : 0;
            const bHere = (b.run.workspace || "main") === curWs ? 1 : 0;
            if (aHere !== bHere) return bHere - aHere;
          }
          return (b.run.updated_at || 0) - (a.run.updated_at || 0);
        });

      const cap = q ? 80 : 100;
      for (const item of matchingLocal.slice(0, cap)) {
        out.push({
          kind: "local",
          key: `local:${item.run.id}`,
          run: item.run,
          title: item.title,
          sourceLabel: item.sourceLabel,
        });
      }
    }

    // Include unimported external threads on the External tab, OR inline when searching in All!
    if (activeTab === "external" || (activeTab === "all" && q.length > 0)) {
      const matchingExt = unimportedExternalThreads().filter((t) => {
        if (wsf !== "__all__") {
          const pn = (t.project_name || "").toLowerCase();
          if (pn !== wsf.toLowerCase()) return false;
        }
        if (!q) return true;
        const src = sourceLabelFromId(t.source).toLowerCase();
        return (
          (t.title || "").toLowerCase().includes(q) ||
          (t.project_name || "").toLowerCase().includes(q) ||
          (t.provider || "").toLowerCase().includes(q) ||
          (t.model || "").toLowerCase().includes(q) ||
          src.includes(q)
        );
      });
      const extCap = activeTab === "external" ? 120 : 25;
      for (const t of matchingExt.slice(0, extCap)) {
        out.push({
          kind: "external",
          key: `ext:${t.external_ref}`,
          thread: t,
          sourceLabel: sourceLabelFromId(t.source),
        });
      }
    }

    return out;
  });

  createEffect(
    () => [query(), tab(), wsFilter(), filteredEntries().length] as const,
    () => {
      const maxIdx = Math.max(0, filteredEntries().length - 1);
      if (selectedIdx() > maxIdx) setSelectedIdx(0);
    },
  );

  const resolveWorkspaceForExternal = (t: ImportThreadItem): string => {
    const clean = (t.cwd || "").replace(/\/+$/, "");
    const existing = existingWsByPath().get(clean);
    if (existing) return existing;
    const base = (t.project_name || clean.split("/").filter(Boolean).pop() || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (base && props.workspaces.includes(base)) return base;
    return base || props.activeWorkspace || "home";
  };

  const handleOpenExternal = async (t: ImportThreadItem) => {
    if (openingKey()) return;
    setOpeningKey(`ext:${t.external_ref}`);
    setErrorMsg("");
    try {
      const cleanPath = (t.cwd || "").replace(/\/+$/, "");
      const ws = resolveWorkspaceForExternal(t);
      if (cleanPath && cleanPath !== "." && !existingWsByPath().has(cleanPath)) {
        props.onImportProjects([{ name: t.project_name || ws, path: cleanPath }]);
      }
      const res = await api.importApply({
        threads: [
          {
            source: t.source,
            external_id: t.external_id,
            workspace: ws,
            source_path: t.source_path,
          },
        ],
        mcps: [],
      });
      const created = res.imported_runs?.[0];
      if (created) {
        props.onClose();
        props.onImportAndOpen(created);
      } else {
        // Already existed in DB — find by external_ref and open it
        const existingRun = props.runs.find((r) => r.external_ref === t.external_ref);
        if (existingRun) {
          props.onClose();
          props.onOpenRun(existingRun);
        } else {
          setErrorMsg("Thread was skipped (no messages found in source database).");
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to import & open thread");
    } finally {
      setOpeningKey("");
    }
  };

  const activateEntry = (entry: PickerEntry, stack = false) => {
    if (entry.kind === "local") {
      props.onClose();
      if (stack) props.onStackRun(entry.run);
      else props.onOpenRun(entry.run);
      return;
    }
    void handleOpenExternal(entry.thread);
  };

  const scrollActiveIntoView = (idx: number) => {
    requestAnimationFrame(() => {
      const el = listRef?.querySelector(`[data-ot-idx="${idx}"]`) as HTMLElement | null;
      el?.scrollIntoView({ block: "nearest" });
    });
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    const entries = filteredEntries();
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const order: FilterTab[] = ["all", "working", "settled", "external"];
      const idx = order.indexOf(tab());
      const next = order[(idx + (e.shiftKey ? order.length - 1 : 1)) % order.length];
      setTab(next);
      setSelectedIdx(0);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (entries.length === 0) return;
      const next = (selectedIdx() + 1) % entries.length;
      setSelectedIdx(next);
      scrollActiveIntoView(next);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (entries.length === 0) return;
      const next = (selectedIdx() - 1 + entries.length) % entries.length;
      setSelectedIdx(next);
      scrollActiveIntoView(next);
      return;
    }
    if (e.key === "Enter") {
      const target = entries[selectedIdx()];
      if (target) {
        e.preventDefault();
        activateEntry(target, e.shiftKey);
      }
    }
  };

  return (
    <Show when={props.open}>
      <div
        class="modal-backdrop open-thread-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          ref={(el) => (dialogRef = el)}
          class="open-thread-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="Open Thread"
          onKeyDown={handleKeyDown}
        >
          {/* Search Header */}
          <div class="ot-search-bar">
            <IconMessage size={15} class="ot-search-ico" />
            <input
              ref={(el) => {
                inputRef = el;
              }}
              type="text"
              class="ot-search-input"
              placeholder="Open thread by title, workspace, model, or app (T3 Code, Codex, Claude)…"
              value={query()}
              onInput={(e) => {
                setQuery(e.currentTarget.value);
                setSelectedIdx(0);
              }}
            />
            <Show when={scanning()}>
              <span class="ot-scan-hint">scanning…</span>
            </Show>
            <button
              type="button"
              class="ot-refresh-btn"
              title="Rescan T3 Code, Claude Code, Codex & OpenCode"
              disabled={scanning()}
              onClick={() => void loadExternalScan()}
            >
              <IconRefresh size={13} />
            </button>
            <span class="kbd">Esc</span>
          </div>

          {/* Filter Tabs + Workspace Pills */}
          <div class="ot-toolbar">
            <div class="ot-tabs">
              <button
                type="button"
                class={`ot-tab ${tab() === "all" ? "active" : ""}`}
                onClick={() => {
                  setTab("all");
                  setSelectedIdx(0);
                }}
              >
                All <span class="ot-cnt">{counts().all}</span>
              </button>
              <button
                type="button"
                class={`ot-tab ${tab() === "working" ? "active" : ""}`}
                onClick={() => {
                  setTab("working");
                  setSelectedIdx(0);
                }}
              >
                Working <span class="ot-cnt">{counts().working}</span>
              </button>
              <button
                type="button"
                class={`ot-tab ${tab() === "settled" ? "active" : ""}`}
                onClick={() => {
                  setTab("settled");
                  setSelectedIdx(0);
                }}
              >
                Settled <span class="ot-cnt">{counts().settled}</span>
              </button>
              <button
                type="button"
                class={`ot-tab ${tab() === "external" ? "active" : ""}`}
                onClick={() => {
                  setTab("external");
                  setSelectedIdx(0);
                }}
              >
                <IconDownload size={11} />
                External Apps <span class="ot-cnt">{counts().external}</span>
              </button>
            </div>

            <Show when={workspaceOptions().length > 1}>
              <div class="ot-ws-pills">
                <button
                  type="button"
                  class={`ot-ws-pill ${wsFilter() === "__all__" ? "active" : ""}`}
                  onClick={() => {
                    setWsFilter("__all__");
                    setSelectedIdx(0);
                  }}
                >
                  All repos
                </button>
                <For each={workspaceOptions().slice(0, 7)} keyed={(w) => w}>
                  {(ws) => (
                    <button
                      type="button"
                      class={`ot-ws-pill ${wsFilter() === ws() ? "active" : ""}`}
                      onClick={() => {
                        setWsFilter(ws());
                        setSelectedIdx(0);
                      }}
                    >
                      /{ws()}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <Show when={errorMsg()}>
            <div class="ot-error">{errorMsg()}</div>
          </Show>

          {/* Results List */}
          <div
            class="ot-list"
            ref={(el) => {
              listRef = el;
            }}
          >
            <Show
              when={filteredEntries().length > 0}
              fallback={
                <div class="ot-empty">
                  <Show
                    when={tab() === "external" && scanning()}
                    fallback={
                      <>
                        No matching threads
                        <Show when={tab() !== "external" && counts().external > 0 && !query().trim()}>
                          {" — "}
                          <button
                            type="button"
                            class="ot-inline-link"
                            onClick={() => setTab("external")}
                          >
                            browse {counts().external} threads in T3 Code / Codex / Claude
                          </button>
                        </Show>
                      </>
                    }
                  >
                    Scanning T3 Code, Claude Code, Codex &amp; OpenCode…
                  </Show>
                </div>
              }
            >
              <For each={filteredEntries()} keyed={(item) => item.key}>
                {(entry, idx) => {
                  const isActive = () => selectedIdx() === idx();
                  const isBusy = () => openingKey() === entry().key;

                  return (
                    <div
                      data-ot-idx={idx()}
                      class={`ot-row ${isActive() ? "active" : ""} ${entry().kind === "external" ? "external" : ""}`}
                      onMouseEnter={() => setSelectedIdx(idx())}
                      onClick={() => activateEntry(entry(), false)}
                    >
                      <Show
                        when={entry().kind === "local"}
                        fallback={(() => {
                          const ext = () => (entry() as Extract<PickerEntry, { kind: "external" }>).thread;
                          return (
                            <>
                              <ProviderIcon provider={ext().provider} size={14} class="ot-row-ico" />
                              <div class="ot-row-main">
                                <div class="ot-row-top">
                                  <span class="ot-row-title">{ext().title}</span>
                                  <Show when={ext().settled}>
                                    <span class="ot-badge settled">Settled</span>
                                  </Show>
                                </div>
                                <div class="ot-row-meta">
                                  <Show when={ext().project_name}>
                                    <span class="ot-ws-tag">/{ext().project_name}</span>
                                  </Show>
                                  <span class="ot-src-tag">{entry().sourceLabel}</span>
                                  <span>{ext().provider}</span>
                                  <Show when={ext().model}>
                                    <span>· {ext().model}</span>
                                  </Show>
                                  <Show when={ext().message_count > 0}>
                                    <span>· {ext().message_count} msgs</span>
                                  </Show>
                                  <Show when={ext().updated_at > 0}>
                                    <span>· {formatRelTime(ext().updated_at)}</span>
                                  </Show>
                                </div>
                              </div>
                              <div class="ot-row-actions">
                                <button
                                  type="button"
                                  class="ot-act-btn primary"
                                  disabled={isBusy()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleOpenExternal(ext());
                                  }}
                                >
                                  {isBusy() ? "Opening…" : "Import & Open"}
                                </button>
                              </div>
                            </>
                          );
                        })()}
                      >
                        {(() => {
                          const run = () => (entry() as Extract<PickerEntry, { kind: "local" }>).run;
                          const onStrip = () => props.openRunIds.has(run().id);
                          const wsName = () => run().workspace || "main";
                          return (
                            <>
                              <span
                                class={`t-dot ${
                                  run().status === "running"
                                    ? "running"
                                    : run().status === "waiting_approval"
                                      ? "warn"
                                      : run().status === "failed"
                                        ? "err"
                                        : run().archived
                                          ? "settled"
                                          : "ok"
                                }`}
                              />
                              <div class="ot-row-main">
                                <div class="ot-row-top">
                                  <span class="ot-row-title">{(entry() as Extract<PickerEntry, { kind: "local" }>).title}</span>
                                  <Show when={run().archived}>
                                    <span class="ot-badge settled">Settled</span>
                                  </Show>
                                  <Show when={onStrip() && !run().archived}>
                                    <span class="ot-badge open">On strip</span>
                                  </Show>
                                </div>
                                <div class="ot-row-meta">
                                  <span class="ot-ws-tag">/{wsName()}</span>
                                  <Show when={entry().sourceLabel}>
                                    <span class="ot-src-tag">{entry().sourceLabel}</span>
                                  </Show>
                                  <Show when={run().worktree_branch}>
                                    <span>{run().worktree_branch}</span>
                                  </Show>
                                  <Show when={run().status === "running"}>
                                    <span>· running</span>
                                  </Show>
                                  <Show when={run().updated_at > 0}>
                                    <span>· {formatRelTime(run().updated_at)}</span>
                                  </Show>
                                </div>
                              </div>
                              <div class="ot-row-actions">
                                <button
                                  type="button"
                                  class="ot-act-btn"
                                  title="Stack directly below focused chat (Shift+Enter)"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    props.onClose();
                                    props.onStackRun(run());
                                  }}
                                >
                                  ⊟ Stack
                                </button>
                                <button
                                  type="button"
                                  class="ot-act-btn primary"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    props.onClose();
                                    props.onOpenRun(run());
                                  }}
                                >
                                  Open
                                </button>
                              </div>
                            </>
                          );
                        })()}
                      </Show>
                    </div>
                  );
                }}
              </For>
            </Show>
          </div>

          {/* Footer Hints */}
          <div class="ot-footer">
            <span>
              <span class="kbd">↑↓</span> navigate
            </span>
            <span>
              <span class="kbd">Enter</span> open
            </span>
            <span>
              <span class="kbd">Shift+Enter</span> stack below
            </span>
            <span>
              <span class="kbd">Tab</span> switch tab
            </span>
          </div>
        </div>
      </div>
    </Show>
  );
}
