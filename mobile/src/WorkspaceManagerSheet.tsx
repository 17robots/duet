import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { normalizeWorkspaceSlug } from "@duet/core/triage";
import { duetApi } from "./api";
import { MONO_FONT, useTheme } from "./theme";
import type { DiscoveredProject, PairedHost } from "./types";
import { ChipPill, pressStyle, SheetModal } from "./ui";

export type WorkspaceManagerTab = "manage" | "open" | "create";

export interface WorkspaceManagerSheetProps {
  visible: boolean;
  host: PairedHost;
  initialTab?: WorkspaceManagerTab;
  focusWorkspace?: string;
  selectMode?: boolean;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  onClose: () => void;
  onAddOrSelectWorkspace: (name: string, dir: string, existingWs?: string) => void;
  onRenameWorkspace: (oldWs: string, nextName: string) => void;
  onSetWorkspaceDir: (ws: string, dir: string) => void;
  onMoveWorkspaceOrder: (ws: string, delta: -1 | 1) => void;
  onRemoveWorkspace: (ws: string) => void;
}

export const WorkspaceManagerSheet = memo(function WorkspaceManagerSheet({
  visible,
  host,
  initialTab = "manage",
  focusWorkspace = "",
  selectMode = false,
  workspaces,
  workspaceDirs,
  onClose,
  onAddOrSelectWorkspace,
  onRenameWorkspace,
  onSetWorkspaceDir,
  onMoveWorkspaceOrder,
  onRemoveWorkspace,
}: WorkspaceManagerSheetProps) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<WorkspaceManagerTab>(initialTab);

  // Open Existing tab state
  const [query, setQuery] = useState("");
  const [projects, setProjects] = useState<DiscoveredProject[]>([]);
  const [loading, setLoading] = useState(false);

  // Create New tab state
  const [newName, setNewName] = useState("");
  const [parentDir, setParentDir] = useState("");
  const [vcs, setVcs] = useState<"git" | "jj" | "none">("git");
  const [creating, setCreating] = useState(false);
  const [errMsg, setErrMsg] = useState("");

  // Manage tab inline edit state
  const [editingWs, setEditingWs] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDir, setEditDir] = useState("");
  const [confirmRemoveWs, setConfirmRemoveWs] = useState("");
  const discoverSeqRef = useRef(0);

  const existingByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const ws of workspaces) {
      const d = (workspaceDirs[ws] || "").replace(/\/+$/, "");
      if (d && d !== ".") map.set(d, ws);
    }
    return map;
  }, [workspaces, workspaceDirs]);

  const loadDiscover = useCallback(
    async (q: string) => {
      const seq = ++discoverSeqRef.current;
      setLoading(true);
      try {
        const res = await duetApi.projectsDiscover(host, q);
        if (seq !== discoverSeqRef.current) return;
        setProjects(res.projects ?? []);
        if (res.default_parent) {
          setParentDir((prev) => (prev.trim() ? prev : res.default_parent));
        }
      } catch {
        if (seq !== discoverSeqRef.current) return;
        setProjects([]);
      } finally {
        if (seq === discoverSeqRef.current) setLoading(false);
      }
    },
    [host],
  );

  useEffect(() => {
    if (!visible) return;
    setTab(initialTab);
    setErrMsg("");
    setQuery("");
    setNewName("");
    setEditingWs(null);
    setConfirmRemoveWs("");
    if (initialTab === "open" || initialTab === "create") {
      void loadDiscover("");
    }
  }, [visible, initialTab, loadDiscover]);

  useEffect(() => {
    if (!visible || tab !== "open") return;
    const t = setTimeout(() => {
      void loadDiscover(query);
    }, 150);
    return () => clearTimeout(t);
  }, [visible, tab, query, loadDiscover]);

  const handleOpenProject = useCallback(
    (proj: DiscoveredProject) => {
      const cleanPath = proj.path.replace(/\/+$/, "");
      const existingWs = existingByPath.get(cleanPath);
      void Haptics.selectionAsync();
      onAddOrSelectWorkspace(existingWs || proj.name, cleanPath, existingWs);
      onClose();
    },
    [existingByPath, onAddOrSelectWorkspace, onClose],
  );

  const handleOpenTypedPath = useCallback(() => {
    const raw = query.trim().replace(/\/+$/, "");
    if (!raw) return;
    const existingWs = existingByPath.get(raw);
    const base = raw.split("/").filter(Boolean).pop() || "project";
    void Haptics.selectionAsync();
    onAddOrSelectWorkspace(existingWs || base, raw, existingWs);
    onClose();
  }, [query, existingByPath, onAddOrSelectWorkspace, onClose]);

  const handleCreateProject = useCallback(async () => {
    const name = newName.trim();
    if (!name || creating) return;
    setErrMsg("");
    setCreating(true);
    try {
      const res = await duetApi.projectsCreate(host, {
        name,
        parent_dir: parentDir.trim(),
        vcs,
      });
      if (!res.ok) {
        setErrMsg(res.error || "Failed creating project");
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onAddOrSelectWorkspace(res.name || name, res.path || "");
      onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed creating project");
    } finally {
      setCreating(false);
    }
  }, [newName, parentDir, vcs, creating, host, onAddOrSelectWorkspace, onClose]);

  const commitInlineEdit = useCallback(
    (ws: string) => {
      const nextDir = editDir.trim();
      const nextSlug = normalizeWorkspaceSlug(editName);
      if (nextDir && nextDir !== (workspaceDirs[ws] || "")) {
        onSetWorkspaceDir(ws, nextDir);
      }
      if (nextSlug && nextSlug !== ws && nextSlug !== "home") {
        onRenameWorkspace(ws, nextSlug);
      }
      setEditingWs(null);
    },
    [editName, editDir, workspaceDirs, onSetWorkspaceDir, onRenameWorkspace],
  );

  const showTypedPathBtn = query.trim().startsWith("/") || query.trim().startsWith("~");

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ gap: 12, maxHeight: "86%" }}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.title, { color: theme.text }]}>
            {selectMode ? "Add Workspace" : "Workspaces"}
          </Text>
          <Text style={[styles.sub, { color: theme.textMuted }]} numberOfLines={1}>
            {host.name} · {workspaces.length} workspace{workspaces.length === 1 ? "" : "s"}
          </Text>
        </View>
        <Pressable
          hitSlop={8}
          onPress={onClose}
          style={[styles.closeBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
        >
          <Text style={[styles.closeTxt, { color: theme.textSoft }]}>Done</Text>
        </Pressable>
      </View>

      <View style={styles.tabsRow}>
        {(
          [
            { id: "open", label: "Open Existing" },
            { id: "create", label: "Create New" },
            { id: "manage", label: "Manage" },
          ] as const
        ).map((t) => (
          <ChipPill
            key={t.id}
            label={t.label}
            active={tab === t.id}
            size="sm"
            haptic
            onPress={() => {
              setErrMsg("");
              setTab(t.id);
              if (t.id === "open" || (t.id === "create" && !parentDir.trim())) {
                void loadDiscover(t.id === "open" ? query : "");
              }
            }}
          />
        ))}
      </View>

      {tab === "open" && (
        <View style={{ gap: 10, flexShrink: 1 }}>
          <View style={styles.searchRow}>
            <TextInput
              style={[
                styles.input,
                styles.monoInput,
                {
                  flex: 1,
                  color: theme.text,
                  borderColor: theme.borderStrong,
                  backgroundColor: theme.bgCard,
                },
              ]}
              placeholder="Filter repos or enter path (~/projects/…)"
              placeholderTextColor={theme.textDim}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              onSubmitEditing={() => {
                if (showTypedPathBtn) {
                  handleOpenTypedPath();
                } else if (projects[0]) {
                  handleOpenProject(projects[0]);
                }
              }}
            />
            {showTypedPathBtn && (
              <Pressable
                style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                onPress={handleOpenTypedPath}
              >
                <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>
                  {selectMode ? "Select" : "Add"}
                </Text>
              </Pressable>
            )}
          </View>

          <ScrollView
            style={{ maxHeight: 320 }}
            contentContainerStyle={{ gap: 6, paddingBottom: 8 }}
            keyboardShouldPersistTaps="handled"
          >
            {loading && projects.length === 0 ? (
              <View style={styles.emptyBox}>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                  Scanning folders on {host.name}…
                </Text>
              </View>
            ) : projects.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                  No matching repos found. Enter a full path above or switch to Create New.
                </Text>
              </View>
            ) : (
              projects.map((proj) => {
                const cleanPath = proj.path.replace(/\/+$/, "");
                const existingWs = existingByPath.get(cleanPath);
                return (
                  <Pressable
                    key={proj.path}
                    style={({ pressed }) => [
                      styles.projRow,
                      {
                        borderColor: theme.border,
                        backgroundColor: theme.bgCard,
                      },
                      pressStyle(pressed, 0.98),
                    ]}
                    onPress={() => handleOpenProject(proj)}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.projName, { color: theme.text }]} numberOfLines={1}>
                        {proj.name}
                      </Text>
                      <Text style={[styles.projPath, { color: theme.textMuted }]} numberOfLines={1}>
                        {proj.path}
                      </Text>
                    </View>
                    {proj.vcs ? (
                      <View style={[styles.badge, { borderColor: theme.border }]}>
                        <Text style={[styles.badgeTxt, { color: theme.textMuted }]}>{proj.vcs}</Text>
                      </View>
                    ) : null}
                    {existingWs ? (
                      <View
                        style={[
                          styles.badge,
                          { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                        ]}
                      >
                        <Text style={[styles.badgeTxt, { color: theme.accent }]}>/{existingWs}</Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      )}

      {tab === "create" && (
        <ScrollView
          style={{ maxHeight: 340 }}
          contentContainerStyle={{ gap: 10, paddingBottom: 8 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.field}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Project name</Text>
            <TextInput
              style={[
                styles.input,
                {
                  color: theme.text,
                  borderColor: theme.borderStrong,
                  backgroundColor: theme.bgCard,
                },
              ]}
              placeholder="my-app"
              placeholderTextColor={theme.textDim}
              value={newName}
              onChangeText={setNewName}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          <View style={styles.field}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Parent folder</Text>
            <TextInput
              style={[
                styles.input,
                styles.monoInput,
                {
                  color: theme.text,
                  borderColor: theme.borderStrong,
                  backgroundColor: theme.bgCard,
                },
              ]}
              placeholder="~/projects"
              placeholderTextColor={theme.textDim}
              value={parentDir}
              onChangeText={setParentDir}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          <View style={styles.field}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Initialize VCS</Text>
            <View style={styles.tabsRow}>
              {(
                [
                  { id: "git", label: "Git" },
                  { id: "jj", label: "Jujutsu (jj)" },
                  { id: "none", label: "None" },
                ] as const
              ).map((opt) => (
                <ChipPill
                  key={opt.id}
                  label={opt.label}
                  active={vcs === opt.id}
                  size="sm"
                  haptic
                  onPress={() => setVcs(opt.id)}
                />
              ))}
            </View>
          </View>

          {errMsg ? (
            <Text style={[styles.errTxt, { color: theme.err }]}>{errMsg}</Text>
          ) : null}

          <Pressable
            disabled={!newName.trim() || creating}
            style={({ pressed }) => [
              styles.submitBtn,
              {
                backgroundColor: theme.accent,
                opacity: !newName.trim() || creating ? 0.45 : 1,
              },
              pressStyle(pressed, 0.98),
            ]}
            onPress={() => void handleCreateProject()}
          >
            <Text style={[styles.submitBtnTxt, { color: theme.accentText }]}>
              {creating
                ? "Creating…"
                : selectMode
                  ? "Create & Select Workspace"
                  : "Create Workspace"}
            </Text>
          </Pressable>
        </ScrollView>
      )}

      {tab === "manage" && (
        <ScrollView
          style={{ maxHeight: 360 }}
          contentContainerStyle={{ gap: 8, paddingBottom: 8 }}
          keyboardShouldPersistTaps="handled"
        >
          {workspaces.map((ws, idx) => {
            const isHome = ws === "home";
            const isEditing = editingWs === ws;
            const isFocused = Boolean(focusWorkspace && focusWorkspace === ws);
            const dir = workspaceDirs[ws] || "";
            const canMoveUp = !isHome && idx > (workspaces[0] === "home" ? 1 : 0);
            const canMoveDown = !isHome && idx < workspaces.length - 1;
            const isConfirming = confirmRemoveWs === ws;

            return (
              <View
                key={ws}
                style={[
                  styles.wsCard,
                  {
                    borderColor: isEditing || isFocused ? theme.accentBorder : theme.border,
                    backgroundColor: isFocused && !isEditing ? theme.accentBg : theme.bgCard,
                  },
                ]}
              >
                <View style={styles.wsCardTop}>
                  <Pressable
                    disabled={!selectMode || isEditing}
                    style={{ flex: 1, gap: 2 }}
                    onPress={() => {
                      if (!selectMode || isEditing) return;
                      void Haptics.selectionAsync();
                      onAddOrSelectWorkspace(ws, dir, ws);
                      onClose();
                    }}
                  >
                    <Text style={[styles.wsName, { color: theme.text }]} numberOfLines={1}>
                      {isHome ? "Home" : `/${ws}`}
                    </Text>
                    <Text style={[styles.wsDir, { color: theme.textMuted }]} numberOfLines={1}>
                      {isHome ? "Project-free scratch & general chats" : dir || ". (server root)"}
                    </Text>
                  </Pressable>

                  {!isHome && (
                    <View style={styles.wsBtns}>
                      <Pressable
                        disabled={!canMoveUp}
                        hitSlop={4}
                        style={[styles.miniIconBtn, { opacity: canMoveUp ? 1 : 0.3 }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onMoveWorkspaceOrder(ws, -1);
                        }}
                      >
                        <Text style={[styles.miniIconTxt, { color: theme.textSoft }]}>↑</Text>
                      </Pressable>
                      <Pressable
                        disabled={!canMoveDown}
                        hitSlop={4}
                        style={[styles.miniIconBtn, { opacity: canMoveDown ? 1 : 0.3 }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onMoveWorkspaceOrder(ws, 1);
                        }}
                      >
                        <Text style={[styles.miniIconTxt, { color: theme.textSoft }]}>↓</Text>
                      </Pressable>
                      <Pressable
                        hitSlop={4}
                        style={[
                          styles.miniPillBtn,
                          {
                            borderColor: isEditing ? theme.accent : theme.border,
                            backgroundColor: isEditing ? theme.accentBg : "transparent",
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          if (isEditing) {
                            setEditingWs(null);
                          } else {
                            setEditingWs(ws);
                            setEditName(ws);
                            setEditDir(dir);
                            setConfirmRemoveWs("");
                          }
                        }}
                      >
                        <Text
                          style={[
                            styles.miniPillTxt,
                            { color: isEditing ? theme.accent : theme.textSoft },
                          ]}
                        >
                          {isEditing ? "Cancel" : "Edit"}
                        </Text>
                      </Pressable>
                      {workspaces.length > 1 && (
                        <Pressable
                          hitSlop={4}
                          style={[
                            styles.miniPillBtn,
                            {
                              borderColor: isConfirming ? theme.err : theme.border,
                              backgroundColor: isConfirming ? "rgba(251,113,133,0.16)" : "transparent",
                            },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            if (!isConfirming) {
                              setConfirmRemoveWs(ws);
                              return;
                            }
                            setConfirmRemoveWs("");
                            onRemoveWorkspace(ws);
                          }}
                        >
                          <Text
                            style={[
                              styles.miniPillTxt,
                              { color: isConfirming ? theme.err : theme.textMuted },
                            ]}
                          >
                            {isConfirming ? "Confirm?" : "×"}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>

                {isEditing && !isHome && (
                  <View style={[styles.editBox, { borderTopColor: theme.border }]}>
                    <TextInput
                      style={[
                        styles.input,
                        styles.monoInput,
                        {
                          color: theme.text,
                          borderColor: theme.borderStrong,
                          backgroundColor: theme.bg,
                        },
                      ]}
                      placeholder="Workspace name"
                      placeholderTextColor={theme.textDim}
                      value={editName}
                      onChangeText={setEditName}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <TextInput
                      style={[
                        styles.input,
                        styles.monoInput,
                        {
                          color: theme.text,
                          borderColor: theme.borderStrong,
                          backgroundColor: theme.bg,
                        },
                      ]}
                      placeholder="Project directory"
                      placeholderTextColor={theme.textDim}
                      value={editDir}
                      onChangeText={setEditDir}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <Pressable
                      style={[styles.primaryBtn, { backgroundColor: theme.accent, alignSelf: "flex-end" }]}
                      onPress={() => commitInlineEdit(ws)}
                    >
                      <Text style={[styles.primaryBtnTxt, { color: theme.accentText }]}>Save</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            );
          })}
        </ScrollView>
      )}
    </SheetModal>
  );
});

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  sub: {
    fontSize: 12,
  },
  closeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  closeTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  tabsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  input: {
    height: 38,
    paddingHorizontal: 11,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 13.5,
  },
  monoInput: {
    fontFamily: MONO_FONT,
    fontSize: 12.5,
  },
  primaryBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnTxt: {
    fontSize: 13,
    fontWeight: "600",
  },
  submitBtn: {
    height: 42,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  submitBtnTxt: {
    fontSize: 14,
    fontWeight: "600",
  },
  emptyBox: {
    paddingVertical: 24,
    paddingHorizontal: 12,
    alignItems: "center",
    gap: 8,
  },
  emptyTxt: {
    fontSize: 12.5,
    textAlign: "center",
    lineHeight: 18,
  },
  projRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 11,
    borderWidth: 1,
  },
  projName: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  projPath: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeTxt: {
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    fontWeight: "600",
  },
  field: {
    gap: 5,
  },
  fieldLabel: {
    fontSize: 11.5,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  errTxt: {
    fontSize: 12.5,
  },
  wsCard: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
  },
  wsCardTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  wsName: {
    fontSize: 13.5,
    fontWeight: "600",
    fontFamily: MONO_FONT,
  },
  wsDir: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
  },
  wsBtns: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  miniIconBtn: {
    width: 26,
    height: 26,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  miniIconTxt: {
    fontSize: 13,
    fontWeight: "600",
  },
  miniPillBtn: {
    height: 26,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  miniPillTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  editBox: {
    padding: 10,
    gap: 8,
    borderTopWidth: 1,
  },
});
