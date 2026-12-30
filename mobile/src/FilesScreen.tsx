import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { authImageSource, duetApi } from "./api";
import { useBackHandler } from "./backHandlerStack";
import { HORIZONTAL_SWIPE_LOCK_PROPS, lockHorizontalSwipe, MarkdownView } from "./MarkdownView";
import { MONO_FONT, useTheme } from "./theme";
import type { FileReadResponse, FileSearchHit, FileTreeEntry, PairedHost } from "./types";

interface FilesScreenProps {
  host: PairedHost;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  initialWorkspace?: string;
  initialDir?: string;
  initialPath?: string;
  initialLine?: number;
  embedded?: boolean;
  onQuoteToChat?: (snippet: string) => void;
}

export interface FilesScreenHandle {
  /** Confirm discarding unsaved edits (if dirty) before closing the Files tool pane. */
  confirmClose: (onConfirm: () => void) => void;
  hasUnsavedEdits: () => boolean;
}

const CODE_LINE_HEIGHT = 20;

export const FilesScreen = forwardRef<FilesScreenHandle, FilesScreenProps>(function FilesScreen(
  {
    host,
    workspaces,
    workspaceDirs,
    initialWorkspace,
    initialDir,
    initialPath,
    initialLine,
    embedded = false,
    onQuoteToChat,
  }: FilesScreenProps,
  ref,
) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const projectList = workspaces.filter((w) => w !== "home");
  const [selectedWs, setSelectedWs] = useState(
    initialWorkspace && initialWorkspace !== "home" && projectList.includes(initialWorkspace)
      ? initialWorkspace
      : projectList[0] || "main",
  );

  useEffect(() => {
    if (embedded && initialWorkspace && initialWorkspace !== "home" && projectList.includes(initialWorkspace)) {
      if (selectedWs !== initialWorkspace) setSelectedWs(initialWorkspace);
      return;
    }
    if (projectList.length > 0 && !projectList.includes(selectedWs)) {
      setSelectedWs(projectList[0]);
    }
  }, [workspaces.join(","), selectedWs, embedded, initialWorkspace]);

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
  const [browseMode, setBrowseMode] = useState<"files" | "search">("files");
  const [contentQuery, setContentQuery] = useState("");
  const [searchHits, setSearchHits] = useState<FileSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [savingFile, setSavingFile] = useState(false);
  const [mdPreview, setMdPreview] = useState(false);
  const [inspectData, setInspectData] = useState<Record<string, unknown> | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [newPathModal, setNewPathModal] = useState<"create_file" | "create_dir" | "rename" | null>(null);
  const [newPathInput, setNewPathInput] = useState("");
  const [opBusy, setOpBusy] = useState(false);

  const mountedRef = useRef(true);
  const treeSeqRef = useRef(0);
  const fileSeqRef = useRef(0);
  const opBusyRef = useRef(false);
  const selectedPathRef = useRef<string | null>(selectedPath);
  selectedPathRef.current = selectedPath;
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
      selectedPathRef.current = path;
      setSelectedPath(path);
      setHighlightLine(line);
      setLoadingFile(true);
      setInspecting(false);
      setFileErr("");
      try {
        const res = await duetApi.filesRead(host, path, targetDir);
        if (!mountedRef.current || fileSeqRef.current !== seq) return;
        setFileData(res);
        setEditDraft(res.content || "");
        setEditing(false);
        setMdPreview(false);
        setInspectData(null);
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

  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (browseMode !== "search") return;
    const q = contentQuery.trim();
    if (q.length < 2) {
      searchSeqRef.current += 1;
      setSearchHits([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeqRef.current;
    const t = setTimeout(() => {
      setSearching(true);
      void duetApi
        .filesSearch(host, activeDir, q)
        .then((res) => {
          if (mountedRef.current && searchSeqRef.current === seq) {
            setSearchHits(res.hits || []);
          }
        })
        .catch(() => {
          if (mountedRef.current && searchSeqRef.current === seq) setSearchHits([]);
        })
        .finally(() => {
          if (mountedRef.current && searchSeqRef.current === seq) setSearching(false);
        });
    }, 260);
    return () => clearTimeout(t);
  }, [browseMode, contentQuery, host, activeDir]);

  const handleSaveFile = async () => {
    const targetPath = selectedPathRef.current;
    if (!targetPath || savingFile || opBusyRef.current) return;
    const reqSeq = fileSeqRef.current;
    const targetDir = activeDirRef.current;
    opBusyRef.current = true;
    setOpBusy(true);
    setSavingFile(true);
    try {
      const res = await duetApi.filesWrite(host, targetDir, targetPath, editDraft);
      if (!res.ok) throw new Error(res.error || "Save failed");
      if (!mountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (fileSeqRef.current === reqSeq && selectedPathRef.current === targetPath) {
        setFileData((prev) =>
          prev ? { ...prev, content: editDraft, size: res.size ?? editDraft.length } : prev,
        );
        setEditing(false);
      }
    } catch (e) {
      if (mountedRef.current) {
        Alert.alert("Save failed", e instanceof Error ? e.message : "Could not save file");
      }
    } finally {
      opBusyRef.current = false;
      if (mountedRef.current) {
        setOpBusy(false);
        setSavingFile(false);
      }
    }
  };

  const handleFileOp = async () => {
    const val = newPathInput.trim();
    const modalKind = newPathModal;
    const targetPath = selectedPathRef.current;
    if (!modalKind || !val || opBusyRef.current) return;
    const targetDir = activeDirRef.current;
    opBusyRef.current = true;
    setOpBusy(true);
    try {
      if (modalKind === "rename" && targetPath) {
        const res = await duetApi.filesOps(host, targetDir, "rename", targetPath, val);
        if (!res.ok) throw new Error(res.error || "Rename failed");
        if (!mountedRef.current) return;
        if (selectedPathRef.current === targetPath) {
          selectedPathRef.current = val;
          setSelectedPath(val);
        }
      } else if (modalKind === "create_file" || modalKind === "create_dir") {
        const res = await duetApi.filesOps(host, targetDir, modalKind, val);
        if (!res.ok) throw new Error(res.error || "Operation failed");
        if (!mountedRef.current) return;
      }
      setNewPathModal(null);
      setNewPathInput("");
      void loadTree();
    } catch (e) {
      if (mountedRef.current) {
        Alert.alert("File operation failed", e instanceof Error ? e.message : "Failed");
      }
    } finally {
      opBusyRef.current = false;
      if (mountedRef.current) setOpBusy(false);
    }
  };

  const handleDeleteFile = () => {
    const targetPath = selectedPathRef.current;
    if (!targetPath || opBusyRef.current) return;
    const targetDir = activeDirRef.current;
    Alert.alert("Delete File?", `Permanently delete ${targetPath}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          if (opBusyRef.current) return;
          opBusyRef.current = true;
          setOpBusy(true);
          void duetApi
            .filesOps(host, targetDir, "delete", targetPath)
            .then((res) => {
              if (!res.ok) throw new Error(res.error || "Delete failed");
              if (!mountedRef.current) return;
              if (selectedPathRef.current === targetPath) {
                fileSeqRef.current += 1;
                selectedPathRef.current = null;
                setSelectedPath(null);
                setFileData(null);
                setEditing(false);
                setInspectData(null);
              }
              void loadTree();
            })
            .catch((e) => {
              if (mountedRef.current) {
                Alert.alert("Delete failed", e instanceof Error ? e.message : "Failed");
              }
            })
            .finally(() => {
              opBusyRef.current = false;
              if (mountedRef.current) setOpBusy(false);
            });
        },
      },
    ]);
  };

  const handleInspectFile = async () => {
    const targetPath = selectedPathRef.current;
    if (!targetPath || inspecting) return;
    const reqSeq = fileSeqRef.current;
    const targetDir = activeDirRef.current;
    setInspecting(true);
    try {
      const res = await duetApi.filesInspect(host, { dir: targetDir, path: targetPath });
      if (!mountedRef.current || fileSeqRef.current !== reqSeq || selectedPathRef.current !== targetPath) {
        return;
      }
      setInspectData(res);
    } catch (e) {
      if (mountedRef.current && fileSeqRef.current === reqSeq && selectedPathRef.current === targetPath) {
        Alert.alert("Inspect failed", e instanceof Error ? e.message : "Unsupported format");
      }
    } finally {
      if (mountedRef.current && fileSeqRef.current === reqSeq && selectedPathRef.current === targetPath) {
        setInspecting(false);
      }
    }
  };

  const renderCodeLine = useCallback(
    ({ item, index }: { item: string; index: number }) => {
      const num = index + 1;
      const hl = highlightLine > 0 && num === highlightLine;
      return (
        <Pressable
          onPress={() => {
            setHighlightLine(num);
            if (onQuoteToChat && selectedPath) {
              void Haptics.selectionAsync();
            }
          }}
          style={[styles.codeLine, hl && { backgroundColor: theme.accentBg }]}
        >
          <Text style={[styles.lnNum, { color: hl ? theme.accent : theme.textDim }]}>{num}</Text>
          <Text style={[styles.lnTxt, { color: theme.text }]} numberOfLines={1}>
            {item || " "}
          </Text>
        </Pressable>
      );
    },
    [highlightLine, theme.accentBg, theme.accent, theme.textDim, theme.text, onQuoteToChat, selectedPath],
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

  const hasUnsavedEdits = Boolean(selectedPath && editing && editDraft !== (fileData?.content || ""));

  const confirmDiscardEdits = useCallback(
    (onDiscard: () => void) => {
      if (!hasUnsavedEdits) {
        onDiscard();
        return;
      }
      Alert.alert(
        "Discard Unsaved Changes?",
        `You have unsaved edits in ${selectedPath || "this file"}. Leave without saving?`,
        [
          { text: "Keep Editing", style: "cancel" },
          { text: "Discard", style: "destructive", onPress: onDiscard },
        ],
      );
    },
    [hasUnsavedEdits, selectedPath],
  );

  const closeFileViewer = useCallback(() => {
    void Haptics.selectionAsync();
    fileSeqRef.current += 1;
    selectedPathRef.current = null;
    setSelectedPath(null);
    setFileData(null);
    setLoadingFile(false);
    setInspecting(false);
    setEditing(false);
    setInspectData(null);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      confirmClose: (onConfirm: () => void) => {
        confirmDiscardEdits(onConfirm);
      },
      hasUnsavedEdits: () => hasUnsavedEdits,
    }),
    [confirmDiscardEdits, hasUnsavedEdits],
  );

  // Android Back while viewing/editing a file: prompt to discard unsaved edits or return to file list
  useBackHandler(() => {
    confirmDiscardEdits(closeFileViewer);
    return true;
  }, Boolean(selectedPath));

  // Code Viewer Mode when a file is open
  if (selectedPath) {
    const isImage = /\.(png|jpe?g|gif|webp|bmp|ico)$/i.test(selectedPath);
    const isMarkdown = /\.(md|markdown|mdx)$/i.test(selectedPath);
    const rawImgSrc = isImage
      ? authImageSource(
          host,
          `/api/files/raw?dir=${encodeURIComponent(activeDir)}&path=${encodeURIComponent(selectedPath)}`,
        )
      : null;

    return (
      <View style={[styles.wrap, { backgroundColor: theme.bg }]}>
        <View style={[styles.viewerHead, { borderBottomColor: theme.border, backgroundColor: theme.bgCard }]}>
          <Pressable
            onPress={() => confirmDiscardEdits(closeFileViewer)}
            style={styles.backBtn}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Back to file list"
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
          {editing ? (
            <Pressable
              style={[styles.miniPill, { borderColor: theme.accent, backgroundColor: theme.accent, opacity: savingFile || opBusy ? 0.55 : 1 }]}
              onPress={() => void handleSaveFile()}
              disabled={savingFile || opBusy}
            >
              <Text style={[styles.miniPillTxt, { color: theme.accentText }]}>
                {savingFile ? "Saving…" : "Save"}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              style={[styles.miniPill, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
              onPress={() => void handleCopy()}
            >
              <Text style={[styles.miniPillTxt, { color: theme.textSoft }]}>{copied ? "Copied" : "Copy"}</Text>
            </Pressable>
          )}
        </View>

        {/* Secondary Action Strip */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border, backgroundColor: theme.bgCard }}
          contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 6, gap: 6 }}
          {...HORIZONTAL_SWIPE_LOCK_PROPS}
        >
          {Boolean(fileData && !fileData.binary && !isImage && !loadingFile) && (
            <Pressable
              style={[styles.miniPill, { borderColor: editing ? theme.accent : theme.border, backgroundColor: editing ? theme.accentBg : theme.bgElevated }]}
              onPress={() => {
                if (editing) {
                  confirmDiscardEdits(() => {
                    setEditDraft(fileData?.content || "");
                    setEditing(false);
                  });
                } else {
                  setEditDraft(fileData?.content || "");
                  setEditing(true);
                }
              }}
            >
              <Text style={[styles.miniPillTxt, { color: editing ? theme.accent : theme.textSoft }]}>
                {editing ? "Cancel Edit" : "✎ Edit"}
              </Text>
            </Pressable>
          )}
          {isMarkdown && !editing && (
            <Pressable
              style={[styles.miniPill, { borderColor: mdPreview ? theme.accent : theme.border, backgroundColor: mdPreview ? theme.accentBg : theme.bgElevated }]}
              onPress={() => setMdPreview((v) => !v)}
            >
              <Text style={[styles.miniPillTxt, { color: mdPreview ? theme.accent : theme.textSoft }]}>
                {mdPreview ? "Code" : "Preview MD"}
              </Text>
            </Pressable>
          )}
          {onQuoteToChat && (
            <Pressable
              style={[styles.miniPill, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
              onPress={() => {
                const ref = highlightLine > 0 ? `@${selectedPath}#L${highlightLine}` : `@${selectedPath}`;
                onQuoteToChat(ref);
              }}
            >
              <Text style={[styles.miniPillTxt, { color: theme.accent }]}>
                Quote {highlightLine > 0 ? `L${highlightLine}` : "File"} →
              </Text>
            </Pressable>
          )}
          <Pressable
            style={[styles.miniPill, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
            onPress={() => void handleInspectFile()}
          >
            <Text style={[styles.miniPillTxt, { color: theme.textSoft }]}>
              {inspecting ? "…" : "Inspect"}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.miniPill, { borderColor: theme.border, backgroundColor: theme.bgElevated, opacity: opBusy ? 0.55 : 1 }]}
            disabled={opBusy}
            onPress={() => {
              setNewPathInput(selectedPath);
              setNewPathModal("rename");
            }}
          >
            <Text style={[styles.miniPillTxt, { color: theme.textSoft }]}>Rename</Text>
          </Pressable>
          <Pressable
            style={[styles.miniPill, { borderColor: theme.err, backgroundColor: theme.errBg, opacity: opBusy ? 0.55 : 1 }]}
            disabled={opBusy}
            onPress={handleDeleteFile}
          >
            <Text style={[styles.miniPillTxt, { color: theme.err }]}>Delete</Text>
          </Pressable>
        </ScrollView>

        {newPathModal === "rename" && (
          <View style={{ flexDirection: "row", gap: 6, padding: 10, borderBottomWidth: 1, borderBottomColor: theme.border, backgroundColor: theme.bgCard }}>
            <TextInput
              style={[styles.searchInput, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
              value={newPathInput}
              onChangeText={setNewPathInput}
              placeholder="New relative path…"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
            />
            <Pressable
              style={[styles.miniPill, { backgroundColor: theme.accent, borderColor: theme.accent, justifyContent: "center", opacity: opBusy ? 0.55 : 1 }]}
              disabled={opBusy}
              onPress={() => void handleFileOp()}
            >
              <Text style={[styles.miniPillTxt, { color: theme.accentText }]}>{opBusy ? "…" : "Apply"}</Text>
            </Pressable>
            <Pressable style={[styles.miniPill, { borderColor: theme.border, justifyContent: "center" }]} onPress={() => setNewPathModal(null)}>
              <Text style={[styles.miniPillTxt, { color: theme.textMuted }]}>✕</Text>
            </Pressable>
          </View>
        )}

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
        ) : inspectData ? (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 8 }}>
              <Text style={{ color: theme.accent, fontWeight: "700", fontSize: 13 }}>File Inspector</Text>
              <Pressable onPress={() => setInspectData(null)}>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>Close Inspector</Text>
              </Pressable>
            </View>
            <Text selectable style={{ fontFamily: MONO_FONT, fontSize: 11.5, color: theme.textSoft, lineHeight: 17 }}>
              {JSON.stringify(inspectData, null, 2).slice(0, 14000)}
            </Text>
          </ScrollView>
        ) : rawImgSrc ? (
          <View style={styles.center}>
            <Image source={rawImgSrc} style={{ width: "100%", height: 380 }} resizeMode="contain" />
          </View>
        ) : fileData?.binary ? (
          <View style={styles.center}>
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>Binary file ({fileData.size} bytes)</Text>
            <Pressable
              style={[styles.retryBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
              onPress={() => void handleInspectFile()}
            >
              <Text style={[styles.miniPillTxt, { color: theme.accent }]}>Inspect Archive / DB / Doc</Text>
            </Pressable>
          </View>
        ) : editing ? (
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            keyboardVerticalOffset={Platform.OS === "ios" ? insets.top + 96 : 0}
          >
            <TextInput
              style={{
                flex: 1,
                padding: 12,
                fontFamily: MONO_FONT,
                fontSize: 12,
                lineHeight: 19,
                color: theme.text,
                backgroundColor: theme.bgCode,
                textAlignVertical: "top",
              }}
              value={editDraft}
              onChangeText={setEditDraft}
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
            />
          </KeyboardAvoidingView>
        ) : mdPreview && fileData?.content ? (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14 }}>
            <MarkdownView text={fileData.content} host={host} />
          </ScrollView>
        ) : (
          <ScrollView
            horizontal
            scrollEnabled={codeCanvasWidth > winWidth}
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            onScrollBeginDrag={() => lockHorizontalSwipe(true)}
            onScrollEndDrag={() => lockHorizontalSwipe(false)}
            onMomentumScrollEnd={() => lockHorizontalSwipe(false)}
          >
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
      {!embedded && (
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
      )}

      <View style={[styles.searchWrap, { flexDirection: "row", gap: 6, alignItems: "center" }]}>
        <Pressable
          style={[
            styles.miniPill,
            {
              borderColor: browseMode === "files" ? theme.accent : theme.border,
              backgroundColor: browseMode === "files" ? theme.accentBg : theme.bgElevated,
            },
          ]}
          onPress={() => setBrowseMode("files")}
        >
          <Text style={[styles.miniPillTxt, { color: browseMode === "files" ? theme.accent : theme.textMuted }]}>
            Files
          </Text>
        </Pressable>
        <Pressable
          style={[
            styles.miniPill,
            {
              borderColor: browseMode === "search" ? theme.accent : theme.border,
              backgroundColor: browseMode === "search" ? theme.accentBg : theme.bgElevated,
            },
          ]}
          onPress={() => setBrowseMode("search")}
        >
          <Text style={[styles.miniPillTxt, { color: browseMode === "search" ? theme.accent : theme.textMuted }]}>
            Grep
          </Text>
        </Pressable>
        <TextInput
          style={[
            styles.searchInput,
            {
              flex: 1,
              backgroundColor: theme.bgInput,
              borderColor: theme.border,
              color: theme.text,
            },
          ]}
          placeholder={browseMode === "files" ? "Filter files…" : "Search code across repo…"}
          placeholderTextColor={theme.textDim}
          value={browseMode === "files" ? filter : contentQuery}
          onChangeText={browseMode === "files" ? setFilter : setContentQuery}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Pressable
          style={[styles.miniPill, { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated }]}
          onPress={() => {
            Alert.alert("New Item", "Create a file or directory", [
              {
                text: "New File",
                onPress: () => {
                  setNewPathInput("");
                  setNewPathModal("create_file");
                },
              },
              {
                text: "New Folder",
                onPress: () => {
                  setNewPathInput("");
                  setNewPathModal("create_dir");
                },
              },
              { text: "Cancel", style: "cancel" },
            ]);
          }}
        >
          <Text style={[styles.miniPillTxt, { color: theme.accent }]}>+ New</Text>
        </Pressable>
      </View>

      {(newPathModal === "create_file" || newPathModal === "create_dir") && (
        <View style={{ flexDirection: "row", gap: 6, paddingHorizontal: 14, paddingBottom: 8 }}>
          <TextInput
            style={[styles.searchInput, { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
            value={newPathInput}
            onChangeText={setNewPathInput}
            placeholder={newPathModal === "create_file" ? "src/newFile.ts" : "src/newFolder"}
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
            autoFocus
          />
          <Pressable
            style={[styles.miniPill, { backgroundColor: theme.accent, borderColor: theme.accent, justifyContent: "center", opacity: opBusy ? 0.55 : 1 }]}
            disabled={opBusy}
            onPress={() => void handleFileOp()}
          >
            <Text style={[styles.miniPillTxt, { color: theme.accentText }]}>{opBusy ? "…" : "Create"}</Text>
          </Pressable>
          <Pressable style={[styles.miniPill, { borderColor: theme.border, justifyContent: "center" }]} onPress={() => setNewPathModal(null)}>
            <Text style={[styles.miniPillTxt, { color: theme.textMuted }]}>✕</Text>
          </Pressable>
        </View>
      )}

      {browseMode === "search" ? (
        searching ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accent} />
          </View>
        ) : (
          <FlatList
            data={searchHits}
            keyExtractor={(item, idx) => `${item.path}:${item.line}:${idx}`}
            contentContainerStyle={styles.listContent}
            renderItem={({ item }) => (
              <Pressable
                style={[styles.fileRow, { borderBottomColor: theme.border }]}
                onPress={() => void openFile(item.path, item.line)}
              >
                <Text style={[styles.rowPath, { color: theme.accent }]} numberOfLines={1}>
                  {item.path}:{item.line}
                </Text>
                <Text style={[styles.rowName, { color: theme.textSoft, fontFamily: MONO_FONT, fontSize: 12 }]} numberOfLines={2}>
                  {item.text.trim()}
                </Text>
              </Pressable>
            )}
            ListEmptyComponent={
              <View style={styles.center}>
                <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                  {contentQuery.trim().length < 2
                    ? "Type at least 2 characters to search code."
                    : "No matches found."}
                </Text>
              </View>
            }
          />
        )
      ) : loadingTree ? (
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
});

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
