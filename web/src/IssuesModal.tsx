import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { attachModalFocusTrap } from "./modalFocus";
import { IconLink, IconSearch } from "./icons";
import { RichText } from "./markdown";
import { isSpellCheckEnabled } from "./spellcheck";
import { openInExternalBrowser } from "./PrCard";
import type { IssueSummary } from "./types";
import { safeHttpUrl } from "./urlSafety";

export interface IssuesModalProps {
  open: boolean;
  dir: string;
  activeRunId?: string;
  onClose: () => void;
  onStartThreadWithIssue: (prompt: string, title: string) => void;
}

interface IssueDetailState {
  issue: any;
  linked_threads: { run_id: string; title: string }[];
  error?: string;
}

export function IssuesModal(props: IssuesModalProps) {
  const [issues, setIssues] = createSignal<IssueSummary[]>([]);
  const [listLoading, setListLoading] = createSignal(false);
  const [listError, setListError] = createSignal("");

  // Filters
  const [search, setSearch] = createSignal("");
  const [stateFilter, setStateFilter] = createSignal<"all" | "open" | "closed">("all");
  const [sourceFilter, setSourceFilter] = createSignal<string>("all");
  const [labelFilter, setLabelFilter] = createSignal<string>("all");

  // Selection & Detail
  const [selectedIssue, setSelectedIssue] = createSignal<IssueSummary | null>(null);
  const [detail, setDetail] = createSignal<IssueDetailState | null>(null);
  const [detailLoading, setDetailLoading] = createSignal(false);

  // Mutations
  const [busy, setBusy] = createSignal(false);
  const [confirmClose, setConfirmClose] = createSignal(false);
  const [feedback, setFeedback] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [commentBody, setCommentBody] = createSignal("");
  const [newLabel, setNewLabel] = createSignal("");
  const [newAssignee, setNewAssignee] = createSignal("");

  let searchRef: HTMLInputElement | undefined;
  let dialogRef: HTMLDivElement | undefined;
  let listSeq = 0;
  let detailSeq = 0;

  const issueIdKey = (it: IssueSummary) => `${it.source || "github"}:${it.key || it.number}`;

  const loadDetail = async (it: IssueSummary, opts?: { preserveFeedback?: boolean }) => {
    const seq = ++detailSeq;
    setSelectedIssue(it);
    setDetail(null);
    setConfirmClose(false);
    if (!opts?.preserveFeedback) setFeedback(null);
    setDetailLoading(true);
    try {
      const res = await api.issueDetail(String(it.number || it.key || ""), it.dir || props.dir);
      if (seq !== detailSeq) return;
      if (res.ok && res.issue) {
        setDetail({
          issue: res.issue,
          linked_threads: res.linked_threads || [],
        });
      } else {
        setDetail({
          issue: {
            number: it.number,
            title: it.title,
            body: "",
            state: it.state,
            url: it.url,
            author: { login: it.author },
            labels: (it.labels || []).map((name) => ({ name })),
            assignees: [],
            comments: [],
          },
          linked_threads: res.linked_threads || [],
          error: res.error,
        });
      }
    } catch (err) {
      if (seq !== detailSeq) return;
      setDetail({
        issue: {
          number: it.number,
          title: it.title,
          body: "",
          state: it.state,
          url: it.url,
          author: { login: it.author },
          labels: (it.labels || []).map((name) => ({ name })),
          assignees: [],
          comments: [],
        },
        linked_threads: [],
        error: err instanceof Error ? err.message : "Could not load full issue details",
      });
    } finally {
      if (seq === detailSeq) setDetailLoading(false);
    }
  };

  const loadIssues = async () => {
    const seq = ++listSeq;
    const reqDir = props.dir;
    setListLoading(true);
    setListError("");
    try {
      const res = await api.issuesList(reqDir);
      if (seq !== listSeq) return;
      if (res.error && (!res.items || res.items.length === 0)) {
        setListError(res.error);
      }
      const items = res.items || [];
      setIssues(items);
      const cur = selectedIssue();
      if (cur) {
        const match = items.find((x) => issueIdKey(x) === issueIdKey(cur));
        if (match) void loadDetail(match);
        else {
          setSelectedIssue(null);
          setDetail(null);
        }
      } else if (items.length > 0) {
        void loadDetail(items[0]);
      }
    } catch (err) {
      if (seq !== listSeq) return;
      setListError(err instanceof Error ? err.message : "Failed to load issues");
      setIssues([]);
    } finally {
      if (seq === listSeq) setListLoading(false);
    }
  };

  const allSources = createMemo(() => {
    const s = new Set<string>();
    for (const it of issues()) {
      s.add((it.source || "github").toLowerCase());
    }
    return [...s].sort();
  });

  const allLabels = createMemo(() => {
    const s = new Set<string>();
    for (const it of issues()) {
      for (const l of it.labels || []) {
        if (l) s.add(l);
      }
    }
    return [...s].sort((a, b) => a.localeCompare(b));
  });

  const filteredIssues = createMemo(() => {
    const q = search().trim().toLowerCase();
    const st = stateFilter();
    const src = sourceFilter();
    const lbl = labelFilter();
    return issues().filter((it) => {
      const normState = (it.state || "open").toLowerCase();
      if (st === "open" && (normState === "closed" || normState === "done" || normState === "completed")) {
        return false;
      }
      if (st === "closed" && normState !== "closed" && normState !== "done" && normState !== "completed") {
        return false;
      }
      if (src !== "all" && (it.source || "github").toLowerCase() !== src) return false;
      if (lbl !== "all" && !(it.labels || []).includes(lbl)) return false;
      if (q) {
        const hay =
          `#${it.number} ${it.key || ""} ${it.title} ${it.author} ${(it.labels || []).join(" ")} ${it.source || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  const detailLabels = createMemo<string[]>(() => {
    const raw = detail()?.issue?.labels;
    if (!Array.isArray(raw)) return selectedIssue()?.labels || [];
    return raw.map((l: any) => String(l?.name || l || "")).filter(Boolean);
  });

  const detailAssignees = createMemo<string[]>(() => {
    const raw = detail()?.issue?.assignees;
    if (!Array.isArray(raw)) return [];
    return raw.map((a: any) => String(a?.login || a || "")).filter(Boolean);
  });

  const detailComments = createMemo<Array<{ author: string; body: string; createdAt: string }>>(() => {
    const raw = detail()?.issue?.comments;
    if (!Array.isArray(raw)) return [];
    return raw.map((c: any) => ({
      author: c?.author?.login || c?.author || "ghost",
      body: String(c?.body || ""),
      createdAt: String(c?.createdAt || ""),
    }));
  });

  const detailState = createMemo(() =>
    String(detail()?.issue?.state || selectedIssue()?.state || "OPEN").toUpperCase(),
  );

  // Clear selection when repository dir changes
  createEffect(
    () => props.dir,
    () => {
      detailSeq += 1;
      setSelectedIssue(null);
      setDetail(null);
      setConfirmClose(false);
      setFeedback(null);
    },
  );

  // Load when modal opens
  createEffect(
    () => [props.open, props.dir] as const,
    ([isOpen]) => {
      if (!isOpen) return;
      setConfirmClose(false);
      setFeedback(null);
      void loadIssues();
      requestAnimationFrame(() => searchRef?.focus());
    },
  );

  // Escape closes modal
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
      window.addEventListener("keydown", onKey, true);
      const cleanupTrap = attachModalFocusTrap(dialogRef, { initialFocus: () => searchRef });
      return () => {
        window.removeEventListener("keydown", onKey, true);
        cleanupTrap();
      };
    },
  );

  const runIssueMutation = async (
    action: string,
    opts?: { body?: string; value?: string; okMsg?: string },
  ): Promise<boolean> => {
    const sel = selectedIssue();
    if (!sel || busy()) return false;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.issueMutate({
        dir: sel.dir || props.dir,
        number: String(sel.number || sel.key || ""),
        action,
        body: opts?.body || "",
        value: opts?.value || "",
        run_id: action === "link" ? props.activeRunId || "" : "",
        title: sel.title,
        url: sel.url,
      });
      if (res.ok) {
        setConfirmClose(false);
        setFeedback({ ok: true, text: opts?.okMsg || `Issue ${action} succeeded` });
        await loadDetail(sel, { preserveFeedback: true });
        if (action === "close" || action === "reopen" || action === "add_label" || action === "remove_label") {
          void loadIssues();
        }
        return true;
      } else {
        setFeedback({ ok: false, text: res.error || `Issue ${action} failed` });
        return false;
      }
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : `Issue ${action} failed` });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleStartThread = () => {
    const sel = selectedIssue();
    if (!sel) return;
    const iss = detail()?.issue;
    const numLabel = sel.key || `#${sel.number}`;
    const bodyText = String(iss?.body || "").trim();
    const lbls = detailLabels();
    const prompt = [
      `Work on issue ${numLabel}: ${sel.title}`,
      sel.url ? `URL: ${sel.url}` : "",
      lbls.length > 0 ? `Labels: ${lbls.join(", ")}` : "",
      bodyText ? `\nIssue description:\n${bodyText.slice(0, 6000)}` : "",
      "\nInvestigate the codebase, propose a concise plan, implement the fix, and verify with tests.",
    ]
      .filter(Boolean)
      .join("\n");
    props.onStartThreadWithIssue(prompt, `${numLabel} ${sel.title}`);
    props.onClose();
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
          ref={(el) => (dialogRef = el)}
          class="ql-modal"
          style="width:min(1040px,95vw);height:min(84vh,780px);display:flex;flex-direction:column;overflow:hidden;"
          role="dialog"
          aria-modal="true"
          aria-label="Issues Browser"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div class="proj-modal-head">
            <div style="display:flex;align-items:center;gap:8px;">
              <strong style="font-size:14px;color:var(--text);">Issues Browser</strong>
              <span class="tp-tag">{filteredIssues().length} issues</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <button
                type="button"
                class="mini-btn"
                disabled={listLoading()}
                onClick={() => void loadIssues()}
              >
                {listLoading() ? "Refreshing…" : "↻ Refresh"}
              </button>
              <button type="button" class="icon-btn" title="Close (Esc)" onClick={() => props.onClose()}>
                ×
              </button>
            </div>
          </div>

          {/* Two-Pane Body */}
          <div style="display:flex;flex:1;min-height:0;overflow:hidden;">
            {/* LEFT PANE: Search, Filters, Issue Rows */}
            <div style="width:360px;flex-shrink:0;border-right:1px solid var(--border);display:flex;flex-direction:column;min-height:0;background:var(--surface);">
              <div style="padding:8px 10px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:6px;">
                <div style="position:relative;display:flex;align-items:center;">
                  <span style="position:absolute;left:9px;opacity:0.55;pointer-events:none;display:inline-flex;">
                    <IconSearch size={12} />
                  </span>
                  <input
                    ref={searchRef}
                    class="settings-path-input slim"
                    style="width:100%;padding-left:28px;height:28px;"
                    type="text"
                    placeholder="Search issues, #number, author, label…"
                    value={search()}
                    onInput={(e) => setSearch(e.currentTarget.value)}
                  />
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;font-size:11px;">
                  {(["all", "open", "closed"] as const).map((st) => (
                    <button
                      type="button"
                      class={`mini-btn ${stateFilter() === st ? "active-pill" : ""}`}
                      onClick={() => setStateFilter(st)}
                    >
                      {st[0].toUpperCase() + st.slice(1)}
                    </button>
                  ))}
                  <Show when={allSources().length > 1}>
                    <select
                      class="settings-path-input slim"
                      style="height:22px;font-size:10.5px;padding:0 4px;"
                      value={sourceFilter()}
                      onChange={(e) => setSourceFilter(e.currentTarget.value)}
                    >
                      <option value="all">All sources</option>
                      <For each={allSources()}>{(s) => <option value={s}>{s}</option>}</For>
                    </select>
                  </Show>
                  <Show when={allLabels().length > 0}>
                    <select
                      class="settings-path-input slim"
                      style="height:22px;font-size:10.5px;padding:0 4px;max-width:130px;"
                      value={labelFilter()}
                      onChange={(e) => setLabelFilter(e.currentTarget.value)}
                    >
                      <option value="all">All labels</option>
                      <For each={allLabels()}>{(l) => <option value={l}>{l}</option>}</For>
                    </select>
                  </Show>
                </div>
              </div>

              <div style="flex:1;overflow:auto;padding:6px;display:flex;flex-direction:column;gap:4px;">
                <Show
                  when={!listLoading() || issues().length > 0}
                  fallback={<div class="files-empty">Loading issues…</div>}
                >
                  <Show
                    when={!listError() || issues().length > 0}
                    fallback={<div class="files-empty">{listError()}</div>}
                  >
                    <Show
                      when={filteredIssues().length > 0}
                      fallback={<div class="files-empty">No matching issues.</div>}
                    >
                      <For each={filteredIssues()} keyed={(it) => issueIdKey(it)}>
                        {(it) => {
                          const isSel = () =>
                            selectedIssue() !== null && issueIdKey(selectedIssue()!) === issueIdKey(it());
                          const isClosed = () => (it().state || "").toLowerCase() === "closed";
                          return (
                            <button
                              type="button"
                              style={`text-align:left;padding:8px 10px;border-radius:7px;border:1px solid ${isSel() ? "var(--accent)" : "var(--border)"};background:${isSel() ? "rgba(125,211,252,0.09)" : "transparent"};cursor:pointer;display:flex;flex-direction:column;gap:4px;color:var(--text);`}
                              onClick={() => void loadDetail(it())}
                            >
                              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                                <span style="font-family:var(--mono);font-size:11px;color:var(--text-dim);">
                                  {it().key || `#${it().number}`}
                                </span>
                                <span class={`status-pill ${isClosed() ? "st-muted" : "st-ok"}`} style="font-size:9.5px;">
                                  {it().state || "open"}
                                </span>
                                <Show when={it().source}>
                                  <span class="tp-tag" style="font-size:9.5px;">
                                    {it().source}
                                  </span>
                                </Show>
                              </div>
                              <div style="font-size:12px;font-weight:500;line-height:1.35;">
                                {it().title}
                              </div>
                              <Show when={(it().labels?.length ?? 0) > 0}>
                                <div style="display:flex;gap:3px;flex-wrap:wrap;">
                                  <For each={it().labels.slice(0, 4)}>
                                    {(l) => (
                                      <span class="tp-tag" style="font-size:9.5px;">
                                        {l}
                                      </span>
                                    )}
                                  </For>
                                </div>
                              </Show>
                              <div style="display:flex;align-items:center;gap:6px;font-size:10.5px;color:var(--text-dim);">
                                <Show when={it().author}>
                                  <span>@{it().author}</span>
                                </Show>
                                <Show when={it().updated_at}>
                                  <span>{it().updated_at.slice(0, 10)}</span>
                                </Show>
                              </div>
                            </button>
                          );
                        }}
                      </For>
                    </Show>
                  </Show>
                </Show>
              </div>
            </div>

            {/* RIGHT PANE: Full Issue Detail, Metadata Editors, Timeline, Thread Actions */}
            <div style="flex:1;min-width:0;display:flex;flex-direction:column;overflow:auto;padding:14px 16px;gap:12px;">
              <Show
                when={selectedIssue()}
                fallback={<div class="files-empty">Select an issue on the left to inspect details.</div>}
              >
                {(sel) => (
                  <>
                    {/* Issue Title & Primary Actions */}
                    <div style="display:flex;flex-direction:column;gap:8px;border-bottom:1px solid var(--border);padding-bottom:10px;">
                      <div style="display:flex;align-items:flex-start;gap:8px;flex-wrap:wrap;">
                        <span class={`status-pill ${detailState() === "CLOSED" ? "st-muted" : "st-ok"}`}>
                          {detailState()}
                        </span>
                        <span style="font-family:var(--mono);font-size:12.5px;color:var(--text-dim);">
                          {sel().key || `#${sel().number}`}
                        </span>
                        <h3 style="margin:0;font-size:15px;flex:1;min-width:200px;color:var(--text);">
                          {detail()?.issue?.title || sel().title}
                        </h3>
                        <Show when={safeHttpUrl(sel().url)}>
                          {(safeUrl) => (
                            <button
                              type="button"
                              class="mini-btn"
                              onClick={() => openInExternalBrowser(safeUrl())}
                            >
                              Open ↗
                            </button>
                          )}
                        </Show>
                      </div>

                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <button
                          type="button"
                          class="primary-btn"
                          style="height:28px;padding:0 12px;font-size:12px;"
                          onClick={handleStartThread}
                        >
                          Start thread from issue →
                        </button>
                        <button
                          type="button"
                          class="mini-btn"
                          style="display:inline-flex;align-items:center;gap:4px;"
                          disabled={busy() || !props.activeRunId}
                          title={
                            props.activeRunId
                              ? `Link to active thread ${props.activeRunId}`
                              : "Open a thread first to link this issue"
                          }
                          onClick={() =>
                            void runIssueMutation("link", {
                              okMsg: `Linked issue #${sel().number} to current thread`,
                            })
                          }
                        >
                          <IconLink size={11} />
                          <span>Link to current thread</span>
                        </button>
                        <Show
                          when={detailState() !== "CLOSED" && confirmClose()}
                          fallback={
                            <button
                              type="button"
                              class={`mini-btn ${detailState() === "CLOSED" ? "active-pill" : "danger-text"}`}
                              disabled={busy()}
                              onClick={() => {
                                if (detailState() === "CLOSED") {
                                  void runIssueMutation("reopen", { okMsg: "Issue reopened" });
                                } else {
                                  setConfirmClose(true);
                                }
                              }}
                            >
                              {detailState() === "CLOSED" ? "Reopen Issue" : "Close Issue"}
                            </button>
                          }
                        >
                          <span style="display:inline-flex;align-items:center;gap:4px;">
                            <button
                              type="button"
                              class="mini-btn"
                              style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                              disabled={busy()}
                              onClick={() =>
                                void runIssueMutation("close", { okMsg: "Issue closed" })
                              }
                            >
                              Confirm Close?
                            </button>
                            <button
                              type="button"
                              class="mini-btn"
                              disabled={busy()}
                              onClick={() => setConfirmClose(false)}
                            >
                              Cancel
                            </button>
                          </span>
                        </Show>
                      </div>

                      <Show when={(detail()?.linked_threads?.length ?? 0) > 0}>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;">
                          <span style="color:var(--text-dim);">Linked threads:</span>
                          <For each={detail()!.linked_threads}>
                            {(lt) => (
                              <span class="tp-tag">{lt.title || lt.run_id.slice(0, 8)}</span>
                            )}
                          </For>
                        </div>
                      </Show>
                    </div>

                    <Show when={feedback()}>
                      {(fb) => (
                        <div class={`pr-peek-banner ${fb().ok ? "ok" : "err"}`} style="margin:0;">
                          {fb().text}
                        </div>
                      )}
                    </Show>

                    <Show when={detailLoading()}>
                      <div class="files-empty">Loading full issue details…</div>
                    </Show>

                    {/* Labels & Assignees Editors */}
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:10px;border:1px solid var(--border);border-radius:8px;background:var(--surface);">
                      <div style="display:flex;flex-direction:column;gap:5px;">
                        <span style="font-size:11px;color:var(--text-dim);">Labels</span>
                        <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                          <For each={detailLabels()}>
                            {(lbl) => (
                              <span class="tp-tag" style="display:inline-flex;align-items:center;gap:3px;">
                                <span>{lbl}</span>
                                <button
                                  type="button"
                                  style="background:none;border:none;color:inherit;cursor:pointer;padding:0 2px;"
                                  title={`Remove ${lbl}`}
                                  onClick={() => void runIssueMutation("remove_label", { value: lbl })}
                                >
                                  ×
                                </button>
                              </span>
                            )}
                          </For>
                          <form
                            style="display:inline-flex;gap:4px;"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const v = newLabel().trim();
                              if (!v) return;
                              void runIssueMutation("add_label", { value: v }).then((ok) => {
                                if (ok) setNewLabel("");
                              });
                            }}
                          >
                            <input
                              class="settings-path-input slim"
                              style="width:110px;height:22px;font-size:11px;"
                              placeholder="+ label…"
                              value={newLabel()}
                              onInput={(e) => setNewLabel(e.currentTarget.value)}
                            />
                          </form>
                        </div>
                      </div>

                      <div style="display:flex;flex-direction:column;gap:5px;">
                        <span style="font-size:11px;color:var(--text-dim);">Assignees</span>
                        <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
                          <For each={detailAssignees()}>
                            {(asg) => (
                              <span class="tp-tag" style="display:inline-flex;align-items:center;gap:3px;">
                                <span>@{asg}</span>
                                <button
                                  type="button"
                                  style="background:none;border:none;color:inherit;cursor:pointer;padding:0 2px;"
                                  title={`Unassign @${asg}`}
                                  onClick={() => void runIssueMutation("remove_assignee", { value: asg })}
                                >
                                  ×
                                </button>
                              </span>
                            )}
                          </For>
                          <form
                            style="display:inline-flex;gap:4px;"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const v = newAssignee().trim().replace(/^@/, "");
                              if (!v) return;
                              void runIssueMutation("add_assignee", { value: v }).then((ok) => {
                                if (ok) setNewAssignee("");
                              });
                            }}
                          >
                            <input
                              class="settings-path-input slim"
                              style="width:120px;height:22px;font-size:11px;"
                              placeholder="+ @assignee…"
                              value={newAssignee()}
                              onInput={(e) => setNewAssignee(e.currentTarget.value)}
                            />
                          </form>
                        </div>
                      </div>
                    </div>

                    {/* Issue Markdown Body */}
                    <div style="border:1px solid var(--border);border-radius:8px;padding:12px;background:var(--surface);">
                      <Show
                        when={String(detail()?.issue?.body || "").trim().length > 0}
                        fallback={
                          <div style="font-size:12px;color:var(--text-dim);">
                            {detail()?.error || "No description provided."}
                          </div>
                        }
                      >
                        <div class="pr-peek-md">
                          <RichText text={String(detail()!.issue.body)} allowHtmlRender={false} />
                        </div>
                      </Show>
                    </div>

                    {/* Comment Timeline */}
                    <div style="display:flex;flex-direction:column;gap:8px;">
                      <strong style="font-size:12px;">
                        Comments ({detailComments().length})
                      </strong>
                      <Show when={detailComments().length > 0}>
                        <div style="display:flex;flex-direction:column;gap:6px;">
                          <For each={detailComments()}>
                            {(cm) => (
                              <div style="border:1px solid var(--border);border-radius:8px;padding:8px 10px;background:var(--surface);font-size:12px;">
                                <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;font-size:11px;color:var(--text-dim);">
                                  <strong style="color:var(--text);">@{cm.author}</strong>
                                  <span>{cm.createdAt ? cm.createdAt.slice(0, 10) : ""}</span>
                                </div>
                                <div class="pr-peek-md">
                                  <RichText text={cm.body} allowHtmlRender={false} />
                                </div>
                              </div>
                            )}
                          </For>
                        </div>
                      </Show>

                      {/* Leave Comment Composer */}
                      <form
                        style="display:flex;flex-direction:column;gap:6px;"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const b = commentBody().trim();
                          if (!b) return;
                          void runIssueMutation("comment", { body: b, okMsg: "Posted comment" }).then((ok) => {
                            if (ok) setCommentBody("");
                          });
                        }}
                      >
                        <textarea
                          class="settings-path-input"
                          style="width:100%;min-height:68px;resize:vertical;padding:7px 9px;font-size:12px;"
                          spellcheck={isSpellCheckEnabled()}
                          placeholder="Leave a comment on this issue…"
                          value={commentBody()}
                          onInput={(e) => setCommentBody(e.currentTarget.value)}
                        />
                        <div style="display:flex;justify-content:flex-end;">
                          <button
                            type="submit"
                            class="primary-btn"
                            style="height:26px;padding:0 11px;font-size:11.5px;"
                            disabled={busy() || !commentBody().trim()}
                          >
                            {busy() ? "Posting…" : "Comment"}
                          </button>
                        </div>
                      </form>
                    </div>
                  </>
                )}
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}
