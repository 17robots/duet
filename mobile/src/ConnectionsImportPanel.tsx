import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { duetApi } from "./api";
import { MONO_FONT, type ThemePalette, useTheme } from "./theme";
import type {
  ConnectionRecord,
  DiscoveredMcpServer,
  DiscoveryResponse,
  ImportScanResponse,
  PairedHost,
  ProviderInstanceRecord,
  VcsToolsStatus,
} from "./types";

export function ConnectionsImportPanel({
  host,
  onImported,
}: {
  host: PairedHost;
  onImported?: () => void;
}) {
  const { theme } = useTheme();
  const s = useMemo(() => makeStyles(theme), [theme]);
  const [sub, setSub] = useState<"import" | "agents" | "connections" | "instances">("import");
  const [scan, setScan] = useState<ImportScanResponse | null>(null);
  const [selectedThreadIds, setSelectedThreadIds] = useState<Record<string, boolean>>({});
  const [discovery, setDiscovery] = useState<DiscoveryResponse | null>(null);
  const [connections, setConnections] = useState<ConnectionRecord[]>([]);
  const [tools, setTools] = useState<VcsToolsStatus | null>(null);
  const [mcps, setMcps] = useState<DiscoveredMcpServer[]>([]);
  const [instances, setInstances] = useState<ProviderInstanceRecord[]>([]);
  const [newInstDriver, setNewInstDriver] = useState("claude");
  const [newInstName, setNewInstName] = useState("");
  const [newInstModel, setNewInstModel] = useState("");
  const [newInstArgs, setNewInstArgs] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyMsg, setBusyMsg] = useState("");
  const [err, setErr] = useState("");
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSection = useCallback(
    async (target: typeof sub) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setErr("");
      try {
        if (target === "import") {
          const res = await duetApi.importScan(host);
          if (mountedRef.current && loadSeqRef.current === seq) setScan(res);
        } else if (target === "agents") {
          const res = await duetApi.discovery(host, false);
          if (mountedRef.current && loadSeqRef.current === seq) setDiscovery(res);
        } else if (target === "connections") {
          const [cRes, mRes] = await Promise.all([
            duetApi.connectionsList(host).catch(() => ({ connections: [], tools: null })),
            duetApi.mcpDiscovered(host).catch(() => ({ servers: [] })),
          ]);
          if (mountedRef.current && loadSeqRef.current === seq) {
            setConnections(cRes.connections || []);
            setTools(cRes.tools || null);
            setMcps(mRes.servers || []);
          }
        } else if (target === "instances") {
          const res = await duetApi.providerInstancesList(host);
          if (mountedRef.current && loadSeqRef.current === seq) setInstances(res.instances || []);
        }
      } catch (e) {
        if (mountedRef.current && loadSeqRef.current === seq) {
          setErr(e instanceof Error ? e.message : "Could not load section");
        }
      } finally {
        if (mountedRef.current && loadSeqRef.current === seq) setLoading(false);
      }
    },
    [host],
  );

  useEffect(() => {
    setBusyMsg("");
    setErr("");
    void loadSection(sub);
  }, [sub, loadSection]);

  const applySelectedImports = async () => {
    if (!scan || busy) return;
    const pickedThreads = (scan.threads || [])
      .filter((t) => selectedThreadIds[`${t.source}:${t.external_id}`] && !t.already_imported)
      .map((t) => ({
        source: t.source,
        external_id: t.external_id,
        workspace: t.project_name || "home",
        source_path: t.source_path,
      }));
    if (pickedThreads.length === 0) return;
    setBusy(true);
    setErr("");
    setBusyMsg(`Importing ${pickedThreads.length} thread(s)…`);
    try {
      const res = await duetApi.importApply(host, { threads: pickedThreads, mcps: [] });
      if (!mountedRef.current) return;
      const importedCount = Array.isArray(res.imported_runs) ? res.imported_runs.length : 0;
      const errs = Array.isArray(res.errors) ? res.errors.filter(Boolean) : [];
      if (!res.ok && errs.length > 0) {
        setErr(errs.join("; "));
        setBusyMsg("");
      } else {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setBusyMsg(`Imported ${importedCount} thread(s).`);
        if (errs.length > 0) setErr(errs.join("; "));
        setSelectedThreadIds({});
        onImported?.();
        void loadSection("import");
      }
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Import failed");
        setBusyMsg("");
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const syncAllImported = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    setBusyMsg("Syncing imported threads…");
    try {
      const res = await duetApi.syncAllImported(host);
      if (!mountedRef.current) return;
      setBusyMsg(`Synced ${res.synced_count ?? 0} / ${res.checked_count ?? 0} imported threads.`);
      onImported?.();
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Sync failed");
        setBusyMsg("");
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const checkAgentUpdates = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    setBusyMsg("Checking CLI updates…");
    try {
      const res = await duetApi.discoveryCheckUpdates(host);
      if (!mountedRef.current) return;
      setDiscovery(res);
      setBusyMsg("Update check complete.");
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Update check failed");
        setBusyMsg("");
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const runAgentUpdate = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setErr("");
    setBusyMsg(`Updating ${id}…`);
    try {
      const res = await duetApi.discoveryUpdate(host, id);
      if (!mountedRef.current) return;
      if (!res.ok) throw new Error(res.error || "Update failed");
      setBusyMsg(`Updated ${id}.`);
      void loadSection("agents");
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Update failed");
        setBusyMsg("");
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const testBridge = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    setBusyMsg("Testing notification bridge…");
    try {
      const res = await duetApi.bridgeTest(host, "Test ping from Duet Mobile");
      if (!mountedRef.current) return;
      if (!res.ok) throw new Error(res.error || "Bridge test failed");
      setBusyMsg(res.detail || "Bridge test succeeded.");
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Bridge test failed");
        setBusyMsg("");
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const addInstance = async () => {
    if (!newInstName.trim() || busy) return;
    setBusy(true);
    setErr("");
    setBusyMsg("Saving provider profile…");
    try {
      await duetApi.providerInstancesUpsert(host, {
        driver: newInstDriver,
        display_name: newInstName.trim(),
        model: newInstModel.trim(),
        cli_args: newInstArgs.trim(),
      });
      if (!mountedRef.current) return;
      setNewInstName("");
      setNewInstModel("");
      setNewInstArgs("");
      setBusyMsg("Saved provider account.");
      void loadSection("instances");
    } catch (e) {
      if (mountedRef.current) {
        setErr(e instanceof Error ? e.message : "Save failed");
        setBusyMsg("");
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const selectedCount = Object.values(selectedThreadIds).filter(Boolean).length;

  return (
    <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
      <View style={s.tabRow}>
        {(
          [
            { id: "import", label: "Import" },
            { id: "agents", label: "CLIs" },
            { id: "connections", label: "MCP & Net" },
            { id: "instances", label: "Profiles" },
          ] as const
        ).map((t) => (
          <Pressable
            key={t.id}
            onPress={() => setSub(t.id)}
            style={[s.tabBtn, sub === t.id && s.tabBtnOn]}
          >
            <Text style={[s.tabTxt, sub === t.id && s.tabTxtOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      {busyMsg ? <Text style={[s.msgTxt, { color: theme.ok }]}>{busyMsg}</Text> : null}
      {err ? <Text style={[s.msgTxt, { color: theme.err }]}>{err}</Text> : null}

      {loading ? (
        <ActivityIndicator color={theme.accent} style={{ marginVertical: 24 }} />
      ) : sub === "import" ? (
        <>
          <View style={s.rowBetween}>
            <Text style={s.secLabel}>EXTERNAL TOOLS &amp; THREADS</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable onPress={() => void syncAllImported()} style={s.smallBtn}>
                <Text style={s.smallTxt}>↻ Sync All</Text>
              </Pressable>
              <Pressable onPress={() => void loadSection("import")} style={s.smallBtn}>
                <Text style={s.smallTxt}>Rescan</Text>
              </Pressable>
            </View>
          </View>

          {(scan?.sources ?? []).map((src) => (
            <View key={src.id} style={s.card}>
              <View style={s.rowBetween}>
                <Text style={s.cardTitle}>{src.label}</Text>
                <Text style={[s.subTxt, { color: src.detected ? theme.ok : theme.textMuted }]}>
                  {src.detected ? `${src.thread_count} threads · ${src.mcp_count} MCPs` : "Not found"}
                </Text>
              </View>
              {src.detail ? <Text style={s.subTxt}>{src.detail}</Text> : null}
            </View>
          ))}

          {selectedCount > 0 && (
            <Pressable onPress={() => void applySelectedImports()} style={s.primaryBtn}>
              <Text style={s.primaryBtnTxt}>Import {selectedCount} Selected Thread(s)</Text>
            </Pressable>
          )}

          {(scan?.threads ?? []).filter((t) => !t.already_imported).length > 0 && (
            <>
              <Text style={s.secLabel}>UNIMPORTED THREADS</Text>
              {(scan?.threads ?? [])
                .filter((t) => !t.already_imported)
                .slice(0, 30)
                .map((t) => {
                  const key = `${t.source}:${t.external_id}`;
                  const checked = Boolean(selectedThreadIds[key]);
                  return (
                    <Pressable
                      key={key}
                      onPress={() =>
                        setSelectedThreadIds((prev) => ({ ...prev, [key]: !prev[key] }))
                      }
                      style={[s.card, checked && { borderColor: theme.accent, backgroundColor: theme.accentBg }]}
                    >
                      <Text style={s.cardTitle} numberOfLines={1}>
                        {checked ? "☑ " : "☐ "}
                        {t.title || t.external_id}
                      </Text>
                      <Text style={s.subTxt}>
                        {t.source} · /{t.project_name || "home"} · {t.message_count} msgs
                        {t.resumable ? " · resumable" : ""}
                      </Text>
                    </Pressable>
                  );
                })}
            </>
          )}
        </>
      ) : sub === "agents" ? (
        <>
          <View style={s.rowBetween}>
            <Text style={s.secLabel}>DISCOVERED CLIs &amp; TOOLS</Text>
            <Pressable onPress={() => void checkAgentUpdates()} style={s.smallBtn}>
              <Text style={[s.smallTxt, { color: theme.accent }]}>Check Updates</Text>
            </Pressable>
          </View>
          {(discovery?.tools ?? []).map((t) => (
            <View key={t.id} style={s.card}>
              <View style={s.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={s.cardTitle}>
                    {t.name} {t.version ? `(${t.version})` : ""}
                  </Text>
                  <Text style={s.subTxt}>
                    {t.found ? `${t.auth_status} · ${t.auth_detail || t.binary}` : "Not installed"}
                  </Text>
                </View>
                {t.update_available ? (
                  <Pressable onPress={() => void runAgentUpdate(t.id)} style={s.smallBtn}>
                    <Text style={[s.smallTxt, { color: theme.accent }]}>Update → {t.latest_version}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ))}
        </>
      ) : sub === "connections" ? (
        <>
          {tools && (
            <View style={s.card}>
              <Text style={s.cardTitle}>Host Toolchain</Text>
              <Text style={s.monoSmall}>
                git: {tools.git_available ? tools.git_version || "ok" : "missing"} · jj:{" "}
                {tools.jj_available ? tools.jj_version || "ok" : "missing"} · gh:{" "}
                {tools.gh_available ? tools.gh_version || "ok" : "missing"} · tailscale:{" "}
                {tools.tailscale_available ? "ok" : "off"}
              </Text>
            </View>
          )}
          <View style={s.rowBetween}>
            <Text style={s.secLabel}>CONFIGURED CONNECTIONS ({connections.length})</Text>
            <Pressable onPress={() => void testBridge()} style={s.smallBtn}>
              <Text style={[s.smallTxt, { color: theme.accent }]}>Test Bridge</Text>
            </Pressable>
          </View>
          {connections.length === 0 ? (
            <Text style={s.emptyTxt}>No connections configured yet.</Text>
          ) : (
            connections.map((c) => (
              <View key={c.id} style={s.card}>
                <View style={s.rowBetween}>
                  <Text style={s.cardTitle}>{c.name}</Text>
                  <Text style={[s.subTxt, { color: c.enabled ? theme.ok : theme.textMuted }]}>
                    {c.kind} · {c.enabled ? "enabled" : "off"}
                  </Text>
                </View>
                <Text style={s.monoSmall} numberOfLines={1}>
                  {c.endpoint || c.command || c.target}
                </Text>
              </View>
            ))
          )}

          <Text style={s.secLabel}>FOUND IN YOUR AGENTS · MCPs ({mcps.length})</Text>
          {mcps.length === 0 ? (
            <Text style={s.emptyTxt}>No external MCP servers detected.</Text>
          ) : (
            mcps.map((m, idx) => (
              <View key={`${m.source}:${m.name}:${idx}`} style={s.card}>
                <Text style={s.cardTitle}>{m.name}</Text>
                <Text style={s.subTxt}>{m.source} · {m.transport}</Text>
                <Text style={s.monoSmall} numberOfLines={1}>
                  {m.endpoint || `${m.command} ${m.args}`.trim()}
                </Text>
              </View>
            ))
          )}
        </>
      ) : (
        <>
          <Text style={s.secLabel}>MULTI-INSTANCE PROVIDER PROFILES</Text>
          <View style={s.card}>
            <View style={s.chipWrap}>
              {["claude", "codex", "gemini", "antigravity", "opencode"].map((drv) => (
                <Pressable
                  key={drv}
                  onPress={() => setNewInstDriver(drv)}
                  style={[s.smallBtn, newInstDriver === drv && { borderColor: theme.accent, backgroundColor: theme.accentBg }]}
                >
                  <Text style={[s.smallTxt, newInstDriver === drv && { color: theme.accent }]}>{drv}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              style={s.input}
              placeholder="Display name (e.g. Claude Work Account)"
              placeholderTextColor={theme.textDim}
              value={newInstName}
              onChangeText={setNewInstName}
            />
            <TextInput
              style={s.input}
              placeholder="Default model (optional)"
              placeholderTextColor={theme.textDim}
              value={newInstModel}
              onChangeText={setNewInstModel}
              autoCapitalize="none"
            />
            <TextInput
              style={s.input}
              placeholder="Extra CLI args (optional)"
              placeholderTextColor={theme.textDim}
              value={newInstArgs}
              onChangeText={setNewInstArgs}
              autoCapitalize="none"
            />
            <Pressable
              onPress={() => void addInstance()}
              disabled={!newInstName.trim()}
              style={[s.primaryBtn, !newInstName.trim() && { opacity: 0.45 }]}
            >
              <Text style={s.primaryBtnTxt}>+ Add Provider Profile</Text>
            </Pressable>
          </View>

          {instances.map((inst) => (
            <View key={inst.id} style={s.card}>
              <View style={s.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={s.cardTitle}>{inst.display_name}</Text>
                  <Text style={s.subTxt}>
                    {inst.driver} {inst.model ? `· ${inst.model}` : ""}
                  </Text>
                </View>
                <Pressable
                  onPress={() =>
                    Alert.alert("Remove Profile?", `Delete ${inst.display_name}?`, [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Delete",
                        style: "destructive",
                        onPress: () =>
                          void duetApi
                            .providerInstancesDelete(host, inst.id)
                            .then(() => loadSection("instances"))
                            .catch((e) => {
                              if (mountedRef.current) {
                                setErr(e instanceof Error ? e.message : "Delete failed");
                              }
                            }),
                      },
                    ])
                  }
                  style={[s.smallBtn, { borderColor: theme.err }]}
                >
                  <Text style={[s.smallTxt, { color: theme.err }]}>Del</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </>
      )}
    </ScrollView>
  );
}

function makeStyles(c: ThemePalette) {
  return StyleSheet.create({
    body: { padding: 14, paddingBottom: 32, gap: 10 },
    tabRow: { flexDirection: "row", gap: 6 },
    tabBtn: {
      flex: 1,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: c.bgElevated,
      alignItems: "center",
    },
    tabBtnOn: { backgroundColor: c.accentBg, borderWidth: 1, borderColor: c.accentBorder },
    tabTxt: { color: c.textMuted, fontSize: 11.5, fontWeight: "600" },
    tabTxtOn: { color: c.accent },
    rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
    secLabel: { color: c.textMuted, fontSize: 10.5, fontWeight: "700", letterSpacing: 0.7, marginTop: 4 },
    card: {
      backgroundColor: c.bgCard,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      padding: 12,
      gap: 6,
    },
    cardTitle: { color: c.text, fontSize: 13.2, fontWeight: "700" },
    subTxt: { color: c.textMuted, fontSize: 11.5 },
    monoSmall: { color: c.textSoft, fontFamily: MONO_FONT, fontSize: 11 },
    input: {
      backgroundColor: c.bgInput,
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 8,
      color: c.text,
      fontSize: 12.5,
    },
    smallBtn: {
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.bgElevated,
    },
    smallTxt: { color: c.textSoft, fontSize: 11.5, fontWeight: "600" },
    chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    primaryBtn: {
      backgroundColor: c.accent,
      paddingVertical: 10,
      borderRadius: 9,
      alignItems: "center",
    },
    primaryBtnTxt: { color: c.accentText, fontSize: 13, fontWeight: "700" },
    msgTxt: { fontSize: 12, fontWeight: "600" },
    emptyTxt: { color: c.textMuted, fontSize: 12.5, paddingVertical: 8 },
  });
}
