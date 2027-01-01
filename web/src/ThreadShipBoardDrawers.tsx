import { For, Show, createEffect, createSignal } from "solid-js";
import { api } from "./api";
import { IconGitPr } from "./icons";
import { attachDrawerFocusAndEscape } from "./modalFocus";
import { InlinePrCard, openInExternalBrowser, parsePrUrl, prCacheKey, type PrReference } from "./PrCard";
import type {
  BoardNoteRecord,
  ConductorRuleRecord,
  CrewMemberSummary,
  CrewStatusResponse,
  SubagentSummary,
  VcsShipStatusResponse,
} from "./types";

export type ConductorDrawerTab = "crew" | "rules" | "board" | "memory";

const BOARD_TTL_MS = 10000;
const boardListCache = new Map<string, { ts: number; notes: BoardNoteRecord[] }>();
const boardListInFlight = new Map<string, Promise<BoardNoteRecord[]>>();

function setBoundedBoardCache(key: string, val: { ts: number; notes: BoardNoteRecord[] }, maxSize: number) {
  if (boardListCache.has(key)) boardListCache.delete(key);
  boardListCache.set(key, val);
  while (boardListCache.size > maxSize) {
    const oldest = boardListCache.keys().next().value;
    if (oldest === undefined) break;
    boardListCache.delete(oldest);
  }
}

export function clearThreadBoardCaches() {
  boardListCache.clear();
  boardListInFlight.clear();
}

export async function fetchCachedBoardNotes(rid: string, force = false): Promise<BoardNoteRecord[]> {
  if (!force) {
    const cached = boardListCache.get(rid);
    if (cached && Date.now() - cached.ts < BOARD_TTL_MS) return cached.notes;
    const inflight = boardListInFlight.get(rid);
    if (inflight) return inflight;
  }
  const req = api
    .runBoardList(rid)
    .then((notes) => {
      setBoundedBoardCache(rid, { ts: Date.now(), notes }, 64);
      return notes;
    })
    .finally(() => {
      boardListInFlight.delete(rid);
    });
  boardListInFlight.set(rid, req);
  return req;
}

function fmtCrewDur(ms: number): string {
  if (!ms || ms < 0) return "";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}

function crewStatusDot(status: string): string {
  if (status === "running" || status === "queued") return "t-dot running";
  if (status === "completed") return "t-dot ok";
  if (status === "failed" || status === "rejected" || status === "cancelled") return "t-dot err";
  return "t-dot warn";
}

export function ThreadBoardDrawer(props: {
  runId: string;
  workspace: string;
  cwd: string;
  eventCount: number;
  notes: BoardNoteRecord[];
  onNotesChange: (notes: BoardNoteRecord[]) => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
  isConductor?: boolean;
  initialTab?: ConductorDrawerTab;
  subagents?: SubagentSummary[];
  onOpenSubagent?: (runId: string) => void;
  onCancelSubagent?: (runId: string) => void;
  onPromoteSubagent?: (runId: string, targetWorkspace?: string) => void;
  onRulesCountChange?: (count: number) => void;
}) {
  const defaultTab = (): ConductorDrawerTab => {
    if (props.initialTab) return props.initialTab;
    if (props.isConductor) return (props.subagents?.length ?? 0) > 0 ? "crew" : "rules";
    return "board";
  };
  const [tab, setTab] = createSignal<ConductorDrawerTab>(defaultTab());
  const [boardDraft, setBoardDraft] = createSignal("");
  const [boardFilesDraft, setBoardFilesDraft] = createSignal("");
  const [boardBusy, setBoardBusy] = createSignal(false);
  const [boardErr, setBoardErr] = createSignal("");

  const [crewData, setCrewData] = createSignal<CrewStatusResponse | null>(null);
  const [mergingId, setMergingId] = createSignal("");

  const [rules, setRules] = createSignal<ConductorRuleRecord[]>([]);
  const [ruleDraft, setRuleDraft] = createSignal("");
  const [ruleScope, setRuleScope] = createSignal<"captain" | "workspace" | "global">("captain");
  const [ruleBusy, setRuleBusy] = createSignal(false);

  const [memoryDraft, setMemoryDraft] = createSignal("");
  const [memoryLoadedWs, setMemoryLoadedWs] = createSignal("");
  const [memoryBusy, setMemoryBusy] = createSignal(false);
  let drawerRef: HTMLDivElement | undefined;

  createEffect(
    () => true,
    () => attachDrawerFocusAndEscape(drawerRef, () => props.onClose()),
  );

  const loadBoardOnly = async (rid: string) => {
    const notes = await fetchCachedBoardNotes(rid, true).catch(() => [] as BoardNoteRecord[]);
    if (props.runId !== rid) return;
    props.onNotesChange(notes);
  };

  const loadCrew = async (rid: string) => {
    const res = await api.runCrewStatus(rid).catch(() => null);
    if (props.runId !== rid) return;
    setCrewData(res);
  };

  const loadRules = async (rid: string, ws: string) => {
    const list = await api.conductorRulesList(rid, ws).catch(() => [] as ConductorRuleRecord[]);
    if (props.runId !== rid) return;
    setRules(list);
    props.onRulesCountChange?.(list.filter((r) => r.enabled).length);
  };

  const loadMemory = async (ws: string) => {
    const key = ws || "home";
    if (memoryLoadedWs() === key) return;
    const rec = await api.memoryGet(key).catch(() => null);
    if ((props.workspace || "home") !== key) return;
    setMemoryDraft(rec?.content || "");
    setMemoryLoadedWs(key);
  };

  createEffect(
    () => [props.runId, props.workspace] as const,
    ([rid, ws]) => {
      void loadBoardOnly(rid);
      void loadCrew(rid);
      void loadRules(rid, ws);
    },
  );

  createEffect(
    () => [tab(), props.workspace] as const,
    ([t, ws]) => {
      if (t === "memory") void loadMemory(ws);
    },
  );

  // Debounced refresh on new events while drawer is open
  createEffect(
    () => `${props.runId}:${props.eventCount}:${props.subagents?.length ?? 0}`,
    (key) => {
      const rid = key.slice(0, key.indexOf(":"));
      const timer = window.setTimeout(() => {
        if (props.runId === rid) {
          void loadBoardOnly(rid);
          void loadCrew(rid);
          void loadRules(rid, props.workspace);
        }
      }, 800);
      return () => window.clearTimeout(timer);
    },
  );

  const submitBoardNote = async () => {
    const text = boardDraft().trim();
    const files = boardFilesDraft().trim();
    if ((!text && !files) || boardBusy()) return;
    setBoardBusy(true);
    setBoardErr("");
    try {
      const created = await api.runBoardPost(props.runId, {
        author: "user",
        topic: files ? "file_claim" : "note",
        content: text || `Claimed ${files}`,
        files,
      });
      const next = [...props.notes, created];
      setBoundedBoardCache(props.runId, { ts: Date.now(), notes: next }, 64);
      props.onNotesChange(next);
      setBoardDraft("");
      setBoardFilesDraft("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to post blackboard note.";
      setBoardErr(msg);
      props.onNotify?.(msg);
    } finally {
      setBoardBusy(false);
    }
  };

  const submitRule = async () => {
    const content = ruleDraft().trim();
    if (!content || ruleBusy()) return;
    setRuleBusy(true);
    setBoardErr("");
    try {
      const created = await api.conductorRulesAdd({
        scope: ruleScope(),
        run_id: props.runId,
        workspace: props.workspace || "home",
        content,
      });
      const next = [...rules(), created];
      setRules(next);
      props.onRulesCountChange?.(next.filter((r) => r.enabled).length);
      setRuleDraft("");
      props.onNotify?.("Standing rule saved — crew will inherit it automatically");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save rule.";
      setBoardErr(msg);
      props.onNotify?.(msg);
    } finally {
      setRuleBusy(false);
    }
  };

  const toggleRule = async (r: ConductorRuleRecord) => {
    try {
      await api.conductorRulesToggle(r.id);
      const next = rules().map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x));
      setRules(next);
      props.onRulesCountChange?.(next.filter((x) => x.enabled).length);
    } catch (err) {
      props.onNotify?.(err instanceof Error ? err.message : "Failed to toggle rule.");
    }
  };

  const deleteRule = async (id: number) => {
    try {
      await api.conductorRulesDelete(id);
      const next = rules().filter((x) => x.id !== id);
      setRules(next);
      props.onRulesCountChange?.(next.filter((x) => x.enabled).length);
    } catch (err) {
      props.onNotify?.(err instanceof Error ? err.message : "Failed to delete rule.");
    }
  };

  const saveMemory = async () => {
    if (memoryBusy()) return;
    setMemoryBusy(true);
    setBoardErr("");
    try {
      await api.memorySave({
        workspace: props.workspace || "home",
        cwd: props.cwd,
        content: memoryDraft(),
      });
      props.onNotify?.(`Saved project memory for /${props.workspace || "home"}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed saving memory.";
      setBoardErr(msg);
      props.onNotify?.(msg);
    } finally {
      setMemoryBusy(false);
    }
  };

  const mergeWorker = async (w: CrewMemberSummary) => {
    if (mergingId()) return;
    setMergingId(w.run_id);
    setBoardErr("");
    try {
      const res = await api.vcsMergeWorktree({
        run_id: w.run_id,
        base_dir: props.cwd || "",
        run_verify: false,
        cleanup: false,
      });
      if (res.ok) {
        props.onNotify?.(res.detail || `Merged ${w.role || "worker"} into base branch`);
        void loadCrew(props.runId);
      } else {
        const msg = res.error || "Merge failed (check conflicts)";
        setBoardErr(msg);
        props.onNotify?.(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Merge failed";
      setBoardErr(msg);
      props.onNotify?.(msg);
    } finally {
      setMergingId("");
    }
  };

  const crewMembers = () => crewData()?.crew ?? [];
  const enabledRulesCount = () => rules().filter((r) => r.enabled).length;

  return (
    <div
      ref={(el) => (drawerRef = el)}
      class="conductor-drawer board-drawer"
      role="dialog"
      aria-modal="true"
      aria-label="Conductor Hub"
      data-duet-drawer="true"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div class="conductor-drawer-head">
        <div class="conductor-tabs" role="tablist" aria-label="Conductor sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab() === "crew" ? "true" : "false"}
            class={`conductor-tab ${tab() === "crew" ? "active" : ""}`}
            onClick={() => setTab("crew")}
          >
            Crew{crewMembers().length > 0 ? ` (${crewMembers().length})` : ""}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab() === "rules" ? "true" : "false"}
            class={`conductor-tab ${tab() === "rules" ? "active" : ""}`}
            onClick={() => setTab("rules")}
          >
            Rules{enabledRulesCount() > 0 ? ` (${enabledRulesCount()})` : ""}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab() === "board" ? "true" : "false"}
            class={`conductor-tab ${tab() === "board" ? "active" : ""}`}
            onClick={() => setTab("board")}
          >
            Blackboard{props.notes.length > 0 ? ` (${props.notes.length})` : ""}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab() === "memory" ? "true" : "false"}
            class={`conductor-tab ${tab() === "memory" ? "active" : ""}`}
            onClick={() => setTab("memory")}
          >
            Memory
          </button>
        </div>
        <button
          type="button"
          class="icon-btn"
          aria-label="Close conductor drawer"
          title="Close (Esc)"
          onClick={() => props.onClose()}
        >
          ×
        </button>
      </div>

      <Show when={boardErr()}>
        <div
          class="turn-error"
          role="alert"
          style="margin:6px 10px 0;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;"
        >
          <span>{boardErr()}</span>
          <button
            type="button"
            class="mini-btn"
            aria-label="Dismiss error"
            onClick={() => setBoardErr("")}
          >
            ×
          </button>
        </div>
      </Show>

      <Show when={tab() === "crew"}>
        <div class="conductor-board-list">
          <Show
            when={crewMembers().length > 0}
            fallback={
              <div class="conductor-empty">
                No crew workers dispatched yet. Conductor plans specs, fans out isolated Build workers in parallel, and wakes automatically when reports land.
              </div>
            }
          >
            <For each={crewMembers()} keyed={(w) => w.run_id}>
              {(w) => {
                const isRunning = () =>
                  w().status === "running" ||
                  w().status === "queued" ||
                  w().status === "waiting_approval" ||
                  w().status === "waiting_input";
                return (
                  <div class="conductor-crew-row">
                    <div class="conductor-crew-top">
                      <span class={crewStatusDot(w().status)} />
                      <span class="conductor-crew-role">{w().role || "Worker"}</span>
                      <Show when={w().provider}>
                        <span class="conductor-crew-meta">
                          {w().provider}
                          {w().model ? ` · ${w().model}` : ""}
                        </span>
                      </Show>
                      <Show when={w().worktree_branch}>
                        <span class="conductor-crew-branch" title={w().worktree_path}>
                          {w().worktree_branch}
                        </span>
                      </Show>
                      <Show when={w().duration_ms > 0}>
                        <span class="conductor-crew-meta">{fmtCrewDur(w().duration_ms)}</span>
                      </Show>
                      <div class="conductor-crew-actions">
                        <Show when={props.onOpenSubagent}>
                          <button
                            type="button"
                            class="mini-btn"
                            onClick={() => props.onOpenSubagent?.(w().run_id)}
                          >
                            Open
                          </button>
                        </Show>
                        <Show when={w().worktree_path && w().status === "completed"}>
                          <button
                            type="button"
                            class="mini-btn"
                            disabled={mergingId() === w().run_id}
                            onClick={() => void mergeWorker(w())}
                          >
                            {mergingId() === w().run_id ? "Merging…" : "Merge"}
                          </button>
                        </Show>
                        <Show when={isRunning() && props.onCancelSubagent}>
                          <button
                            type="button"
                            class="mini-btn danger"
                            onClick={() => props.onCancelSubagent?.(w().run_id)}
                          >
                            Stop
                          </button>
                        </Show>
                        <Show when={!isRunning() && props.onPromoteSubagent}>
                          <button
                            type="button"
                            class="mini-btn"
                            title="Elevate to standalone project thread"
                            onClick={() => props.onPromoteSubagent?.(w().run_id, w().workspace)}
                          >
                            Promote
                          </button>
                        </Show>
                      </div>
                    </div>
                    <Show when={w().files_owned}>
                      <div class="conductor-crew-files">Files: {w().files_owned}</div>
                    </Show>
                    <Show when={w().error || w().summary}>
                      <div class={`conductor-crew-preview ${w().error ? "err" : ""}`}>
                        {(w().error || w().summary).replace(/\s+/g, " ").trim().slice(0, 180)}
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </Show>
        </div>
      </Show>

      <Show when={tab() === "rules"}>
        <div class="conductor-empty" style="padding:0 2px 2px;">
          Standing rules automatically cascade to this Conductor and every Build crew worker it spawns.
        </div>
        <div class="conductor-board-list">
          <Show
            when={rules().length > 0}
            fallback={
              <div class="conductor-empty">
                No standing rules yet. Add one below or tell Conductor “from now on, always…” in chat.
              </div>
            }
          >
            <For each={rules()} keyed={(r) => r.id}>
              {(r) => (
                <div class={`conductor-rule-row ${r().enabled ? "" : "disabled"}`}>
                  <button
                    type="button"
                    class={`mini-btn ${r().enabled ? "active" : ""}`}
                    title={r().enabled ? "Disable rule" : "Enable rule"}
                    onClick={() => void toggleRule(r())}
                  >
                    {r().enabled ? "On" : "Off"}
                  </button>
                  <span class={`board-topic ${r().scope === "global" ? "claim" : ""}`}>
                    {r().scope}
                  </span>
                  <span class="board-text">{r().content}</span>
                  <button
                    type="button"
                    class="icon-btn"
                    aria-label="Delete rule"
                    title="Delete rule"
                    onClick={() => void deleteRule(r().id)}
                  >
                    ×
                  </button>
                </div>
              )}
            </For>
          </Show>
        </div>
        <form
          class="board-post-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submitRule();
          }}
        >
          <select
            class="settings-path-input slim conductor-scope-sel"
            aria-label="Rule scope"
            value={ruleScope()}
            onChange={(e) =>
              setRuleScope(e.currentTarget.value as "captain" | "workspace" | "global")
            }
          >
            <option value="captain">This Conductor</option>
            <option value="workspace">/{props.workspace || "home"}</option>
            <option value="global">Global</option>
          </select>
          <input
            class="settings-path-input slim"
            type="text"
            placeholder="e.g. Always run tests before reporting done…"
            value={ruleDraft()}
            onInput={(e) => setRuleDraft(e.currentTarget.value)}
          />
          <button
            type="submit"
            class="primary-btn"
            disabled={ruleBusy() || !ruleDraft().trim()}
          >
            {ruleBusy() ? "Saving…" : "Add Rule"}
          </button>
        </form>
      </Show>

      <Show when={tab() === "board"}>
        <div class="conductor-board-list">
          <Show
            when={props.notes.length > 0}
            fallback={
              <div class="conductor-empty">
                No shared notes, contracts, or worker reports yet. The Conductor and crew post claims and reports here.
              </div>
            }
          >
            <For each={props.notes} keyed={(n) => n.id}>
              {(note) => (
                <div class="board-note-row">
                  <span
                    class={`board-topic ${
                      note().topic === "file_claim" || note().topic === "file_conflict"
                        ? "claim"
                        : note().topic === "worker_failed"
                          ? "err"
                          : note().topic === "worker_report"
                            ? "ok"
                            : ""
                    }`}
                  >
                    {note().topic}
                  </span>
                  <span class="board-author">{note().author}</span>
                  <Show when={note().files}>
                    <span class="board-files">{note().files}</span>
                  </Show>
                  <span class="board-text">{note().content}</span>
                </div>
              )}
            </For>
          </Show>
        </div>
        <form
          class="board-post-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submitBoardNote();
          }}
        >
          <input
            class="settings-path-input slim"
            type="text"
            placeholder="Post a shared note or contract for workers…"
            value={boardDraft()}
            onInput={(e) => setBoardDraft(e.currentTarget.value)}
          />
          <input
            class="settings-path-input slim board-files-in"
            type="text"
            placeholder="Files (optional)"
            value={boardFilesDraft()}
            onInput={(e) => setBoardFilesDraft(e.currentTarget.value)}
          />
          <button
            type="submit"
            class="primary-btn"
            disabled={boardBusy() || (!boardDraft().trim() && !boardFilesDraft().trim())}
          >
            {boardBusy() ? "Posting…" : "Post"}
          </button>
        </form>
      </Show>

      <Show when={tab() === "memory"}>
        <div class="conductor-empty" style="padding:0 2px 2px;">
          Persistent Project Memory for <strong>/{props.workspace || "home"}</strong> — injected into future threads &amp; crew.
        </div>
        <textarea
          class="settings-path-input memory-ta"
          placeholder="Repo conventions, architecture notes, verify commands, pitfalls…"
          value={memoryDraft()}
          onInput={(e) => setMemoryDraft(e.currentTarget.value)}
        />
        <div style="display:flex;justify-content:flex-end;">
          <button
            type="button"
            class="primary-btn"
            disabled={memoryBusy()}
            onClick={() => void saveMemory()}
          >
            {memoryBusy() ? "Saving…" : "Save Memory"}
          </button>
        </div>
      </Show>
    </div>
  );
}

export function ThreadShipDrawer(props: {
  runId: string;
  dir: string;
  displayTitle: string;
  latestOutputText: string;
  lastStepId: string;
  peekingPr: PrReference | null;
  onClose: () => void;
  onPeekPr: (pr: PrReference) => void;
  onCreatedPr: (pr: PrReference) => void;
  onStatusChange?: (status: VcsShipStatusResponse | null) => void;
  onNotify?: (msg: string) => void;
}) {
  const [shipStatus, setShipStatus] = createSignal<VcsShipStatusResponse | null>(null);
  const [shipCommitMsg, setShipCommitMsg] = createSignal("");
  const [shipPrTitle, setShipPrTitle] = createSignal(props.displayTitle.slice(0, 72));
  const [shipPrBody, setShipPrBody] = createSignal("");
  const [shipPrBase, setShipPrBase] = createSignal("");
  const [shipPrDraft, setShipPrDraft] = createSignal(false);
  const [shipBusy, setShipBusy] = createSignal(false);
  const [shipMsg, setShipMsg] = createSignal<{ ok: boolean; text: string; url?: string } | null>(null);
  let drawerRef: HTMLDivElement | undefined;

  createEffect(
    () => true,
    () => attachDrawerFocusAndEscape(drawerRef, () => props.onClose()),
  );

  const refreshShipStatus = async () => {
    setShipMsg(null);
    if (!shipPrTitle()) setShipPrTitle(props.displayTitle.slice(0, 72));
    try {
      const st = await api.vcsShipStatus(props.dir || ".");
      setShipStatus(st);
      props.onStatusChange?.(st);
    } catch {
      setShipStatus(null);
      props.onStatusChange?.(null);
    }
  };

  createEffect(
    () => `${props.runId}|${props.dir}`,
    () => {
      void refreshShipStatus();
    },
  );

  const fillPrDescriptionFromThread = () => {
    const lastOut = props.latestOutputText.trim();
    if (!lastOut) {
      setShipPrBody(`## Summary\n\n- ${props.displayTitle}\n`);
      return;
    }
    const clipped = lastOut.length > 1600 ? `${lastOut.slice(0, 1600).trimEnd()}\n…` : lastOut;
    setShipPrBody(`## Summary\n\n${clipped}`);
  };

  const submitShipCommit = async () => {
    const msg = shipCommitMsg().trim();
    if (!msg) return;
    setShipBusy(true);
    setShipMsg(null);
    try {
      const dir = props.dir || ".";
      const res = await api.vcsCommit(dir, msg);
      if (res.ok) {
        setShipCommitMsg("");
        setShipMsg({ ok: true, text: res.output || "Committed cleanly." });
        const st = await api.vcsShipStatus(dir);
        setShipStatus(st);
        props.onStatusChange?.(st);
      } else {
        setShipMsg({ ok: false, text: res.error || "Commit failed" });
      }
    } catch (err) {
      setShipMsg({ ok: false, text: err instanceof Error ? err.message : "Commit failed" });
    } finally {
      setShipBusy(false);
    }
  };

  const submitShipPr = async () => {
    const title = shipPrTitle().trim();
    if (!title) return;
    setShipBusy(true);
    setShipMsg(null);
    try {
      const dir = props.dir || ".";
      const res = await api.vcsPrCreate({
        cwd: dir,
        title,
        body: shipPrBody().trim(),
        draft: shipPrDraft(),
        base: shipPrBase().trim(),
        run_id: props.runId,
        step_id: props.lastStepId,
      });
      if (res.ok) {
        setShipMsg({ ok: true, text: "Pull Request created", url: res.url });
        setShipPrBody("");
        props.onNotify?.("Pull Request created");
        const parsed = res.url ? parsePrUrl(res.url) : null;
        if (parsed) {
          props.onCreatedPr({ ...parsed, titleHint: title, draftHint: shipPrDraft() });
        }
        const st = await api.vcsShipStatus(dir);
        setShipStatus(st);
        props.onStatusChange?.(st);
      } else {
        setShipMsg({ ok: false, text: res.error || "Failed creating PR" });
      }
    } catch (err) {
      setShipMsg({ ok: false, text: err instanceof Error ? err.message : "Failed creating PR" });
    } finally {
      setShipBusy(false);
    }
  };

  return (
    <div
      ref={(el) => (drawerRef = el)}
      class="ship-drawer pr-create-panel"
      role="dialog"
      aria-modal="true"
      aria-label="Open Pull Request"
      data-duet-drawer="true"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div class="ship-drawer-head">
        <div class="ship-head-left">
          <span class="pr-inline-icon compact st-open" aria-hidden="true">
            <IconGitPr size={13} />
          </span>
          <strong>{shipStatus()?.pr_number ? "Pull Request" : "Open Pull Request"}</strong>
          <Show when={shipStatus()?.branch}>
            <span class="pr-branch-pill">
              <span class="pr-branch-head">{shipStatus()!.branch}</span>
              <span class="pr-branch-arrow">→</span>
              <span class="pr-branch-base">{shipPrBase().trim() || "default"}</span>
            </span>
          </Show>
          <Show when={shipStatus()?.has_changes}>
            <span class="conn-badge warn">
              {shipStatus()!.changed_count} uncommitted
            </span>
          </Show>
        </div>
        <div class="pr-create-head-actions">
          <button
            type="button"
            class="icon-btn"
            title="Refresh git & PR status"
            disabled={shipBusy()}
            onClick={() => void refreshShipStatus()}
          >
            ↻
          </button>
          <button type="button" class="icon-btn" onClick={() => props.onClose()}>
            ×
          </button>
        </div>
      </div>

      <Show when={shipStatus()?.has_changes}>
        <div class="ship-row pr-commit-strip">
          <input
            class="settings-path-input slim"
            type="text"
            placeholder={
              shipStatus()?.vcs_kind === "jj"
                ? "Describe jj change & start new…"
                : "Commit message (stages all changes before opening PR)…"
            }
            value={shipCommitMsg()}
            onInput={(e) => setShipCommitMsg(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitShipCommit();
              }
            }}
          />
          <button
            type="button"
            class="mini-btn"
            title="Pre-fill commit message from thread title"
            onClick={() => setShipCommitMsg(props.displayTitle.slice(0, 72))}
          >
            Auto
          </button>
          <button
            type="button"
            class="mini-btn accent"
            disabled={shipBusy() || !shipCommitMsg().trim()}
            onClick={() => void submitShipCommit()}
          >
            {shipStatus()?.vcs_kind === "jj" ? "Describe" : "Commit"}
          </button>
        </div>
      </Show>

      <Show
        when={shipStatus()?.pr_url ? parsePrUrl(shipStatus()!.pr_url) : null}
        fallback={
          <div class="pr-create-form">
            <div class="pr-create-title-row">
              <input
                class="settings-path-input pr-title-input"
                type="text"
                placeholder="Pull Request title…"
                value={shipPrTitle()}
                onInput={(e) => setShipPrTitle(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void submitShipPr();
                  }
                }}
              />
              <input
                class="settings-path-input pr-base-input"
                type="text"
                placeholder="Base (default)"
                title="Optional target base branch (defaults to repository default branch)"
                value={shipPrBase()}
                onInput={(e) => setShipPrBase(e.currentTarget.value)}
              />
            </div>
            <textarea
              class="pr-body-textarea"
              rows={3}
              placeholder="Optional description (Markdown supported)…"
              value={shipPrBody()}
              onInput={(e) => setShipPrBody(e.currentTarget.value)}
            />
            <div class="pr-create-footer">
              <div class="pr-create-footer-left">
                <button
                  type="button"
                  class={`pr-draft-toggle ${shipPrDraft() ? "active" : ""}`}
                  onClick={() => setShipPrDraft((v) => !v)}
                >
                  <span class="pr-draft-dot" />
                  <span>Draft PR</span>
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  title="Pre-fill description from this thread's latest response"
                  onClick={fillPrDescriptionFromThread}
                >
                  Fill from thread
                </button>
              </div>
              <button
                type="button"
                class="primary-btn"
                disabled={shipBusy() || !shipPrTitle().trim()}
                onClick={() => void submitShipPr()}
              >
                <IconGitPr size={12} />
                <span>
                  {shipBusy()
                    ? "Creating PR…"
                    : shipPrDraft()
                      ? "Create Draft PR"
                      : "Create Pull Request"}
                </span>
              </button>
            </div>
          </div>
        }
      >
        {(existingPr) => (
          <InlinePrCard
            pr={{ ...existingPr(), titleHint: shipStatus()?.pr_title || undefined }}
            dir={props.dir || "."}
            active={Boolean(props.peekingPr && prCacheKey(props.peekingPr) === prCacheKey(existingPr()))}
            onPeek={(pr) => {
              props.onClose();
              props.onPeekPr(pr);
            }}
          />
        )}
      </Show>

      <Show when={shipMsg()}>
        {(m) => (
          <div class={`ship-feedback ${m().ok ? "ok" : "err"}`}>
            <span>{m().text}</span>
            <Show when={m().url}>
              <button
                type="button"
                class="mini-btn"
                onClick={() => openInExternalBrowser(m().url!)}
              >
                Open in Browser ↗
              </button>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}
