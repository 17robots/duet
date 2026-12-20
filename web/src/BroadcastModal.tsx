import { For, Show, createEffect, createSignal } from "solid-js";
import { attachModalFocusTrap } from "./modalFocus";

export interface BroadcastTarget {
  paneId: string;
  colId: string;
  ws: string;
  title: string;
  isDraft: boolean;
  status: string;
}

export interface BroadcastModalProps {
  open: boolean;
  activeWorkspace: string;
  targets: BroadcastTarget[];
  onClose: () => void;
  onDispatch: (targets: BroadcastTarget[], prompt: string) => Promise<void> | void;
}

export function BroadcastModal(props: BroadcastModalProps) {
  const [prompt, setPrompt] = createSignal("");
  const [selectedIds, setSelectedIds] = createSignal<string[]>([]);
  const [sending, setSending] = createSignal(false);
  const [errMsg, setErrMsg] = createSignal("");
  let taRef: HTMLTextAreaElement | undefined;
  let dialogRef: HTMLDivElement | undefined;

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      // Pre-select open chat/draft columns in the active workspace (fallback to first 2 overall)
      const inActive = props.targets.filter((t) => t.ws === props.activeWorkspace).map((t) => t.paneId);
      setSelectedIds(inActive.length > 0 ? inActive : props.targets.slice(0, 3).map((t) => t.paneId));
      setSending(false);
      setErrMsg("");
      requestAnimationFrame(() => taRef?.focus());
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey, true);
      const cleanupTrap = attachModalFocusTrap(dialogRef, { initialFocus: () => taRef });
      return () => {
        window.removeEventListener("keydown", onKey, true);
        cleanupTrap();
      };
    },
  );

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectRow = () => {
    setSelectedIds(props.targets.filter((t) => t.ws === props.activeWorkspace).map((t) => t.paneId));
  };

  const selectAll = () => {
    setSelectedIds(props.targets.map((t) => t.paneId));
  };

  const handleSend = async () => {
    const body = prompt().trim();
    const chosen = props.targets.filter((t) => selectedIds().includes(t.paneId));
    if (!body || chosen.length === 0 || sending()) return;
    setSending(true);
    setErrMsg("");
    try {
      await props.onDispatch(chosen, body);
      setPrompt("");
      props.onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed to broadcast prompt");
    } finally {
      setSending(false);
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
          ref={(el) => (dialogRef = el)}
          class="ql-modal broadcast-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Broadcast Prompt to Multiple Columns"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div class="proj-modal-head">
            <div style="display:flex;align-items:center;gap:8px;">
              <strong style="font-size:13.5px;color:var(--text);">Broadcast Prompt</strong>
              <span class="ql-tab-hint">Fan out one message simultaneously to selected columns</span>
            </div>
            <button type="button" class="icon-btn" title="Close (Esc)" onClick={() => props.onClose()}>
              ×
            </button>
          </div>

          <div class="broadcast-body">
            <div class="broadcast-targets-head">
              <span class="menu-section-label">
                Recipients ({selectedIds().length} / {props.targets.length})
              </span>
              <div style="display:flex;align-items:center;gap:5px;">
                <button type="button" class="mini-btn" onClick={selectRow}>
                  Current row
                </button>
                <button type="button" class="mini-btn" onClick={selectAll}>
                  All open
                </button>
                <button type="button" class="mini-btn" onClick={() => setSelectedIds([])}>
                  Clear
                </button>
              </div>
            </div>

            <Show
              when={props.targets.length > 0}
              fallback={
                <div class="broadcast-empty">
                  Open at least one chat or draft column to broadcast to.
                </div>
              }
            >
              <div class="broadcast-target-list">
                <For each={props.targets} keyed={(t) => t.paneId}>
                  {(tgt) => {
                    const checked = () => selectedIds().includes(tgt().paneId);
                    return (
                      <button
                        type="button"
                        class={`broadcast-target-row ${checked() ? "selected" : ""}`}
                        onClick={() => toggleId(tgt().paneId)}
                      >
                        <span class={`broadcast-chk ${checked() ? "on" : ""}`}>
                          {checked() ? "✓" : ""}
                        </span>
                        <span class={`t-dot ${tgt().status === "running" ? "running" : tgt().isDraft ? "" : "ok"}`} />
                        <span class="broadcast-target-title">{tgt().title}</span>
                        <span class="spacer" />
                        <span class="tp-tag">/{tgt().ws}</span>
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>

            <textarea
              ref={taRef}
              class="broadcast-textarea"
              rows={4}
              placeholder="Write one prompt to send to all selected columns… (Ctrl+Enter to dispatch)"
              value={prompt()}
              onInput={(e) => setPrompt(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  props.onClose();
                } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />

            <Show when={errMsg()}>
              <div class="turn-error">{errMsg()}</div>
            </Show>

            <div class="broadcast-foot">
              <span class="ql-tab-hint">Ctrl+Enter to broadcast</span>
              <span class="spacer" />
              <button type="button" class="mini-btn" onClick={() => props.onClose()}>
                Cancel
              </button>
              <button
                type="button"
                class="primary-btn"
                disabled={sending() || !prompt().trim() || selectedIds().length === 0}
                onClick={() => void handleSend()}
              >
                {sending()
                  ? "Sending…"
                  : `Broadcast to ${selectedIds().length} column${selectedIds().length === 1 ? "" : "s"}`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
}
