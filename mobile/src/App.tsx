import * as Haptics from "expo-haptics";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  AppState,
  Dimensions,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { duetApi, subscribeDuetStream } from "./api";
import { ComputerUseScreen } from "./ComputerUseScreen";
import { ConnectScreen } from "./ConnectScreen";
import { ControlsModal } from "./ControlsModal";
import { DiffScreen } from "./DiffScreen";
import { FilesScreen } from "./FilesScreen";
import { loadPairedHosts, pickReachableUrl, savePairedHosts } from "./hosts";
import { notifyLocalEvent, registerPushForHost } from "./notifications";
import { OverviewScreen } from "./OverviewScreen";
import { TerminalScreen } from "./TerminalScreen";
import { ThemeProvider, useTheme } from "./theme";
import { ThreadScreen } from "./ThreadScreen";
import {
  importSourceLabel,
  type EventRecord,
  type IssueSummary,
  type PairedHost,
  type ProviderStatus,
  type RaceEntryResult,
  type RunDetailResponse,
  type RunRecord,
  type StepRecord,
  type WorkflowFileInfo,
} from "./types";

type ToolId = "files" | "diff" | "screen" | "terminal";

const DRAWER_WIDTH = Math.min(320, Math.round(Dimensions.get("window").width * 0.84));

function formatAgo(ms: number): string {
  if (!ms || ms <= 0) return "";
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

function cleanSnippet(raw: string): string {
  return (raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[Attached (?:image|file):[^\]]+\]\([^)]+\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function DuetMobileInner() {
  const { theme } = useTheme();
  const [booting, setBooting] = useState(true);
  const [hosts, setHosts] = useState<PairedHost[]>([]);
  const [activeHostId, setActiveHostId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  // Chat-first state: null openRunId = full-screen blank New Chat ready to type
  const [activeTool, setActiveTool] = useState<ToolId | null>(null);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const drawerAnim = useRef(new Animated.Value(0)).current;
  const stageSlideX = useRef(new Animated.Value(0)).current;
  const stageSlideY = useRef(new Animated.Value(0)).current;

  const triggerStageSlide = (axis: "x" | "y", fromPx: number) => {
    const val = axis === "x" ? stageSlideX : stageSlideY;
    const other = axis === "x" ? stageSlideY : stageSlideX;
    other.setValue(0);
    val.setValue(fromPx);
    Animated.spring(val, {
      toValue: 0,
      useNativeDriver: true,
      damping: 24,
      stiffness: 300,
      mass: 0.7,
    }).start();
  };

  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowFileInfo[]>([]);
  const [defaultProvider, setDefaultProvider] = useState("claude");
  const [raceGroups, setRaceGroups] = useState<Record<string, string[]>>({});
  const [raceScorecards, setRaceScorecards] = useState<Record<string, RaceEntryResult[]>>({});
  const [raceVerifying, setRaceVerifying] = useState(false);
  const [raceAdoptingId, setRaceAdoptingId] = useState("");
  const [wsHud, setWsHud] = useState<string>("");
  const wsHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [workspaces, setWorkspaces] = useState<string[]>(["home"]);
  const [workspaceDirs, setWorkspaceDirs] = useState<Record<string, string>>({});
  const [selectedWsFilter, setSelectedWsFilter] = useState<string | null>(null);
  const [draftWorkspace, setDraftWorkspace] = useState("home");
  const [threadBucket, setThreadBucket] = useState<"active" | "settled">("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [issues, setIssues] = useState<IssueSummary[]>([]);
  const [issuesExpanded, setIssuesExpanded] = useState(false);

  // Active thread & files jump state
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [detailsMap, setDetailsMap] = useState<Record<string, RunDetailResponse>>({});
  const runsRef = useRef<RunRecord[]>([]);
  runsRef.current = runs;
  const detailsMapRef = useRef<Record<string, RunDetailResponse>>({});
  detailsMapRef.current = detailsMap;
  const defaultProviderRef = useRef<string>("claude");
  defaultProviderRef.current = defaultProvider;
  const [fileJump, setFileJump] = useState<{ dir?: string; path: string; line: number } | null>(null);
  const openRunIdRef = useRef<string | null>(null);
  const lastFailoverRef = useRef(0);

  useEffect(() => {
    openRunIdRef.current = openRunId;
  }, [openRunId]);

  const activeHost = useMemo(
    () => hosts.find((h) => h.id === activeHostId) ?? hosts[0] ?? null,
    [hosts, activeHostId],
  );

  const openDrawer = useCallback(() => {
    setDrawerOpen(true);
    Animated.spring(drawerAnim, {
      toValue: 1,
      useNativeDriver: true,
      damping: 24,
      stiffness: 260,
      mass: 0.8,
    }).start();
  }, [drawerAnim]);

  const closeDrawer = useCallback(() => {
    Animated.timing(drawerAnim, {
      toValue: 0,
      duration: 180,
      useNativeDriver: true,
    }).start(() => setDrawerOpen(false));
  }, [drawerAnim]);

  // Swipe left on drawer to dismiss smoothly
  const drawerPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        gs.dx < -16 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.3,
      onPanResponderRelease: (_evt, gs) => {
        if (gs.dx < -45) closeDrawer();
      },
    }),
  ).current;

  // Swipe right from left edge inside a tool view to return straight to Chat
  const toolBackPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (evt, gs) =>
        evt.nativeEvent.pageX < 34 && gs.dx > 18 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.4,
      onPanResponderRelease: (_evt, gs) => {
        if (gs.dx > 48) {
          void Haptics.selectionAsync();
          setActiveTool(null);
        }
      },
    }),
  ).current;

  useEffect(() => {
    void (async () => {
      const saved = await loadPairedHosts();
      setHosts(saved.hosts);
      setActiveHostId(saved.activeId);
      setBooting(false);
    })();
  }, []);

  const loadRunDetail = useCallback(
    async (runId: string) => {
      if (!activeHost) return;
      try {
        const d = await duetApi.runDetail(activeHost, runId);
        setDetailsMap((prev) => {
          const cur = prev[runId];
          if (cur) {
            const pendingOpts = cur.steps.filter(
              (s) =>
                s.step_id.startsWith("opt-") &&
                !d.steps.some((ns) => ns.prompt === s.prompt && ns.seq >= cur.steps.length - 1),
            );
            if (pendingOpts.length > 0) {
              return { ...prev, [runId]: { ...d, steps: [...d.steps, ...pendingOpts] } };
            }
          }
          return { ...prev, [runId]: d };
        });
      } catch {}
    },
    [activeHost],
  );

  const fetchHostData = useCallback(async (host: PairedHost) => {
    try {
      const [boot, sync, iss, wfList] = await Promise.all([
        duetApi.bootstrap(host),
        duetApi.syncState(host).catch(() => null),
        duetApi.issuesList(host).catch(() => null),
        duetApi.workflows(host).catch(() => null),
      ]);
      setProviders(boot.providers ?? []);
      setWorkflows(wfList ?? boot.workflows ?? []);
      setDefaultProvider(boot.default_provider || "claude");
      const visibleRuns = (boot.runs ?? []).filter((r) => r.thread_kind !== "subagent");
      setRuns(visibleRuns);
      if (iss?.items) setIssues(iss.items);
      setConnected(true);

      if (sync?.workspaces_json) {
        try {
          const wsList = JSON.parse(sync.workspaces_json) as string[];
          const dirs = sync.workspace_dirs_json
            ? (JSON.parse(sync.workspace_dirs_json) as Record<string, string>)
            : {};
          if (Array.isArray(wsList) && wsList.length > 0) {
            setWorkspaces(wsList);
            setWorkspaceDirs(dirs);
          }
        } catch {}
      }
    } catch {
      const fallback = await pickReachableUrl(host.urls);
      if (fallback && fallback.url !== host.activeUrl) {
        setHosts((prev) => {
          const next = prev.map((h) => (h.id === host.id ? { ...h, activeUrl: fallback.url } : h));
          void savePairedHosts(next, host.id);
          return next;
        });
      } else {
        setConnected(false);
      }
    }
  }, []);

  // Re-sync immediately when returning from phone sleep / background
  useEffect(() => {
    if (!activeHost) return;
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void fetchHostData(activeHost);
        if (openRunIdRef.current) {
          void loadRunDetail(openRunIdRef.current);
        }
      }
    });
    return () => sub.remove();
  }, [activeHost, fetchHostData, loadRunDetail]);

  useEffect(() => {
    if (!activeHost) {
      setConnected(false);
      return;
    }
    void fetchHostData(activeHost);
    void registerPushForHost(activeHost);

    const unsubscribe = subscribeDuetStream(activeHost, {
      onStatus: (ok) => setConnected(ok),
      onDisconnect: () => {
        // Automatically probe LAN <-> Tailscale failover when network changes
        const now = Date.now();
        if (now - lastFailoverRef.current < 12_000 || activeHost.urls.length < 2) return;
        lastFailoverRef.current = now;
        void pickReachableUrl(activeHost.urls).then((best) => {
          if (best && best.url !== activeHost.activeUrl) {
            setHosts((prev) => {
              const next = prev.map((h) =>
                h.id === activeHost.id ? { ...h, activeUrl: best.url } : h,
              );
              void savePairedHosts(next, activeHost.id);
              return next;
            });
          }
        });
      },
      onEvent: (ev) => {
        if (ev.kind === "sync_state") {
          try {
            const p = JSON.parse(ev.text) as {
              workspaces_json?: string;
              workspace_dirs_json?: string;
            };
            if (p.workspaces_json) setWorkspaces(JSON.parse(p.workspaces_json));
            if (p.workspace_dirs_json) setWorkspaceDirs(JSON.parse(p.workspace_dirs_json));
          } catch {}
          return;
        }
        if (ev.kind === "run_synced" || ev.kind === "runs_imported") {
          const known = Boolean(ev.run_id && runsRef.current.some((r) => r.id === ev.run_id));
          if (!known || ev.kind === "runs_imported") {
            void duetApi
              .runs(activeHost)
              .then((all) => setRuns(all.filter((r) => r.thread_kind !== "subagent")))
              .catch(() => {});
          }
          if (ev.run_id && (openRunIdRef.current === ev.run_id || Boolean(detailsMapRef.current[ev.run_id]))) {
            void loadRunDetail(ev.run_id);
          }
          return;
        }

        const ts = ev.ts || Date.now();
        let createdRunInstant: RunRecord | null = null;
        if (ev.kind === "run_created" && ev.text && ev.text.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(ev.text) as RunRecord;
            if (parsed && parsed.id) {
              createdRunInstant = parsed;
              if (parsed.thread_kind !== "subagent") {
                setRuns((prev) => (prev.some((r) => r.id === parsed.id) ? prev : [parsed, ...prev]));
              }
              setDetailsMap((prev) => {
                if (prev[parsed.id]) return prev;
                const initStep: StepRecord = {
                  run_id: parsed.id,
                  step_id: "respond",
                  title: "Respond",
                  kind: "agent",
                  provider: defaultProviderRef.current,
                  model: "",
                  prompt: parsed.prompt,
                  status: "running",
                  approval_required: false,
                  approved: true,
                  output: "",
                  error: "",
                  started_at: parsed.created_at || ts,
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

        const patchDetailWithEvent = <T extends { run: RunRecord; steps: StepRecord[]; events: EventRecord[] }>(
          cur: T,
        ): T | null => {
          const isChunk = ev.kind === "chunk";
          const hasEv = !isChunk && cur.events.some((e) => e.id === ev.id);
          const nextEvents = isChunk || hasEv ? cur.events : [...cur.events, ev];
          let nextRun = cur.run;
          let nextSteps = cur.steps;

          if (isChunk && ev.step_id) {
            nextSteps = cur.steps.map((s) =>
              s.step_id === ev.step_id ? { ...s, output: s.output + ev.text } : s,
            );
          } else if (ev.kind === "steer" && ev.step_id) {
            const optIdx = cur.steps.findIndex(
              (s) => s.step_id.startsWith("opt-") && s.prompt === ev.text,
            );
            if (optIdx >= 0) {
              nextSteps = cur.steps.map((s, idx) =>
                idx === optIdx ? { ...s, step_id: ev.step_id, started_at: ts, status: "running" } : s,
              );
            } else if (!cur.steps.some((s) => s.step_id === ev.step_id)) {
              const synth: StepRecord = {
                run_id: ev.run_id,
                step_id: ev.step_id,
                title: "Reply",
                kind: "agent",
                provider: cur.steps[0]?.provider || defaultProviderRef.current,
                model: cur.steps[0]?.model || "",
                prompt: ev.text,
                status: "running",
                approval_required: false,
                approved: true,
                output: "",
                error: "",
                started_at: ts,
                finished_at: 0,
                seq: cur.steps.length + 1,
              };
              nextSteps = [...cur.steps, synth];
            }
            nextRun = { ...cur.run, status: "running", archived: false, updated_at: ts };
          } else if (ev.kind === "step_started" && ev.step_id) {
            nextSteps = cur.steps.map((s) =>
              s.step_id === ev.step_id ? { ...s, status: "running", started_at: s.started_at || ts } : s,
            );
            if (cur.run.status !== "running") {
              nextRun = { ...cur.run, status: "running", updated_at: ts };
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
          } else if (ev.kind === "run_started" || ev.kind === "rate_limit_resumed") {
            nextRun = { ...cur.run, status: "running", updated_at: ts };
          } else if (ev.kind === "run_completed") {
            nextRun = { ...cur.run, status: "completed", updated_at: ts, finished_at: ts };
          } else if (ev.kind === "run_failed") {
            nextRun = { ...cur.run, status: "failed", updated_at: ts, finished_at: ts };
          } else if (ev.kind === "run_cancelled") {
            nextRun = { ...cur.run, status: "cancelled", updated_at: ts, finished_at: ts };
          } else if (ev.kind === "rate_limited") {
            nextRun = { ...cur.run, status: "rate_limited", updated_at: ts };
          } else if (ev.kind === "approval_needed") {
            nextRun = { ...cur.run, status: "waiting_approval", updated_at: ts };
          } else if (ev.kind === "prompt_needed") {
            nextRun = { ...cur.run, status: "waiting_input", updated_at: ts };
          } else if (ev.kind === "run_settled") {
            nextRun = { ...cur.run, archived: true, settled_at: ts, updated_at: ts };
          } else if (ev.kind === "run_restored") {
            nextRun = { ...cur.run, archived: false, updated_at: ts };
          } else if (ev.kind === "run_updated" && ev.text) {
            nextRun = { ...cur.run, title: ev.text, updated_at: ts };
          }

          if (nextEvents === cur.events && nextRun === cur.run && nextSteps === cur.steps) {
            return null;
          }
          return { ...cur, run: nextRun, steps: nextSteps, events: nextEvents };
        };

        if (ev.run_id) {
          setDetailsMap((prev) => {
            let changed = false;
            const nextMap: Record<string, RunDetailResponse> = { ...prev };
            const cur = prev[ev.run_id];
            if (cur) {
              const patched = patchDetailWithEvent(cur);
              if (patched) {
                nextMap[ev.run_id] = patched;
                changed = true;
              }
            }
            for (const [pid, parent] of Object.entries(prev)) {
              if (!parent.children?.length) continue;
              const ci = parent.children.findIndex((c) => c.run.id === ev.run_id);
              if (ci < 0) continue;
              const patchedChild = patchDetailWithEvent(parent.children[ci]);
              if (!patchedChild) continue;
              const nextChildren = parent.children.map((c, idx) =>
                idx === ci ? patchedChild : c,
              );
              nextMap[pid] = { ...parent, children: nextChildren };
              changed = true;
            }
            return changed ? nextMap : prev;
          });

          if (!createdRunInstant) {
            setRuns((prev) => {
              const idx = prev.findIndex((r) => r.id === ev.run_id);
              if (idx < 0) return prev;
              const cur = prev[idx];
              let upd: RunRecord | null = null;
              if (ev.kind === "steer" || ev.kind === "run_started" || ev.kind === "rate_limit_resumed") {
                upd = { ...cur, status: "running", archived: false, updated_at: ts };
              } else if (ev.kind === "run_completed") {
                upd = { ...cur, status: "completed", updated_at: ts, finished_at: ts };
              } else if (ev.kind === "run_failed") {
                upd = { ...cur, status: "failed", updated_at: ts, finished_at: ts };
              } else if (ev.kind === "run_cancelled") {
                upd = { ...cur, status: "cancelled", updated_at: ts, finished_at: ts };
              } else if (ev.kind === "rate_limited") {
                upd = { ...cur, status: "rate_limited", updated_at: ts };
              } else if (ev.kind === "approval_needed") {
                upd = { ...cur, status: "waiting_approval", updated_at: ts };
              } else if (ev.kind === "prompt_needed") {
                upd = { ...cur, status: "waiting_input", updated_at: ts };
              } else if (ev.kind === "run_settled") {
                upd = { ...cur, archived: true, settled_at: ts, updated_at: ts };
              } else if (ev.kind === "run_restored") {
                upd = { ...cur, archived: false, updated_at: ts };
              } else if (ev.kind === "run_updated" && ev.text) {
                upd = { ...cur, title: ev.text, updated_at: ts };
              }
              if (!upd) return prev;
              const next = prev.slice();
              next[idx] = upd;
              return next;
            });
          }
        }

        const isDelta =
          ev.kind === "chunk" ||
          ev.kind === "thought" ||
          ev.kind === "command" ||
          ev.kind === "tool" ||
          ev.kind === "info" ||
          ev.kind === "log";
        if (!isDelta) {
          const knownRun =
            Boolean(createdRunInstant) ||
            Boolean(ev.run_id && runsRef.current.some((r) => r.id === ev.run_id));
          if (!knownRun || ev.kind === "workspace_moved" || ev.kind === "run_promoted") {
            void duetApi
              .runs(activeHost)
              .then((all) => setRuns(all.filter((r) => r.thread_kind !== "subagent")))
              .catch(() => {});
          }
          if (
            ev.run_id &&
            (openRunIdRef.current === ev.run_id || Boolean(detailsMapRef.current[ev.run_id]))
          ) {
            void loadRunDetail(ev.run_id);
          }
          if (
            ev.kind === "run_completed" ||
            ev.kind === "approval_needed" ||
            ev.kind === "rate_limited"
          ) {
            void notifyLocalEvent(ev.kind, ev.text);
          }
        }
      },
    });

    return () => unsubscribe();
  }, [activeHost, fetchHostData, loadRunDetail]);

  const handleSelectHost = (host: PairedHost) => {
    setActiveHostId(host.id);
    setOpenRunId(null);
    setActiveTool(null);
    setDetailsMap({});
    void savePairedHosts(hosts, host.id);
  };

  const handleHostAdded = (host: PairedHost) => {
    setHosts((prev) => {
      const filtered = prev.filter((h) => h.id !== host.id);
      const next = [host, ...filtered];
      void savePairedHosts(next, host.id);
      return next;
    });
    setActiveHostId(host.id);
  };

  const handleRemoveHost = (hostId: string) => {
    setHosts((prev) => {
      const next = prev.filter((h) => h.id !== hostId);
      const nextActive = activeHostId === hostId ? next[0]?.id ?? null : activeHostId;
      setActiveHostId(nextActive);
      void savePairedHosts(next, nextActive);
      return next;
    });
  };

  const handleHostUrlUpdated = (hostId: string, url: string) => {
    setHosts((prev) => {
      const next = prev.map((h) => (h.id === hostId ? { ...h, activeUrl: url } : h));
      void savePairedHosts(next, activeHostId);
      return next;
    });
  };

  const handleOptimisticSteer = useCallback(
    (runId: string, prompt: string, provider?: string): string => {
      const ts = Date.now();
      const tempId = `opt-${ts}-${Math.random().toString(36).slice(2, 6)}`;
      setDetailsMap((prev) => {
        const cur = prev[runId];
        if (!cur) return prev;
        const optStep: StepRecord = {
          run_id: runId,
          step_id: tempId,
          title: "Reply",
          kind: "agent",
          provider: provider || cur.steps[0]?.provider || defaultProviderRef.current,
          model: cur.steps[0]?.model || "",
          prompt,
          status: "running",
          approval_required: false,
          approved: true,
          output: "",
          error: "",
          started_at: ts,
          finished_at: 0,
          seq: cur.steps.length + 1,
        };
        return {
          ...prev,
          [runId]: {
            ...cur,
            run: { ...cur.run, status: "running", archived: false, updated_at: ts },
            steps: [...cur.steps, optStep],
          },
        };
      });
      setRuns((prev) =>
        prev.map((r) =>
          r.id === runId ? { ...r, status: "running", archived: false, updated_at: ts } : r,
        ),
      );
      return tempId;
    },
    [],
  );

  const handleRollbackOptimisticSteer = useCallback((runId: string, tempId: string) => {
    if (!tempId) return;
    setDetailsMap((prev) => {
      const cur = prev[runId];
      if (!cur) return prev;
      return {
        ...prev,
        [runId]: {
          ...cur,
          steps: cur.steps.filter((s) => s.step_id !== tempId),
        },
      };
    });
  }, []);

  const openThread = async (run: RunRecord) => {
    void Haptics.selectionAsync();
    closeDrawer();
    setActiveTool(null);
    setOpenRunId(run.id);
    if (!detailsMap[run.id]) {
      await loadRunDetail(run.id);
    }
  };

  const startBlankChat = (ws?: string) => {
    void Haptics.selectionAsync();
    if (ws) setDraftWorkspace(ws);
    else if (selectedWsFilter) setDraftWorkspace(selectedWsFilter);
    setOpenRunId(null);
    setActiveTool(null);
    closeDrawer();
  };

  const openFileFromThread = (rawPath: string, line = 0) => {
    const curRun = openRunId ? detailsMap[openRunId]?.run : null;
    const fallbackDir =
      curRun?.cwd || (selectedWsFilter ? workspaceDirs[selectedWsFilter] : undefined) || ".";
    let targetDir = fallbackDir;
    let relPath = rawPath;

    if (rawPath.startsWith("/")) {
      const candidates = [fallbackDir, ...Object.values(workspaceDirs)]
        .filter((d) => d && d.startsWith("/"))
        .map((d) => d.replace(/\/+$/, ""))
        .sort((a, b) => b.length - a.length);
      const hit = candidates.find((root) => rawPath.startsWith(`${root}/`));
      if (hit) {
        targetDir = hit;
        relPath = rawPath.slice(hit.length + 1);
      } else {
        const idx = rawPath.lastIndexOf("/");
        if (idx > 0) {
          targetDir = rawPath.slice(0, idx);
          relPath = rawPath.slice(idx + 1);
        }
      }
    }

    setFileJump({ dir: targetDir, path: relPath, line });
    setActiveTool("files");
  };

  const startNewThread = async (payload: {
    workspace: string;
    workflow?: string;
    prompt: string;
    provider: string;
    mode: "default" | "plan" | "auto" | "conductor";
    verifyLoopMax: number;
  }) => {
    if (!activeHost) return;
    const ws = payload.workspace || "home";
    const cwd = ws === "home" ? "." : workspaceDirs[ws] || ".";
    const created = await duetApi.createRun(activeHost, {
      workspace: ws,
      workflow: payload.workflow || "quick",
      prompt: payload.prompt,
      provider: payload.provider || defaultProvider,
      cwd,
      mode: payload.mode,
      verify_loop_max: payload.verifyLoopMax,
    });
    setDetailsMap((prev) => ({ ...prev, [created.run.id]: created }));
    setRuns((prev) => [created.run, ...prev.filter((r) => r.id !== created.run.id)]);
    setOpenRunId(created.run.id);
    setActiveTool(null);
    setOverviewOpen(false);
    closeDrawer();
  };

  const startRace = async (payload: {
    workspace: string;
    prompt: string;
    providers: string[];
    useWorktree: boolean;
    autoVerify: boolean;
    mode: "default" | "plan" | "auto" | "conductor";
  }) => {
    if (!activeHost || payload.providers.length < 2) return;
    const ws = payload.workspace || "home";
    const cwd = ws === "home" ? "." : workspaceDirs[ws] || ".";
    const created = await Promise.all(
      payload.providers.map((prov) =>
        duetApi.createRun(activeHost, {
          workspace: ws,
          workflow: "quick",
          prompt: payload.prompt,
          provider: prov,
          cwd,
          mode: payload.mode,
          use_worktree: payload.useWorktree,
          verify_loop_max: payload.autoVerify ? 2 : 0,
        }),
      ),
    );
    setDetailsMap((prev) => {
      const next = { ...prev };
      for (const r of created) next[r.run.id] = r;
      return next;
    });
    setRuns((prev) => {
      const newIds = new Set(created.map((r) => r.run.id));
      return [...created.map((r) => r.run), ...prev.filter((r) => !newIds.has(r.id))];
    });
    const gid = `race-${Date.now()}`;
    setRaceGroups((prev) => ({ ...prev, [gid]: created.map((r) => r.run.id) }));
    if (created[0]) setOpenRunId(created[0].run.id);
    setActiveTool(null);
    setOverviewOpen(false);
    closeDrawer();
  };

  const handleVerifyRace = async (gid: string) => {
    if (!activeHost || raceVerifying) return;
    const ids = raceGroups[gid];
    if (!ids?.length) return;
    setRaceVerifying(true);
    try {
      const res = await duetApi.raceScorecard(activeHost, ids, true);
      setRaceScorecards((prev) => ({ ...prev, [gid]: res.entries ?? [] }));
    } catch {
      // ignore
    } finally {
      setRaceVerifying(false);
    }
  };

  const handleAdoptRaceWinner = async (gid: string, winnerRunId: string) => {
    if (!activeHost || raceAdoptingId) return;
    const members = raceGroups[gid] ?? [];
    const losers = members.filter((id) => id !== winnerRunId);
    const wRun = detailsMap[winnerRunId]?.run ?? runs.find((r) => r.id === winnerRunId);
    const ws = wRun?.workspace || draftWorkspace || "home";
    const baseDir = ws === "home" ? "." : workspaceDirs[ws] || ".";
    setRaceAdoptingId(winnerRunId);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      const res = await duetApi.raceAdopt(activeHost, {
        winner_run_id: winnerRunId,
        loser_run_ids: losers,
        base_dir: baseDir,
        apply_changes: Boolean(wRun?.worktree_path),
      });
      if (res.ok) {
        const loserSet = new Set(losers);
        setRuns((prev) => prev.map((r) => (loserSet.has(r.id) ? { ...r, archived: true } : r)));
        setRaceGroups((prev) => {
          const next = { ...prev };
          delete next[gid];
          return next;
        });
        void fetchHostData(activeHost);
      }
    } finally {
      setRaceAdoptingId("");
    }
  };

  const filteredRuns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return runs.filter((r) => {
      if (threadBucket === "active" && r.archived) return false;
      if (threadBucket === "settled" && !r.archived) return false;
      if (selectedWsFilter && (r.workspace || "main") !== selectedWsFilter) return false;
      if (!q) return true;
      return (
        (r.title || "").toLowerCase().includes(q) ||
        (r.prompt || "").toLowerCase().includes(q) ||
        (r.workspace || "").toLowerCase().includes(q)
      );
    });
  }, [runs, threadBucket, selectedWsFilter, searchQuery]);

  const activeCounts = useMemo(() => {
    let working = 0;
    let settled = 0;
    for (const r of runs) {
      if (r.archived) settled += 1;
      else working += 1;
    }
    return { working, settled };
  }, [runs]);

  if (booting) {
    return (
      <SafeAreaView
        style={[styles.safe, { backgroundColor: theme.bg, justifyContent: "center", alignItems: "center" }]}
      >
        <ActivityIndicator color={theme.accent} />
      </SafeAreaView>
    );
  }

  if (!activeHost) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
        <StatusBar style={theme.mode === "light" ? "dark" : "light"} />
        <ConnectScreen
          hosts={hosts}
          activeHostId={activeHostId}
          connected={connected}
          onSelectHost={handleSelectHost}
          onHostAdded={handleHostAdded}
          onRemoveHost={handleRemoveHost}
          onHostUrlUpdated={handleHostUrlUpdated}
        />
      </SafeAreaView>
    );
  }

  const activeDetail = openRunId ? detailsMap[openRunId] ?? null : null;
  const activeStripWs = activeDetail?.run.workspace || draftWorkspace || "home";
  const wsColumns = runs.filter(
    (r) => !r.archived && r.thread_kind !== "subagent" && (r.workspace || "home") === activeStripWs,
  );

  const glideColumn = (delta: -1 | 1) => {
    if (wsColumns.length < 2) return;
    const idx = openRunId ? wsColumns.findIndex((r) => r.id === openRunId) : -1;
    const nextIdx =
      idx < 0
        ? delta > 0
          ? 0
          : wsColumns.length - 1
        : (idx + delta + wsColumns.length) % wsColumns.length;
    const target = wsColumns[nextIdx];
    if (target) {
      triggerStageSlide("x", delta > 0 ? 26 : -26);
      void openThread(target);
    }
  };

  const glideWorkspace = (delta: -1 | 1) => {
    if (workspaces.length < 2) return;
    const curIdx = Math.max(0, workspaces.indexOf(activeStripWs));
    const nextIdx = (curIdx + delta + workspaces.length) % workspaces.length;
    const nextWs = workspaces[nextIdx];
    if (!nextWs) return;
    triggerStageSlide("y", delta > 0 ? 30 : -30);
    setDraftWorkspace(nextWs);
    setSelectedWsFilter(null);
    const nextRuns = runs.filter(
      (r) => !r.archived && r.thread_kind !== "subagent" && (r.workspace || "home") === nextWs,
    );
    if (nextRuns[0]) {
      void openThread(nextRuns[0]);
    } else {
      setOpenRunId(null);
      setActiveTool(null);
    }
    const arrow = delta > 0 ? "↓" : "↑";
    setWsHud(`${arrow} ${nextWs === "home" ? "⌂ Home" : `/${nextWs}`} (${nextIdx + 1}/${workspaces.length})`);
    if (wsHudTimerRef.current) clearTimeout(wsHudTimerRef.current);
    wsHudTimerRef.current = setTimeout(() => setWsHud(""), 1050);
  };

  let activeRace: {
    gid: string;
    runIds: string[];
    entries: RaceEntryResult[];
    verifying: boolean;
    adoptingId: string;
  } | null = null;
  if (openRunId) {
    for (const [gid, ids] of Object.entries(raceGroups)) {
      if (ids.includes(openRunId)) {
        activeRace = {
          gid,
          runIds: ids,
          entries: raceScorecards[gid] ?? [],
          verifying: raceVerifying,
          adoptingId: raceAdoptingId,
        };
        break;
      }
    }
  }

  const activeWsForTools =
    activeDetail?.run.workspace && activeDetail.run.workspace !== "home"
      ? activeDetail.run.workspace
      : selectedWsFilter && selectedWsFilter !== "home"
        ? selectedWsFilter
        : workspaces.find((w) => w !== "home");

  const toolItems: Array<{ id: ToolId; title: string; short: string; sub: string; badge: string }> = [
    { id: "files", title: "Files", short: "Files", sub: "Browse & read repo code", badge: "CODE" },
    { id: "diff", title: "Diff & Radar", short: "Diff", sub: "Git changes, AI Audit, Merge Queue", badge: "GIT" },
    { id: "terminal", title: "Live Shell", short: "Shell", sub: "Interactive PTY terminal", badge: "PTY" },
    { id: "screen", title: "Desktop Screen", short: "Screen", sub: "View & drive desktop windows", badge: "LIVE" },
  ];

  const drawerTranslateX = drawerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-DRAWER_WIDTH - 12, 0],
  });
  const backdropOpacity = drawerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.56],
  });

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
      <StatusBar style={theme.mode === "light" ? "dark" : "light"} />

      {/* Main Stage: Niri Overview OR Active Tool Overlay OR Chat-First Primary View */}
      {overviewOpen ? (
        <OverviewScreen
          workspaces={workspaces}
          runs={runs}
          activeRunId={openRunId}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void fetchHostData(activeHost).finally(() => setRefreshing(false));
          }}
          onSelectRun={(run) => {
            setOverviewOpen(false);
            void openThread(run);
          }}
          onNewInWorkspace={(ws) => {
            setOverviewOpen(false);
            startBlankChat(ws);
          }}
          onOpenToolForWorkspace={(ws, tool) => {
            setSelectedWsFilter(ws);
            setOverviewOpen(false);
            setActiveTool(tool);
          }}
          onClose={() => setOverviewOpen(false)}
        />
      ) : activeTool ? (
        <View style={styles.safe} {...toolBackPan.panHandlers}>
          <View style={[styles.toolHeader, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}>
            <Pressable
              style={[styles.backChatPill, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setActiveTool(null);
              }}
            >
              <Text style={[styles.backChatTxt, { color: theme.text }]}>‹ Chat</Text>
            </Pressable>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.toolSwitchRow}
            >
              {toolItems.map((t) => {
                const on = activeTool === t.id;
                return (
                  <Pressable
                    key={t.id}
                    style={[
                      styles.toolSwitchPill,
                      { borderColor: on ? theme.accent : theme.border },
                      on && { backgroundColor: theme.accentBg },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setActiveTool(t.id);
                    }}
                  >
                    <Text style={[styles.toolSwitchTxt, { color: on ? theme.accent : theme.textMuted }]}>
                      {t.title}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <View style={{ flex: 1 }}>
            {activeTool === "files" && (
              <FilesScreen
                host={activeHost}
                workspaces={workspaces}
                workspaceDirs={workspaceDirs}
                initialDir={fileJump?.dir}
                initialPath={fileJump?.path}
                initialLine={fileJump?.line}
              />
            )}
            {activeTool === "diff" && (
              <DiffScreen
                host={activeHost}
                workspaces={workspaces}
                workspaceDirs={workspaceDirs}
                initialWorkspace={activeWsForTools}
                onFixInThread={(ws, prompt) => {
                  void startNewThread({
                    workspace: ws,
                    prompt,
                    provider: defaultProvider,
                    mode: "default",
                    verifyLoopMax: 2,
                  });
                }}
              />
            )}
            {activeTool === "screen" && (
              <ComputerUseScreen
                host={activeHost}
                onDrivePrompt={(prompt) => {
                  void startNewThread({
                    workspace: activeWsForTools || "home",
                    prompt,
                    provider: defaultProvider,
                    mode: "default",
                    verifyLoopMax: 0,
                  });
                }}
              />
            )}
            {activeTool === "terminal" && (
              <TerminalScreen host={activeHost} workspaces={workspaces} workspaceDirs={workspaceDirs} />
            )}
          </View>
        </View>
      ) : (
        <Animated.View
          style={[
            styles.safe,
            { transform: [{ translateX: stageSlideX }, { translateY: stageSlideY }] },
          ]}
        >
        <ThreadScreen
          host={activeHost}
          connected={connected}
          detail={activeDetail}
          providers={providers}
          workflows={workflows}
          defaultProvider={defaultProvider}
          workspaces={workspaces}
          activeWorkspace={activeStripWs}
          wsColumns={wsColumns}
          draftWorkspace={draftWorkspace}
          issues={issues}
          activeRace={activeRace}
          onChangeDraftWorkspace={setDraftWorkspace}
          onSelectColumn={(r) => void openThread(r)}
          onGlideColumn={glideColumn}
          onGlideWorkspace={glideWorkspace}
          onStartNewThread={startNewThread}
          onStartRace={startRace}
          onVerifyRace={(gid) => void handleVerifyRace(gid)}
          onAdoptRaceWinner={(gid, wid) => void handleAdoptRaceWinner(gid, wid)}
          onOpenDrawer={openDrawer}
          onOpenOverview={() => setOverviewOpen(true)}
          onNewChat={() => startBlankChat()}
          onOpenTools={() => setToolsOpen(true)}
          onBack={() => startBlankChat()}
          onOptimisticSteer={handleOptimisticSteer}
          onRollbackOptimisticSteer={handleRollbackOptimisticSteer}
          onRefresh={() => {
            if (openRunId) void loadRunDetail(openRunId);
          }}
          onOpenFile={openFileFromThread}
        />
        </Animated.View>
      )}

      {/* Brief Floating Workspace Switch HUD Pill */}
      {wsHud ? (
        <View pointerEvents="none" style={styles.wsHudWrap}>
          <View
            style={[
              styles.wsHudPill,
              { backgroundColor: theme.bgElevated, borderColor: theme.accent },
            ]}
          >
            <Text style={[styles.wsHudTxt, { color: theme.text }]}>{wsHud}</Text>
          </View>
        </View>
      ) : null}

      {/* Slide-Out Navigation Drawer (Swipe Right from Left Edge or Tap ≡) */}
      {drawerOpen && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: "#000", opacity: backdropOpacity },
            ]}
          >
            <Pressable style={StyleSheet.absoluteFill} onPress={closeDrawer} />
          </Animated.View>

          <Animated.View
            style={[
              styles.drawerPanel,
              {
                width: DRAWER_WIDTH,
                backgroundColor: theme.bg,
                borderRightColor: theme.borderStrong,
                transform: [{ translateX: drawerTranslateX }],
              },
            ]}
            {...drawerPan.panHandlers}
          >
            <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
              {/* Drawer Header: Machine Switcher + New Chat */}
              <View style={[styles.drawerHead, { borderBottomColor: theme.border }]}>
                <Pressable
                  style={[styles.hostPill, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    closeDrawer();
                    setConnectOpen(true);
                  }}
                >
                  <View style={[styles.hostDot, { backgroundColor: connected ? theme.ok : theme.warn }]} />
                  <Text style={[styles.hostName, { color: theme.text }]} numberOfLines={1}>
                    {activeHost.name}
                  </Text>
                  <Text style={[styles.hostCaret, { color: theme.textMuted }]}>▾</Text>
                </Pressable>
                <Pressable
                  style={[styles.newBtn, { backgroundColor: theme.bgElevated, borderColor: theme.border, borderWidth: 1 }]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    closeDrawer();
                    setControlsOpen(true);
                  }}
                >
                  <Text style={[styles.newBtnTxt, { color: theme.text }]}>⚙</Text>
                </Pressable>
                <Pressable
                  style={[styles.newBtn, { backgroundColor: theme.accent }]}
                  onPress={() => startBlankChat()}
                >
                  <Text style={[styles.newBtnTxt, { color: theme.accentText }]}>+ Chat</Text>
                </Pressable>
              </View>

              {/* Search + Active/Settled */}
              <View style={styles.filterBlock}>
                <TextInput
                  style={[
                    styles.searchInput,
                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                  ]}
                  placeholder="Search threads…"
                  placeholderTextColor={theme.textDim}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
                <View style={[styles.bucketSeg, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <Pressable
                    style={[styles.bucketBtn, threadBucket === "active" && { backgroundColor: theme.bgElevated }]}
                    onPress={() => setThreadBucket("active")}
                  >
                    <Text
                      style={[
                        styles.bucketTxt,
                        { color: threadBucket === "active" ? theme.text : theme.textMuted },
                      ]}
                    >
                      {activeCounts.working}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.bucketBtn, threadBucket === "settled" && { backgroundColor: theme.bgElevated }]}
                    onPress={() => setThreadBucket("settled")}
                  >
                    <Text
                      style={[
                        styles.bucketTxt,
                        { color: threadBucket === "settled" ? theme.text : theme.textMuted },
                      ]}
                    >
                      ✓ {activeCounts.settled}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {/* Workspace Chips */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ flexGrow: 0 }}
                contentContainerStyle={styles.wsStrip}
              >
                <Pressable
                  style={[
                    styles.wsChip,
                    { borderColor: !selectedWsFilter ? theme.borderStrong : theme.border },
                    !selectedWsFilter && { backgroundColor: theme.bgElevated },
                  ]}
                  onPress={() => setSelectedWsFilter(null)}
                >
                  <Text style={[styles.wsChipTxt, { color: !selectedWsFilter ? theme.text : theme.textMuted }]}>
                    All
                  </Text>
                </Pressable>
                {workspaces.map((ws) => {
                  const active = selectedWsFilter === ws;
                  return (
                    <Pressable
                      key={ws}
                      style={[
                        styles.wsChip,
                        { borderColor: active ? theme.borderStrong : theme.border },
                        active && { backgroundColor: theme.bgElevated },
                      ]}
                      onPress={() => setSelectedWsFilter(active ? null : ws)}
                    >
                      <Text style={[styles.wsChipTxt, { color: active ? theme.text : theme.textMuted }]}>
                        {ws === "home" ? "Home" : `/${ws}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Open Issues + Thread List */}
              <ScrollView
                contentContainerStyle={styles.listContent}
                refreshControl={
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={() => {
                      setRefreshing(true);
                      void fetchHostData(activeHost).finally(() => setRefreshing(false));
                    }}
                    tintColor={theme.accent}
                  />
                }
              >
                {issues.length > 0 && (
                  <View style={[styles.issuesBox, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                    <Pressable
                      style={styles.issuesHead}
                      onPress={() => setIssuesExpanded((v) => !v)}
                    >
                      <Text style={[styles.issuesTitle, { color: theme.text }]}>
                        ✦ Open Issues ({issues.length})
                      </Text>
                      <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>
                        {issuesExpanded ? "Hide ▾" : "Show ›"}
                      </Text>
                    </Pressable>
                    {issuesExpanded &&
                      issues.slice(0, 6).map((iss) => {
                        const src = (iss.source || "github").toLowerCase();
                        const badge =
                          src === "linear"
                            ? "LIN"
                            : src === "gitlab"
                              ? "GL"
                              : src === "jira"
                                ? "JIRA"
                                : "GH";
                        const refKey = iss.key || `#${iss.number}`;
                        return (
                          <View
                            key={`${src}-${refKey}-${iss.title}`}
                            style={[styles.issueRow, { borderTopColor: theme.border }]}
                          >
                            <View style={[styles.issueBadge, { backgroundColor: theme.accentBg }]}>
                              <Text style={[styles.issueBadgeTxt, { color: theme.accent }]}>
                                {badge}
                              </Text>
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={[styles.issueTitle, { color: theme.text }]} numberOfLines={1}>
                                {refKey} {iss.title}
                              </Text>
                            </View>
                            <Pressable
                              style={[styles.issueActBtn, { backgroundColor: theme.accent }]}
                              onPress={() =>
                                void startNewThread({
                                  workspace: iss.workspace || "home",
                                  prompt: `Resolve issue ${refKey} ("${iss.title}")${iss.url ? `\nURL: ${iss.url}` : ""}\nInspect the repo, implement the fix, and verify tests pass.`,
                                  provider: defaultProvider,
                                  mode: "conductor",
                                  verifyLoopMax: 3,
                                })
                              }
                            >
                              <Text style={[styles.issueActTxt, { color: theme.accentText }]}>✦</Text>
                            </Pressable>
                          </View>
                        );
                      })}
                  </View>
                )}

                {filteredRuns.map((run) => {
                  const title =
                    (run.title || "").trim() || cleanSnippet(run.prompt) || "Untitled thread";
                  const src = importSourceLabel(run.external_ref, run.workflow_name);
                  const selected = openRunId === run.id && !activeTool;
                  const dotColor =
                    run.status === "running" || run.status === "waiting_approval"
                      ? theme.warn
                      : run.status === "failed"
                        ? theme.err
                        : theme.ok;
                  return (
                    <Pressable
                      key={run.id}
                      style={[
                        styles.threadRow,
                        { borderBottomColor: theme.border },
                        selected && { backgroundColor: theme.bgElevated, borderRadius: 10, paddingHorizontal: 8 },
                      ]}
                      onPress={() => void openThread(run)}
                    >
                      <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
                      <View style={styles.threadBody}>
                        <View style={styles.threadTop}>
                          <Text style={[styles.threadTitle, { color: theme.text }]} numberOfLines={1}>
                            {title}
                          </Text>
                          <Text style={[styles.threadAgo, { color: theme.textDim }]}>
                            {formatAgo(run.updated_at || run.created_at)}
                          </Text>
                        </View>
                        <View style={styles.threadMeta}>
                          <Text style={[styles.threadWs, { color: theme.textMuted }]}>
                            {run.workspace === "home" ? "Home" : `/${run.workspace}`}
                          </Text>
                          {src ? (
                            <View
                              style={[
                                styles.srcTag,
                                { borderColor: theme.border, backgroundColor: theme.bgCard },
                              ]}
                            >
                              <Text style={[styles.srcTagTxt, { color: theme.textSoft }]}>{src}</Text>
                            </View>
                          ) : null}
                          {run.status === "running" && (
                            <Text style={[styles.runningTxt, { color: theme.warn }]}>Working…</Text>
                          )}
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
                {filteredRuns.length === 0 && (
                  <View style={styles.emptyState}>
                    <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                      No {threadBucket} threads here.
                    </Text>
                  </View>
                )}
              </ScrollView>

              {/* Drawer Footer: Quick Workspace Tools */}
              <View style={[styles.drawerFoot, { borderTopColor: theme.border }]}>
                {toolItems.map((t) => (
                  <Pressable
                    key={t.id}
                    style={[styles.drawerToolBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      closeDrawer();
                      setActiveTool(t.id);
                    }}
                  >
                    <Text style={[styles.drawerToolTxt, { color: theme.textSoft }]}>
                      {t.short}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </SafeAreaView>
          </Animated.View>
        </View>
      )}

      {/* Expandable Workspace Tools Sheet (Tap ⊞) */}
      <Modal
        visible={toolsOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setToolsOpen(false)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setToolsOpen(false)}>
          <Pressable
            style={[styles.toolsSheet, { backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}
            onPress={() => {}}
          >
            <View style={[styles.sheetHandle, { backgroundColor: theme.borderStrong }]} />
            <View style={styles.toolsSheetHead}>
              <Text style={[styles.toolsSheetTitle, { color: theme.text }]}>Workspace Tools</Text>
              <Text style={[styles.toolsSheetSub, { color: theme.textMuted }]}>
                {activeHost.name} · {activeWsForTools ? `/${activeWsForTools}` : "Home"}
              </Text>
            </View>
            <View style={styles.toolsGrid}>
              {toolItems.map((t) => (
                <Pressable
                  key={t.id}
                  style={[
                    styles.toolTile,
                    { backgroundColor: theme.bgElevated, borderColor: theme.border },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setToolsOpen(false);
                    setActiveTool(t.id);
                  }}
                >
                  <View style={[styles.toolBadge, { backgroundColor: theme.accentBg }]}>
                    <Text style={[styles.toolBadgeTxt, { color: theme.accent }]}>{t.badge}</Text>
                  </View>
                  <Text style={[styles.toolTileTitle, { color: theme.text }]}>{t.title}</Text>
                  <Text style={[styles.toolTileSub, { color: theme.textMuted }]} numberOfLines={2}>
                    {t.sub}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              style={[styles.machinesRow, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsOpen(false);
                setOverviewOpen(true);
              }}
            >
              <Text style={{ fontSize: 15, color: theme.accent }}>◈</Text>
              <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                Niri Overview (All Workspaces &amp; Columns)
              </Text>
              <Text style={{ color: theme.textMuted }}>›</Text>
            </Pressable>
            <Pressable
              style={[styles.machinesRow, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsOpen(false);
                setControlsOpen(true);
              }}
            >
              <Text style={{ fontSize: 15, color: theme.accent }}>⚙</Text>
              <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                Permissions, Schedules &amp; Broadcast
              </Text>
              <Text style={{ color: theme.textMuted }}>›</Text>
            </Pressable>
            <Pressable
              style={[styles.machinesRow, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsOpen(false);
                setConnectOpen(true);
              }}
            >
              <View style={[styles.hostDot, { backgroundColor: connected ? theme.ok : theme.warn }]} />
              <Text style={[styles.machinesRowTxt, { color: theme.text }]}>
                Machines, QR Pairing &amp; Themes
              </Text>
              <Text style={{ color: theme.textMuted }}>›</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Permissions, Schedules & Quick Broadcast Modal */}
      <Modal
        visible={controlsOpen}
        animationType="slide"
        presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
        onRequestClose={() => setControlsOpen(false)}
      >
        <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
          <ControlsModal
            host={activeHost}
            workspace={activeWsForTools || "home"}
            activeRuns={runs}
            onClose={() => setControlsOpen(false)}
            onBroadcastDone={(count) => {
              setWsHud(`Broadcast sent to ${count} thread${count === 1 ? "" : "s"}`);
              if (wsHudTimerRef.current) clearTimeout(wsHudTimerRef.current);
              wsHudTimerRef.current = setTimeout(() => setWsHud(""), 2200);
              void fetchHostData(activeHost);
            }}
            onRunTriggered={(runId) => {
              setOpenRunId(runId);
              setActiveTool(null);
              void fetchHostData(activeHost);
              void loadRunDetail(runId);
            }}
          />
        </SafeAreaView>
      </Modal>

      {/* Host Switcher & Theme Modal */}
      <Modal
        visible={connectOpen}
        animationType="slide"
        presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
        onRequestClose={() => setConnectOpen(false)}
      >
        <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
          <ConnectScreen
            hosts={hosts}
            activeHostId={activeHostId}
            connected={connected}
            onSelectHost={handleSelectHost}
            onHostAdded={handleHostAdded}
            onRemoveHost={handleRemoveHost}
            onHostUrlUpdated={handleHostUrlUpdated}
            onClose={() => setConnectOpen(false)}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <DuetMobileInner />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  toolHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backChatPill: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  backChatTxt: { fontSize: 12, fontWeight: "600" },
  toolSwitchRow: { gap: 4, alignItems: "center" },
  toolSwitchPill: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  toolSwitchTxt: { fontSize: 11.8, fontWeight: "500" },
  drawerPanel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  drawerHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  hostPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 0,
    flex: 1,
  },
  hostDot: { width: 6, height: 6, borderRadius: 3 },
  hostName: { fontSize: 12, fontWeight: "500", flexShrink: 1 },
  hostCaret: { fontSize: 10 },
  newBtn: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  newBtnTxt: { fontSize: 12, fontWeight: "700" },
  filterBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 6,
  },
  searchInput: {
    flex: 1,
    height: 34,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 12.5,
  },
  bucketSeg: { flexDirection: "row", borderRadius: 8, borderWidth: 1, padding: 2 },
  bucketBtn: { paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6 },
  bucketTxt: { fontSize: 11, fontWeight: "600" },
  wsStrip: { paddingHorizontal: 12, paddingBottom: 8, gap: 6 },
  wsChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  wsChipTxt: { fontSize: 11.5, fontWeight: "500" },
  listContent: { paddingHorizontal: 12, paddingBottom: 16 },
  threadRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3, marginTop: 6 },
  threadBody: { flex: 1, minWidth: 0, gap: 2 },
  threadTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  threadTitle: { fontSize: 13, fontWeight: "500", flex: 1 },
  threadAgo: { fontSize: 10.5, fontFamily: "monospace" },
  threadMeta: { flexDirection: "row", alignItems: "center", gap: 5 },
  threadWs: { fontSize: 10.5, fontFamily: "monospace" },
  srcTag: { paddingHorizontal: 4, paddingVertical: 0, borderRadius: 4, borderWidth: 0 },
  srcTagTxt: { fontSize: 10, fontWeight: "500" },
  runningTxt: { fontSize: 11, fontWeight: "500" },
  emptyState: { alignItems: "center", paddingVertical: 32 },
  emptyTxt: { fontSize: 12.5 },
  issuesBox: {
    borderRadius: 11,
    borderWidth: 1,
    marginBottom: 8,
    overflow: "hidden",
  },
  issuesHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  issuesTitle: { fontSize: 12, fontWeight: "600" },
  issueRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  issueBadge: { paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4 },
  issueBadgeTxt: { fontSize: 9.5, fontWeight: "700" },
  issueTitle: { fontSize: 12, fontWeight: "500" },
  issueActBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7 },
  issueActTxt: { fontSize: 11, fontWeight: "700" },
  drawerFoot: {
    flexDirection: "row",
    gap: 6,
    padding: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  drawerToolBtn: {
    flex: 1,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  drawerToolTxt: { fontSize: 11, fontWeight: "600" },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.56)",
    justifyContent: "flex-end",
  },
  toolsSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 14,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 99,
    alignSelf: "center",
  },
  toolsSheetHead: { gap: 2 },
  toolsSheetTitle: { fontSize: 16, fontWeight: "700" },
  toolsSheetSub: { fontSize: 12, fontFamily: "monospace" },
  toolsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  toolTile: {
    width: "48%",
    flexGrow: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 5,
  },
  toolBadge: {
    alignSelf: "flex-start",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  toolBadgeTxt: { fontSize: 10, fontWeight: "700", fontFamily: "monospace" },
  toolTileTitle: { fontSize: 14, fontWeight: "600", marginTop: 2 },
  toolTileSub: { fontSize: 11.5, lineHeight: 16 },
  machinesRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  machinesRowTxt: { flex: 1, fontSize: 13.5, fontWeight: "600" },
  wsHudWrap: {
    position: "absolute",
    top: 72,
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 30,
  },
  wsHudPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  wsHudTxt: { fontSize: 12.5, fontWeight: "700" },
});
