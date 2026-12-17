import { For, Show, createMemo } from "solid-js";
import { IconBranch } from "./icons";
import { cleanPromptText } from "./MentionMenu";
import { HOME_WS } from "./stripState";
import type { RunRecord } from "./types";

export interface RecentThreadsOverlayProps {
  open: boolean;
  runs: RunRecord[];
  recentIds: string[];
  selectedIdx: number;
  liveStatusById?: Record<string, string>;
  onSelect: (run: RunRecord) => void;
  onClose: () => void;
}

function relativeTimeCompact(ts: number): string {
  if (!ts) return "";
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export function RecentThreadsOverlay(props: RecentThreadsOverlayProps) {
  const orderedRuns = createMemo<RunRecord[]>(() => {
    const byId = new Map<string, RunRecord>();
    for (const r of props.runs) {
      byId.set(r.id, r);
    }
    const out: RunRecord[] = [];
    const seen = new Set<string>();
    for (const id of props.recentIds) {
      const hit = byId.get(id);
      if (hit && !seen.has(hit.id)) {
        seen.add(hit.id);
        out.push(hit);
      }
    }
    if (out.length === 0) {
      const fallback = props.runs
        .filter((r) => !r.archived && r.thread_kind !== "subagent")
        .slice()
        .sort((a, b) => (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0))
        .slice(0, 12);
      return fallback;
    }
    return out;
  });

  const statusDotClass = (r: RunRecord): string => {
    const st = props.liveStatusById?.[r.id] ?? r.status;
    if (st === "running") return "t-dot running";
    if (st === "waiting_approval" || st === "waiting_input" || st === "rate_limited") return "t-dot warn";
    if (st === "failed") return "t-dot err";
    if (r.archived) return "t-dot settled";
    if (st === "completed") return "t-dot ok";
    return "t-dot";
  };

  return (
    <Show when={props.open}>
      <div
        class="ql-backdrop recent-threads-backdrop"
        style="z-index:1200;backdrop-filter:blur(8px);background:rgba(6,7,10,0.58);"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          class="ql-modal recent-threads-overlay"
          role="dialog"
          aria-label="Recent Threads Switcher"
          style="width:min(540px, 94vw);padding:12px;gap:10px;border:1px solid var(--border-strong);box-shadow:0 24px 64px rgba(0,0,0,0.65);"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div style="display:flex;align-items:center;justify-content:space-between;padding:2px 4px;">
            <span style="font-size:11.5px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:var(--text-muted);">
              Recent Threads
            </span>
            <span style="font-size:11px;color:var(--text-dim);font-family:var(--mono);">
              {orderedRuns().length}
            </span>
          </div>

          <div
            role="listbox"
            style="display:flex;flex-direction:column;gap:3px;max-height:min(420px, 60vh);overflow-y:auto;"
          >
            <For
              each={orderedRuns()}
              keyed={(r) => r.id}
              fallback={
                <div style="padding:20px 12px;text-align:center;color:var(--text-muted);font-size:12.5px;">
                  No recent threads yet.
                </div>
              }
            >
              {(r, idx) => {
                const isSelected = () => idx() === props.selectedIdx;
                const title = () =>
                  (r().title || "").trim() ||
                  cleanPromptText(r().prompt, r().workflow_name || "Thread");
                const wsLabel = () =>
                  r().workspace === HOME_WS ? "Home" : `/${r().workspace || "main"}`;
                const rel = () => relativeTimeCompact(r().updated_at || r().created_at);
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected() ? "true" : "false"}
                    class={`recent-thread-item ${isSelected() ? "active" : ""}`}
                    style={`width:100%;display:flex;align-items:center;gap:10px;padding:9px 11px;border-radius:9px;border:1px solid ${isSelected() ? "var(--focus-border)" : "transparent"};background:${isSelected() ? "var(--accent-soft)" : "transparent"};color:var(--text);cursor:pointer;text-align:left;transition:background 75ms ease, border-color 75ms ease;`}
                    onClick={() => props.onSelect(r())}
                  >
                    <span class={statusDotClass(r())} />
                    <span style="min-width:0;flex:1;display:flex;flex-direction:column;gap:3px;">
                      <span style="font-size:13px;font-weight:560;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        {title()}
                      </span>
                      <span style="display:flex;align-items:center;gap:7px;font-size:11px;color:var(--text-muted);font-family:var(--mono);overflow:hidden;">
                        <span style="flex-shrink:0;">{wsLabel()}</span>
                        <Show when={r().worktree_branch}>
                          <span style="display:inline-flex;align-items:center;gap:3px;padding:1px 6px;border-radius:999px;background:var(--surface-2);border:1px solid var(--border);color:var(--text-soft);max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                            <IconBranch size={9} />
                            <span>{r().worktree_branch}</span>
                          </span>
                        </Show>
                      </span>
                    </span>
                    <Show when={rel()}>
                      <span style="font-size:11px;color:var(--text-dim);font-family:var(--mono);flex-shrink:0;">
                        {rel()}
                      </span>
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 4px 2px;border-top:1px solid var(--border);font-size:11px;color:var(--text-muted);">
            <span>Release to open · Esc Cancel</span>
            <span style="font-family:var(--mono);color:var(--text-dim);">Click to jump</span>
          </div>
        </div>
      </div>
    </Show>
  );
}
