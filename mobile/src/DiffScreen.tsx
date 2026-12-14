import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { duetApi } from "./api";
import { useTheme } from "./theme";
import type {
  ConflictRadarResponse,
  DiffAuditResponse,
  GitOverviewResponse,
  MergeWorktreeResponse,
  PairedHost,
  PrListResponse,
} from "./types";

interface DiffScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  initialWorkspace?: string;
  onFixInThread?: (workspace: string, prompt: string) => void;
}

export function DiffScreen({
  host,
  workspaces,
  workspaceDirs,
  initialWorkspace,
  onFixInThread,
}: DiffScreenProps) {
  const { theme } = useTheme();
  const projectList = workspaces.filter((w) => w !== "home");
  const [selectedWs, setSelectedWs] = useState(
    initialWorkspace && initialWorkspace !== "home"
      ? initialWorkspace
      : projectList[0] || "main",
  );
  const [subTab, setSubTab] = useState<"changes" | "prs" | "radar">("changes");
  const [overview, setOverview] = useState<GitOverviewResponse | null>(null);
  const [prs, setPrs] = useState<PrListResponse | null>(null);
  const [radar, setRadar] = useState<ConflictRadarResponse | null>(null);
  const [mergingId, setMergingId] = useState("");
  const [mergeFb, setMergeFb] = useState<Record<string, MergeWorktreeResponse>>({});

  useEffect(() => {
    if (projectList.length > 0 && !projectList.includes(selectedWs)) {
      setSelectedWs(projectList[0]);
    }
  }, [workspaces.join(","), selectedWs]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState("");
  const [commitMsg, setCommitMsg] = useState("");
  const [committing, setCommitting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errMsg, setErrMsg] = useState("");
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditRes, setAuditRes] = useState<DiffAuditResponse | null>(null);

  const runAiAudit = async () => {
    if (auditBusy) return;
    setAuditBusy(true);
    setErrMsg("");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const res = await duetApi.diffAudit(host, {
        dir: activeDir,
        diff: selectedFile ? fileDiff : overview?.diff || "",
      });
      setAuditRes(res);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "AI audit failed");
    } finally {
      setAuditBusy(false);
    }
  };

  const activeDir = workspaceDirs[selectedWs] || ".";

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrMsg("");
    try {
      const [git, prData, radarData] = await Promise.all([
        duetApi.gitOverview(host, activeDir),
        duetApi.prsList(host, activeDir).catch(() => null),
        duetApi.vcsConflicts(host, activeDir, selectedWs).catch(() => null),
      ]);
      setOverview(git);
      setPrs(prData);
      setRadar(radarData);
      setSelectedFile(null);
      setFileDiff("");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed loading diff");
    } finally {
      setLoading(false);
    }
  }, [host, activeDir, selectedWs]);

  const handleMergeWorktree = async (runId: string) => {
    if (mergingId) return;
    setMergingId(runId);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const res = await duetApi.vcsMergeWorktree(host, {
        run_id: runId,
        base_dir: activeDir,
        run_verify: true,
        cleanup: true,
      });
      setMergeFb((prev) => ({ ...prev, [runId]: res }));
      if (res.ok) void loadAll();
    } catch (err) {
      setMergeFb((prev) => ({
        ...prev,
        [runId]: {
          ok: false,
          merged: false,
          verified: false,
          cleaned: false,
          conflict_files: [],
          detail: "",
          error: err instanceof Error ? err.message : "Merge failed",
        },
      }));
    } finally {
      setMergingId("");
    }
  };

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openFileDiff = async (path: string) => {
    void Haptics.selectionAsync();
    if (selectedFile === path) {
      setSelectedFile(null);
      setFileDiff("");
      return;
    }
    setSelectedFile(path);
    try {
      const res = await duetApi.gitFileDiff(host, activeDir, path);
      setFileDiff(res.diff || "");
    } catch {
      setFileDiff("");
    }
  };

  const handleCommit = async () => {
    const msg = commitMsg.trim();
    if (!msg || committing) return;
    setCommitting(true);
    setErrMsg("");
    setStatusMsg("");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const res = await duetApi.vcsCommit(host, activeDir, msg);
      if (!res.ok) {
        setErrMsg(res.error || "Commit failed");
      } else {
        setCommitMsg("");
        setStatusMsg("Committed.");
        void loadAll();
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Commit failed");
    } finally {
      setCommitting(false);
    }
  };

  const diffToRender = selectedFile ? fileDiff : overview?.diff || "";

  return (
    <View style={[styles.wrap, { backgroundColor: theme.bg }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={styles.wsBar}
      >
        {projectList.map((ws) => {
          const active = selectedWs === ws;
          return (
            <Pressable
              key={ws}
              style={[
                styles.wsPill,
                { borderColor: active ? theme.borderStrong : theme.border },
                active && { backgroundColor: theme.bgElevated },
              ]}
              onPress={() => setSelectedWs(ws)}
            >
              <Text style={[styles.wsTxt, { color: active ? theme.text : theme.textMuted }]}>
                /{ws}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.subBar, { borderBottomColor: theme.border }]}>
        <View style={[styles.segWrap, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
          <Pressable
            style={[styles.segBtn, subTab === "changes" && { backgroundColor: theme.bgElevated }]}
            onPress={() => setSubTab("changes")}
          >
            <Text style={[styles.segTxt, { color: subTab === "changes" ? theme.text : theme.textMuted }]}>
              Changes {overview?.changed.length ? `(${overview.changed.length})` : ""}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.segBtn, subTab === "prs" && { backgroundColor: theme.bgElevated }]}
            onPress={() => setSubTab("prs")}
          >
            <Text style={[styles.segTxt, { color: subTab === "prs" ? theme.text : theme.textMuted }]}>
              PRs {prs?.prs.length ? `(${prs.prs.length})` : ""}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.segBtn, subTab === "radar" && { backgroundColor: theme.bgElevated }]}
            onPress={() => setSubTab("radar")}
          >
            <Text
              style={[
                styles.segTxt,
                {
                  color:
                    (radar?.overlaps.length ?? 0) > 0
                      ? theme.warn
                      : subTab === "radar"
                        ? theme.text
                        : theme.textMuted,
                },
              ]}
            >
              Radar{(radar?.overlaps.length ?? 0) > 0 ? ` ⚠${radar!.overlaps.length}` : ""}
            </Text>
          </Pressable>
        </View>
        {overview?.branch ? (
          <Text style={[styles.branchTxt, { color: theme.textMuted }]} numberOfLines={1}>
            {overview.branch}
          </Text>
        ) : null}
        {subTab === "changes" && diffToRender ? (
          <Pressable
            style={[
              styles.auditBtn,
              { borderColor: theme.accent, backgroundColor: theme.accentBg },
            ]}
            disabled={auditBusy}
            onPress={() => void runAiAudit()}
          >
            <Text style={[styles.auditBtnTxt, { color: theme.accent }]}>
              {auditBusy ? "Auditing…" : "✦ Audit"}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={() => void loadAll()} tintColor={theme.accent} />
        }
      >
        {errMsg ? <Text style={[styles.errTxt, { color: theme.err }]}>{errMsg}</Text> : null}
        {statusMsg ? <Text style={[styles.okTxt, { color: theme.ok }]}>{statusMsg}</Text> : null}

        {auditRes && subTab === "changes" && (
          <View style={[styles.auditCard, { backgroundColor: theme.bgCard, borderColor: theme.accent }]}>
            <View style={styles.auditHead}>
              <Text style={[styles.auditTitle, { color: theme.text }]}>
                ✦ AI Diff Audit
                {auditRes.reviewer_provider ? ` · ${auditRes.reviewer_provider}` : ""}
              </Text>
              <Pressable onPress={() => setAuditRes(null)}>
                <Text style={{ color: theme.textMuted, fontSize: 16 }}>×</Text>
              </Pressable>
            </View>
            {auditRes.summary ? (
              <Text style={{ fontSize: 12.5, color: theme.textSoft }}>{auditRes.summary}</Text>
            ) : null}
            {auditRes.error ? (
              <Text style={{ fontSize: 12.5, color: theme.err }}>{auditRes.error}</Text>
            ) : null}
            {(auditRes.findings ?? []).map((f, idx) => {
              const sev = (f.severity || "bug").toLowerCase();
              const sevColor =
                sev === "bug" ? theme.err : sev === "edge" ? theme.warn : theme.textMuted;
              return (
                <View
                  key={`${f.file}-${f.line}-${idx}`}
                  style={[styles.findingRow, { borderTopColor: theme.border }]}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Text style={[styles.sevTag, { color: sevColor }]}>
                      {sev.toUpperCase()}
                    </Text>
                    <Text style={[styles.findingTitle, { color: theme.text }]} numberOfLines={1}>
                      {f.title}
                    </Text>
                  </View>
                  {f.file ? (
                    <Text style={{ fontSize: 11, fontFamily: "monospace", color: theme.textMuted }}>
                      {f.file}
                      {f.line ? `:${f.line}` : ""}
                    </Text>
                  ) : null}
                  <Text style={{ fontSize: 12, color: theme.textSoft }}>{f.comment}</Text>
                  {onFixInThread && (
                    <Pressable
                      style={[styles.fixBtn, { borderColor: theme.accent }]}
                      onPress={() =>
                        onFixInThread(
                          selectedWs,
                          `Fix this AI diff audit finding in \`${f.file || selectedWs}\`${f.line ? ` around line ${f.line}` : ""}:\n\n[${sev.toUpperCase()}] ${f.title}\n${f.comment}`,
                        )
                      }
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                        Fix in thread →
                      </Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
        )}

        {subTab === "changes" ? (
          <>
            {(overview?.changed ?? []).length > 0 && (
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                {(overview?.changed ?? []).map((f, idx) => {
                  const sel = selectedFile === f.path;
                  return (
                    <Pressable
                      key={f.path}
                      style={[
                        styles.fileRow,
                        idx < (overview?.changed.length ?? 0) - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: theme.border,
                        },
                        sel && { backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => void openFileDiff(f.path)}
                    >
                      <Text
                        style={[
                          styles.statusTag,
                          { color: f.status === "D" ? theme.err : f.status === "A" || f.status === "?" ? theme.ok : theme.warn },
                        ]}
                      >
                        {f.status}
                      </Text>
                      <Text style={[styles.filePath, { color: theme.text }]} numberOfLines={1}>
                        {f.path}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            {(overview?.changed ?? []).length > 0 && (
              <View style={styles.commitRow}>
                <TextInput
                  style={[
                    styles.commitInput,
                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                  ]}
                  placeholder="Commit message…"
                  placeholderTextColor={theme.textDim}
                  value={commitMsg}
                  onChangeText={setCommitMsg}
                />
                <Pressable
                  style={[
                    styles.commitBtn,
                    { backgroundColor: theme.accent, opacity: commitMsg.trim() && !committing ? 1 : 0.35 },
                  ]}
                  disabled={!commitMsg.trim() || committing}
                  onPress={() => void handleCommit()}
                >
                  <Text style={[styles.commitBtnTxt, { color: theme.accentText }]}>
                    {committing ? "…" : "Commit"}
                  </Text>
                </Pressable>
              </View>
            )}

            {diffToRender ? (
              <View style={[styles.diffBox, { backgroundColor: theme.bgCode, borderColor: theme.border }]}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={{ padding: 10 }}>
                    {diffToRender.split("\n").slice(0, 400).map((line, i) => {
                      const isAdd = line.startsWith("+") && !line.startsWith("+++");
                      const isDel = line.startsWith("-") && !line.startsWith("---");
                      const isHunk = line.startsWith("@@");
                      return (
                        <Text
                          key={i}
                          style={[
                            styles.diffLine,
                            {
                              color: isAdd
                                ? theme.ok
                                : isDel
                                  ? theme.err
                                  : isHunk
                                    ? theme.accent
                                    : theme.textSoft,
                            },
                          ]}
                        >
                          {line || " "}
                        </Text>
                      );
                    })}
                  </View>
                </ScrollView>
              </View>
            ) : !loading ? (
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>Working tree is clean.</Text>
            ) : (
              <ActivityIndicator color={theme.accent} style={{ marginTop: 20 }} />
            )}
          </>
        ) : subTab === "prs" ? (
          <View style={{ gap: 8 }}>
            {(prs?.prs ?? []).map((pr) => (
              <Pressable
                key={pr.number}
                style={[styles.prCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
                onPress={() => void Linking.openURL(pr.url)}
              >
                <Text style={[styles.prTitle, { color: theme.text }]} numberOfLines={2}>
                  #{pr.number} {pr.title}
                </Text>
                <Text style={[styles.prMeta, { color: theme.textMuted }]}>
                  {pr.author} · {pr.branch} · {pr.state}
                </Text>
              </Pressable>
            ))}
            {(prs?.prs ?? []).length === 0 && !loading && (
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                {prs?.error || "No open pull requests."}
              </Text>
            )}
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {(radar?.overlaps.length ?? 0) > 0 && (
              <View style={[styles.auditCard, { backgroundColor: theme.warnBg, borderColor: theme.warn }]}>
                <Text style={[styles.auditTitle, { color: theme.warn }]}>
                  ⚠ {radar!.overlaps.length} Overlapping {radar!.overlaps.length === 1 ? "File" : "Files"}
                </Text>
                {radar!.overlaps.map((ov) => (
                  <View key={ov.file} style={[styles.findingRow, { borderTopColor: theme.border }]}>
                    <Text style={{ fontFamily: "monospace", fontSize: 12, fontWeight: "600", color: theme.text }}>
                      {ov.file}
                    </Text>
                    <Text style={{ fontSize: 11.5, color: theme.textSoft }}>
                      {ov.branches.map((b, i) => `⎇ ${b || ov.run_ids[i]}`).join("  ·  ")}
                    </Text>
                  </View>
                ))}
              </View>
            )}
            {(radar?.worktrees ?? []).map((wt) => {
              const fb = mergeFb[wt.run_id];
              const busy = mergingId === wt.run_id;
              return (
                <View
                  key={wt.run_id}
                  style={[
                    styles.prCard,
                    {
                      backgroundColor: theme.bgCard,
                      borderColor: wt.overlapping ? theme.warn : theme.border,
                      gap: 8,
                    },
                  ]}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.prTitle, { color: theme.text }]} numberOfLines={1}>
                        {wt.title}
                      </Text>
                      <Text style={[styles.prMeta, { color: theme.textMuted }]}>
                        ⎇ {wt.branch || wt.run_id.slice(0, 8)} · +{wt.additions} -{wt.deletions}
                      </Text>
                    </View>
                    <Pressable
                      style={[styles.auditBtn, { borderColor: theme.accent, backgroundColor: theme.accent }]}
                      disabled={Boolean(mergingId)}
                      onPress={() => void handleMergeWorktree(wt.run_id)}
                    >
                      <Text style={[styles.auditBtnTxt, { color: theme.accentText }]}>
                        {busy ? "Merging…" : "Verify & Merge →"}
                      </Text>
                    </Pressable>
                  </View>
                  {fb && (
                    <View style={{ gap: 5 }}>
                      <Text style={{ fontSize: 12, color: fb.ok ? theme.ok : theme.err }}>
                        {fb.ok ? `✓ ${fb.detail || "Merged & verified"}` : `✗ ${fb.error || "Merge conflict"}`}
                      </Text>
                      {!fb.ok && fb.conflict_files.length > 0 && onFixInThread && (
                        <Pressable
                          style={[styles.fixBtn, { borderColor: theme.accent }]}
                          onPress={() =>
                            onFixInThread(
                              selectedWs,
                              `Merge branch \`${wt.branch}\` into base in \`${activeDir}\` and resolve conflicts in: ${fb.conflict_files.join(", ")}. Then verify tests pass.`,
                            )
                          }
                        >
                          <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                            ✦ Resolve conflicts with AI →
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              );
            })}
            {(radar?.worktrees.length ?? 0) === 0 && !loading && (
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                No isolated worktree threads active in /{selectedWs}.
              </Text>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  wsBar: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6, gap: 6 },
  wsPill: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  wsTxt: { fontSize: 12, fontWeight: "500" },
  subBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  segWrap: { flexDirection: "row", borderRadius: 9, borderWidth: 1, padding: 2 },
  segBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7 },
  segTxt: { fontSize: 12, fontWeight: "500" },
  branchTxt: { fontSize: 11.5, fontFamily: "monospace", maxWidth: 140 },
  scroll: { padding: 14, gap: 12, paddingBottom: 28 },
  errTxt: { fontSize: 12.5 },
  okTxt: { fontSize: 12.5 },
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  fileRow: { flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 12, paddingVertical: 9 },
  statusTag: { width: 14, fontFamily: "monospace", fontSize: 12, fontWeight: "700" },
  filePath: { flex: 1, fontSize: 12.5, fontFamily: "monospace" },
  commitRow: { flexDirection: "row", gap: 8 },
  commitInput: { flex: 1, height: 38, borderRadius: 10, borderWidth: 1, paddingHorizontal: 11, fontSize: 13 },
  commitBtn: { height: 38, paddingHorizontal: 14, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  commitBtnTxt: { fontSize: 13, fontWeight: "600" },
  diffBox: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  diffLine: { fontFamily: "monospace", fontSize: 11.5, lineHeight: 17 },
  emptyTxt: { fontSize: 13, textAlign: "center", paddingVertical: 28 },
  prCard: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 4 },
  prTitle: { fontSize: 13.5, fontWeight: "600" },
  prMeta: { fontSize: 11.5, fontFamily: "monospace" },
  auditBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  auditBtnTxt: { fontSize: 11.5, fontWeight: "600" },
  auditCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  auditHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  auditTitle: { fontSize: 13, fontWeight: "600" },
  findingRow: {
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  sevTag: { fontSize: 10, fontWeight: "700", fontFamily: "monospace" },
  findingTitle: { fontSize: 12.5, fontWeight: "600", flex: 1 },
  fixBtn: {
    alignSelf: "flex-start",
    marginTop: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
});
