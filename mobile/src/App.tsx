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
import { ConnectScreen } from "./ConnectScreen";
import { DiffScreen } from "./DiffScreen";
import { loadPairedHosts, pickReachableUrl, savePairedHosts } from "./hosts";
import { notifyLocalEvent, registerPushForHost } from "./notifications";
import { TerminalScreen } from "./TerminalScreen";
import { COLORS } from "./theme";
import { ThreadScreen } from "./ThreadScreen";
import type {
  PairedHost,
  ProviderStatus,
  RunDetailResponse,
  RunRecord,
} from "./types";

type TabId = "inbox" | "projects" | "diff" | "terminal" | "connect";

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

function DuetMobileInner() {
  const [booting, setBooting] = useState(true);
  const [hosts, setHosts] = useState<PairedHost[]>([]);
  const [activeHostId, setActiveHostId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  const [tab, setTab] = useState<TabId>("inbox");
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [defaultProvider, setDefaultProvider] = useState("claude");
  const [workspaces, setWorkspaces] = useState<string[]>(["home"]);
  const [workspaceDirs, setWorkspaceDirs] = useState<Record<string, string>>({});
  const [selectedWsFilter, setSelectedWsFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  // Active thread view
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [detailsMap, setDetailsMap] = useState<Record<string, RunDetailResponse>>({});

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

  // Load saved paired hosts from Keychain/Keystore on launch
  useEffect(() => {
    void (async () => {
      const saved = await loadPairedHosts();
      setHosts(saved.hosts);
      setActiveHostId(saved.activeId);
      if (saved.hosts.length === 0) {
        setTab("connect");
      }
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
      setRuns((boot.runs ?? []).filter((r) => !r.archived && r.thread_kind !== "subagent"));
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
        } catch {
          // ignore
        }
      }
    } catch {
      // Automatic failover across Tailscale / LAN URLs when network changes!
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
      } catch {
        // ignore transient error
      }
    },
    [activeHost],
  );

  // Bootstrap + Push Registration + Live SSE stream whenever activeHost changes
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
          } catch {
            // ignore
          }
          return;
        }

        // Live streaming token & event patching!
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

          const isDelta =
            ev.kind === "chunk" ||
            ev.kind === "thought" ||
            ev.kind === "tool" ||
            ev.kind === "command" ||
            ev.kind === "log";
          if (!isDelta) {
            if (
              ev.kind === "run_completed" ||
              ev.kind === "approval_needed" ||
              ev.kind === "run_failed"
            ) {
              const title =
                ev.kind === "approval_needed"
                  ? "duet · Approval Needed"
                  : ev.kind === "run_failed"
                    ? "duet · Thread Failed"
                    : "duet · Thread Complete";
              void notifyLocalEvent(title, ev.text || "Tap to view in duet");
            }
            void duetApi
              .runs(activeHost)
              .then((list) =>
                setRuns(list.filter((r) => !r.archived && r.thread_kind !== "subagent")),
              )
              .catch(() => {});
            void loadRunDetail(ev.run_id);
          }
        }
      },
    });

    return () => unsubscribe();
  }, [activeHost, fetchHostData, loadRunDetail]);

  const onPullRefresh = async () => {
    if (!activeHost) return;
    setRefreshing(true);
    await fetchHostData(activeHost);
    setRefreshing(false);
  };

  const openThread = (run: RunRecord) => {
    void Haptics.selectionAsync();
    setOpenRunId(run.id);
    void loadRunDetail(run.id);
  };

  const handleHostAdded = (newHost: PairedHost) => {
    setHosts((prev) => {
      const filtered = prev.filter((h) => h.id !== newHost.id);
      const next = [newHost, ...filtered];
      void savePairedHosts(next, newHost.id);
      return next;
    });
    setActiveHostId(newHost.id);
    setTab("inbox");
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

  const handleCreateChat = async () => {
    if (!activeHost || !composePrompt.trim() || composeSending) return;
    setComposeSending(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const ws = composeWs || "home";
      const cwd = ws === "home" ? "." : workspaceDirs[ws] || ".";
      const created = await duetApi.createRun(activeHost, {
        workspace: ws,
        prompt: composePrompt.trim(),
        provider: composeProvider || defaultProvider,
        cwd,
        mode: composeMode,
      });
      setDetailsMap((prev) => ({ ...prev, [created.run.id]: created }));
      setRuns((prev) => [created.run, ...prev.filter((r) => r.id !== created.run.id)]);
      setComposePrompt("");
      setComposeOpen(false);
      setOpenRunId(created.run.id);
    } finally {
      setComposeSending(false);
    }
  };

  const allWorkspaces = useMemo(() => {
    const set = new Set<string>(["home", ...workspaces]);
    for (const r of runs) {
      if (r.workspace) set.add(r.workspace);
    }
    return Array.from(set);
  }, [workspaces, runs]);

  const filteredRuns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return runs.filter((r) => {
      if (selectedWsFilter && (r.workspace || "main") !== selectedWsFilter) return false;
      if (!q) return true;
      return (
        (r.title || "").toLowerCase().includes(q) ||
        (r.prompt || "").toLowerCase().includes(q) ||
        (r.workspace || "").toLowerCase().includes(q)
      );
    });
  }, [runs, selectedWsFilter, searchQuery]);

  const attentionRuns = useMemo(
    () =>
      filteredRuns.filter(
        (r) =>
          r.status === "running" ||
          r.status === "waiting_approval" ||
          r.status === "rate_limited" ||
          r.status === "failed",
      ),
    [filteredRuns],
  );

  const activeDetail = openRunId ? detailsMap[openRunId] : null;

  if (booting) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <ActivityIndicator color={COLORS.accent} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <StatusBar style="light" />

      {/* Full-screen Thread View when a thread is open */}
      {activeHost && openRunId ? (
        activeDetail ? (
          <ThreadScreen
            host={activeHost}
            detail={activeDetail}
            providers={providers}
            onBack={() => setOpenRunId(null)}
            onRefresh={() => void loadRunDetail(openRunId)}
          />
        ) : (
          <View style={styles.center}>
            <ActivityIndicator color={COLORS.accent} />
            <Pressable style={styles.loadingBack} onPress={() => setOpenRunId(null)}>
              <Text style={styles.loadingBackTxt}>Back</Text>
            </Pressable>
          </View>
        )
      ) : (
        <View style={styles.shell}>
          {/* Top App Bar with T3 Connect Host Pill */}
          <View style={styles.topBar}>
            <Text style={styles.brand}>duet</Text>
            <Pressable style={styles.hostPill} onPress={() => setTab("connect")}>
              <View
                style={[
                  styles.statusDot,
                  activeHost && connected
                    ? styles.dotOk
                    : activeHost
                      ? styles.dotWarn
                      : styles.dotIdle,
                ]}
              />
              <Text style={styles.hostPillTxt} numberOfLines={1}>
                {activeHost ? activeHost.name : "Pair Desktop"}
              </Text>
            </Pressable>
          </View>

          {/* Tab 1: Inbox / Active */}
          {tab === "inbox" ? (
            <View style={styles.flex}>
              <View style={styles.searchWrap}>
                <TextInput
                  style={styles.searchInput}
                  placeholder={
                    selectedWsFilter ? `Search /${selectedWsFilter}…` : "Search all synced threads…"
                  }
                  placeholderTextColor={COLORS.textDim}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                />
                {selectedWsFilter ? (
                  <Pressable
                    style={styles.clearFilterBtn}
                    onPress={() => setSelectedWsFilter(null)}
                  >
                    <Text style={styles.clearFilterTxt}>/{selectedWsFilter} ×</Text>
                  </Pressable>
                ) : null}
              </View>

              <ScrollView
                style={styles.flex}
                contentContainerStyle={styles.listContent}
                refreshControl={
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={() => void onPullRefresh()}
                    tintColor={COLORS.accent}
                  />
                }
              >
                {!activeHost ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyTitle}>No desktop paired yet</Text>
                    <Text style={styles.emptySub}>
                      Scan the QR code in duet Desktop to sync projects and live-stream threads over
                      Tailscale or Wi-Fi.
                    </Text>
                    <Pressable style={styles.emptyBtn} onPress={() => setTab("connect")}>
                      <Text style={styles.emptyBtnTxt}>Connect Desktop</Text>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    {attentionRuns.length > 0 ? (
                      <View style={styles.group}>
                        <Text style={styles.groupTitle}>
                          NEEDS ATTENTION ({attentionRuns.length})
                        </Text>
                        {attentionRuns.map((r) => (
                          <Pressable
                            key={r.id}
                            style={[styles.runCard, styles.runCardAttn]}
                            onPress={() => openThread(r)}
                          >
                            <View style={styles.runTop}>
                              <View
                                style={[
                                  styles.statusDot,
                                  r.status === "running"
                                    ? styles.dotAccent
                                    : r.status === "failed"
                                      ? styles.dotErr
                                      : styles.dotWarn,
                                ]}
                              />
                              <Text style={styles.runTitle} numberOfLines={1}>
                                {r.title || r.prompt || "Thread"}
                              </Text>
                              <Text style={styles.runAge}>{formatAgo(r.updated_at)}</Text>
                            </View>
                            <Text style={styles.runMeta} numberOfLines={1}>
                              {r.workspace === "home" ? "⌂ Home" : `/${r.workspace || "main"}`} ·{" "}
                              {r.status}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}

                    <View style={styles.group}>
                      <Text style={styles.groupTitle}>RECENT THREADS ({filteredRuns.length})</Text>
                      {filteredRuns.length === 0 ? (
                        <Text style={styles.mutedCenter}>No threads yet. Tap + to start one.</Text>
                      ) : (
                        filteredRuns.map((r) => (
                          <Pressable
                            key={r.id}
                            style={styles.runCard}
                            onPress={() => openThread(r)}
                          >
                            <View style={styles.runTop}>
                              <View
                                style={[
                                  styles.statusDot,
                                  r.status === "running"
                                    ? styles.dotAccent
                                    : r.status === "failed"
                                      ? styles.dotErr
                                      : r.status === "waiting_approval"
                                        ? styles.dotWarn
                                        : styles.dotOk,
                                ]}
                              />
                              <Text style={styles.runTitle} numberOfLines={1}>
                                {r.title || r.prompt || "Thread"}
                              </Text>
                              <Text style={styles.runAge}>{formatAgo(r.updated_at)}</Text>
                            </View>
                            <Text style={styles.runMeta} numberOfLines={1}>
                              {r.workspace === "home" ? "⌂ Home" : `/${r.workspace || "main"}`}
                              {r.settled_at ? " · settled" : ""}
                            </Text>
                          </Pressable>
                        ))
                      )}
                    </View>
                  </>
                )}
              </ScrollView>
            </View>
          ) : null}

          {/* Tab 2: Synced Projects */}
          {tab === "projects" ? (
            <ScrollView
              style={styles.flex}
              contentContainerStyle={styles.listContent}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => void onPullRefresh()}
                  tintColor={COLORS.accent}
                />
              }
            >
              <Text style={styles.groupTitle}>SYNCED PROJECTS ({allWorkspaces.length})</Text>
              {allWorkspaces.map((ws) => {
                const count = runs.filter((r) => (r.workspace || "main") === ws).length;
                const dir = workspaceDirs[ws];
                return (
                  <Pressable
                    key={ws}
                    style={styles.projCard}
                    onPress={() => {
                      setSelectedWsFilter(ws);
                      setTab("inbox");
                    }}
                  >
                    <View style={styles.projCopy}>
                      <Text style={styles.projName}>{ws === "home" ? "⌂ Home" : `/${ws}`}</Text>
                      {dir ? (
                        <Text style={styles.projPath} numberOfLines={1}>
                          {dir}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={styles.projCount}>{count}</Text>
                    <Pressable
                      style={styles.projNewBtn}
                      onPress={() => {
                        setComposeWs(ws);
                        setComposeOpen(true);
                      }}
                    >
                      <Text style={styles.projNewTxt}>+ Chat</Text>
                    </Pressable>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {/* Tab 3: Diff & Git/jj Review */}
          {tab === "diff" && activeHost ? (
            <DiffScreen
              host={activeHost}
              workspaces={allWorkspaces}
              workspaceDirs={workspaceDirs}
              initialWorkspace={selectedWsFilter || undefined}
            />
          ) : null}

          {/* Tab 4: Live Desktop Terminal */}
          {tab === "terminal" && activeHost ? (
            <TerminalScreen
              host={activeHost}
              workspaces={allWorkspaces}
              workspaceDirs={workspaceDirs}
            />
          ) : null}

          {/* Tab 5: Connect & Devices */}
          {tab === "connect" ? (
            <ConnectScreen
              hosts={hosts}
              activeHostId={activeHost?.id ?? null}
              connected={connected}
              onSelectHost={(h) => {
                setActiveHostId(h.id);
                void savePairedHosts(hosts, h.id);
                setTab("inbox");
              }}
              onHostAdded={handleHostAdded}
              onRemoveHost={handleRemoveHost}
              onHostUrlUpdated={(id, url) => {
                setHosts((prev) => {
                  const next = prev.map((h) => (h.id === id ? { ...h, activeUrl: url } : h));
                  void savePairedHosts(next, activeHostId);
                  return next;
                });
              }}
            />
          ) : null}

          {/* Floating Compose Button */}
          {activeHost && (tab === "inbox" || tab === "projects") ? (
            <Pressable
              style={styles.fab}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setComposeWs(selectedWsFilter || "home");
                setComposeOpen(true);
              }}
            >
              <Text style={styles.fabTxt}>+</Text>
            </Pressable>
          ) : null}

          {/* Bottom Tab Bar */}
          <View style={styles.tabBar}>
            {(
              [
                { id: "inbox", label: "Inbox" },
                { id: "projects", label: "Projects" },
                { id: "diff", label: "Diff" },
                { id: "terminal", label: "Shell" },
                { id: "connect", label: "Connect" },
              ] as const
            ).map((t) => (
              <Pressable
                key={t.id}
                style={[styles.tabBtn, tab === t.id && styles.tabBtnActive]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setTab(t.id);
                }}
              >
                <Text style={[styles.tabTxt, tab === t.id && styles.tabTxtActive]}>{t.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {/* New Chat Modal Sheet */}
      <Modal
        visible={composeOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setComposeOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>New Thread</Text>
              <Pressable onPress={() => setComposeOpen(false)}>
                <Text style={styles.sheetCancel}>Cancel</Text>
              </Pressable>
            </View>

            <Text style={styles.sheetLabel}>Project</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {allWorkspaces.map((ws) => (
                <Pressable
                  key={ws}
                  style={[styles.chip, composeWs === ws && styles.chipActive]}
                  onPress={() => setComposeWs(ws)}
                >
                  <Text style={[styles.chipTxt, composeWs === ws && styles.chipTxtActive]}>
                    {ws === "home" ? "⌂ Home" : `/${ws}`}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            <Text style={styles.sheetLabel}>Agent</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {providers
                .filter((p) => p.available)
                .map((p) => {
                  const active = (composeProvider || defaultProvider) === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setComposeProvider(p.id)}
                    >
                      <Text style={[styles.chipTxt, active && styles.chipTxtActive]}>
                        {p.label}
                      </Text>
                    </Pressable>
                  );
                })}
            </ScrollView>

            <Text style={styles.sheetLabel}>Mode</Text>
            <View style={{ flexDirection: "row", gap: 7 }}>
              {(
                [
                  { id: "default", label: "Default" },
                  { id: "plan", label: "Plan + Approve" },
                  { id: "auto", label: "Auto" },
                ] as const
              ).map((m) => (
                <Pressable
                  key={m.id}
                  style={[styles.chip, composeMode === m.id && styles.chipActive]}
                  onPress={() => setComposeMode(m.id)}
                >
                  <Text style={[styles.chipTxt, composeMode === m.id && styles.chipTxtActive]}>
                    {m.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <TextInput
              style={styles.sheetInput}
              placeholder="Ask anything — runs live on your desktop…"
              placeholderTextColor={COLORS.textDim}
              multiline
              autoFocus
              value={composePrompt}
              onChangeText={setComposePrompt}
            />

            <Pressable
              style={[
                styles.sheetSendBtn,
                (!composePrompt.trim() || composeSending) && styles.disabledBtn,
              ]}
              disabled={!composePrompt.trim() || composeSending}
              onPress={() => void handleCreateChat()}
            >
              {composeSending ? (
                <ActivityIndicator color="#07101f" />
              ) : (
                <Text style={styles.sheetSendTxt}>Start Thread</Text>
              )}
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <DuetMobileInner />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  flex: { flex: 1 },
  shell: { flex: 1, backgroundColor: COLORS.bg },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14 },
  loadingBack: { paddingHorizontal: 14, paddingVertical: 8 },
  loadingBackTxt: { color: COLORS.accent, fontSize: 15, fontWeight: "600" },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
  },
  brand: { color: COLORS.text, fontSize: 19, fontWeight: "800", letterSpacing: -0.4 },
  hostPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgElevated,
    maxWidth: 200,
  },
  hostPillTxt: { color: COLORS.textSoft, fontSize: 12.5, fontWeight: "600" },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  dotOk: { backgroundColor: COLORS.ok },
  dotAccent: { backgroundColor: COLORS.accent },
  dotWarn: { backgroundColor: COLORS.warn },
  dotErr: { backgroundColor: COLORS.err },
  dotIdle: { backgroundColor: COLORS.textDim },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 6,
  },
  searchInput: {
    flex: 1,
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    color: COLORS.text,
    fontSize: 14,
  },
  clearFilterBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: COLORS.accentBg,
    borderWidth: 1,
    borderColor: COLORS.accentBorder,
  },
  clearFilterTxt: { color: COLORS.accent, fontSize: 12, fontWeight: "700" },
  listContent: { padding: 14, gap: 14, paddingBottom: 92 },
  group: { gap: 8 },
  groupTitle: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
    marginBottom: 2,
  },
  runCard: {
    padding: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    gap: 4,
  },
  runCardAttn: {
    borderColor: COLORS.accentBorder,
    backgroundColor: "rgba(110, 168, 254, 0.06)",
  },
  runTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  runTitle: { color: COLORS.text, fontSize: 15, fontWeight: "600", flex: 1 },
  runAge: { color: COLORS.textDim, fontSize: 12, fontFamily: "monospace" },
  runMeta: { color: COLORS.textMuted, fontSize: 12, fontFamily: "monospace", paddingLeft: 16 },
  projCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
  },
  projCopy: { flex: 1, minWidth: 0, gap: 2 },
  projName: { color: COLORS.text, fontSize: 15.5, fontWeight: "700" },
  projPath: { color: COLORS.textMuted, fontSize: 11.5, fontFamily: "monospace" },
  projCount: {
    color: COLORS.textMuted,
    fontFamily: "monospace",
    fontSize: 12.5,
    paddingHorizontal: 6,
  },
  projNewBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: COLORS.accentBg,
    borderWidth: 1,
    borderColor: COLORS.accentBorder,
  },
  projNewTxt: { color: COLORS.accent, fontSize: 12.5, fontWeight: "700" },
  emptyCard: {
    padding: 22,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    alignItems: "center",
    gap: 10,
    marginTop: 24,
  },
  emptyTitle: { color: COLORS.text, fontSize: 17, fontWeight: "700" },
  emptySub: { color: COLORS.textMuted, fontSize: 13.5, textAlign: "center", lineHeight: 19 },
  emptyBtn: {
    marginTop: 6,
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: COLORS.accent,
  },
  emptyBtnTxt: { color: "#07101f", fontSize: 14, fontWeight: "700" },
  mutedCenter: { color: COLORS.textMuted, textAlign: "center", paddingVertical: 26, fontSize: 13.5 },
  fab: {
    position: "absolute",
    right: 18,
    bottom: 72,
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: COLORS.accent,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 6,
  },
  fabTxt: { color: "#07101f", fontSize: 28, fontWeight: "700", marginTop: -2 },
  tabBar: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  tabBtnActive: {
    backgroundColor: COLORS.accentBg,
    borderWidth: 1,
    borderColor: COLORS.accentBorder,
  },
  tabTxt: { color: COLORS.textMuted, fontSize: 13.5, fontWeight: "600" },
  tabTxtActive: { color: COLORS.accent, fontWeight: "700" },
  modalOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.65)",
  },
  sheet: {
    backgroundColor: COLORS.bgCard,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: 18,
    paddingBottom: Platform.OS === "ios" ? 32 : 20,
    gap: 10,
  },
  sheetHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sheetTitle: { color: COLORS.text, fontSize: 17, fontWeight: "700" },
  sheetCancel: { color: COLORS.textMuted, fontSize: 14, fontWeight: "600" },
  sheetLabel: { color: COLORS.textMuted, fontSize: 11.5, fontWeight: "700" },
  chipRow: { gap: 7, paddingVertical: 2 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgInput,
  },
  chipActive: { borderColor: COLORS.accentBorder, backgroundColor: COLORS.accentBg },
  chipTxt: { color: COLORS.textSoft, fontSize: 12.5, fontWeight: "600" },
  chipTxtActive: { color: COLORS.accent },
  sheetInput: {
    minHeight: 96,
    maxHeight: 160,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgInput,
    color: COLORS.text,
    fontSize: 15,
    textAlignVertical: "top",
  },
  sheetSendBtn: {
    height: 46,
    borderRadius: 11,
    backgroundColor: COLORS.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetSendTxt: { color: "#07101f", fontSize: 15, fontWeight: "700" },
  disabledBtn: { opacity: 0.45 },
});
