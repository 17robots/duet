import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { IconBookmark, IconGitPr, IconSearch } from "./icons";
import { attachModalFocusTrap } from "./modalFocus";
import {
  type PrReference,
  fetchPrInspectCached,
  getCachedPr,
  openInExternalBrowser,
  prCacheKey,
} from "./PrCard";
import {
  PrConfirmAction,
  PrFilterPillGroup,
  Spinner,
  extractNamedStrings,
  prInboxChecksTone,
  prRefFromSummary,
  prSummaryChecksCounts,
} from "./PrShared";
import type { PrSummary, SavedViewRecord } from "./types";
import { safeHttpUrl } from "./urlSafety";

export interface PullRequestsModalProps {
  open: boolean;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  activeWorkspace: string;
  onClose: () => void;
  onOpenPr: (pr: PrReference, dir: string) => void;
  onCheckoutPr?: (prNumber: string, dir: string) => void;
  onSendPrompt?: (prompt: string) => void;
}

interface InboxPrRow {
  rowKey: string;
  workspace: string;
  dir: string;
  pr: PrSummary;
  ref: PrReference;
  labels: string[];
}

type StateFilter = "all" | "open" | "draft";
type ChecksFilter = "all" | "failing" | "running" | "passing";

interface PrSavedFilters {
  query: string;
  state: StateFilter;
  checks: ChecksFilter;
  project: string;
}

export function PullRequestsModal(props: PullRequestsModalProps) {
  const [rows, setRows] = createSignal<InboxPrRow[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [errors, setErrors] = createSignal<string[]>([]);
  const [query, setQuery] = createSignal("");
  const [stateFilter, setStateFilter] = createSignal<StateFilter>("all");
  const [checksFilter, setChecksFilter] = createSignal<ChecksFilter>("all");
  const [projectFilter, setProjectFilter] = createSignal<string>("all");

  // Saved Views
  const [savedViews, setSavedViews] = createSignal<SavedViewRecord[]>([]);
  const [viewsDropdownOpen, setViewsDropdownOpen] = createSignal(false);
  const [newViewName, setNewViewName] = createSignal("");
  const [savingView, setSavingView] = createSignal(false);

  // Hover & Speed actions
  const [hoveredKey, setHoveredKey] = createSignal("");
  const [busyRowAction, setBusyRowAction] = createSignal<{
    rowKey: string;
    action: "merge_clean" | "ready" | "close" | "checkout";
  } | null>(null);
  const [pendingAction, setPendingAction] = createSignal<{
    rowKey: string;
    action: "merge_clean" | "close";
  } | null>(null);
  const [statusMsg, setStatusMsg] = createSignal<{ ok: boolean; text: string } | null>(null);

  // Drag-across-rows bulk selection & bulk close
  const [selectedKeys, setSelectedKeys] = createSignal<Set<string>>(new Set());
  const [dragMode, setDragMode] = createSignal<"" | "select" | "deselect">("");
  const [bulkBusy, setBulkBusy] = createSignal(false);
  const [confirmBulkClose, setConfirmBulkClose] = createSignal(false);

  let searchInputRef: HTMLInputElement | undefined;
  let dialogRef: HTMLDivElement | undefined;
  let loadSeq = 0;

  const extractPrLabels = (pr: PrSummary): string[] =>
    extractNamedStrings((pr as PrSummary & { labels?: unknown }).labels, "name");

  const loadSavedViews = async () => {
    try {
      const res = await api.savedViewsList("prs");
      setSavedViews(res.views || []);
    } catch {
      setSavedViews([]);
    }
  };

  const hydratePrBatch = async (items: InboxPrRow[], seq: number, concurrency = 4) => {
    let cursor = 0;
    const worker = async () => {
      while (cursor < items.length) {
        if (seq !== loadSeq || !props.open) return;
        const idx = cursor++;
        const item = items[idx];
        await fetchPrInspectCached(item.ref, item.dir, { force: false });
      }
    };
    const count = Math.min(concurrency, items.length);
    await Promise.all(Array.from({ length: count }, () => worker()));
  };

  const loadAllPrs = async (force = false, opts?: { silent?: boolean }) => {
    const seq = ++loadSeq;
    if (!opts?.silent) setLoading(true);
    setErrors([]);
    const wsList = props.workspaces.length > 0 ? props.workspaces : [props.activeWorkspace || "main"];
    const targets: Array<{ ws: string; dir: string }> = [];
    const seenDirs = new Set<string>();
    for (const ws of wsList) {
      const dir = (props.workspaceDirs[ws] || ".").trim() || ".";
      if (seenDirs.has(dir)) continue;
      seenDirs.add(dir);
      targets.push({ ws, dir });
    }

    const nextRows: InboxPrRow[] = [];
    const nextErrs: string[] = [];

    await Promise.all(
      targets.map(async ({ ws, dir }) => {
        try {
          const res = await api.prsList(dir, force);
          if (res.error) {
            nextErrs.push(`${ws}: ${res.error}`);
            return;
          }
          for (const pr of res.prs || []) {
            const ref = prRefFromSummary(pr);
            nextRows.push({
              rowKey: `${dir}::${pr.number}`,
              workspace: ws,
              dir,
              pr,
              ref,
              labels: extractPrLabels(pr),
            });
          }
        } catch (err) {
          nextErrs.push(`${ws}: ${err instanceof Error ? err.message : "failed to load PRs"}`);
        }
      }),
    );

    if (seq !== loadSeq) return;
    nextRows.sort((a, b) => (b.pr.updated_at || "").localeCompare(a.pr.updated_at || ""));
    setRows(nextRows);
    setErrors(nextErrs);
    if (!opts?.silent) setLoading(false);

    // Background hydrate checks for rows missing summary check counts (bounded concurrency 4)
    const needsHydrate = nextRows
      .filter((r) => (r.pr.checks_total ?? 0) === 0 && !getCachedPr(prCacheKey(r.ref)))
      .slice(0, 12);
    if (needsHydrate.length > 0) {
      void hydratePrBatch(needsHydrate, seq, 4);
    }
  };

  const rowChecksTone = (item: InboxPrRow) =>
    prInboxChecksTone(getCachedPr(prCacheKey(item.ref)), item.pr);

  const rowChecksCounts = (item: InboxPrRow) =>
    prSummaryChecksCounts(getCachedPr(prCacheKey(item.ref)), item.pr);

  const hasPendingChecks = createMemo(() =>
    rows().some((item) => rowChecksCounts(item).pending > 0),
  );

  const filteredRows = createMemo(() => {
    const rawQ = query().trim().toLowerCase();
    const tokens = rawQ ? rawQ.split(/\s+/).filter(Boolean) : [];
    const st = stateFilter();
    const chk = checksFilter();
    const proj = projectFilter();

    return rows().filter((item) => {
      if (proj !== "all" && item.workspace !== proj) return false;
      if (st === "draft" && !item.pr.is_draft) return false;
      if (st === "open" && item.pr.is_draft) return false;
      if (chk !== "all" && rowChecksTone(item) !== chk) return false;

      for (const tok of tokens) {
        if (tok.startsWith("label:")) {
          const want = tok.slice(6);
          if (!want) continue;
          const matchesLabel =
            item.labels.some((l) => l.toLowerCase().includes(want)) ||
            item.pr.title.toLowerCase().includes(want) ||
            item.pr.head_ref.toLowerCase().includes(want);
          if (!matchesLabel) return false;
        } else if (tok.startsWith("author:")) {
          const want = tok.slice(7).replace(/^@/, "");
          if (want && !item.pr.author.toLowerCase().includes(want)) return false;
        } else if (tok.startsWith("branch:")) {
          const want = tok.slice(7);
          if (
            want &&
            !item.pr.head_ref.toLowerCase().includes(want) &&
            !item.pr.base_ref.toLowerCase().includes(want)
          ) {
            return false;
          }
        } else if (tok === "is:draft") {
          if (!item.pr.is_draft) return false;
        } else if (tok === "is:open") {
          if (item.pr.is_draft) return false;
        } else {
          const hay =
            `#${item.pr.number} ${item.pr.title} ${item.pr.author} ${item.pr.head_ref} ${item.pr.base_ref} ${item.workspace}`.toLowerCase();
          if (!hay.includes(tok)) return false;
        }
      }
      return true;
    });
  });

  const projectNames = createMemo(() => {
    const s = new Set<string>(props.workspaces);
    for (const r of rows()) s.add(r.workspace);
    return [...s].filter(Boolean);
  });

  // Load PRs + saved views when opened
  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setStatusMsg(null);
      setPendingAction(null);
      setConfirmBulkClose(false);
      setSelectedKeys(new Set<string>());
      setViewsDropdownOpen(false);
      void loadAllPrs(false);
      void loadSavedViews();
      requestAnimationFrame(() => searchInputRef?.focus());
    },
  );

  // Auto-poll every 10s while modal is open and any listed PR has checks_pending > 0
  createEffect(
    () => [props.open, hasPendingChecks()] as const,
    ([isOpen, pending]) => {
      if (!isOpen || !pending) return;
      const timer = window.setInterval(() => {
        if (!document.hidden) {
          void loadAllPrs(true, { silent: true });
        }
      }, 10_000);
      return () => window.clearInterval(timer);
    },
  );

  // Escape to close & window pointerup to finish drag-across-rows selection
  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }
      };
      const onUp = () => setDragMode("");
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("pointerup", onUp);
      return () => {
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("pointerup", onUp);
      };
    },
  );

  const applySavedView = (view: SavedViewRecord) => {
    try {
      const f = JSON.parse(view.filters_json) as Partial<PrSavedFilters>;
      setQuery(typeof f.query === "string" ? f.query : "");
      setStateFilter(f.state === "open" || f.state === "draft" ? f.state : "all");
      setChecksFilter(
        f.checks === "failing" || f.checks === "running" || f.checks === "passing" ? f.checks : "all",
      );
      setProjectFilter(typeof f.project === "string" && f.project ? f.project : "all");
    } catch {
      // ignore malformed filter JSON
    }
    setViewsDropdownOpen(false);
  };

  const handleSaveCurrentView = async () => {
    const name = newViewName().trim();
    if (!name || savingView()) return;
    setSavingView(true);
    try {
      const filters: PrSavedFilters = {
        query: query(),
        state: stateFilter(),
        checks: checksFilter(),
        project: projectFilter(),
      };
      await api.savedViewsUpsert({
        kind: "prs",
        name,
        filters_json: JSON.stringify(filters),
      });
      setNewViewName("");
      await loadSavedViews();
      setStatusMsg({ ok: true, text: `Saved view "${name}"` });
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : "Failed to save view" });
    } finally {
      setSavingView(false);
    }
  };

  const handleDeleteSavedView = async (id: string) => {
    try {
      await api.savedViewsDelete(id);
      await loadSavedViews();
    } catch {
      // ignore
    }
  };

  const runSpeedAction = async (item: InboxPrRow, action: "merge_clean" | "ready" | "close") => {
    if (busyRowAction()) return;
    setPendingAction(null);
    setBusyRowAction({ rowKey: item.rowKey, action });
    setStatusMsg(null);
    try {
      const res = await api.prMutate(item.pr.number, {
        dir: item.dir,
        action,
        method: "squash",
        strip_agent_credits: true,
      });
      if (res.ok) {
        setStatusMsg({
          ok: true,
          text:
            action === "merge_clean"
              ? `Merged PR #${item.pr.number}`
              : action === "ready"
                ? `Marked PR #${item.pr.number} ready`
                : `Closed PR #${item.pr.number}`,
        });
        await loadAllPrs(true, { silent: true });
      } else {
        setStatusMsg({ ok: false, text: res.error || `PR #${item.pr.number} ${action} failed` });
      }
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : "Action failed" });
    } finally {
      setBusyRowAction(null);
    }
  };

  const runRowCheckout = async (item: InboxPrRow) => {
    if (busyRowAction() || !props.onCheckoutPr) return;
    setBusyRowAction({ rowKey: item.rowKey, action: "checkout" });
    try {
      await Promise.resolve(props.onCheckoutPr(item.pr.number, item.dir));
    } finally {
      setBusyRowAction(null);
    }
  };

  const handleBulkCloseSelected = async () => {
    const keys = selectedKeys();
    if (keys.size === 0 || bulkBusy()) return;
    setConfirmBulkClose(false);
    const targets = rows().filter((r) => keys.has(r.rowKey));
    setBulkBusy(true);
    setStatusMsg(null);
    let okCount = 0;
    let failCount = 0;
    for (const item of targets) {
      try {
        const res = await api.prMutate(item.pr.number, { dir: item.dir, action: "close" });
        if (res.ok) okCount++;
        else failCount++;
      } catch {
        failCount++;
      }
    }
    setBulkBusy(false);
    setSelectedKeys(new Set<string>());
    setStatusMsg({
      ok: failCount === 0,
      text:
        failCount === 0
          ? `Closed ${okCount} pull ${okCount === 1 ? "request" : "requests"}.`
          : `Closed ${okCount} PRs (${failCount} failed).`,
    });
    await loadAllPrs(true, { silent: true });
  };

  const handleRowSelectPointerDown = (rowKey: string, e: PointerEvent) => {
    e.stopPropagation();
    const already = selectedKeys().has(rowKey);
    const mode = already ? "deselect" : "select";
    setDragMode(mode);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (mode === "select") next.add(rowKey);
      else next.delete(rowKey);
      return next;
    });
  };

  const handleRowPointerEnter = (rowKey: string) => {
    setHoveredKey(rowKey);
    const mode = dragMode();
    if (!mode) return;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (mode === "select") next.add(rowKey);
      else next.delete(rowKey);
      return next;
    });
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      return attachModalFocusTrap(dialogRef, { initialFocus: () => searchInputRef });
    },
  );

  return (
    <Show when={props.open}>
      <div
        class="ql-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          ref={(el) => (dialogRef = el)}
          class="ql-modal"
          style="width:min(920px,94vw);max-height:84vh;display:flex;flex-direction:column;overflow:hidden;"
          role="dialog"
          aria-modal="true"
          aria-label="Pull Requests Inbox"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div class="proj-modal-head">
            <div style="display:flex;align-items:center;gap:8px;">
              <IconGitPr size={15} />
              <strong style="font-size:14px;color:var(--text);">Pull Requests Inbox</strong>
              <span class="tp-tag">{filteredRows().length} shown</span>
              <span class="ql-tab-hint">Drag across row checkboxes for bulk Close</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              {/* Saved Views Dropdown */}
              <div style="position:relative;">
                <button
                  type="button"
                  class={`mini-btn ${viewsDropdownOpen() ? "active-pill" : ""}`}
                  style="display:inline-flex;align-items:center;gap:4px;"
                  onClick={() => setViewsDropdownOpen((v) => !v)}
                >
                  <IconBookmark size={11} />
                  <span>Saved Views ({savedViews().length})</span>
                </button>
                <Show when={viewsDropdownOpen()}>
                  <div
                    style="position:absolute;right:0;top:100%;margin-top:4px;width:250px;background:var(--surface-elevated, var(--surface));border:1px solid var(--border-strong, var(--border));border-radius:8px;box-shadow:0 10px 28px rgba(0,0,0,0.45);padding:8px;z-index:20;display:flex;flex-direction:column;gap:6px;"
                  >
                    <form
                      style="display:flex;gap:4px;"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSaveCurrentView();
                      }}
                    >
                      <input
                        class="settings-path-input slim"
                        style="flex:1;height:24px;font-size:11px;"
                        placeholder="Save current view as…"
                        value={newViewName()}
                        onInput={(e) => setNewViewName(e.currentTarget.value)}
                      />
                      <button
                        type="submit"
                        class="primary-btn"
                        style="height:24px;padding:0 8px;font-size:11px;"
                        disabled={savingView() || !newViewName().trim()}
                      >
                        Save
                      </button>
                    </form>
                    <Show
                      when={savedViews().length > 0}
                      fallback={
                        <div style="font-size:11px;color:var(--text-dim);padding:4px 2px;">
                          No saved views yet.
                        </div>
                      }
                    >
                      <For each={savedViews()} keyed={(v) => v.id}>
                        {(view) => (
                          <div style="display:flex;align-items:center;gap:4px;">
                            <button
                              type="button"
                              class="mini-btn"
                              style="flex:1;text-align:left;justify-content:flex-start;"
                              onClick={() => applySavedView(view())}
                            >
                              {view().name}
                            </button>
                            <button
                              type="button"
                              class="icon-btn"
                              style="width:22px;height:22px;"
                              title="Delete view"
                              onClick={() => void handleDeleteSavedView(view().id)}
                            >
                              ×
                            </button>
                          </div>
                        )}
                      </For>
                    </Show>
                  </div>
                </Show>
              </div>

              <Show when={hasPendingChecks()}>
                <span class="pr-live-poll-tag" title="Auto-updating pending CI checks every 10s">
                  <span class="pr-live-poll-dot" aria-hidden="true" />
                  <span>Live</span>
                </span>
              </Show>
              <button
                type="button"
                class="mini-btn pr-inline-spinner-btn"
                disabled={loading()}
                onClick={() => void loadAllPrs(true)}
              >
                <Show when={loading()} fallback="↻">
                  <Spinner size={11} />
                </Show>
                <span>{loading() ? "Refreshing…" : "Refresh"}</span>
              </button>
              <button type="button" class="icon-btn" title="Close (Esc)" aria-label="Close Pull Requests Inbox" onClick={() => props.onClose()}>
                ×
              </button>
            </div>
          </div>

          {/* Search & Filter Pills Bar */}
          <div style="padding:10px 14px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:8px;background:var(--surface);">
            <div style="position:relative;display:flex;align-items:center;">
              <span style="position:absolute;left:10px;opacity:0.55;pointer-events:none;display:inline-flex;">
                <IconSearch size={13} />
              </span>
              <input
                ref={searchInputRef}
                class="settings-path-input"
                style="width:100%;padding-left:30px;height:32px;font-size:12.5px;"
                type="text"
                placeholder="Search PRs, author, branch, or label:... (e.g. author:alice is:draft)"
                value={query()}
                onInput={(e) => setQuery(e.currentTarget.value)}
              />
            </div>

            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:11px;">
              <PrFilterPillGroup
                label="State:"
                value={stateFilter()}
                options={[
                  { id: "all", label: "All" },
                  { id: "open", label: "Open" },
                  { id: "draft", label: "Draft" },
                ]}
                onChange={setStateFilter}
              />
              <PrFilterPillGroup
                label="Checks:"
                value={checksFilter()}
                options={[
                  { id: "all", label: "All" },
                  { id: "failing", label: "✕ Failing" },
                  { id: "running", label: "⋯ Running" },
                  { id: "passing", label: "✓ Passing" },
                ]}
                onChange={setChecksFilter}
              />

              {/* Project filter */}
              <Show when={projectNames().length > 1}>
                <div style="display:inline-flex;align-items:center;gap:4px;">
                  <span style="color:var(--text-dim);">Project:</span>
                  <select
                    class="settings-path-input slim"
                    style="height:24px;font-size:11px;padding:0 6px;"
                    value={projectFilter()}
                    onChange={(e) => setProjectFilter(e.currentTarget.value)}
                  >
                    <option value="all">All projects</option>
                    <For each={projectNames()}>{(p) => <option value={p}>{p}</option>}</For>
                  </select>
                </div>
              </Show>
            </div>
          </div>

          {/* Bulk Close Action Bar (when rows are selected via drag or click) */}
          <Show when={selectedKeys().size > 0}>
            <div style="display:flex;align-items:center;gap:8px;padding:7px 14px;background:rgba(251,113,133,0.1);border-bottom:1px solid rgba(251,113,133,0.3);font-size:12px;">
              <strong>
                {selectedKeys().size} PR{selectedKeys().size === 1 ? "" : "s"} selected
              </strong>
              <span class="spacer" />
              <button
                type="button"
                class="mini-btn"
                onClick={() => {
                  setConfirmBulkClose(false);
                  setSelectedKeys(new Set<string>());
                }}
              >
                Clear
              </button>
              <PrConfirmAction
                confirming={confirmBulkClose()}
                disabled={bulkBusy()}
                busy={bulkBusy()}
                busyLabel="Closing…"
                triggerLabel={`Bulk Close (${selectedKeys().size})`}
                triggerClass="primary-btn"
                triggerStyle="background:#e11d48;border-color:#e11d48;height:26px;padding:0 10px;font-size:11.5px;"
                confirmLabel={`Confirm Close ${selectedKeys().size} PRs?`}
                confirmClass="primary-btn"
                confirmStyle="background:#e11d48;border-color:#e11d48;height:26px;padding:0 10px;font-size:11.5px;"
                onRequest={() => setConfirmBulkClose(true)}
                onConfirm={() => void handleBulkCloseSelected()}
                onCancel={() => setConfirmBulkClose(false)}
              />
            </div>
          </Show>

          {/* Feedback / Errors */}
          <Show when={statusMsg()}>
            {(fb) => (
              <div
                class={`pr-peek-banner ${fb().ok ? "ok" : "err"}`}
                style="margin:0;border-radius:0;"
              >
                {fb().text}
              </div>
            )}
          </Show>
          <Show when={errors().length > 0 && rows().length === 0}>
            <div style="padding:12px 14px;font-size:12px;color:var(--text-dim);">
              {errors().join(" · ")}
            </div>
          </Show>

          {/* PR Rows */}
          <div style="flex:1;min-height:220px;overflow:auto;padding:8px 12px;display:flex;flex-direction:column;gap:6px;user-select:none;">
            <Show
              when={!loading() || rows().length > 0}
              fallback={
                <div class="files-empty" style="display:inline-flex;align-items:center;gap:8px;justify-content:center;width:100%;">
                  <Spinner size={14} />
                  <span class="shimmer-text">Loading pull requests across workspaces…</span>
                </div>
              }
            >
              <Show
                when={filteredRows().length > 0}
                fallback={
                  <div class="files-empty">
                    No pull requests match your current filters.
                  </div>
                }
              >
                <For each={filteredRows()} keyed={(r) => r.rowKey}>
                  {(item) => {
                    const selected = () => selectedKeys().has(item().rowKey);
                    const hovered = () => hoveredKey() === item().rowKey;
                    const rowBusyAct = () =>
                      busyRowAction()?.rowKey === item().rowKey ? busyRowAction()!.action : null;
                    const busy = () => rowBusyAct() !== null;
                    const tone = () => rowChecksTone(item());
                    const counts = () => rowChecksCounts(item());
                    return (
                      <div
                        role="button"
                        tabindex={0}
                        style={`display:flex;align-items:center;gap:10px;padding:9px 11px;border-radius:8px;border:1px solid ${selected() ? "rgba(251,113,133,0.55)" : "var(--border)"};background:${selected() ? "rgba(251,113,133,0.08)" : hovered() ? "rgba(255,255,255,0.04)" : "var(--surface)"};cursor:pointer;transition:background 100ms ease;`}
                        onPointerEnter={() => handleRowPointerEnter(item().rowKey)}
                        onPointerLeave={() => {
                          if (hoveredKey() === item().rowKey) setHoveredKey("");
                        }}
                        onClick={() => {
                          props.onOpenPr(item().ref, item().dir);
                          props.onClose();
                        }}
                        onKeyDown={(e) => {
                          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            props.onOpenPr(item().ref, item().dir);
                            props.onClose();
                          }
                        }}
                      >
                        {/* Drag-select checkbox handle */}
                        <div
                          title="Click or drag across rows to bulk-select for Close"
                          style="display:flex;align-items:center;justify-content:center;width:22px;height:28px;flex-shrink:0;cursor:ns-resize;"
                          onPointerDown={(e) => handleRowSelectPointerDown(item().rowKey, e)}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={selected()}
                            onChange={() => {}}
                            style="pointer-events:none;"
                          />
                        </div>

                        {/* Main PR info */}
                        <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;">
                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            <span class="pr-num" style="font-family:var(--mono);font-size:12px;">
                              #{item().pr.number}
                            </span>
                            <strong style="font-size:12.5px;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:440px;">
                              {item().pr.title}
                            </strong>
                            <span
                              class={`status-pill ${item().pr.is_draft ? "st-muted" : "st-ok"}`}
                              style="font-size:10px;"
                            >
                              {item().pr.is_draft ? "Draft" : "Open"}
                            </span>
                            <Show when={tone() !== "none"}>
                              <span
                                class={`conn-badge ${tone() === "passing" ? "ok" : tone() === "failing" ? "err" : "warn"}`}
                                style="display:inline-flex;align-items:center;gap:4px;"
                              >
                                <Show when={tone() === "running"}>
                                  <Spinner size={10} />
                                </Show>
                                <span>
                                  {tone() === "passing"
                                    ? counts().total > 0
                                      ? `✓ ${counts().passed}/${counts().total}`
                                      : "✓ Passing"
                                    : tone() === "failing"
                                      ? counts().failed > 0
                                        ? `✕ ${counts().failed} failed`
                                        : "✕ Failing"
                                      : counts().total > 0
                                        ? `${counts().passed}/${counts().total} running`
                                        : "Running"}
                                </span>
                              </span>
                            </Show>
                            <For each={item().labels.slice(0, 3)}>
                              {(lbl) => (
                                <span class="tp-tag" style="font-size:10px;opacity:0.88;">
                                  {lbl}
                                </span>
                              )}
                            </For>
                          </div>
                          <div style="display:flex;align-items:center;gap:8px;font-size:11px;color:var(--text-dim);flex-wrap:wrap;">
                            <span class="tp-tag">{item().workspace}</span>
                            <span style="font-family:var(--mono);">
                              {item().pr.head_ref} → {item().pr.base_ref}
                            </span>
                            <span>@{item().pr.author}</span>
                            <Show when={item().pr.updated_at}>
                              <span>{item().pr.updated_at.slice(0, 10)}</span>
                            </Show>
                          </div>
                        </div>

                        {/* Hover Speed Actions */}
                        <div
                          style={`display:flex;align-items:center;gap:4px;flex-shrink:0;opacity:${hovered() || busy() || pendingAction()?.rowKey === item().rowKey ? 1 : 0.35};transition:opacity 100ms ease;`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Show
                            when={pendingAction()?.rowKey === item().rowKey}
                            fallback={
                              <>
                                <Show when={item().pr.is_draft}>
                                  <button
                                    type="button"
                                    class="mini-btn active-pill pr-inline-spinner-btn"
                                    disabled={Boolean(busyRowAction())}
                                    title="Mark pull request ready for review"
                                    onClick={() => void runSpeedAction(item(), "ready")}
                                  >
                                    <Show when={rowBusyAct() === "ready"}>
                                      <Spinner size={10} />
                                    </Show>
                                    <span>{rowBusyAct() === "ready" ? "Ready…" : "Ready"}</span>
                                  </button>
                                </Show>
                                <Show when={!item().pr.is_draft}>
                                  <button
                                    type="button"
                                    class="mini-btn pr-inline-spinner-btn"
                                    disabled={Boolean(busyRowAction())}
                                    title="Squash merge PR (stripping AI credits)"
                                    onClick={() =>
                                      setPendingAction({ rowKey: item().rowKey, action: "merge_clean" })
                                    }
                                  >
                                    <Show when={rowBusyAct() === "merge_clean"}>
                                      <Spinner size={10} />
                                    </Show>
                                    <span>{rowBusyAct() === "merge_clean" ? "Merging…" : "Merge"}</span>
                                  </button>
                                </Show>
                                <button
                                  type="button"
                                  class="mini-btn danger-text pr-inline-spinner-btn"
                                  disabled={Boolean(busyRowAction())}
                                  title="Close PR"
                                  onClick={() =>
                                    setPendingAction({ rowKey: item().rowKey, action: "close" })
                                  }
                                >
                                  <Show when={rowBusyAct() === "close"}>
                                    <Spinner size={10} />
                                  </Show>
                                  <span>{rowBusyAct() === "close" ? "Closing…" : "Close"}</span>
                                </button>
                              </>
                            }
                          >
                            <button
                              type="button"
                              class="mini-btn pr-inline-spinner-btn"
                              style={`background:${pendingAction()?.action === "close" ? "var(--err)" : "var(--ok)"};color:#fff;border-color:transparent;font-weight:600;`}
                              disabled={Boolean(busyRowAction())}
                              onClick={() => {
                                const act = pendingAction()?.action;
                                if (act) void runSpeedAction(item(), act);
                              }}
                            >
                              <Show when={busy()}>
                                <Spinner size={10} />
                              </Show>
                              <span>
                                {rowBusyAct() === "close"
                                  ? "Closing…"
                                  : rowBusyAct() === "merge_clean"
                                    ? "Merging…"
                                    : pendingAction()?.action === "close"
                                      ? "Confirm Close?"
                                      : "Confirm Merge?"}
                              </span>
                            </button>
                            <button
                              type="button"
                              class="mini-btn"
                              disabled={Boolean(busyRowAction())}
                              onClick={() => setPendingAction(null)}
                            >
                              Cancel
                            </button>
                          </Show>
                          <Show when={props.onCheckoutPr}>
                            <button
                              type="button"
                              class="mini-btn pr-inline-spinner-btn"
                              disabled={Boolean(busyRowAction())}
                              title="Checkout PR locally"
                              onClick={() => void runRowCheckout(item())}
                            >
                              <Show when={rowBusyAct() === "checkout"}>
                                <Spinner size={10} />
                              </Show>
                              <span>{rowBusyAct() === "checkout" ? "Checkout…" : "Checkout"}</span>
                            </button>
                          </Show>
                          <Show when={props.onSendPrompt}>
                            <button
                              type="button"
                              class="mini-btn"
                              title="Ask agent to review this PR"
                              onClick={() => {
                                props.onSendPrompt?.(
                                  `Review PR #${item().pr.number}: "${item().pr.title}" (${item().pr.head_ref} → ${item().pr.base_ref}, ${item().pr.url}).`,
                                );
                                props.onClose();
                              }}
                            >
                              Ask AI
                            </button>
                          </Show>
                          <Show when={safeHttpUrl(item().pr.url)}>
                            {(safeUrl) => (
                              <button
                                type="button"
                                class="icon-btn"
                                title="Open in browser"
                                onClick={() => openInExternalBrowser(safeUrl())}
                              >
                                ↗
                              </button>
                            )}
                          </Show>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </Show>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}
