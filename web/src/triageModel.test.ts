import { describe, expect, test } from "bun:test";
import {
  classifyRunState,
  filterItemsByScope,
  filterWorkspacesByScope,
  findScopedColumnInWorkspace,
  isItemActiveThread,
  isItemWaitingThread,
  isRunSettled,
  stepWorkspaceInScope,
  wsDigitForIndex,
  type ScopedRunLike,
  type TriageNavItemLike,
} from "./triageModel";

describe("triageModel", () => {
  test("classifyRunState maps statuses accurately", () => {
    expect(classifyRunState({ status: "waiting_approval" }, undefined, false)).toBe("input");
    expect(classifyRunState({ status: "waiting_input" }, undefined, false)).toBe("input");
    expect(classifyRunState({ status: "rate_limited" }, undefined, false)).toBe("limited");
    expect(classifyRunState({ status: "failed" }, undefined, false)).toBe("failed");
    expect(classifyRunState({ status: "completed" }, "running", false)).toBe("working");
    expect(classifyRunState({ status: "completed", woke_from_snooze: true }, undefined, false)).toBe("woke");
    expect(classifyRunState({ status: "completed" }, undefined, true)).toBe("done");
  });

  test("isItemActiveThread & isItemWaitingThread filter non-thread panes out", () => {
    const term: TriageNavItemLike = { kind: "term", state: "working", unread: false };
    const working: TriageNavItemLike = { kind: "chat", state: "working", unread: false };
    const input: TriageNavItemLike = { kind: "chat", state: "input", unread: false };
    const unreadDone: TriageNavItemLike = { kind: "side", state: "done", unread: true };
    const readDone: TriageNavItemLike = { kind: "chat", state: "done", unread: false };

    expect(isItemActiveThread(term)).toBe(false);
    expect(isItemActiveThread(working)).toBe(true);
    expect(isItemActiveThread(unreadDone)).toBe(true);
    expect(isItemActiveThread(readDone)).toBe(false);

    expect(isItemWaitingThread(working)).toBe(false);
    expect(isItemWaitingThread(input)).toBe(true);
    expect(isItemWaitingThread(unreadDone)).toBe(true);
    expect(isItemWaitingThread(readDone)).toBe(false);

    const all = [term, working, input, unreadDone, readDone];
    expect(filterItemsByScope(all, "all").length).toBe(5);
    expect(filterItemsByScope(all, "active").length).toBe(3);
    expect(filterItemsByScope(all, "waiting").length).toBe(2);
  });

  test("wsDigitForIndex respects Home-first 0..9 mapping", () => {
    expect(wsDigitForIndex(0, true)).toBe(0);
    expect(wsDigitForIndex(9, true)).toBe(9);
    expect(wsDigitForIndex(10, true)).toBeNull();
    expect(wsDigitForIndex(0, false)).toBe(1);
    expect(wsDigitForIndex(8, false)).toBe(9);
    expect(wsDigitForIndex(9, false)).toBeNull();
  });

  test("isRunSettled unifies archived and settled_at consistently", () => {
    expect(isRunSettled({ archived: false, settled_at: 0 })).toBe(false);
    expect(isRunSettled({ archived: false, settled_at: undefined })).toBe(false);
    expect(isRunSettled({ archived: true, settled_at: 0 })).toBe(true);
    expect(isRunSettled({ archived: false, settled_at: 1_700_000_000_000 })).toBe(true);
    expect(isRunSettled({ archived: true, settled_at: 1_700_000_000_000 })).toBe(true);
    // Restored run clears both archived and settled_at
    expect(isRunSettled({ archived: false, settled_at: 0 })).toBe(false);
  });

  test("filterWorkspacesByScope matches only workspaces with scoped threads", () => {
    const now = 1_700_000_000_000;
    const workspaces = ["home", "alpha", "beta", "gamma", "delta", "epsilon"];
    const runs: ScopedRunLike[] = [
      { id: "r-home", workspace: "home", status: "completed", archived: false },
      { id: "r-alpha-done", workspace: "alpha", status: "completed", archived: false },
      { id: "r-beta-run", workspace: "beta", status: "running", archived: false },
      { id: "r-gamma-sub", workspace: "gamma", status: "running", archived: false, thread_kind: "subagent" },
      { id: "r-gamma-snoozed", workspace: "gamma", status: "waiting_input", archived: false, snoozed_until: now + 60_000 },
      { id: "r-delta-wait", workspace: "delta", status: "waiting_input", archived: false },
      { id: "r-eps-unread", workspace: "epsilon", status: "completed", archived: false },
      { id: "r-eps-settled", workspace: "epsilon", status: "running", archived: true },
    ];
    const runsById = new Map(runs.map((r) => [r.id, r]));
    const columnsByWs = {
      home: [{ runIds: ["r-home"] }],
      alpha: [{ runIds: ["term-1", "r-alpha-done"] }],
      beta: [{ runIds: ["r-beta-run"] }],
      gamma: [{ runIds: ["draft-1", "files-1"] }],
      delta: [], // off-strip waiting run should still include delta
      epsilon: [{ runIds: ["r-eps-unread"] }],
    };
    const unread = new Set(["r-eps-unread"]);
    const liveStatusById: Record<string, string> = {};

    expect(
      filterWorkspacesByScope({
        workspaces,
        scope: "all",
        columnsByWs,
        runs,
        runsById,
        liveStatusById,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual(workspaces);

    expect(
      filterWorkspacesByScope({
        workspaces,
        scope: "active",
        columnsByWs,
        runs,
        runsById,
        liveStatusById,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual(["beta", "delta", "epsilon"]);

    expect(
      filterWorkspacesByScope({
        workspaces,
        scope: "waiting",
        columnsByWs,
        runs,
        runsById,
        liveStatusById,
        unreadRunIds: unread,
        now,
      }),
    ).toEqual(["delta", "epsilon"]);

    // Home IS included in active scope when a scratch chat on Home's strip is active
    expect(
      filterWorkspacesByScope({
        workspaces,
        scope: "active",
        columnsByWs,
        runs,
        runsById,
        liveStatusById: { "r-home": "running" },
        unreadRunIds: unread,
        now,
      }),
    ).toEqual(["home", "beta", "delta", "epsilon"]);
  });

  test("stepWorkspaceInScope jumps cleanly across listed workspaces", () => {
    const all = ["home", "alpha", "beta", "gamma", "delta", "epsilon"];
    const listed = ["beta", "epsilon"];

    // Stepping within listed workspaces skips hidden workspaces
    expect(stepWorkspaceInScope(all, listed, "beta", 1)).toBe("epsilon");
    expect(stepWorkspaceInScope(all, listed, "beta", -1)).toBeNull();
    expect(stepWorkspaceInScope(all, listed, "epsilon", -1)).toBe("beta");
    expect(stepWorkspaceInScope(all, listed, "epsilon", 1)).toBeNull();

    // Stepping from an unlisted workspace jumps in the requested direction relative to full order
    expect(stepWorkspaceInScope(all, listed, "home", 1)).toBe("beta");
    expect(stepWorkspaceInScope(all, listed, "home", -1)).toBeNull();
    expect(stepWorkspaceInScope(all, listed, "gamma", 1)).toBe("epsilon");
    expect(stepWorkspaceInScope(all, listed, "gamma", -1)).toBe("beta");

    // Empty listed set returns null
    expect(stepWorkspaceInScope(all, [], "beta", 1)).toBeNull();
    expect(stepWorkspaceInScope(all, [], "beta", -1)).toBeNull();
  });

  test("findScopedColumnInWorkspace focuses a matching column when saved column is idle", () => {
    const runs: ScopedRunLike[] = [
      { id: "r-idle", workspace: "beta", status: "completed", archived: false },
      { id: "r-run", workspace: "beta", status: "running", archived: false },
      { id: "r-wait", workspace: "beta", status: "waiting_input", archived: false },
    ];
    const runsById = new Map(runs.map((r) => [r.id, r]));
    const cols = [
      { id: "c-idle", runIds: ["r-idle"], activePane: 0, collapsed: false },
      { id: "c-collapsed", runIds: ["r-wait"], activePane: 0, collapsed: true },
      { id: "c-stack", runIds: ["term-1", "r-run"], activePane: 0, collapsed: false },
    ];

    // Idle preferred column switches to non-collapsed matching column & its matching pane
    expect(
      findScopedColumnInWorkspace(cols, "active", runsById, {}, new Set(), "c-idle"),
    ).toEqual({ colId: "c-stack", paneIdx: 1 });

    // Waiting scope falls back to collapsed matching column when no non-collapsed column matches
    expect(
      findScopedColumnInWorkspace(cols, "waiting", runsById, {}, new Set(), "c-idle"),
    ).toEqual({ colId: "c-collapsed", paneIdx: 0 });

    // Preserves preferred column when its active pane already matches
    expect(
      findScopedColumnInWorkspace(
        [
          { id: "c-1", runIds: ["r-run"], activePane: 0, collapsed: false },
          { id: "c-2", runIds: ["r-wait"], activePane: 0, collapsed: false },
        ],
        "active",
        runsById,
        {},
        new Set(),
        "c-2",
      ),
    ).toEqual({ colId: "c-2", paneIdx: 0 });
  });
});
