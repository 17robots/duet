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
import { COLORS } from "./theme";
import type { GitOverviewResponse, PairedHost, PrListResponse } from "./types";

interface DiffScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  initialWorkspace?: string;
}

export function DiffScreen({
  host,
  workspaces,
  workspaceDirs,
  initialWorkspace,
}: DiffScreenProps) {
  const projectList = workspaces.filter((w) => w !== "home");
  const [selectedWs, setSelectedWs] = useState(
    initialWorkspace && initialWorkspace !== "home"
      ? initialWorkspace
      : projectList[0] || "main",
  );
  const [subTab, setSubTab] = useState<"changes" | "prs">("changes");
  const [overview, setOverview] = useState<GitOverviewResponse | null>(null);
  const [prs, setPrs] = useState<PrListResponse | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<string>("");
  const [commitMsg, setCommitMsg] = useState("");
  const [committing, setCommitting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errMsg, setErrMsg] = useState("");

  const activeDir = workspaceDirs[selectedWs] || ".";

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrMsg("");
    try {
      const [git, prData] = await Promise.all([
        duetApi.gitOverview(host, activeDir),
        duetApi.prsList(host, activeDir).catch(() => null),
      ]);
      setOverview(git);
      setPrs(prData);
      setSelectedFile(null);
      setFileDiff("");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed loading diff");
    } finally {
      setLoading(false);
    }
  }, [host, activeDir]);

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
        setStatusMsg("Committed changes cleanly.");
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
    <View style={styles.wrap}>
      {/* Project Picker Strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.wsBar}
      >
        {(projectList.length > 0 ? projectList : ["main"]).map((ws) => (
          <Pressable
            key={ws}
            style={[styles.wsChip, selectedWs === ws && styles.wsChipActive]}
            onPress={() => {
              void Haptics.selectionAsync();
              setSelectedWs(ws);
            }}
          >
            <Text style={[styles.wsChipTxt, selectedWs === ws && styles.wsChipTxtActive]}>
              /{ws}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {/* Sub-tabs: Changes vs PRs */}
      <View style={styles.subBar}>
        <Pressable
          style={[styles.subBtn, subTab === "changes" && styles.subBtnActive]}
          onPress={() => setSubTab("changes")}
        >
          <Text style={[styles.subTxt, subTab === "changes" && styles.subTxtActive]}>
            Changes ({overview?.changed?.length ?? 0})
          </Text>
        </Pressable>
        <Pressable
          style={[styles.subBtn, subTab === "prs" && styles.subBtnActive]}
          onPress={() => setSubTab("prs")}
        >
          <Text style={[styles.subTxt, subTab === "prs" && styles.subTxtActive]}>
            PRs ({prs?.prs?.length ?? 0})
          </Text>
        </Pressable>
        {overview?.branch ? <Text style={styles.branchTxt}>{overview.branch}</Text> : null}
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={() => void loadAll()}
            tintColor={COLORS.accent}
          />
        }
      >
        {errMsg ? (
          <View style={styles.errBox}>
            <Text style={styles.errTxt}>{errMsg}</Text>
          </View>
        ) : null}
        {statusMsg ? (
          <View style={styles.okBox}>
            <Text style={styles.okTxt}>{statusMsg}</Text>
          </View>
        ) : null}

        {subTab === "changes" ? (
          <>
            {/* Quick Commit Card */}
            {(overview?.changed?.length ?? 0) > 0 ? (
              <View style={styles.commitCard}>
                <TextInput
                  style={styles.commitInput}
                  placeholder="Commit message…"
                  placeholderTextColor={COLORS.textDim}
                  value={commitMsg}
                  onChangeText={setCommitMsg}
                />
                <Pressable
                  style={[
                    styles.commitBtn,
                    (!commitMsg.trim() || committing) && styles.disabledBtn,
                  ]}
                  disabled={!commitMsg.trim() || committing}
                  onPress={() => void handleCommit()}
                >
                  {committing ? (
                    <ActivityIndicator size="small" color="#07101f" />
                  ) : (
                    <Text style={styles.commitBtnTxt}>Commit</Text>
                  )}
                </Pressable>
              </View>
            ) : null}

            {/* Changed Files */}
            {(overview?.changed?.length ?? 0) > 0 ? (
              <View style={styles.filesCard}>
                {overview!.changed.map((f) => (
                  <Pressable
                    key={f.path}
                    style={[styles.fileRow, selectedFile === f.path && styles.fileRowActive]}
                    onPress={() => void openFileDiff(f.path)}
                  >
                    <Text style={styles.fileStatus}>{f.status || "M"}</Text>
                    <Text style={styles.filePath} numberOfLines={1}>
                      {f.path}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <Text style={styles.emptyTxt}>
                {loading ? "Loading repo status…" : "Working tree is clean."}
              </Text>
            )}

            {/* Color-coded Unified Diff */}
            {diffToRender.trim() ? (
              <View style={styles.diffBox}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View>
                    {diffToRender
                      .split("\n")
                      .slice(0, 350)
                      .map((line, idx) => {
                        const isAdd = line.startsWith("+") && !line.startsWith("+++");
                        const isDel = line.startsWith("-") && !line.startsWith("---");
                        const isHunk = line.startsWith("@@");
                        return (
                          <Text
                            key={idx}
                            style={[
                              styles.diffLine,
                              isAdd && styles.diffAdd,
                              isDel && styles.diffDel,
                              isHunk && styles.diffHunk,
                            ]}
                          >
                            {line || " "}
                          </Text>
                        );
                      })}
                  </View>
                </ScrollView>
              </View>
            ) : null}
          </>
        ) : (
          <View style={styles.prList}>
            {(prs?.prs?.length ?? 0) === 0 ? (
              <Text style={styles.emptyTxt}>No open pull requests found.</Text>
            ) : (
              prs!.prs.map((pr) => (
                <Pressable
                  key={pr.number}
                  style={styles.prCard}
                  onPress={() => pr.url && void Linking.openURL(pr.url)}
                >
                  <Text style={styles.prTitle}>
                    #{pr.number} {pr.title}
                  </Text>
                  <Text style={styles.prMeta}>
                    {pr.state} · {pr.branch} · {pr.author}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
  flex: { flex: 1 },
  wsBar: { paddingHorizontal: 14, paddingVertical: 10, gap: 7 },
  wsChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
  },
  wsChipActive: { borderColor: COLORS.accentBorder, backgroundColor: COLORS.accentBg },
  wsChipTxt: { color: COLORS.textMuted, fontSize: 12.5, fontWeight: "600" },
  wsChipTxtActive: { color: COLORS.accent },
  subBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  subBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: COLORS.bgCard,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  subBtnActive: { borderColor: COLORS.accentBorder, backgroundColor: COLORS.accentBg },
  subTxt: { color: COLORS.textMuted, fontSize: 12.5, fontWeight: "600" },
  subTxtActive: { color: COLORS.accent },
  branchTxt: {
    marginLeft: "auto",
    color: COLORS.textMuted,
    fontFamily: "monospace",
    fontSize: 11.5,
  },
  content: { padding: 14, gap: 12, paddingBottom: 40 },
  commitCard: { flexDirection: "row", gap: 8, alignItems: "center" },
  commitInput: {
    flex: 1,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    color: COLORS.text,
    fontSize: 14,
  },
  commitBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: COLORS.ok,
    alignItems: "center",
    justifyContent: "center",
  },
  commitBtnTxt: { color: "#052e16", fontSize: 13.5, fontWeight: "700" },
  disabledBtn: { opacity: 0.45 },
  filesCard: {
    borderRadius: 11,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    overflow: "hidden",
  },
  fileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  fileRowActive: { backgroundColor: COLORS.accentBg },
  fileStatus: { color: COLORS.warn, fontFamily: "monospace", fontSize: 12, fontWeight: "700", width: 20 },
  filePath: { color: COLORS.text, fontFamily: "monospace", fontSize: 12.5, flex: 1 },
  diffBox: {
    borderRadius: 11,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: "#080a0f",
    padding: 10,
  },
  diffLine: {
    color: COLORS.textSoft,
    fontFamily: "monospace",
    fontSize: 11.5,
    lineHeight: 17,
  },
  diffAdd: { color: "#86efac", backgroundColor: "rgba(74,222,128,0.1)" },
  diffDel: { color: "#fca5a5", backgroundColor: "rgba(248,113,113,0.1)" },
  diffHunk: { color: COLORS.accent, fontWeight: "700" },
  emptyTxt: { color: COLORS.textMuted, textAlign: "center", paddingVertical: 28, fontSize: 13.5 },
  prList: { gap: 8 },
  prCard: {
    padding: 13,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    gap: 4,
  },
  prTitle: { color: COLORS.text, fontSize: 14.5, fontWeight: "600" },
  prMeta: { color: COLORS.textMuted, fontFamily: "monospace", fontSize: 11.5 },
  errBox: { padding: 10, borderRadius: 9, backgroundColor: COLORS.errBg },
  errTxt: { color: "#fecaca", fontSize: 12.5 },
  okBox: { padding: 10, borderRadius: 9, backgroundColor: COLORS.okBg },
  okTxt: { color: "#bbf7d0", fontSize: 12.5 },
});
