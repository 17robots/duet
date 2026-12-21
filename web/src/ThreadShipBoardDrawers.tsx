import { For, Show, createEffect, createSignal } from "solid-js";
import { api } from "./api";
import { IconGitPr } from "./icons";
import { InlinePrCard, openInExternalBrowser, parsePrUrl, prCacheKey, type PrReference } from "./PrCard";
import type { BoardNoteRecord, VcsShipStatusResponse } from "./types";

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

export function ThreadBoardDrawer(props: {
  runId: string;
  workspace: string;
  cwd: string;
  eventCount: number;
  notes: BoardNoteRecord[];
  onNotesChange: (notes: BoardNoteRecord[]) => void;
  onClose: () => void;
}) {
  const [boardTab, setBoardTab] = createSignal<"board" | "memory">("board");
  const [boardDraft, setBoardDraft] = createSignal("");
  const [boardFilesDraft, setBoardFilesDraft] = createSignal("");
  const [memoryDraft, setMemoryDraft] = createSignal("");
  const [memoryDirty, setMemoryDirty] = createSignal(false);
  const [memorySaving, setMemorySaving] = createSignal(false);
  const [memorySavedMsg, setMemorySavedMsg] = createSignal("");

  const loadBoardOnly = async (rid: string) => {
    try {
      const notes = await fetchCachedBoardNotes(rid, true).catch(() => [] as BoardNoteRecord[]);
      if (props.runId !== rid) return;
      props.onNotesChange(notes);
    } catch {}
  };

  const loadMemoryOnly = async (ws: string) => {
    try {
      const mem = await api.memoryGet(ws).catch(() => null);
      if ((props.workspace || "home") !== ws) return;
      if (mem && !memoryDirty()) setMemoryDraft(mem.content || "");
    } catch {}
  };

  const loadBoardAndMemory = async () => {
    await Promise.all([loadBoardOnly(props.runId), loadMemoryOnly(props.workspace || "home")]);
  };

  // Load board + memory when opening drawer or switching thread/workspace (never clobber unsaved memoryDraft on SSE ticks)
  createEffect(
    () => `${props.runId}|${props.workspace || "home"}`,
    (key) => {
      setMemoryDirty(false);
      const sep = key.indexOf("|");
      const rid = key.slice(0, sep);
      const ws = key.slice(sep + 1);
      void loadBoardOnly(rid);
      void loadMemoryOnly(ws);
    },
  );

  // Debounced board refresh on new events while drawer is open (does not overwrite memoryDraft)
  createEffect(
    () => `${props.runId}:${props.eventCount}`,
    (key) => {
      const rid = key.slice(0, key.indexOf(":"));
      const timer = window.setTimeout(() => {
        if (props.runId === rid) void loadBoardOnly(rid);
      }, 800);
      return () => window.clearTimeout(timer);
    },
  );

  const submitBoardNote = async () => {
    const text = boardDraft().trim();
    const files = boardFilesDraft().trim();
    if (!text && !files) return;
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
    } catch {}
  };

  const saveProjectMemory = async () => {
    setMemorySaving(true);
    setMemorySavedMsg("");
    try {
      await api.memorySave({
        workspace: props.workspace || "home",
        cwd: props.cwd || "",
        content: memoryDraft(),
      });
      setMemoryDirty(false);
      setMemorySavedMsg("Saved");
      window.setTimeout(() => setMemorySavedMsg(""), 1600);
    } catch {
      setMemorySavedMsg("Failed");
    } finally {
      setMemorySaving(false);
    }
  };

  return (
    <div class="conductor-drawer">
      <div class="conductor-drawer-head">
        <div class="seg-group slim">
          <button
            type="button"
            class={`seg-btn ${boardTab() === "board" ? "active" : ""}`}
            onClick={() => setBoardTab("board")}
          >
            Blackboard ({props.notes.length})
          </button>
          <button
            type="button"
            class={`seg-btn ${boardTab() === "memory" ? "active" : ""}`}
            onClick={() => {
              setBoardTab("memory");
              void loadBoardAndMemory();
            }}
          >
            Project Memory (/{props.workspace || "home"})
          </button>
        </div>
        <button
          type="button"
          class="icon-btn"
          aria-label="Close blackboard drawer"
          onClick={() => props.onClose()}
        >
          ×
        </button>
      </div>

      <Show when={boardTab() === "board"}>
        <div class="conductor-board-list">
          <Show
            when={props.notes.length > 0}
            fallback={
              <div class="conductor-empty">
                No shared notes or file-ownership claims yet. The Conductor and workers post contracts and claimed files here.
              </div>
            }
          >
            <For each={props.notes} keyed={(n) => n.id}>
              {(note) => (
                <div class="board-note-row">
                  <span class={`board-topic ${note().topic === "file_claim" ? "claim" : ""}`}>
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
            disabled={!boardDraft().trim() && !boardFilesDraft().trim()}
          >
            Post
          </button>
        </form>
      </Show>

      <Show when={boardTab() === "memory"}>
        <div class="memory-editor-wrap">
          <textarea
            class="settings-path-input memory-ta"
            rows={4}
            placeholder="Durable repo conventions, build/test commands, architecture notes, and recurring pitfalls (auto-injected into every agent in this workspace)…"
            value={memoryDraft()}
            onInput={(e) => {
              setMemoryDirty(true);
              setMemoryDraft(e.currentTarget.value);
            }}
          />
          <div class="memory-foot">
            <span class="memory-hint">
              Auto-injected into prompts for /{props.workspace || "home"}
            </span>
            <div style="display:flex;align-items:center;gap:8px;">
              <Show when={memorySavedMsg()}>
                <span class="tp-tag">{memorySavedMsg()}</span>
              </Show>
              <button
                type="button"
                class="primary-btn"
                disabled={memorySaving()}
                onClick={() => void saveProjectMemory()}
              >
                {memorySaving() ? "Saving…" : "Save Memory"}
              </button>
            </div>
          </div>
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
    <div class="ship-drawer pr-create-panel" onMouseDown={(e) => e.stopPropagation()}>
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
