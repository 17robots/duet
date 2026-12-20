import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { duetApi } from "./api";
import { MONO_FONT, useTheme } from "./theme";
import type {
  AboutInfoResponse,
  DiagnosticsResourcesResponse,
  PairedHost,
  StorageMaintenanceResponse,
} from "./types";

function fmtBytes(b: number): string {
  if (!b || b <= 0) return "0 B";
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${Math.round(b)} B`;
}

export function DiagnosticsPanel({ host }: { host: PairedHost }) {
  const { theme } = useTheme();
  const [res, setRes] = useState<DiagnosticsResourcesResponse | null>(null);
  const [storage, setStorage] = useState<StorageMaintenanceResponse | null>(null);
  const [about, setAbout] = useState<AboutInfoResponse | null>(null);
  const [procFilter, setProcFilter] = useState("");
  const [killSignal, setKillSignal] = useState<"SIGINT" | "SIGTERM" | "SIGKILL">("SIGTERM");
  const [loading, setLoading] = useState(true);
  const [busyMsg, setBusyMsg] = useState("");
  const [err, setErr] = useState("");
  const [confirmKillPid, setConfirmKillPid] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const reqSeqRef = useRef(0);
  const killReloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (killReloadTimerRef.current) {
        clearTimeout(killReloadTimerRef.current);
        killReloadTimerRef.current = null;
      }
    };
  }, []);

  const load = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setErr("");
    try {
      const [r, s, ab] = await Promise.all([
        duetApi.diagnosticsResources(host),
        duetApi.maintenanceStorage(host).catch(() => null),
        duetApi.aboutGet(host).catch(() => null),
      ]);
      if (!mountedRef.current || reqSeqRef.current !== seq) return;
      setRes(r);
      if (s) setStorage(s);
      if (ab) setAbout(ab);
    } catch (e) {
      if (!mountedRef.current || reqSeqRef.current !== seq) return;
      setErr(e instanceof Error ? e.message : "Diagnostics unavailable");
    } finally {
      if (mountedRef.current && reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [host]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleKill = async (pid: number) => {
    if (confirmKillPid !== pid) {
      setConfirmKillPid(pid);
      void Haptics.selectionAsync();
      return;
    }
    setConfirmKillPid(null);
    setBusyMsg(`Stopping PID ${pid}…`);
    try {
      await duetApi.diagnosticsKill(host, pid, killSignal);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setBusyMsg(`Sent ${killSignal} to PID ${pid}`);
      if (killReloadTimerRef.current) clearTimeout(killReloadTimerRef.current);
      killReloadTimerRef.current = setTimeout(() => {
        killReloadTimerRef.current = null;
        if (mountedRef.current) void load();
      }, 600);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Kill failed");
      setBusyMsg("");
    }
  };

  const handleVacuum = async () => {
    setBusyMsg("Vacuuming SQLite DB…");
    setErr("");
    try {
      await duetApi.maintenanceVacuum(host);
      if (!mountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setBusyMsg("Database vacuum complete.");
      void load();
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Vacuum failed");
        setBusyMsg("");
      }
    }
  };

  const executeCleanup = async (target: "worktrees" | "logs" | "browser" | "all") => {
    setBusyMsg(`Cleaning ${target}…`);
    setErr("");
    try {
      const out = await duetApi.maintenanceCleanup(host, target, 7);
      if (!mountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setBusyMsg(`Freed ${fmtBytes(out.freed_bytes || 0)} (${(out.removed ?? []).length} items).`);
      void load();
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Cleanup failed");
        setBusyMsg("");
      }
    }
  };

  const handleCleanup = (target: "worktrees" | "logs" | "browser" | "all") => {
    const label =
      target === "worktrees"
        ? "stale worktrees"
        : target === "logs"
          ? "old logs"
          : target === "browser"
            ? "browser cache"
            : "all stale data";
    Alert.alert(
      `Clean ${label}?`,
      `This will permanently delete ${label} older than 7 days on ${host.name}.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clean Now",
          style: "destructive",
          onPress: () => void executeCleanup(target),
        },
      ],
    );
  };

  const hostInfo = res?.host;
  const memUsedMb =
    hostInfo?.mem_total_mb && hostInfo?.mem_avail_mb !== undefined
      ? Math.max(0, hostInfo.mem_total_mb - hostInfo.mem_avail_mb)
      : 0;

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <View style={styles.topBar}>
        <Text style={[styles.secLabel, { color: theme.textMuted, marginTop: 0 }]}>
          HOST RESOURCES &amp; MONITOR
        </Text>
        <Pressable
          style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onPress={() => void load()}
        >
          <Text style={[styles.smallTxt, { color: theme.textSoft }]}>↻ Refresh</Text>
        </Pressable>
      </View>

      {busyMsg ? <Text style={[styles.okTxt, { color: theme.ok }]}>{busyMsg}</Text> : null}
      {err ? <Text style={[styles.errTxt, { color: theme.err }]}>{err}</Text> : null}

      {loading && !res ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : (
        <>
          {hostInfo && (
            <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: hostInfo.low_disk ? theme.err : theme.border }]}>
              <View style={styles.hostGrid}>
                <View style={styles.hostStat}>
                  <Text style={[styles.statLbl, { color: theme.textMuted }]}>Load Avg</Text>
                  <Text style={[styles.statVal, { color: theme.text }]}>
                    {(hostInfo.load_1m ?? 0).toFixed(2)} · {(hostInfo.load_5m ?? 0).toFixed(2)}
                  </Text>
                </View>
                <View style={styles.hostStat}>
                  <Text style={[styles.statLbl, { color: theme.textMuted }]}>Memory</Text>
                  <Text style={[styles.statVal, { color: theme.text }]}>
                    {(memUsedMb / 1024).toFixed(1)} / {((hostInfo.mem_total_mb ?? 0) / 1024).toFixed(1)} GB
                  </Text>
                </View>
                <View style={styles.hostStat}>
                  <Text style={[styles.statLbl, { color: theme.textMuted }]}>Disk Free</Text>
                  <Text style={[styles.statVal, { color: hostInfo.low_disk ? theme.err : theme.text }]}>
                    {(hostInfo.disk_free_gb ?? 0).toFixed(1)} GB ({Math.round(hostInfo.disk_used_pct ?? 0)}% used)
                  </Text>
                </View>
                <View style={styles.hostStat}>
                  <Text style={[styles.statLbl, { color: theme.textMuted }]}>Duet Footprint</Text>
                  <Text style={[styles.statVal, { color: theme.accent }]}>
                    {Math.round(res?.total_rss_mb ?? 0)} MB · {(res?.total_cpu_pct ?? 0).toFixed(1)}% CPU
                  </Text>
                </View>
              </View>
            </View>
          )}

          {/* Processes */}
          <View style={styles.topBar}>
            <Text style={[styles.secLabel, { color: theme.textMuted }]}>
              MANAGED PROCESSES ({res?.process_count ?? 0})
            </Text>
            <View style={{ flexDirection: "row", gap: 4 }}>
              {(["SIGINT", "SIGTERM", "SIGKILL"] as const).map((sig) => (
                <Pressable
                  key={sig}
                  onPress={() => setKillSignal(sig)}
                  style={[
                    styles.smallBtn,
                    {
                      paddingHorizontal: 7,
                      paddingVertical: 3,
                      borderColor: killSignal === sig ? theme.accent : theme.border,
                      backgroundColor: killSignal === sig ? theme.accentBg : theme.bgCard,
                    },
                  ]}
                >
                  <Text style={{ fontSize: 10, fontWeight: "700", color: killSignal === sig ? theme.accent : theme.textMuted }}>
                    {sig.replace("SIG", "")}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
          <TextInput
            style={{
              backgroundColor: theme.bgInput,
              borderWidth: 1,
              borderColor: theme.border,
              borderRadius: 9,
              paddingHorizontal: 10,
              paddingVertical: 7,
              color: theme.text,
              fontSize: 12.5,
            }}
            placeholder="Filter processes by name or command…"
            placeholderTextColor={theme.textDim}
            value={procFilter}
            onChangeText={setProcFilter}
            autoCapitalize="none"
          />
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
            {(res?.processes ?? []).filter((p) => {
              const q = procFilter.trim().toLowerCase();
              return !q || p.name.toLowerCase().includes(q) || (p.command || "").toLowerCase().includes(q);
            }).length === 0 ? (
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>No matching child processes.</Text>
            ) : (
              (res?.processes ?? [])
                .filter((p) => {
                  const q = procFilter.trim().toLowerCase();
                  return !q || p.name.toLowerCase().includes(q) || (p.command || "").toLowerCase().includes(q);
                })
                .slice(0, 20)
                .map((p, idx) => (
                <View
                  key={p.pid}
                  style={[
                    styles.procRow,
                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={[styles.procTitle, { color: theme.text }]} numberOfLines={1}>
                      {p.name}{" "}
                      <Text style={{ color: theme.textDim, fontFamily: MONO_FONT, fontSize: 11 }}>
                        #{p.pid}
                      </Text>
                    </Text>
                    <Text style={[styles.subTxt, { color: theme.textMuted }]} numberOfLines={1}>
                      {p.category} · {Math.round(p.rss_mb ?? 0)} MB · {(p.cpu_pct ?? 0).toFixed(1)}% CPU
                    </Text>
                  </View>
                  {p.killable && (
                    <Pressable
                      style={[
                        styles.killBtn,
                        {
                          borderColor: theme.border,
                          backgroundColor: theme.bgElevated,
                          opacity: 0.72,
                        },
                      ]}
                      onPress={() =>
                        Alert.alert(
                          "Local Host Only",
                          "Stopping host processes is restricted to localhost for security. Stop this process from the desktop app.",
                        )
                      }
                    >
                      <Text style={[styles.smallTxt, { color: theme.textMuted }]}>Host only</Text>
                    </Pressable>
                  )}
                </View>
              ))
            )}
          </View>

          {/* Storage Maintenance */}
          {storage && (
            <>
              <Text style={[styles.secLabel, { color: theme.textMuted }]}>STORAGE &amp; MAINTENANCE</Text>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.storageGrid}>
                  <Text style={[styles.subTxt, { color: theme.textSoft }]}>
                    SQLite DB: {fmtBytes(storage.db_bytes)} (WAL {fmtBytes(storage.wal_bytes)})
                  </Text>
                  <Text style={[styles.subTxt, { color: theme.textSoft }]}>
                    Worktrees ({storage.worktrees_count}): {fmtBytes(storage.worktrees_bytes)}
                  </Text>
                  <Text style={[styles.subTxt, { color: theme.textSoft }]}>
                    Uploads ({storage.uploads_count}): {fmtBytes(storage.uploads_bytes)}
                  </Text>
                  <Text style={[styles.subTxt, { color: theme.textSoft }]}>
                    Browser / Logs: {fmtBytes(storage.browser_bytes)} / {fmtBytes(storage.logs_bytes)}
                  </Text>
                </View>
                <View style={[styles.maintBtns, { borderTopColor: theme.border }]}>
                  <Pressable
                    style={[styles.smallBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
                    onPress={() => void handleVacuum()}
                  >
                    <Text style={[styles.smallTxt, { color: theme.accent }]}>Vacuum DB</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                    onPress={() => handleCleanup("worktrees")}
                  >
                    <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Clean Worktrees</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                    onPress={() => handleCleanup("logs")}
                  >
                    <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Clean Logs</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                    onPress={() => handleCleanup("browser")}
                  >
                    <Text style={[styles.smallTxt, { color: theme.textSoft }]}>Clean Browser</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, { borderColor: theme.err, backgroundColor: theme.errBg }]}
                    onPress={() => handleCleanup("all")}
                  >
                    <Text style={[styles.smallTxt, { color: theme.err }]}>Clean All</Text>
                  </Pressable>
                </View>
              </View>
            </>
          )}

          {about && (
            <>
              <Text style={[styles.secLabel, { color: theme.textMuted }]}>ABOUT HOST</Text>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12, gap: 4 }]}>
                <Text style={[styles.procTitle, { color: theme.text }]}>
                  Duet v{about.version} ({about.channel || "local"}) · {about.os}
                </Text>
                <Text style={[styles.subTxt, { color: theme.textMuted, fontFamily: MONO_FONT }]}>
                  Port {about.port} · DB: {about.db_path}
                </Text>
              </View>
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 14, paddingBottom: 32, gap: 10 },
  center: { paddingVertical: 40, alignItems: "center" },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  secLabel: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.7, marginTop: 4 },
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  hostGrid: { flexDirection: "row", flexWrap: "wrap", padding: 12, gap: 10 },
  hostStat: { width: "47%", gap: 2 },
  statLbl: { fontSize: 11 },
  statVal: { fontSize: 13.5, fontWeight: "700", fontFamily: MONO_FONT },
  procRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  procTitle: { fontSize: 13, fontWeight: "600" },
  subTxt: { fontSize: 11.5 },
  emptyTxt: { padding: 14, fontSize: 12.5 },
  smallBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  smallTxt: { fontSize: 11.5, fontWeight: "600" },
  killBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7, borderWidth: 1 },
  storageGrid: { padding: 12, gap: 5 },
  maintBtns: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    padding: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  okTxt: { fontSize: 12, fontWeight: "600" },
  errTxt: { fontSize: 12 },
});
