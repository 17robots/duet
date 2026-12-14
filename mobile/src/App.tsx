import * as Haptics from "expo-haptics";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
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
import { DiffScreen } from "./DiffScreen";
import { FilesScreen } from "./FilesScreen";
import { loadPairedHosts, pickReachableUrl, savePairedHosts } from "./hosts";
import { notifyLocalEvent, registerPushForHost } from "./notifications";
import { TerminalScreen } from "./TerminalScreen";
import { ThemeProvider, useTheme } from "./theme";
import { ThreadScreen } from "./ThreadScreen";
import {
  importSourceLabel,
  type PairedHost,
  type ProviderStatus,
  type RunDetailResponse,
  type RunRecord,
} from "./types";

type TabId = "threads" | "files" | "diff" | "screen" | "terminal";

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

  const [tab, setTab] = useState<TabId>("threads");
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [defaultProvider, setDefaultProvider] = useState("claude");
  const [workspaces, setWorkspaces] = useState<string[]>(["home"]);
  const [workspaceDirs, setWorkspaceDirs] = useState<Record<string, string>>({});
  const [selectedWsFilter, setSelectedWsFilter] = useState<string | null>(null);
  const [threadBucket, setThreadBucket] = useState<"active" | "settled">("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  // Active thread & files jump state
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [detailsMap, setDetailsMap] = useState<Record<string, RunDetailResponse>>({});
  const [fileJump, setFileJump] = useState<{ dir?: string; path: string; line: number } | null>(null);

  // New Chat sheet
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeWs, setComposeWs] = useState("home");
  const [composeProvider, setComposeProvider] = useState("");
  const [composeMode, setComposeMode] = useState<"default" | "plan" | "auto">("default");
  const [composePrompt, setComposePrompt] = useState("");
  const [composeSending, setComposeSending] = useState(false);

  const activeHost = useMemo(
    () => hosts.find((h) => h.id === activeHostId) ?? hosts[0] ?? null,
    [hosts, activeHostId],
  );

  useEffect(() => {
    void (async () => {
      const saved = await loadPairedHosts();
      setHosts(saved.hosts);
      setActiveHostId(saved.activeId);
      setBooting(false);
    })();
  }, []);

  const fetchHostData = useCallback(async (host: PairedHost) => {
    try {
      const [boot, sync] = await Promise.all([
        duetApi.bootstrap(host),
        duetApi.syncState(host).catch(() => null),
      ]);
      setProviders(boot.providers ?? []);
      setDefaultProvider(boot.default_provider || "claude");
      setRuns((boot.runs ?? []).filter((r) => r.thread_kind !== "subagent"));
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

  const loadRunDetail = useCallback(
    async (runId: string) => {
      if (!activeHost) return;
      try {
        const d = await duetApi.runDetail(activeHost, runId);
        setDetailsMap((prev) => ({ ...prev, [runId]: d }));
      } catch {}
    },
    [activeHost],
  );

  useEffect(() => {
    if (!activeHost) {
      setConnected(false);
      return;
    }
    void fetchHostData(activeHost);
    void registerPushForHost(activeHost);

    const unsubscribe = subscribeDuetStream(activeHost, {
      onStatus: (ok) => setConnected(ok),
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
          void duetApi
            .runs(activeHost)
            .then((all) => setRuns(all.filter((r) => r.thread_kind !== "subagent")))
            .catch(() => {});
          if (ev.run_id) void loadRunDetail(ev.run_id);
          return;
        }

        if (ev.run_id) {
          setDetailsMap((prev) => {
            const cur = prev[ev.run_id];
            if (!cur) return prev;
            if (cur.events.some((e) => e.id === ev.id)) return prev;
            const nextEvents = [...cur.events, ev];
            const nextSteps =
              ev.kind === "chunk" && ev.step_id
                ? cur.steps.map((s) =>
                    s.step_id === ev.step_id ? { ...s, output: s.output + ev.text } : s,
                  )
                : cur.steps;
            return { ...prev, [ev.run_id]: { ...cur, steps: nextSteps, events: nextEvents } };
          });
        }

        const isDelta =
          ev.kind === "chunk" ||
          ev.kind === "thought" ||
          ev.kind === "command" ||
          ev.kind === "tool" ||
          ev.kind === "info" ||
          ev.kind === "log";
        if (!isDelta) {
          void duetApi
            .runs(activeHost)
            .then((all) => setRuns(all.filter((r) => r.thread_kind !== "subagent")))
            .catch(() => {});
          if (ev.run_id) void loadRunDetail(ev.run_id);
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

  const openThread = async (run: RunRecord) => {
    void Haptics.selectionAsync();
    setOpenRunId(run.id);
    if (!detailsMap[run.id]) {
      await loadRunDetail(run.id);
    }
  };

  const openFileFromThread = (rawPath: string, line = 0) => {
    const curRun = openRunId ? detailsMap[openRunId]?.run : null;
    const fallbackDir = curRun?.cwd || (selectedWsFilter ? workspaceDirs[selectedWsFilter] : undefined) || ".";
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

    setOpenRunId(null);
    setFileJump({ dir: targetDir, path: relPath, line });
    setTab("files");
  };

  const createNewThread = async (overridePrompt?: string) => {
    if (!activeHost || composeSending) return;
    const text = (overridePrompt ?? composePrompt).trim();
    if (!text) return;
    setComposeSending(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const ws = composeWs || "home";
      const cwd = ws === "home" ? "." : workspaceDirs[ws] || ".";
      const created = await duetApi.createRun(activeHost, {
        workspace: ws,
        prompt: text,
        provider: composeProvider || defaultProvider,
        cwd,
        mode: composeMode,
      });
      setDetailsMap((prev) => ({ ...prev, [created.run.id]: created }));
      setRuns((prev) => [created.run, ...prev.filter((r) => r.id !== created.run.id)]);
      setComposePrompt("");
      setComposeOpen(false);
      setOpenRunId(created.run.id);
      setTab("threads");
    } catch {
      // ignore
    } finally {
      setComposeSending(false);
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
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg, justifyContent: "center", alignItems: "center" }]}>
        <ActivityIndicator color={theme.accent} />
      </SafeAreaView>
    );
  }

  // First-time onboarding when no desktop host is paired yet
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

  // Fullscreen Thread Detail View
  if (openRunId && detailsMap[openRunId]) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
        <StatusBar style={theme.mode === "light" ? "dark" : "light"} />
        <ThreadScreen
          host={activeHost}
          detail={detailsMap[openRunId]}
          providers={providers}
          onBack={() => setOpenRunId(null)}
          onRefresh={() => void loadRunDetail(openRunId)}
          onOpenFile={openFileFromThread}
        />
      </SafeAreaView>
    );
  }

  const tabs: Array<{ id: TabId; label: string; glyph: string }> = [
    { id: "threads", label: "Threads", glyph: "◯" },
    { id: "files", label: "Files", glyph: "▤" },
    { id: "diff", label: "Diff", glyph: "±" },
    { id: "screen", label: "Screen", glyph: "▢" },
    { id: "terminal", label: "Shell", glyph: ">_" },
  ];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
      <StatusBar style={theme.mode === "light" ? "dark" : "light"} />

      {/* Slim Minimal Header: Host Status Pill + Quick Compose */}
      <View style={[styles.header, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}>
        <Pressable
          style={[styles.hostPill, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onPress={() => {
            void Haptics.selectionAsync();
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
          style={[styles.newBtn, { backgroundColor: theme.accent }]}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            setComposeWs(selectedWsFilter || "home");
            setComposeOpen(true);
          }}
        >
          <Text style={[styles.newBtnTxt, { color: theme.accentText }]}>+ New</Text>
        </Pressable>
      </View>

      {/* Main Tab Body */}
      <View style={{ flex: 1 }}>
        {tab === "threads" && (
          <View style={{ flex: 1 }}>
            {/* Compact Search + Active/Settled Segmented Pill */}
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
                    Active {activeCounts.working}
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
                    Settled {activeCounts.settled}
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* Slim Workspace Strip */}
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

            {/* Clean Hairline Thread Rows */}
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
              {filteredRuns.map((run) => {
                const title = (run.title || "").trim() || cleanSnippet(run.prompt) || "Untitled thread";
                const src = importSourceLabel(run.external_ref, run.workflow_name);
                const dotColor =
                  run.status === "running"
                    ? theme.warn
                    : run.status === "waiting_approval"
                      ? theme.warn
                      : run.status === "failed"
                        ? theme.err
                        : theme.ok;
                return (
                  <Pressable
                    key={run.id}
                    style={[styles.threadRow, { borderBottomColor: theme.border }]}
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
                          <View style={[styles.srcTag, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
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
          </View>
        )}

        {tab === "files" && (
          <FilesScreen
            host={activeHost}
            workspaces={workspaces}
            workspaceDirs={workspaceDirs}
            initialDir={fileJump?.dir}
            initialPath={fileJump?.path}
            initialLine={fileJump?.line}
          />
        )}

        {tab === "diff" && (
          <DiffScreen
            host={activeHost}
            workspaces={workspaces}
            workspaceDirs={workspaceDirs}
            initialWorkspace={selectedWsFilter || undefined}
          />
        )}

        {tab === "screen" && (
          <ComputerUseScreen
            host={activeHost}
            onDrivePrompt={(prompt) => {
              setComposeWs(selectedWsFilter || workspaces.find((w) => w !== "home") || "home");
              void createNewThread(prompt);
            }}
          />
        )}

        {tab === "terminal" && (
          <TerminalScreen host={activeHost} workspaces={workspaces} workspaceDirs={workspaceDirs} />
        )}
      </View>

      {/* Sleek 5-Tab Bottom Bar */}
      <View style={[styles.tabBar, { borderTopColor: theme.border, backgroundColor: theme.bg }]}>
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <Pressable
              key={t.id}
              style={styles.tabItem}
              onPress={() => {
                void Haptics.selectionAsync();
                setTab(t.id);
              }}
            >
              <Text style={[styles.tabGlyph, { color: active ? theme.text : theme.textDim }]}>
                {t.glyph}
              </Text>
              <Text style={[styles.tabLabel, { color: active ? theme.text : theme.textDim }]}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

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

      {/* Sleek New Thread Composer Modal */}
      <Modal
        visible={composeOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setComposeOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setComposeOpen(false)}>
          <Pressable
            style={[styles.composeCard, { backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}
            onPress={() => {}}
          >
            <View style={styles.composeHead}>
              <Text style={[styles.composeTitle, { color: theme.text }]}>New Thread</Text>
              <Pressable onPress={() => setComposeOpen(false)}>
                <Text style={[styles.composeClose, { color: theme.textMuted }]}>×</Text>
              </Pressable>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {workspaces.map((ws) => {
                const sel = composeWs === ws;
                return (
                  <Pressable
                    key={ws}
                    style={[
                      styles.wsChip,
                      { borderColor: sel ? theme.borderStrong : theme.border },
                      sel && { backgroundColor: theme.bgElevated },
                    ]}
                    onPress={() => setComposeWs(ws)}
                  >
                    <Text style={[styles.wsChipTxt, { color: sel ? theme.text : theme.textMuted }]}>
                      {ws === "home" ? "Home" : `/${ws}`}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <TextInput
              style={[
                styles.composeInput,
                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
              ]}
              placeholder="What would you like to build or check?"
              placeholderTextColor={theme.textDim}
              value={composePrompt}
              onChangeText={setComposePrompt}
              multiline
              autoFocus
            />

            <View style={styles.composeFoot}>
              <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", flex: 1 }}>
                <Pressable
                  style={[styles.modePill, { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated }]}
                  onPress={() => {
                    const avail = providers.filter((p) => p.available);
                    if (avail.length === 0) return;
                    const cur = composeProvider || defaultProvider;
                    const idx = avail.findIndex((p) => p.id === cur);
                    const next = avail[(idx + 1) % avail.length];
                    if (next) {
                      void Haptics.selectionAsync();
                      setComposeProvider(next.id);
                    }
                  }}
                >
                  <Text style={[styles.modeTxt, { color: theme.text }]}>
                    {composeProvider || defaultProvider}
                  </Text>
                </Pressable>
                {(["default", "plan", "auto"] as const).map((m) => (
                  <Pressable
                    key={m}
                    style={[
                      styles.modePill,
                      { borderColor: composeMode === m ? theme.borderStrong : theme.border },
                      composeMode === m && { backgroundColor: theme.bgElevated },
                    ]}
                    onPress={() => setComposeMode(m)}
                  >
                    <Text style={[styles.modeTxt, { color: composeMode === m ? theme.text : theme.textMuted }]}>
                      {m}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Pressable
                style={[
                  styles.startBtn,
                  { backgroundColor: theme.accent, opacity: composePrompt.trim() && !composeSending ? 1 : 0.35 },
                ]}
                disabled={!composePrompt.trim() || composeSending}
                onPress={() => void createNewThread()}
              >
                <Text style={[styles.startBtnTxt, { color: theme.accentText }]}>
                  {composeSending ? "…" : "Start ↑"}
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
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
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  hostPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: "66%",
  },
  hostDot: { width: 7, height: 7, borderRadius: 4 },
  hostName: { fontSize: 13, fontWeight: "600", flexShrink: 1 },
  hostCaret: { fontSize: 11 },
  newBtn: {
    height: 32,
    paddingHorizontal: 13,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  newBtnTxt: { fontSize: 12.5, fontWeight: "600" },
  filterBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
  },
  searchInput: {
    flex: 1,
    height: 35,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    fontSize: 13,
  },
  bucketSeg: { flexDirection: "row", borderRadius: 9, borderWidth: 1, padding: 2 },
  bucketBtn: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7 },
  bucketTxt: { fontSize: 11.5, fontWeight: "500" },
  wsStrip: { paddingHorizontal: 14, paddingBottom: 8, gap: 6 },
  wsChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  wsChipTxt: { fontSize: 12, fontWeight: "500" },
  listContent: { paddingHorizontal: 14, paddingBottom: 24 },
  threadRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  statusDot: { width: 7, height: 7, borderRadius: 4, marginTop: 6 },
  threadBody: { flex: 1, minWidth: 0, gap: 4 },
  threadTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  threadTitle: { fontSize: 14, fontWeight: "500", flex: 1 },
  threadAgo: { fontSize: 11.5, fontFamily: "monospace" },
  threadMeta: { flexDirection: "row", alignItems: "center", gap: 6 },
  threadWs: { fontSize: 11.5, fontFamily: "monospace" },
  srcTag: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 5, borderWidth: 1 },
  srcTagTxt: { fontSize: 10.5, fontWeight: "500" },
  runningTxt: { fontSize: 11, fontWeight: "500" },
  emptyState: { alignItems: "center", paddingVertical: 40 },
  emptyTxt: { fontSize: 13 },
  tabBar: {
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 6,
    paddingBottom: 4,
  },
  tabItem: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2, paddingVertical: 3 },
  tabGlyph: { fontSize: 14, fontFamily: "monospace" },
  tabLabel: { fontSize: 10.5, fontWeight: "500" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.62)",
    justifyContent: "center",
    padding: 16,
  },
  composeCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 12 },
  composeHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  composeTitle: { fontSize: 15, fontWeight: "600" },
  composeClose: { fontSize: 22, lineHeight: 22 },
  composeInput: {
    minHeight: 96,
    borderRadius: 11,
    borderWidth: 1,
    padding: 11,
    fontSize: 14,
    textAlignVertical: "top",
  },
  composeFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  modePill: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8, borderWidth: 1 },
  modeTxt: { fontSize: 11.5, fontWeight: "500" },
  startBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  startBtnTxt: { fontSize: 13, fontWeight: "600" },
});
