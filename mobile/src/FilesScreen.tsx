import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { duetApi } from "./api";
import { useTheme } from "./theme";
import type { FileReadResponse, FileTreeEntry, PairedHost } from "./types";

interface FilesScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  initialDir?: string;
  initialPath?: string;
  initialLine?: number;
}

export function FilesScreen({
  host,
  workspaces,
  workspaceDirs,
  initialDir,
  initialPath,
  initialLine,
}: FilesScreenProps) {
  const { theme } = useTheme();
  const projectList = workspaces.filter((w) => w !== "home");
  const [selectedWs, setSelectedWs] = useState(projectList[0] || "main");

  useEffect(() => {
    if (projectList.length > 0 && !projectList.includes(selectedWs)) {
      setSelectedWs(projectList[0]);
    }
  }, [workspaces.join(","), selectedWs]);
  const [overrideDir, setOverrideDir] = useState<string | null>(initialDir || null);
  const [tree, setTree] = useState<FileTreeEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(initialPath || null);
  const [highlightLine, setHighlightLine] = useState(initialLine || 0);
  const [fileData, setFileData] = useState<FileReadResponse | null>(null);
  const [loadingTree, setLoadingTree] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [copied, setCopied] = useState(false);

  const activeDir = overrideDir || workspaceDirs[selectedWs] || ".";

  const loadTree = useCallback(async () => {
    setLoadingTree(true);
    try {
      const items = await duetApi.filesTree(host, activeDir);
      setTree(items);
    } catch {
      setTree([]);
    } finally {
      setLoadingTree(false);
    }
  }, [host, activeDir]);

  const openFile = useCallback(
    async (path: string, line = 0) => {
      setSelectedPath(path);
      setHighlightLine(line);
      setLoadingFile(true);
      try {
        const res = await duetApi.filesRead(host, path, activeDir);
        setFileData(res);
      } catch {
        setFileData(null);
      } finally {
        setLoadingFile(false);
      }
    },
    [host, activeDir],
  );

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  useEffect(() => {
    if (initialDir) setOverrideDir(initialDir);
    if (initialPath) {
      void openFile(initialPath, initialLine || 0);
    }
  }, [initialDir, initialPath, initialLine, openFile]);

  const visibleFiles = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const filesOnly = tree.filter((e) => !e.is_dir);
    if (!q) return filesOnly.slice(0, 140);
    return filesOnly.filter((e) => e.path.toLowerCase().includes(q)).slice(0, 120);
  }, [tree, filter]);

  const lines = useMemo(() => {
    if (!fileData?.content) return [];
    return fileData.content.replace(/\r\n/g, "\n").split("\n").slice(0, 1200);
  }, [fileData]);

  const handleCopy = async () => {
    if (!fileData?.content) return;
    await Clipboard.setStringAsync(fileData.content);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  // Code Viewer Mode when a file is open
  if (selectedPath) {
    return (
      <View style={[styles.wrap, { backgroundColor: theme.bg }]}>
        <View style={[styles.viewerHead, { borderBottomColor: theme.border, backgroundColor: theme.bgCard }]}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setSelectedPath(null);
              setFileData(null);
            }}
            style={styles.backBtn}
            hitSlop={10}
          >
            <Text style={[styles.backGlyph, { color: theme.text }]}>‹</Text>
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={[styles.filePath, { color: theme.text }]} numberOfLines={1}>
              {selectedPath}
            </Text>
            <Text style={[styles.fileMeta, { color: theme.textMuted }]}>
              {fileData ? `${(fileData.size / 1024).toFixed(1)} KB` : "Loading…"}
              {highlightLine > 0 ? ` · L${highlightLine}` : ""}
            </Text>
          </View>
          <Pressable
            style={[styles.miniPill, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
            onPress={() => void handleCopy()}
          >
            <Text style={[styles.miniPillTxt, { color: theme.textSoft }]}>{copied ? "Copied" : "Copy"}</Text>
          </Pressable>
        </View>

        {loadingFile ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accent} />
          </View>
        ) : fileData?.binary ? (
          <View style={styles.center}>
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>Binary file ({fileData.size} bytes)</Text>
          </View>
        ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.codeScroll}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View>
                {lines.map((ln, idx) => {
                  const num = idx + 1;
                  const hl = highlightLine > 0 && num === highlightLine;
                  return (
                    <View
                      key={num}
                      style={[
                        styles.codeLine,
                        hl && { backgroundColor: theme.accentBg },
                      ]}
                    >
                      <Text style={[styles.lnNum, { color: hl ? theme.accent : theme.textDim }]}>
                        {num}
                      </Text>
                      <Text selectable style={[styles.lnTxt, { color: theme.text }]}>
                        {ln || " "}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </ScrollView>
          </ScrollView>
        )}
      </View>
    );
  }

  // File Browser Mode
  return (
    <View style={[styles.wrap, { backgroundColor: theme.bg }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={styles.wsBar}
      >
        {projectList.map((ws) => {
          const active = !overrideDir && selectedWs === ws;
          return (
            <Pressable
              key={ws}
              style={[
                styles.wsPill,
                { borderColor: active ? theme.borderStrong : theme.border },
                active && { backgroundColor: theme.bgElevated },
              ]}
              onPress={() => {
                setOverrideDir(null);
                setSelectedWs(ws);
              }}
            >
              <Text style={[styles.wsTxt, { color: active ? theme.text : theme.textMuted }]}>
                /{ws}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.searchWrap}>
        <TextInput
          style={[
            styles.searchInput,
            {
              backgroundColor: theme.bgInput,
              borderColor: theme.border,
              color: theme.text,
            },
          ]}
          placeholder="Filter files…"
          placeholderTextColor={theme.textDim}
          value={filter}
          onChangeText={setFilter}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>

      {loadingTree ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.listContent}>
          {visibleFiles.map((entry) => (
            <Pressable
              key={entry.path}
              style={[styles.fileRow, { borderBottomColor: theme.border }]}
              onPress={() => {
                void Haptics.selectionAsync();
                void openFile(entry.path, 0);
              }}
            >
              <Text style={[styles.rowName, { color: theme.text }]} numberOfLines={1}>
                {entry.name}
              </Text>
              <Text style={[styles.rowPath, { color: theme.textDim }]} numberOfLines={1}>
                {entry.path}
              </Text>
            </Pressable>
          ))}
          {visibleFiles.length === 0 && (
            <View style={styles.center}>
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>No matching files.</Text>
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  wsBar: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6, gap: 6 },
  wsPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  wsTxt: { fontSize: 12, fontWeight: "500" },
  searchWrap: { paddingHorizontal: 14, paddingBottom: 8 },
  searchInput: {
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 13.5,
  },
  listContent: { paddingHorizontal: 14, paddingBottom: 24 },
  fileRow: {
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
  rowName: { fontSize: 13.5, fontWeight: "500" },
  rowPath: { fontSize: 11.5, fontFamily: "monospace" },
  viewerHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  backGlyph: { fontSize: 24, lineHeight: 26, fontWeight: "300" },
  filePath: { fontSize: 13, fontWeight: "600", fontFamily: "monospace" },
  fileMeta: { fontSize: 11, marginTop: 1 },
  miniPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  miniPillTxt: { fontSize: 11.5, fontWeight: "500" },
  codeScroll: { paddingVertical: 10, paddingHorizontal: 6 },
  codeLine: { flexDirection: "row", paddingVertical: 1, paddingHorizontal: 6 },
  lnNum: {
    width: 38,
    textAlign: "right",
    marginRight: 12,
    fontFamily: "monospace",
    fontSize: 11.5,
  },
  lnTxt: { fontFamily: "monospace", fontSize: 12, lineHeight: 18 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  emptyTxt: { fontSize: 13 },
});
