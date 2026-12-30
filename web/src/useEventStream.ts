import { api, openEventStream } from "./api";
import { cleanPromptText } from "./MentionMenu";
import type { SharedBrowserUpdate } from "./PreviewPane";
import { playAttentionChime, playDoneChime } from "./sound";
import {
  LIVE_EVENTS_CAP,
  mergeIntoEventsAndSteps as mergeStreamBatch,
} from "./streamMerge";
import { makeColId } from "./stripState";
import type { AppearancePrefs } from "./themes";
import { isRunSettled } from "./triageModel";
import type {
  EventRecord,
  ProviderStatus,
  RunDetailResponse,
  RunPromptRecord,
  RunRecord,
  StepRecord,
  StripColumn,
  UsageSummaryResponse,
} from "./types";
import { safeHttpUrl } from "./urlSafety";

export interface OfflineSteerItem {
  machineId: string;
  runId: string;
  note: string;
  prov: string;
  model: string;
  effort: string;
  mode: string;
}

/**
 * Mutable per-machine SSE session state persisted across `streamEpoch` reconnects so
 * server restarts (`boot_id`) and state drift after disconnects (>3.5s) are always reconciled.
 */
export interface EventStreamSessionState {
  seenBootId: number;
  seenBootMachineId: string;
  seenSyncVersion: number;
  hasConnectedOnce: boolean;
}

export function createEventStreamSessionState(): EventStreamSessionState {
  return {
    seenBootId: 0,
    seenBootMachineId: "",
    seenSyncVersion: -1,
    hasConnectedOnce: false,
  };
}

export function resetEventStreamSessionState(state: EventStreamSessionState): void {
  state.seenBootId = 0;
  state.seenBootMachineId = "";
  state.seenSyncVersion = -1;
  state.hasConnectedOnce = false;
}

export interface EventStreamDeps {
  sessionState: EventStreamSessionState;

  // Mutable ref getters/setters & shared caches
  getMachineSwitchSeq: () => number;
  getSyncBootstrapped: () => boolean;
  setSyncBootstrapped: (v: boolean) => void;
  setLastSseActivityAt: (ms: number) => void;
  lastSseRunEventAt: Map<string, number>;
  pendingDbConfirmAfterComplete: Set<string>;
  lastChunkEventIdByRun: Map<string, number>;
  fullHistoryLoaded: Set<string>;
  detailsCache: Map<string, RunDetailResponse>;
  detailAccessOrder: Map<string, number>;
  autoTiledRunIds: Set<string>;

  // Reactive signal accessors & setters (never unwrapped values)
  activeRemote: () => { id: string } | null | undefined;
  connected: () => boolean;
  setConnected: (v: boolean) => void;
  setServerUpdated: (v: boolean) => void;
  bumpStreamEpoch: () => void;
  hydratedRunIds: () => Set<string>;
  activeWsOpenRunIds: () => Set<string>;
  defaultProvider: () => string;
  runsById: () => Map<string, RunRecord>;
  detailsMap: () => Record<string, RunDetailResponse>;
  setDetailsMap: (
    nextOrFn:
      | Record<string, RunDetailResponse>
      | ((prev: Record<string, RunDetailResponse>) => Record<string, RunDetailResponse>),
  ) => void;
  setRuns: (nextOrFn: RunRecord[] | ((prev: RunRecord[]) => RunRecord[])) => void;
  setProviders: (p: ProviderStatus[]) => void;
  setLiveActivityHints: (
    fn: (prev: Record<string, string>) => Record<string, string>,
  ) => void;
  setRunStatusVersion: (fn: (v: number) => number) => void;
  setUnreadRunIds: (fn: (prev: string[]) => string[]) => void;
  setWorkspaceDirs: (
    fn: (prev: Record<string, string>) => Record<string, string>,
  ) => void;
  activeWorkspace: () => string;
  setActiveWorkspace: (ws: string) => void;
  setOverviewMode: (v: boolean) => void;
  overviewMode: () => boolean;
  setZenFocusMode: (v: boolean) => void;
  setSharedBrowser: (b: SharedBrowserUpdate | null) => void;
  autoTileWorkers: () => boolean;
  columnsByWs: () => Record<string, StripColumn[]>;
  setColumnsByWs: (
    fn: (prev: Record<string, StripColumn[]>) => Record<string, StripColumn[]>,
  ) => void;
  focusedCol: () => StripColumn | null | undefined;
  activePeekRunIds?: () => Set<string>;
  soundEnabled: () => boolean;
  notifyEnabled: () => boolean;
  autoAuditConductor?: () => boolean;
  appearance: () => AppearancePrefs;
  drainNextQueuedForRun: (runId: string) => void;
  setUsageSummary: (u: UsageSummaryResponse) => void;

  // App action helpers
  needsBootstrapRetry?: () => boolean;
  retryBootstrap?: () => void;
  refreshRunsAndUsage: (force?: boolean) => Promise<void> | void;
  refreshBudgetStatus: () => void;
  applyRemoteSyncState: (rawJson: string, isInitialBoot?: boolean) => unknown;
  applyRemoteQueuedForRun: (runId: string, rawItemsJson: string) => void;
  applyRemoteQueuedMap: (rawMapJson: string) => void;
  ensureRunDetail: (runId: string, force?: boolean) => Promise<void> | void;
  patchRunDetailFine: (rid: string, next: RunDetailResponse, bumpStatusMeta: boolean) => void;
  bumpDetailSeq: (runId: string) => number;
  syncRunsIntoColumns: (all: RunRecord[]) => void;
  reconcileHydratedRunsFromList: (all: RunRecord[]) => void;
  workspaceDirOf: (ws: string) => string;
  ensureWorkspaceRegistered: (ws: string) => void;
  resolveInsertIndex: (ws: string, list: StripColumn[]) => number;
  spawnDiffColumn: (ws?: string, dir?: string) => void;
  spawnFilesColumn: (ws?: string, dir?: string, initialFile?: string, initialLine?: number) => void;
  spawnPreviewColumn: (ws?: string, initialUrl?: string) => void;
  spawnTerminalColumn: (ws?: string, dir?: string, sshTarget?: string, initCmd?: string) => Promise<void> | void;
  jumpToRun: (run: RunRecord) => void;
  focusRunById: (runId: string) => void;
  markRunUnread: (runId: string) => void;
  isRunMuted: (runId: string) => boolean;
  showToast: (
    msg: string,
    opts?: { undoLabel?: string; onUndo?: () => void; actionLabel?: string; onClick?: () => void },
  ) => void;
  showError: (msg: string) => void;
}

/**
 * Attaches the live SSE stream (`/api/stream`) bound to the active machine (Local or Remote)
 * along with 30fps token coalescing, instant 0ms lifecycle patching, reconnect reconciliation,
 * subagent auto-tiling, follow-up queue dispatch, and desktop/in-app notifications.
 * Returns a teardown function suitable for SolidJS `createEffect` cleanup.
 */
export function attachEventStream(deps: EventStreamDeps): () => void {
  const { sessionState } = deps;
  const curMach = deps.activeRemote()?.id ?? "local";
  if (curMach !== sessionState.seenBootMachineId) {
    sessionState.seenBootMachineId = curMach;
    sessionState.seenBootId = 0;
    sessionState.seenSyncVersion = -1;
    sessionState.hasConnectedOnce = false;
  }

  let closedReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const subagentTimers = new Set<ReturnType<typeof setTimeout>>();
  let onDuetEvent: (rawData: string) => void = () => {};

  const reconcileOnReconnect = (remoteSyncVer?: number) => {
    const seq = deps.getMachineSwitchSeq();
    api.clearRunsEtagCache();
    void deps.refreshRunsAndUsage(true);
    if (
      !deps.getSyncBootstrapped() ||
      remoteSyncVer === undefined ||
      remoteSyncVer !== sessionState.seenSyncVersion
    ) {
      void api
        .syncStateGet()
        .then((remote) => {
          if (seq !== deps.getMachineSwitchSeq()) return;
          if (remote.version > 0 && remote.workspaces_json && remote.workspaces_json !== "[]") {
            const applied = deps.applyRemoteSyncState(
              JSON.stringify(remote),
              !deps.getSyncBootstrapped(),
            );
            if (applied) deps.setSyncBootstrapped(true);
          } else if (remote.version === 0) {
            deps.setSyncBootstrapped(true);
          }
          sessionState.seenSyncVersion = remote.version;
        })
        .catch(() => {});
    }
    void api
      .queuedList()
      .then((res) => {
        if (seq !== deps.getMachineSwitchSeq()) return;
        if (typeof res?.queued_messages_json === "string") {
          deps.applyRemoteQueuedMap(res.queued_messages_json);
        }
      })
      .catch(() => {});
    const hyd = deps.hydratedRunIds();
    for (const id of hyd) {
      void deps.ensureRunDetail(id, true);
    }
  };

  const es = openEventStream("/api/stream", {
    events: ["ping", "ready", "resync", "duet"],
    onOpen: () => {
      deps.setLastSseActivityAt(Date.now());
      if (closedReconnectTimer !== null) {
        clearTimeout(closedReconnectTimer);
        closedReconnectTimer = null;
      }
    },
    onMessage: (eventName, raw) => {
      if (eventName === "ping") {
        deps.setLastSseActivityAt(Date.now());
        if (!deps.connected()) deps.setConnected(true);
        return;
      }
      if (eventName === "resync") {
        deps.setLastSseActivityAt(Date.now());
        api.clearRunsEtagCache();
        reconcileOnReconnect();
        return;
      }
      if (eventName === "ready") {
        deps.setLastSseActivityAt(Date.now());
        deps.setConnected(true);
        const wasConnectedBefore = sessionState.hasConnectedOnce;
        sessionState.hasConnectedOnce = true;
        deps.refreshBudgetStatus();
        let readyBootId = 0;
        let readySyncVer: number | undefined;
        let readyResync = false;
        try {
          if (typeof raw === "string" && raw.trim().startsWith("{")) {
            const parsed = JSON.parse(raw) as {
              boot_id?: number;
              sync_version?: number;
              resync?: boolean;
            };
            if (typeof parsed.boot_id === "number" && parsed.boot_id > 0) readyBootId = parsed.boot_id;
            if (typeof parsed.sync_version === "number") readySyncVer = parsed.sync_version;
            if (parsed.resync) readyResync = true;
          }
        } catch {}
        const handleBootRestart = (nextBootId: number) => {
          sessionState.seenBootId = nextBootId;
          // Server event IDs reset back to SQLite MAX(id) on restart, below old RAM-only chunk IDs.
          deps.lastChunkEventIdByRun.clear();
          api.clearRunsEtagCache();
          deps.setServerUpdated(true);
        };
        if (readyBootId > 0) {
          if (sessionState.seenBootId === 0) sessionState.seenBootId = readyBootId;
          else if (readyBootId !== sessionState.seenBootId) {
            handleBootRestart(readyBootId);
          }
        } else {
          const switchSeq = deps.getMachineSwitchSeq();
          void api
            .health()
            .then((h) => {
              if (switchSeq !== deps.getMachineSwitchSeq()) return;
              if (!h.boot_id) return;
              if (sessionState.seenBootId === 0) sessionState.seenBootId = h.boot_id;
              else if (h.boot_id !== sessionState.seenBootId) {
                handleBootRestart(h.boot_id);
              }
            })
            .catch(() => {});
        }
        if (wasConnectedBefore && typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("duet:sse-reconnected"));
        }
        if (deps.needsBootstrapRetry?.()) {
          deps.retryBootstrap?.();
        }
        if (wasConnectedBefore || readyResync) {
          reconcileOnReconnect(readySyncVer);
        } else if (readySyncVer !== undefined) {
          sessionState.seenSyncVersion = readySyncVer;
        }
        return;
      }
      if (eventName === "duet") {
        onDuetEvent(raw);
      }
    },
    onError: (_err, info) => {
      deps.setConnected(false);
      // Remote fetch-based SSE manages its own exponential backoff & Last-Event-ID;
      // only restart streamEpoch when a native EventSource enters CLOSED state.
      if (info?.managedReconnect) return;
      if (info?.closed && closedReconnectTimer === null) {
        closedReconnectTimer = setTimeout(() => {
          closedReconnectTimer = null;
          if (!deps.connected() && es.isClosed()) {
            api.clearRunsEtagCache();
            deps.bumpStreamEpoch();
          }
        }, 3500);
      }
    },
  });

  const pendingRuns = new Set<string>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  // Coalesce high-frequency streaming SSE events onto a display-locked ~60fps cadence (~14ms)
  // using pure requestAnimationFrame (no setTimeout -> rAF double-hop jitter), so 60Hz displays
  // update smoothly every frame and 120-240Hz displays stay capped at ~60fps.
  const STREAM_FLUSH_MIN_MS = 14;
  const pendingStreamByRun = new Map<string, EventRecord[]>();
  let streamFlushRaf: number | null = null;
  let streamFlushFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let lastStreamFlushAt = 0;
  let pendingActivityHints: Record<string, string> | null = null;
  let activityHintTimer: ReturnType<typeof setTimeout> | null = null;
  const flushActivityHints = () => {
    if (activityHintTimer !== null) {
      clearTimeout(activityHintTimer);
      activityHintTimer = null;
    }
    const patch = pendingActivityHints;
    if (!patch) return;
    pendingActivityHints = null;
    deps.setLiveActivityHints((prev) => {
      let changed = false;
      for (const k of Object.keys(patch)) {
        if (prev[k] !== patch[k]) {
          changed = true;
          break;
        }
      }
      return changed ? { ...prev, ...patch } : prev;
    });
  };

  const isStatusMetaEvent = (ev: EventRecord): boolean =>
    ev.kind === "prompt_needed" ||
    ev.kind === "prompt_answered" ||
    ev.kind === "prompt_dismissed" ||
    ev.kind === "approval_needed" ||
    ev.kind === "step_started" ||
    ev.kind === "step_completed" ||
    ev.kind === "step_failed" ||
    ev.kind === "run_completed" ||
    ev.kind === "run_failed" ||
    ev.kind === "run_cancelled";

  const flushStreamBatch = () => {
    if (streamFlushRaf !== null) {
      cancelAnimationFrame(streamFlushRaf);
      streamFlushRaf = null;
    }
    if (streamFlushFallbackTimer !== null) {
      clearTimeout(streamFlushFallbackTimer);
      streamFlushFallbackTimer = null;
    }
    if (pendingStreamByRun.size === 0) return;
    lastStreamFlushAt = performance.now();
    const batch = Array.from(pendingStreamByRun.entries());
    pendingStreamByRun.clear();
    // Capture compact 1-line live activity hints for unhydrated threads too
    let hintPatch: Record<string, string> | null = null;
    for (const [runId, evs] of batch) {
      for (let i = evs.length - 1; i >= 0; i--) {
        const ev = evs[i];
        if (
          ev.kind === "command" ||
          ev.kind === "tool" ||
          ev.kind === "thought" ||
          (ev.kind === "info" && ev.text && !ev.text.startsWith("POST "))
        ) {
          const txt = (ev.text || "").replace(/\s+/g, " ").trim();
          if (!txt) continue;
          const prefix = ev.kind === "command" ? "$ " : "";
          if (!hintPatch) hintPatch = {};
          hintPatch[runId] = `${prefix}${txt.slice(0, 72)}`;
          break;
        }
      }
    }
    if (hintPatch) {
      pendingActivityHints = pendingActivityHints
        ? { ...pendingActivityHints, ...hintPatch }
        : hintPatch;
      if (activityHintTimer === null) {
        activityHintTimer = setTimeout(flushActivityHints, 220);
      }
    }
    const missingStepRuns = new Set<string>();
    const missingHydratedRuns = new Set<string>();
    const mergeIntoEventsAndSteps = (
      runId: string,
      events: EventRecord[],
      steps: RunDetailResponse["steps"],
      incoming: EventRecord[],
    ) => {
      const res = mergeStreamBatch(runId, events, steps, incoming, {
        fullHistoryLoaded: deps.fullHistoryLoaded.has(runId),
        defaultProvider: deps.defaultProvider(),
      });
      if (!res) return null;
      if (res.synthesizedPlaceholder) missingStepRuns.add(runId);
      return { nextEvents: res.nextEvents, nextSteps: res.nextSteps };
    };
    const hydNow = deps.hydratedRunIds();
    let metaChanged = false;
    for (const [runId, incoming] of batch) {
      if (incoming.length === 0) continue;
      const cur = deps.detailsCache.get(runId);
      if (cur) {
        const merged = mergeIntoEventsAndSteps(runId, cur.events, cur.steps, incoming);
        if (merged) {
          // Only bump global runStatusVersion on step-count or lifecycle/prompt events,
          // NOT on 30Hz thought/tool/command streaming ticks (liveActivityHints handles those throttled).
          const hasMetaEvent =
            merged.nextSteps.length !== cur.steps.length || incoming.some(isStatusMetaEvent);
          if (hasMetaEvent) metaChanged = true;
          deps.patchRunDetailFine(
            runId,
            { ...cur, steps: merged.nextSteps, events: merged.nextEvents },
            false,
          );
        }
      } else if (hydNow.has(runId)) {
        missingHydratedRuns.add(runId);
      }
      // Also live-patch any loaded parent thread whose children[] contains this subagent
      const parentRunId = deps.runsById().get(runId)?.parent_run_id || cur?.run.parent_run_id;
      if (parentRunId) {
        const parent = deps.detailsCache.get(parentRunId);
        if (parent?.children && parent.children.length > 0) {
          const childIdx = parent.children.findIndex((c) => c.run.id === runId);
          if (childIdx >= 0) {
            const child = parent.children[childIdx];
            const merged = mergeIntoEventsAndSteps(runId, child.events, child.steps, incoming);
            if (merged) {
              if (merged.nextSteps.length !== child.steps.length || incoming.some(isStatusMetaEvent)) {
                metaChanged = true;
              }
              const nextChildren = parent.children.slice();
              nextChildren[childIdx] = {
                ...child,
                steps: merged.nextSteps,
                events: merged.nextEvents,
              };
              deps.patchRunDetailFine(parentRunId, { ...parent, children: nextChildren }, false);
            }
          }
        }
      }
    }
    if (metaChanged) {
      deps.setRunStatusVersion((v) => v + 1);
    }
    for (const rid of missingStepRuns) {
      void deps.ensureRunDetail(rid, true);
    }
    for (const rid of missingHydratedRuns) {
      void deps.ensureRunDetail(rid, true);
    }
  };

  const enqueueStreamEvent = (ev: EventRecord) => {
    if (ev.kind === "chunk") {
      const prevHighWater = deps.lastChunkEventIdByRun.get(ev.run_id) ?? -1;
      if (ev.id <= prevHighWater) return;
      deps.lastChunkEventIdByRun.delete(ev.run_id);
      deps.lastChunkEventIdByRun.set(ev.run_id, ev.id);
      if (deps.lastChunkEventIdByRun.size > 512) {
        const oldestRun = deps.lastChunkEventIdByRun.keys().next().value;
        if (oldestRun !== undefined && oldestRun !== ev.run_id) {
          deps.lastChunkEventIdByRun.delete(oldestRun);
        }
      }
    }
    const list = pendingStreamByRun.get(ev.run_id);
    if (list) list.push(ev);
    else pendingStreamByRun.set(ev.run_id, [ev]);
    if (streamFlushRaf === null && streamFlushFallbackTimer === null) {
      if (typeof document !== "undefined" && document.hidden) {
        streamFlushFallbackTimer = setTimeout(flushStreamBatch, 100);
      } else {
        const onRafFlush = () => {
          streamFlushRaf = null;
          if (pendingStreamByRun.size === 0) return;
          if (performance.now() - lastStreamFlushAt >= STREAM_FLUSH_MIN_MS) {
            flushStreamBatch();
          } else {
            streamFlushRaf = requestAnimationFrame(onRafFlush);
          }
        };
        streamFlushRaf = requestAnimationFrame(onRafFlush);
      }
    }
  };

  let needsFullList = false;
  const pendingSyncRuns = new Set<string>();
  let syncFlushTimer: ReturnType<typeof setTimeout> | null = null;

  const flushPendingRuns = (ids: string[]) => {
    const hyd = deps.hydratedRunIds();
    const loaded = deps.detailsMap();
    let staleToEvict: string[] | null = null;
    for (const id of ids) {
      if (hyd.has(id)) {
        void deps.ensureRunDetail(id, true);
      } else if (loaded[id] || deps.detailsCache.has(id)) {
        // Off-screen cached detail changed: evict stale entry instead of eagerly
        // downloading hundreds of KB in the background for a non-visible column.
        if (!staleToEvict) staleToEvict = [];
        staleToEvict.push(id);
      }
    }
    if (staleToEvict && staleToEvict.length > 0) {
      const toDrop = staleToEvict;
      deps.setDetailsMap((prev) => {
        let next: Record<string, RunDetailResponse> | null = null;
        for (const id of toDrop) {
          if (prev[id] && !deps.hydratedRunIds().has(id)) {
            if (!next) next = { ...prev };
            delete next[id];
            deps.detailAccessOrder.delete(id);
            deps.autoTiledRunIds.delete(id);
            deps.lastSseRunEventAt.delete(id);
            // Invalidate any stale in-flight fetch so it cannot resurrect outdated data
            deps.bumpDetailSeq(id);
          }
        }
        return next ?? prev;
      });
    }
  };

  const scheduleRefresh = (runId: string, refreshList = false) => {
    if (runId) pendingRuns.add(runId);
    if (refreshList) needsFullList = true;
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const seq = deps.getMachineSwitchSeq();
      const ids = Array.from(pendingRuns);
      const doList = needsFullList;
      pendingRuns.clear();
      needsFullList = false;
      if (doList) {
        void api
          .runs()
          .then((all) => {
            if (seq !== deps.getMachineSwitchSeq()) return;
            deps.setRuns(all);
            deps.syncRunsIntoColumns(all);
            deps.reconcileHydratedRunsFromList(all);
          })
          .catch(() => {});
      }
      flushPendingRuns(ids);
    }, 20);
  };

  const scheduleSyncedRefresh = (runId: string, refreshList = false) => {
    if (refreshList) {
      scheduleRefresh(runId, true);
      return;
    }
    if (runId) pendingSyncRuns.add(runId);
    if (syncFlushTimer) return;
    syncFlushTimer = setTimeout(() => {
      syncFlushTimer = null;
      const ids = Array.from(pendingSyncRuns);
      pendingSyncRuns.clear();
      flushPendingRuns(ids);
    }, 80);
  };

  const applyInstantLifecycle = <
    T extends {
      run: RunRecord;
      steps: StepRecord[];
      events: EventRecord[];
      prompts?: RunPromptRecord[];
    },
  >(
    cur: T,
    ev: EventRecord,
  ): T | null => {
    const lastId = cur.events.length > 0 ? cur.events[cur.events.length - 1].id : -1;
    const alreadyHasEvent = ev.id <= lastId && cur.events.some((e) => e.id === ev.id);
    let nextEvents = alreadyHasEvent ? cur.events : cur.events.concat(ev);
    if (
      !alreadyHasEvent &&
      !deps.fullHistoryLoaded.has(cur.run.id) &&
      nextEvents.length > LIVE_EVENTS_CAP
    ) {
      nextEvents = nextEvents.slice(nextEvents.length - LIVE_EVENTS_CAP);
    }

    let nextRun = cur.run;
    let nextPrompts = cur.prompts;
    let nextSteps = cur.steps;
    const ts = ev.ts || Date.now();

    if (ev.kind === "steer" && ev.step_id) {
      if (!cur.steps.some((s) => s.step_id === ev.step_id)) {
        const synth: StepRecord = {
          run_id: ev.run_id,
          step_id: ev.step_id,
          title: "Reply",
          kind: "agent",
          provider: cur.steps[0]?.provider || deps.defaultProvider(),
          model: cur.steps[0]?.model || "",
          needs: [],
          prompt: ev.text,
          system: "",
          command: "",
          status: "running",
          approval_required: false,
          approved: true,
          retry_max: 0,
          attempt: 1,
          output: "",
          error: "",
          started_at: ts,
          finished_at: 0,
          seq: cur.steps.length + 1,
        };
        nextSteps = cur.steps.concat(synth);
      }
      nextRun = { ...cur.run, status: "running", archived: false, settled_at: 0, updated_at: ts };
    } else if (ev.kind === "step_started" && ev.step_id) {
      if (cur.steps.some((s) => s.step_id === ev.step_id)) {
        nextSteps = cur.steps.map((s) =>
          s.step_id === ev.step_id
            ? alreadyHasEvent
              ? { ...s, status: "running", started_at: s.started_at || ts }
              : {
                  ...s,
                  status: "running",
                  output: "",
                  error: "",
                  started_at: ts,
                  finished_at: 0,
                }
            : s,
        );
      } else {
        nextSteps = cur.steps.concat({
          run_id: ev.run_id,
          step_id: ev.step_id,
          title: ev.step_id.startsWith("steer_") ? "Reply" : "Respond",
          kind: "agent",
          provider: cur.steps[0]?.provider || deps.defaultProvider(),
          model: cur.steps[0]?.model || "",
          needs: [],
          prompt: "",
          system: "",
          command: "",
          status: "running",
          approval_required: false,
          approved: true,
          retry_max: 0,
          attempt: 1,
          output: "",
          error: "",
          started_at: ts,
          finished_at: 0,
          seq: cur.steps.length + 1,
        });
      }
      if (cur.run.status !== "running" || cur.run.error || cur.run.finished_at) {
        nextRun = {
          ...cur.run,
          status: "running",
          error: "",
          rate_limit_msg: "",
          archived: false,
          settled_at: 0,
          finished_at: 0,
          updated_at: ts,
        };
      }
    } else if (ev.kind === "step_completed" && ev.step_id) {
      nextSteps = cur.steps.map((s) =>
        s.step_id === ev.step_id ? { ...s, status: "completed", finished_at: ts } : s,
      );
    } else if (ev.kind === "step_failed" && ev.step_id) {
      nextSteps = cur.steps.map((s) =>
        s.step_id === ev.step_id
          ? { ...s, status: "failed", error: ev.text || s.error, finished_at: ts }
          : s,
      );
    } else if (ev.kind === "step_cancelled" && ev.step_id) {
      nextSteps = cur.steps.map((s) =>
        s.step_id === ev.step_id ? { ...s, status: "cancelled", finished_at: ts } : s,
      );
    } else if (ev.kind === "run_started") {
      nextRun = { ...cur.run, status: "running", updated_at: ts };
    } else if (ev.kind === "run_completed") {
      nextRun = { ...cur.run, status: "completed", updated_at: ts, finished_at: ts };
      if (cur.steps.some((s) => s.status === "running" || s.status === "pending")) {
        nextSteps = cur.steps.map((s) =>
          s.status === "running" || s.status === "pending"
            ? { ...s, status: "completed", finished_at: s.finished_at || ts }
            : s,
        );
      }
    } else if (ev.kind === "run_failed") {
      nextRun = { ...cur.run, status: "failed", updated_at: ts, finished_at: ts };
      if (cur.steps.some((s) => s.status === "running" || s.status === "pending")) {
        nextSteps = cur.steps.map((s) =>
          s.status === "running" || s.status === "pending"
            ? { ...s, status: "failed", finished_at: s.finished_at || ts }
            : s,
        );
      }
    } else if (ev.kind === "run_cancelled") {
      nextRun = { ...cur.run, status: "cancelled", updated_at: ts, finished_at: ts };
      if (cur.steps.some((s) => s.status === "running" || s.status === "pending")) {
        nextSteps = cur.steps.map((s) =>
          s.status === "running" || s.status === "pending"
            ? { ...s, status: "cancelled", finished_at: s.finished_at || ts }
            : s,
        );
      }
    } else if (ev.kind === "rate_limited") {
      nextRun = { ...cur.run, status: "rate_limited", rate_limit_msg: ev.text, updated_at: ts };
    } else if (ev.kind === "rate_limit_resumed") {
      nextRun = { ...cur.run, status: "running", rate_limit_msg: "", updated_at: ts };
    } else if (ev.kind === "approval_needed") {
      nextRun = { ...cur.run, status: "waiting_approval", updated_at: ts };
    } else if (ev.kind === "prompt_needed") {
      nextRun = { ...cur.run, status: "waiting_input", updated_at: ts };
      const rawTxt = (ev.text || "").trim();
      if (rawTxt.startsWith("{")) {
        try {
          const parsed = JSON.parse(rawTxt) as RunPromptRecord;
          if (parsed && typeof parsed.id === "string" && parsed.id) {
            const list = nextPrompts ?? [];
            const idx = list.findIndex((p) => p.id === parsed.id);
            if (idx >= 0) {
              const copy = list.slice();
              copy[idx] = parsed;
              nextPrompts = copy;
            } else {
              nextPrompts = list.concat(parsed);
            }
          }
        } catch {
          // Plain title fallback
        }
      }
    } else if (ev.kind === "prompt_answered" || ev.kind === "prompt_dismissed") {
      const resolvedStatus = ev.kind === "prompt_answered" ? "answered" : "dismissed";
      const targetId = (ev.text || "").trim();
      if (nextPrompts && nextPrompts.length > 0 && targetId) {
        let changedPrompt = false;
        const mapped = nextPrompts.map((p) => {
          if (p.id === targetId && p.status !== resolvedStatus) {
            changedPrompt = true;
            return { ...p, status: resolvedStatus, answered_at: p.answered_at || ts };
          }
          return p;
        });
        if (changedPrompt) nextPrompts = mapped;
      }
      const stillPending = Boolean(
        nextPrompts && nextPrompts.some((p) => (p.status || "").toLowerCase() === "pending"),
      );
      if (!stillPending && cur.run.status === "waiting_input") {
        nextRun = { ...cur.run, status: "running", updated_at: ts };
      }
    } else if (ev.kind === "run_settled") {
      nextRun = {
        ...cur.run,
        archived: true,
        settle_note: ev.text || cur.run.settle_note,
        settled_at: ts,
        updated_at: ts,
      };
    } else if (ev.kind === "run_restored") {
      nextRun = {
        ...cur.run,
        archived: false,
        settled_at: 0,
        vault_archived_at: 0,
        snoozed_until: 0,
        updated_at: ts,
      };
    } else if (ev.kind === "run_vault_archived") {
      nextRun = {
        ...cur.run,
        archived: true,
        vault_archived_at: ts,
        updated_at: ts,
      };
    } else if (ev.kind === "run_vault_unarchived") {
      nextRun = {
        ...cur.run,
        archived: false,
        settled_at: 0,
        vault_archived_at: 0,
        updated_at: ts,
      };
    } else if (ev.kind === "run_snoozed") {
      const until = Number(ev.text) || 0;
      nextRun = { ...cur.run, snoozed_until: until, woke_from_snooze: false, updated_at: ts };
    } else if (ev.kind === "run_woke") {
      nextRun = { ...cur.run, snoozed_until: 0, woke_from_snooze: true, updated_at: ts };
    } else if (ev.kind === "run_updated" && ev.text) {
      let nextTitle = cur.run.title;
      let nextPinned = cur.run.pinned;
      if (ev.text.trim().startsWith("{")) {
        try {
          const p = JSON.parse(ev.text) as {
            title?: string;
            set_title?: boolean;
            pinned?: boolean;
            set_pinned?: boolean;
          };
          if (p.set_title && typeof p.title === "string") nextTitle = p.title;
          if (p.set_pinned && typeof p.pinned === "boolean") nextPinned = p.pinned;
        } catch {
          nextTitle = ev.text;
        }
      } else {
        nextTitle = ev.text;
      }
      nextRun = { ...cur.run, title: nextTitle, pinned: nextPinned, updated_at: ts };
    }

    if (
      nextEvents === cur.events &&
      nextRun === cur.run &&
      nextSteps === cur.steps &&
      nextPrompts === cur.prompts
    ) {
      return null;
    }
    return {
      ...cur,
      run: nextRun,
      steps: nextSteps,
      events: nextEvents,
      ...(nextPrompts !== cur.prompts ? { prompts: nextPrompts } : {}),
    };
  };

  onDuetEvent = (rawData: string) => {
    deps.setLastSseActivityAt(Date.now());
    deps.setConnected(true);
    try {
      const ev = JSON.parse(rawData) as EventRecord;
      if (ev.run_id) {
        deps.lastSseRunEventAt.set(ev.run_id, Date.now());
        if (
          ev.kind === "step_completed" ||
          ev.kind === "run_completed" ||
          ev.kind === "step_failed" ||
          ev.kind === "run_failed"
        ) {
          deps.pendingDbConfirmAfterComplete.add(ev.run_id);
        }
      }
      if (ev.kind === "config_reloaded") {
        const seq = deps.getMachineSwitchSeq();
        void api
          .providers()
          .then((p) => {
            if (seq !== deps.getMachineSwitchSeq()) return;
            deps.setProviders(p);
          })
          .catch(() => {});
        return;
      }
      if (ev.kind === "runs_imported") {
        scheduleRefresh("", true);
        return;
      }
      if (ev.kind === "run_synced") {
        // Coalesce bursty T3 / Antigravity live sync notifications and only refetch hydrated columns,
        // while immediately bumping updated_at in runs() so Working & Live stay fresh.
        const known = deps.runsById().has(ev.run_id);
        const cur = known ? deps.runsById().get(ev.run_id) : undefined;
        if (cur && ev.run_id && ev.ts && ev.ts > (cur.updated_at || 0)) {
          deps.setRuns((prev) => {
            const idx = prev.findIndex((r) => r.id === ev.run_id);
            if (idx < 0 || ev.ts <= (prev[idx].updated_at || 0)) return prev;
            const copy = prev.slice();
            copy[idx] = { ...prev[idx], updated_at: ev.ts };
            return copy;
          });
        }
        scheduleSyncedRefresh(ev.run_id, !known);
        // If a subagent synced, also refresh its hydrated parent thread so inline subagent cards stay live
        if (cur?.parent_run_id) {
          scheduleSyncedRefresh(cur.parent_run_id, false);
        } else {
          const loaded = deps.detailsMap();
          for (const pid of Object.keys(loaded)) {
            if (loaded[pid]?.children?.some((c) => c.run.id === ev.run_id)) {
              scheduleSyncedRefresh(pid, false);
            }
          }
        }
        return;
      }
      if (ev.kind === "sync_state") {
        deps.applyRemoteSyncState(ev.text);
        return;
      }
      if (ev.kind === "queued_updated" && ev.run_id) {
        deps.applyRemoteQueuedForRun(ev.run_id, ev.text);
        return;
      }
      if (ev.kind === "run_deleted" && ev.run_id) {
        const delId = ev.run_id;
        let nextRunsAfterDel: RunRecord[] | null = null;
        deps.setRuns((prev) => {
          if (!prev.some((r) => r.id === delId)) return prev;
          nextRunsAfterDel = prev.filter((r) => r.id !== delId);
          return nextRunsAfterDel;
        });
        deps.setDetailsMap((prev) => {
          if (!prev[delId]) return prev;
          const copy = { ...prev };
          delete copy[delId];
          return copy;
        });
        deps.setUnreadRunIds((prev) =>
          prev.includes(delId) ? prev.filter((id) => id !== delId) : prev,
        );
        if (nextRunsAfterDel) deps.syncRunsIntoColumns(nextRunsAfterDel);
        return;
      }
      if (ev.kind === "device_paired") {
        deps.showToast(`Paired device: ${ev.text || "Phone"}`);
        return;
      }
      if (ev.kind === "device_revoked") {
        return;
      }
      if (ev.kind === "open_pane" && ev.text) {
        try {
          const req = JSON.parse(ev.text) as {
            kind?: string;
            workspace?: string;
            dir?: string;
            target?: string;
          };
          const targetWs =
            (req.workspace || deps.activeWorkspace()).trim() || deps.activeWorkspace();
          const targetDir = (req.dir || deps.workspaceDirOf(targetWs) || ".").trim();
          const k = (req.kind || "diff").trim();
          deps.setZenFocusMode(false);
          deps.setOverviewMode(false);
          if (k === "diff") {
            deps.spawnDiffColumn(targetWs, targetDir);
            deps.showToast("Conductor opened Git Diff");
          } else if (k === "files") {
            deps.spawnFilesColumn(targetWs, targetDir, req.target || "", 0);
            deps.showToast(`Conductor opened ${req.target || "Files"}`);
          } else if (k === "preview") {
            const validatedUrl = safeHttpUrl(req.target) || "";
            deps.spawnPreviewColumn(targetWs, validatedUrl);
            deps.showToast(
              validatedUrl
                ? "Conductor opened Preview"
                : "Conductor opened Preview (blocked invalid URL)",
            );
          } else if (k === "terminal") {
            // Never auto-execute arbitrary shell commands from SSE open_pane events
            const requestedCmd = (req.target || "").trim();
            void deps.spawnTerminalColumn(targetWs, targetDir, "", "");
            deps.showToast(
              requestedCmd
                ? `Conductor opened Terminal (suggested: ${requestedCmd.slice(0, 80)})`
                : "Conductor opened Terminal",
            );
          } else if (k === "thread" && req.target) {
            const found = deps.runsById().get(req.target);
            if (found) {
              deps.jumpToRun(found);
            } else {
              const seq = deps.getMachineSwitchSeq();
              void api
                .runDetail(req.target)
                .then((d) => {
                  if (seq !== deps.getMachineSwitchSeq()) return;
                  deps.setDetailsMap((prev) => ({ ...prev, [d.run.id]: d }));
                  deps.jumpToRun(d.run);
                })
                .catch(() => {});
            }
          }
        } catch {}
        return;
      }
      if (ev.kind === "focus_run") {
        const targetId = (ev.run_id || ev.text || "").trim();
        if (targetId) {
          window.focus();
          deps.focusRunById(targetId);
        }
        return;
      }
      if (ev.kind === "open_workspace" && ev.text) {
        const parts = ev.text.split("\t");
        const targetWs = (parts[0] || "main").trim();
        const targetDir = (parts[1] || "").trim();
        if (targetWs) {
          deps.ensureWorkspaceRegistered(targetWs);
          if (targetDir) {
            deps.setWorkspaceDirs((prev) => ({ ...prev, [targetWs]: targetDir }));
          }
          deps.setActiveWorkspace(targetWs);
          deps.setOverviewMode(false);
          deps.setZenFocusMode(false);
          deps.showToast(`Opened /${targetWs}${targetDir ? ` (${targetDir})` : ""}`);
        }
        return;
      }
      if (ev.kind === "browser_updated") {
        try {
          const b = JSON.parse(ev.text) as SharedBrowserUpdate;
          deps.setSharedBrowser(b);
        } catch {}
        return;
      }
      // Direct SSE delta patching: coalesce high-frequency streaming frames at ~30fps!
      // Include `tasks` so mid-turn checklist updates patch events[] cleanly without triggering
      // full GET /api/runs/:id refetches that interrupt live token streaming.
      const isStreamingDelta =
        ev.kind === "chunk" ||
        ev.kind === "thought" ||
        ev.kind === "command" ||
        ev.kind === "tool" ||
        ev.kind === "tasks" ||
        ev.kind === "stall_warning" ||
        ev.kind === "info" ||
        ev.kind === "log";
      if (isStreamingDelta) {
        enqueueStreamEvent(ev);
        // When Antigravity spawns a native subagent, conversation_summaries.db flushes 1-5s after
        // invoke_subagent returns; schedule follow-up detail reconciles so cards appear immediately.
        if (ev.kind === "tool" && ev.run_id && (ev.text || "").includes("invoke_subagent")) {
          const rid = ev.run_id;
          for (const delay of [2200, 6500]) {
            const tid = setTimeout(() => {
              subagentTimers.delete(tid);
              if (deps.hydratedRunIds().has(rid)) void deps.ensureRunDetail(rid, true);
            }, delay);
            subagentTimers.add(tid);
          }
        }
        return;
      }
      // Flush any pending streaming tokens before lifecycle events so order stays exact
      flushStreamBatch();

      // Prune stale liveActivityHints when a run finishes or is deleted
      if (
        ev.run_id &&
        (ev.kind === "run_completed" ||
          ev.kind === "run_failed" ||
          ev.kind === "run_cancelled" ||
          ev.kind === "run_deleted")
      ) {
        const finishedId = ev.run_id;
        deps.setLiveActivityHints((prev) => {
          if (!(finishedId in prev)) return prev;
          const next = { ...prev };
          delete next[finishedId];
          return next;
        });
      }

      // Instant 0ms run_created upsert when backend emits full RunRecord JSON
      let createdRunInstant: RunRecord | null = null;
      if (ev.kind === "run_created" && ev.text && ev.text.trim().startsWith("{")) {
        try {
          const parsed = JSON.parse(ev.text) as RunRecord;
          if (parsed && parsed.id) {
            createdRunInstant = parsed;
            let updatedRuns: RunRecord[] = [];
            deps.setRuns((prev) => {
              if (prev.some((r) => r.id === parsed.id)) {
                updatedRuns = prev;
                return prev;
              }
              updatedRuns = [parsed, ...prev];
              return updatedRuns;
            });
            if (parsed.thread_kind !== "subagent") {
              deps.syncRunsIntoColumns(updatedRuns);
            }
            // Pre-seed detail cache with the initial prompt turn so the column renders at 0ms
            deps.setDetailsMap((prev) => {
              if (prev[parsed.id]) return prev;
              const initStep: StepRecord = {
                run_id: parsed.id,
                step_id: "respond",
                title: "Respond",
                kind: "agent",
                provider: deps.defaultProvider(),
                model: "",
                needs: [],
                prompt: parsed.prompt,
                system: "",
                command: "",
                status: "running",
                approval_required: false,
                approved: true,
                retry_max: 0,
                attempt: 1,
                output: "",
                error: "",
                started_at: parsed.created_at || Date.now(),
                finished_at: 0,
                seq: 1,
              };
              return {
                ...prev,
                [parsed.id]: {
                  run: parsed,
                  steps: [initStep],
                  events: [ev],
                  children: [],
                  prompts: [],
                },
              };
            });
          }
        } catch {}
      }

      // Instant 0ms in-place patch of detailsMap (including subagent children[])
      deps.setDetailsMap((prev) => {
        let next: Record<string, RunDetailResponse> | null = null;
        const cur = prev[ev.run_id];
        if (cur) {
          const patched = applyInstantLifecycle(cur, ev);
          if (patched) {
            next = { ...prev, [ev.run_id]: patched };
          }
        }
        const curMap = next ?? prev;
        for (const pid of Object.keys(curMap)) {
          const p = curMap[pid];
          if (!p.children || p.children.length === 0) continue;
          const cIdx = p.children.findIndex((c) => c.run.id === ev.run_id);
          if (cIdx < 0) continue;
          const patchedChild = applyInstantLifecycle(p.children[cIdx], ev);
          if (!patchedChild) continue;
          if (!next) next = { ...prev };
          const nextChildren = p.children.slice();
          nextChildren[cIdx] = patchedChild;
          next[pid] = { ...p, children: nextChildren };
        }
        return next ?? prev;
      });

      // Instant 0ms in-place patch of top-level runs() list metadata
      if (ev.run_id && !createdRunInstant) {
        const ts = ev.ts || Date.now();
        let patchedArchive = false;
        let nextRunsSnapshot: RunRecord[] | null = null;
        deps.setRuns((prev) => {
          const idx = prev.findIndex((r) => r.id === ev.run_id);
          if (idx < 0) return prev;
          const cur = prev[idx];
          let upd: RunRecord | null = null;
          if (
            ev.kind === "steer" ||
            ev.kind === "run_started" ||
            ev.kind === "rate_limit_resumed" ||
            (ev.kind === "step_started" && cur.status !== "running")
          ) {
            upd = {
              ...cur,
              status: "running",
              error: "",
              archived: false,
              settled_at: 0,
              finished_at: 0,
              rate_limit_msg: "",
              updated_at: ts,
            };
            if (isRunSettled(cur)) patchedArchive = true;
          } else if (ev.kind === "run_completed") {
            upd = { ...cur, status: "completed", updated_at: ts, finished_at: ts };
          } else if (ev.kind === "run_failed") {
            upd = { ...cur, status: "failed", updated_at: ts, finished_at: ts };
          } else if (ev.kind === "run_cancelled") {
            upd = { ...cur, status: "cancelled", updated_at: ts, finished_at: ts };
          } else if (ev.kind === "rate_limited") {
            upd = { ...cur, status: "rate_limited", rate_limit_msg: ev.text, updated_at: ts };
          } else if (ev.kind === "approval_needed") {
            upd = { ...cur, status: "waiting_approval", updated_at: ts };
          } else if (ev.kind === "prompt_needed") {
            upd = { ...cur, status: "waiting_input", updated_at: ts };
          } else if (ev.kind === "prompt_answered" || ev.kind === "prompt_dismissed") {
            if (cur.status === "waiting_input") {
              upd = { ...cur, status: "running", updated_at: ts };
            }
          } else if (ev.kind === "run_settled") {
            const nextNote = ev.text || cur.settle_note;
            if (cur.archived && (cur.settled_at ?? 0) > 0 && cur.settle_note === nextNote) {
              return prev;
            }
            upd = {
              ...cur,
              archived: true,
              settle_note: nextNote,
              settled_at: ts,
              updated_at: ts,
            };
            patchedArchive = true;
          } else if (ev.kind === "run_restored") {
            upd = {
              ...cur,
              archived: false,
              settled_at: 0,
              vault_archived_at: 0,
              snoozed_until: 0,
              updated_at: ts,
            };
            patchedArchive = true;
          } else if (ev.kind === "run_vault_archived") {
            upd = {
              ...cur,
              archived: true,
              vault_archived_at: ts,
              updated_at: ts,
            };
            patchedArchive = true;
          } else if (ev.kind === "run_vault_unarchived") {
            upd = {
              ...cur,
              archived: false,
              settled_at: 0,
              vault_archived_at: 0,
              updated_at: ts,
            };
            patchedArchive = true;
          } else if (ev.kind === "run_snoozed") {
            const until = Number(ev.text) || 0;
            upd = { ...cur, snoozed_until: until, woke_from_snooze: false, updated_at: ts };
            patchedArchive = true;
          } else if (ev.kind === "run_woke") {
            upd = { ...cur, snoozed_until: 0, woke_from_snooze: true, updated_at: ts };
            patchedArchive = true;
          } else if (ev.kind === "workspace_moved" && ev.text) {
            upd = { ...cur, workspace: ev.text, updated_at: ts };
            patchedArchive = true;
          } else if (ev.kind === "run_updated" && ev.text) {
            let nextTitle = cur.title;
            let nextPinned = cur.pinned;
            if (ev.text.trim().startsWith("{")) {
              try {
                const p = JSON.parse(ev.text) as {
                  title?: string;
                  set_title?: boolean;
                  pinned?: boolean;
                  set_pinned?: boolean;
                };
                if (p.set_title && typeof p.title === "string") nextTitle = p.title;
                if (p.set_pinned && typeof p.pinned === "boolean") nextPinned = p.pinned;
              } catch {
                nextTitle = ev.text;
              }
            } else {
              nextTitle = ev.text;
            }
            upd = { ...cur, title: nextTitle, pinned: nextPinned, updated_at: ts };
          }
          if (!upd) return prev;
          const copy = prev.slice();
          copy[idx] = upd;
          nextRunsSnapshot = copy;
          return copy;
        });
        if (patchedArchive && nextRunsSnapshot) {
          deps.syncRunsIntoColumns(nextRunsSnapshot);
        }
      }

      if (!isStreamingDelta) {
        const knownRun = Boolean(createdRunInstant) || deps.runsById().has(ev.run_id);
        const needsListRefresh =
          !knownRun ||
          ev.kind === "workspace_moved" ||
          ev.kind === "run_promoted" ||
          ev.kind === "subagent" ||
          ev.kind === "run_vault_archived" ||
          ev.kind === "run_vault_unarchived";
        // For steer / run_created, trigger immediate background detail reconciliation (0ms)
        if (ev.kind === "steer" || ev.kind === "run_created") {
          if (ev.run_id && (deps.detailsMap()[ev.run_id] || deps.activeWsOpenRunIds().has(ev.run_id))) {
            void deps.ensureRunDetail(ev.run_id, true);
          }
          if (needsListRefresh) scheduleRefresh("", true);
        } else {
          scheduleRefresh(ev.run_id, needsListRefresh);
        }
        const rec = createdRunInstant ?? deps.runsById().get(ev.run_id);
        if (rec?.parent_run_id) scheduleRefresh(rec.parent_run_id, false);
        // Also refresh any currently loaded parent whose children[] includes ev.run_id
        const loadedDetails = deps.detailsMap();
        for (const pid of Object.keys(loadedDetails)) {
          if (loadedDetails[pid]?.children?.some((c) => c.run.id === ev.run_id)) {
            scheduleRefresh(pid, false);
          }
        }

        // Auto-tile newly spawned Conductor worker columns right beside the Lead when enabled
        if (
          ev.kind === "run_created" &&
          deps.autoTileWorkers() &&
          ev.run_id &&
          !deps.autoTiledRunIds.has(ev.run_id)
        ) {
          deps.autoTiledRunIds.add(ev.run_id);
          const seq = deps.getMachineSwitchSeq();
          void api
            .runDetail(ev.run_id)
            .then((d) => {
              if (seq !== deps.getMachineSwitchSeq()) return;
              const parentId = d.run.parent_run_id;
              if (d.run.thread_kind !== "subagent" || !parentId) return;
              const ws = deps.activeWorkspace();
              const curCols = deps.columnsByWs()[ws] ?? [];
              const parentColIdx = curCols.findIndex((c) => c.runIds.includes(parentId));
              if (parentColIdx < 0) return;
              if (curCols.some((c) => c.runIds.includes(d.run.id))) return;
              deps.setDetailsMap((prev) => ({ ...prev, [d.run.id]: d }));
              const newColId = makeColId();
              deps.setColumnsByWs((prev) => {
                const list = [...(prev[ws] ?? [])];
                const pIdx = list.findIndex((c) => c.runIds.includes(parentId));
                const ins = pIdx >= 0 ? pIdx + 1 : deps.resolveInsertIndex(ws, list);
                list.splice(ins, 0, {
                  id: newColId,
                  runIds: [d.run.id],
                  activePane: 0,
                  width: "narrow",
                });
                return { ...prev, [ws]: list };
              });
            })
            .catch(() => {});
        }

        // Mark unread when a thread finishes, wakes from snooze, or needs attention while not focused/visible
        if (
          ev.run_id &&
          (ev.kind === "run_completed" ||
            ev.kind === "run_failed" ||
            ev.kind === "approval_needed" ||
            ev.kind === "prompt_needed" ||
            ev.kind === "rate_limited" ||
            ev.kind === "run_woke")
        ) {
          const curC = deps.focusedCol();
          const curPaneId =
            curC && !curC.collapsed ? curC.runIds[curC.activePane] ?? curC.runIds[0] : "";
          const isPeekedNow = Boolean(deps.activePeekRunIds?.().has(ev.run_id));
          const isViewingNow =
            !document.hidden && !deps.overviewMode() && (curPaneId === ev.run_id || isPeekedNow);
          if (!isViewingNow && rec?.thread_kind !== "subagent") {
            deps.markRunUnread(ev.run_id);
          }
        }

        // Gentle glass completion/attention chimes (Web Audio API) — respect per-thread mute
        const muted = Boolean(ev.run_id && deps.isRunMuted(ev.run_id));
        if (deps.soundEnabled() && !muted) {
          if (ev.kind === "run_completed") playDoneChime();
          else if (
            ev.kind === "approval_needed" ||
            ev.kind === "prompt_needed" ||
            ev.kind === "rate_limited" ||
            ev.kind === "run_woke"
          ) {
            playAttentionChime();
          }
        }

        // Auto-dispatch next queued follow-up message when a thread finishes a turn!
        if (ev.kind === "run_completed") {
          const seq = deps.getMachineSwitchSeq();
          void api
            .usageSummary()
            .then((u) => {
              if (seq !== deps.getMachineSwitchSeq()) return;
              deps.setUsageSummary(u);
            })
            .catch(() => {});
          deps.drainNextQueuedForRun(ev.run_id);
          if (deps.autoAuditConductor?.() && rec?.interaction_mode === "conductor") {
            const cLabel = (
              (rec.title || "").trim() ||
              cleanPromptText(rec.prompt || "", "Conductor")
            ).slice(0, 48);
            const cWs = rec.workspace || deps.activeWorkspace();
            const cDir = rec.cwd || deps.workspaceDirOf(cWs);
            deps.showToast(`Conductor "${cLabel}" finished — ready for diff audit`, {
              actionLabel: "Audit Diff",
              onClick: () => deps.spawnDiffColumn(cWs, cDir),
            });
          }
        }
        const wantDesktopNotify = deps.notifyEnabled();
        const wantInAppNotify = !document.hidden && deps.appearance().inAppNotifications !== false;
        if (
          (wantDesktopNotify || wantInAppNotify) &&
          !muted &&
          (ev.kind === "run_completed" ||
            ev.kind === "run_failed" ||
            ev.kind === "approval_needed" ||
            ev.kind === "prompt_needed" ||
            ev.kind === "rate_limited" ||
            ev.kind === "rate_limit_resumed")
        ) {
          const curC = deps.focusedCol();
          const curPaneId =
            curC && !curC.collapsed ? curC.runIds[curC.activePane] ?? curC.runIds[0] : "";
          const isPeekedNow = Boolean(deps.activePeekRunIds?.().has(ev.run_id));
          const activelyWatching =
            !document.hidden &&
            document.hasFocus() &&
            !deps.overviewMode() &&
            (curPaneId === ev.run_id || isPeekedNow);
          if (!activelyWatching) {
            const title =
              ev.kind === "approval_needed"
                ? "duet · Approval needed"
                : ev.kind === "prompt_needed"
                  ? "duet · Input requested"
                  : ev.kind === "run_failed"
                    ? "duet · Thread error"
                    : ev.kind === "rate_limited"
                      ? "duet · Usage limit hit (auto-resume armed)"
                      : ev.kind === "rate_limit_resumed"
                        ? "duet · Usage reset — resumed"
                        : "duet · Thread done";
            let evFallbackText = ev.text || "";
            if (ev.kind === "prompt_needed" && evFallbackText.trim().startsWith("{")) {
              try {
                const parsedPrm = JSON.parse(evFallbackText) as { title?: string; description?: string };
                evFallbackText = (parsedPrm.title || parsedPrm.description || "Input requested").trim();
              } catch {
                evFallbackText = "Input requested";
              }
            }
            const body = (
              (rec?.title || "").trim() ||
              cleanPromptText(rec?.prompt || "") ||
              evFallbackText ||
              "Run updated"
            ).slice(0, 120);
            const urg =
              ev.kind === "approval_needed" ||
              ev.kind === "prompt_needed" ||
              ev.kind === "run_failed"
                ? "critical"
                : "normal";
            if (wantDesktopNotify) {
              void api.desktopNotify(title, body, urg, ev.run_id);
              if (typeof Notification !== "undefined" && Notification.permission === "granted") {
                const n = new Notification(title, { body });
                n.onclick = () => {
                  window.focus();
                  deps.focusRunById(ev.run_id);
                };
              }
            }
            if (wantInAppNotify) {
              deps.showToast(`${title} — ${body}`, {
                actionLabel: "Open",
                onClick: () => deps.focusRunById(ev.run_id),
              });
            }
          }
        }
      }
    } catch {
      // Ignore malformed event
    }
  };

  return () => {
    if (flushTimer) clearTimeout(flushTimer);
    if (syncFlushTimer) clearTimeout(syncFlushTimer);
    if (activityHintTimer !== null) clearTimeout(activityHintTimer);
    if (streamFlushRaf !== null) cancelAnimationFrame(streamFlushRaf);
    if (streamFlushFallbackTimer !== null) clearTimeout(streamFlushFallbackTimer);
    if (closedReconnectTimer !== null) clearTimeout(closedReconnectTimer);
    for (const tid of subagentTimers) clearTimeout(tid);
    subagentTimers.clear();
    es.close();
  };
}
