import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { duetApi } from "./api";
import { MONO_FONT, useTheme } from "./theme";
import type { FileReadResponse, FileTreeEntry, PairedHost } from "./types";

interface FilesScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  initialDir?: string;
  initialPath?: string;
  initialLine?: number;
}

const CODE_LINE_HEIGHT = 20;

export function FilesScreen({
  host,
  workspaces,
  workspaceDirs,
  initialDir,
  initialPath,
  initialLine,
}: FilesScreenProps) {
  const { theme } = useTheme();
  const { width: winWidth } = useWindowDimensions();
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
  const [treeErr, setTreeErr] = useState("");
  const [fileErr, setFileErr] = useState("");
  const [copied, setCopied] = useState(false);

  const mountedRef = useRef(true);
  const treeSeqRef = useRef(0);
  const fileSeqRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const activeDir = overrideDir || workspaceDirs[selectedWs] || ".";
  const activeDirRef = useRef(activeDir);
  activeDirRef.current = activeDir;

  const loadTree = useCallback(async () => {
    const seq = ++treeSeqRef.current;
    setLoadingTree(true);
    setTreeErr("");
    try {
      const items = await duetApi.filesTree(host, activeDir);
      if (!mountedRef.current || treeSeqRef.current !== seq) return;
      setTree(Array.isArray(items) ? items : []);
    } catch (err) {
      if (!mountedRef.current || treeSeqRef.current !== seq) return;
      setTree([]);
      setTreeErr(err instanceof Error ? err.message : "Could not load file list");
    } finally {
      if (mountedRef.current && treeSeqRef.current === seq) {
        setLoadingTree(false);
      }
    }
  }, [host, activeDir]);

  const openFile = useCallback(
    async (path: string, line = 0, dirOverride?: string) => {
      const seq = ++fileSeqRef.current;
      const targetDir = dirOverride || activeDirRef.current;
      setSelectedPath(path);
      setHighlightLine(line);
      setLoadingFile(true);
      setFileErr("");
      try {
        const res = await duetApi.filesRead(host, path, targetDir);
        if (!mountedRef.current || fileSeqRef.current !== seq) return;
        setFileData(res);
      } catch (err) {
        if (!mountedRef.current || fileSeqRef.current !== seq) return;
        setFileData(null);
        setFileErr(err instanceof Error ? err.message : "Could not load file");
      } finally {
        if (mountedRef.current && fileSeqRef.current === seq) {
          setLoadingFile(false);
        }
      }
    },
    [host],
  );

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  useEffect(() => {
    if (initialDir) {
      setOverrideDir(initialDir);
      activeDirRef.current = initialDir;
    }
    if (initialPath) {
      void openFile(initialPath, initialLine || 0, initialDir);
    }
  }, [initialDir, initialPath, initialLine, openFile]);

  const visibleFiles = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const filesOnly = tree.filter((e) => !e.is_dir);
    if (!q) return filesOnly.slice(0, 400);
    return filesOnly.filter((e) => e.path.toLowerCase().includes(q)).slice(0, 250);
  }, [tree, filter]);

  const { lines, totalLines } = useMemo(() => {
    if (!fileData?.content) return { lines: [] as string[], totalLines: 0 };
    const all = fileData.content.replace(/\r\n/g, "\n").split("\n");
    return {
      lines: all.length > 1200 ? all.slice(0, 1200) : all,
      totalLines: all.length,
    };
  }, [fileData]);

  const codeCanvasWidth = useMemo(() => {
    let maxCols = 48;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > maxCols) maxCols = lines[i].length;
    }
    return Math.max(winWidth, Math.min(2600, 64 + Math.ceil(maxCols * 7.6) + 24));
  }, [lines, winWidth]);

  const handleCopy = async () => {
    if (!fileData?.content) return;
    await Clipboard.setStringAsync(fileData.content);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      if (mountedRef.current) setCopied(false);
    }, 1400);
  };

  const renderCodeLine = useCallback(
    ({ item, index }: { item: string; index: number }) => {
      const num = index + 1;
      const hl = highlightLine > 0 && num === highlightLine;
      return (
        <View style={[styles.codeLine, hl && { backgroundColor: theme.accentBg }]}>
          <Text style={[styles.lnNum, { color: hl ? theme.accent : theme.textDim }]}>{num}</Text>
          <Text style={[styles.lnTxt, { color: theme.text }]} numberOfLines={1}>
            {item || " "}
          </Text>
        </View>
      );
    },
    [highlightLine, theme.accentBg, theme.accent, theme.textDim, theme.text],
  );

  const renderFileRow = useCallback(
    ({ item: entry }: { item: FileTreeEntry }) => (
      <Pressable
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
    ),
    [theme.border, theme.text, theme.textDim, openFile],
  );

  // Code Viewer Mode when a file is open
  if (selectedPath) {
    return (
      <View style={[styles.wrap, { backgroundColor: theme.bg }]}>
        <View style={[styles.viewerHead, { borderBottomColor: theme.border, backgroundColor: theme.bgCard }]}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              fileSeqRef.current += 1;
              setSelectedPath(null);
              setFileData(null);
              setLoadingFile(false);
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
              {fileData
                ? `${((fileData.size ?? 0) / 1024).toFixed(1)} KB`
                : fileErr
                  ? "Error"
                  : "Loading…"}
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
        ) : fileErr ? (
          <View style={styles.center}>
            <Text style={[styles.errTxt, { color: theme.err }]}>{fileErr}</Text>
            <Pressable
              style={[styles.retryBtn, { borderColor: theme.borderStrong, backgroundColor: theme.bgCard }]}
              onPress={() => void openFile(selectedPath, highlightLine)}
            >
              <Text style={[styles.miniPillTxt, { color: theme.text }]}>Retry</Text>
            </Pressable>
          </View>
        ) : fileData?.binary ? (
          <View style={styles.center}>
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>Binary file ({fileData.size} bytes)</Text>
          </View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
            <FlatList
              data={lines}
              keyExtractor={(_, idx) => String(idx)}
              renderItem={renderCodeLine}
              style={{ width: codeCanvasWidth }}
              contentContainerStyle={styles.codeScroll}
              getItemLayout={(_, index) => ({
                length: CODE_LINE_HEIGHT,
                offset: CODE_LINE_HEIGHT * index,
                index,
              })}
              initialScrollIndex={
                highlightLine > 3 && highlightLine <= lines.length ? highlightLine - 4 : undefined
              }
              initialNumToRender={40}
              maxToRenderPerBatch={32}
              windowSize={9}
              ListFooterComponent={
                totalLines > lines.length ? (
                  <View style={[styles.truncNotice, { borderTopColor: theme.border }]}>
                    <Text style={[styles.truncTxt, { color: theme.textMuted }]}>
                      Showing first {lines.length.toLocaleString()} of {totalLines.toLocaleString()} lines (use Copy for full file)
                    </Text>
                  </View>
                ) : undefined
              }
            />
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
      ) : treeErr ? (
        <View style={styles.center}>
          <Text style={[styles.errTxt, { color: theme.err }]}>{treeErr}</Text>
          <Pressable
            style={[styles.retryBtn, { borderColor: theme.borderStrong, backgroundColor: theme.bgCard }]}
            onPress={() => void loadTree()}
          >
            <Text style={[styles.miniPillTxt, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={visibleFiles}
          keyExtractor={(item) => item.path}
          renderItem={renderFileRow}
          contentContainerStyle={styles.listContent}
          initialNumToRender={24}
          maxToRenderPerBatch={24}
          windowSize={9}
          removeClippedSubviews
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>No matching files.</Text>
            </View>
          }
        />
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
  rowPath: { fontSize: 11.5, fontFamily: MONO_FONT },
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
  filePath: { fontSize: 13, fontWeight: "600", fontFamily: MONO_FONT },
  fileMeta: { fontSize: 11, marginTop: 1 },
  miniPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  miniPillTxt: { fontSize: 11.5, fontWeight: "500" },
  codeScroll: { paddingVertical: 10, paddingHorizontal: 6 },
  codeLine: {
    flexDirection: "row",
    alignItems: "center",
    height: CODE_LINE_HEIGHT,
    paddingHorizontal: 6,
  },
  lnNum: {
    width: 38,
    textAlign: "right",
    marginRight: 12,
    fontFamily: MONO_FONT,
    fontSize: 11.5,
  },
  lnTxt: { fontFamily: MONO_FONT, fontSize: 12, lineHeight: 18 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 10 },
  emptyTxt: { fontSize: 13 },
  errTxt: { fontSize: 13, textAlign: "center" },
  retryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
  },
  truncNotice: {
    marginTop: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  truncTxt: { fontSize: 11.5, fontFamily: MONO_FONT },
});
