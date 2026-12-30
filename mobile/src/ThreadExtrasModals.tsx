import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { duetApi } from "./api";
import { formatRunStatusLabel } from "./runFilters";
import { MONO_FONT, type ThemePalette, useTheme } from "./theme";
import { parseUserTextAndImages, resolveStepUserPrompt } from "./threadUtils";
import type {
  BoardNoteRecord,
  ConnectionRecord,
  KnowledgeListResponse,
  PairedHost,
  ProviderStatus,
  RunRecord,
  SettleInfoResponse,
  StepRecord,
  ThreadGroupRecord,
} from "./types";
import { fmtTokens, fmtUsd, pressStyle, SheetHeader, SheetModal, StatusDot } from "./ui";

function useExtrasStyles() {
  const { theme } = useTheme();
  const s = useMemo(() => makeStyles(theme), [theme]);
  return { theme, s };
}

function ModalChip({
  label,
  active = false,
  disabled = false,
  onPress,
  s,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
  s: ReturnType<typeof makeStyles>;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [[s.chip, active && s.chipOn], pressStyle(pressed)]}
    >
      <Text style={[s.chipTxt, active && s.chipTxtOn]}>{label}</Text>
    </Pressable>
  );
}

// ============================================================
// 1. SETTLE SHEET MODAL (with diffstat, commit, worktree cleanup, note)
// ============================================================

export function SettleSheetModal({
  visible,
  host,
  run,
  onClose,
  onSettled,
}: {
  visible: boolean;
  host: PairedHost;
  run: RunRecord | null;
  onClose: () => void;
  onSettled: () => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [info, setInfo] = useState<SettleInfoResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [commitMsg, setCommitMsg] = useState("");
  const [genMsg, setGenMsg] = useState(false);
  const [cleanupWt, setCleanupWt] = useState(false);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState("");

  const runId = run?.id || "";
  const runWtPath = run?.worktree_path || "";
  useEffect(() => {
    if (!visible || !runId) return;
    let cancelled = false;
    setErr("");
    setCommitMsg("");
    setNote("");
    // Preserve git worktree by default; deleting a worktree requires explicit opt-in + confirmation
    setCleanupWt(false);
    setLoading(true);
    void duetApi
      .settleInfo(host, runId)
      .then((res) => {
        if (cancelled) return;
        setInfo(res);
      })
      .catch(() => {
        if (!cancelled) setInfo(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, host.id, runId]);

  const handleAiCommitMsg = async () => {
    if (!info?.cwd && !run?.cwd) return;
    setGenMsg(true);
    try {
      const res = await duetApi.gitCommitMessage(host, info?.cwd || run?.cwd || ".");
      if (res.ok && res.message) setCommitMsg(res.message.trim());
    } catch {
      // ignore
    } finally {
      setGenMsg(false);
    }
  };

  const executeSettle = async (deleteWorktree: boolean) => {
    if (!run || submitting) return;
    setSubmitting(true);
    setErr("");
    try {
      const res = await duetApi.settleRun(host, run.id, {
        note: note.trim(),
        cleanup_worktree: deleteWorktree,
        commit_message: commitMsg.trim(),
      });
      if (!res.ok) {
        setErr(res.error || "Could not settle thread");
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
      onSettled();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Settle failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSettle = () => {
    if (!run || submitting) return;
    if (cleanupWt && (info?.worktree_path || run.worktree_path)) {
      const branch = info?.branch || run.worktree_branch || "worktree";
      const dirtyWarn =
        info?.has_changes && !commitMsg.trim()
          ? ` Warning: ${info.changed_count} uncommitted file${info.changed_count === 1 ? "" : "s"} will be permanently lost.`
          : " Any uncommitted changes in this worktree will be permanently lost.";
      Alert.alert(
        "Delete Git Worktree?",
        `Settling will permanently delete worktree "${branch}" (${info?.worktree_path || run.worktree_path}).${dirtyWarn}`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Settle & Delete",
            style: "destructive",
            onPress: () => void executeSettle(true),
          },
        ],
      );
      return;
    }
    void executeSettle(false);
  };

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ maxHeight: "85%" }}>
      <SheetHeader title="Settle Thread" onClose={onClose} />
      <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
        {loading ? (
          <ActivityIndicator color={theme.accent} style={{ marginVertical: 20 }} />
        ) : info ? (
          <View style={s.card}>
            <Text style={s.cardLabel}>
              {info.vcs_kind || "git"} · {info.branch || "working tree"}
            </Text>
            <Text style={s.cardMeta}>
              {info.has_changes
                ? `${info.changed_count} changed file${info.changed_count === 1 ? "" : "s"}`
                : "Working tree is clean"}
            </Text>
            {info.diff_stat ? <Text style={s.monoSmall}>{info.diff_stat}</Text> : null}
          </View>
        ) : null}

        {info?.has_changes ? (
          <View style={s.field}>
            <View style={s.fieldRow}>
              <Text style={s.label}>Commit changes before settling (optional)</Text>
              <Pressable onPress={() => void handleAiCommitMsg()} style={({ pressed }) => [s.miniBtn, pressStyle(pressed)]}>
                <Text style={s.miniBtnTxt}>{genMsg ? "…" : "AI Msg"}</Text>
              </Pressable>
            </View>
            <TextInput
              style={s.input}
              value={commitMsg}
              onChangeText={setCommitMsg}
              placeholder="Leave blank to skip commit…"
              placeholderTextColor={theme.textDim}
            />
          </View>
        ) : null}

        {info?.worktree_path || run?.worktree_path ? (
          <View style={s.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={s.label}>Clean up isolated worktree</Text>
              <Text style={s.subLabel} numberOfLines={1}>
                {info?.worktree_path || run?.worktree_path}
              </Text>
            </View>
            <Switch value={cleanupWt} onValueChange={setCleanupWt} />
          </View>
        ) : null}

        <View style={s.field}>
          <Text style={s.label}>Settle note (optional)</Text>
          <TextInput
            style={s.input}
            value={note}
            onChangeText={setNote}
            placeholder="Outcome, PR link, or summary…"
            placeholderTextColor={theme.textDim}
          />
        </View>

        {err ? <Text style={s.errTxt}>{err}</Text> : null}

        <Pressable
          onPress={handleSettle}
          disabled={submitting}
          style={({ pressed }) => [[s.primaryBtn, submitting && { opacity: 0.5 }], pressStyle(pressed)]}
        >
          <Text style={s.primaryBtnTxt}>{submitting ? "Settling…" : "✓ Settle Thread"}</Text>
        </Pressable>
      </ScrollView>
    </SheetModal>
  );
}

// ============================================================
// 2. DELEGATE SUBAGENT MODAL
// ============================================================

export function DelegateSubagentModal({
  visible,
  host,
  parentRun,
  providers,
  defaultProvider,
  onClose,
  onDelegated,
}: {
  visible: boolean;
  host: PairedHost;
  parentRun: RunRecord | null;
  providers: ProviderStatus[];
  defaultProvider: string;
  onClose: () => void;
  onDelegated: (childRunId: string) => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [role, setRole] = useState("Researcher");
  const [prompt, setPrompt] = useState("");
  const [provider, setProvider] = useState(defaultProvider);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [useWorktree, setUseWorktree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const defaultProvRef = useRef(defaultProvider);
  defaultProvRef.current = defaultProvider;
  const providersRef = useRef(providers);
  providersRef.current = providers;
  useEffect(() => {
    if (!visible) return;
    setProvider(defaultProvRef.current || providersRef.current[0]?.id || "claude");
    setModel("");
    setEffort("");
    setErr("");
  }, [visible]);

  const submit = async () => {
    if (!parentRun || !prompt.trim() || busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await duetApi.delegateRun(host, parentRun.id, {
        role: role.trim() || "Worker",
        prompt: prompt.trim(),
        provider,
        model: model.trim(),
        use_worktree: useWorktree,
        effort,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const newId = res.run?.id || (res as { run_id?: string }).run_id || "";
      setPrompt("");
      onClose();
      if (newId) onDelegated(newId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delegation failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ maxHeight: "88%" }}>
      <SheetHeader title="Delegate Subagent" onClose={onClose} closeLabel="Close" />
      <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
        <View style={s.field}>
          <Text style={s.label}>Role</Text>
          <View style={s.chipWrap}>
            {["Researcher", "Implementer", "Reviewer", "Tester"].map((r) => (
              <ModalChip key={r} label={r} active={role === r} onPress={() => setRole(r)} s={s} />
            ))}
          </View>
          <TextInput
            style={[s.input, { marginTop: 6 }]}
            value={role}
            onChangeText={setRole}
            placeholder="Custom role title…"
            placeholderTextColor={theme.textDim}
          />
        </View>

        <View style={s.field}>
          <Text style={s.label}>Task Prompt</Text>
          <TextInput
            style={[s.input, s.textarea]}
            value={prompt}
            onChangeText={setPrompt}
            placeholder="Describe what the subagent should investigate or build…"
            placeholderTextColor={theme.textDim}
            multiline
          />
        </View>

        <View style={s.field}>
          <Text style={s.label}>Provider</Text>
          <View style={s.chipWrap}>
            {providers.map((p) => (
              <ModalChip
                key={p.id}
                label={p.label || p.id}
                active={provider === p.id}
                onPress={() => setProvider(p.id)}
                s={s}
              />
            ))}
          </View>
        </View>

        <View style={s.field}>
          <Text style={s.label}>Model override (optional)</Text>
          <TextInput
            style={s.input}
            value={model}
            onChangeText={setModel}
            placeholder="Leave empty for provider default"
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
          />
        </View>

        <View style={s.field}>
          <Text style={s.label}>Reasoning Effort</Text>
          <View style={s.chipWrap}>
            {["", "low", "medium", "high", "max"].map((ef) => (
              <ModalChip
                key={ef || "default"}
                label={ef || "default"}
                active={effort === ef}
                onPress={() => setEffort(ef)}
                s={s}
              />
            ))}
          </View>
        </View>

        <View style={s.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.label}>Isolated Git Worktree</Text>
            <Text style={s.subLabel}>Run in its own worktree branch to avoid conflicts</Text>
          </View>
          <Switch value={useWorktree} onValueChange={setUseWorktree} />
        </View>

        {err ? <Text style={s.errTxt}>{err}</Text> : null}

        <Pressable
          onPress={() => void submit()}
          disabled={busy || !prompt.trim()}
          style={({ pressed }) => [s.primaryBtn, (busy || !prompt.trim()) && { opacity: 0.45 }, pressStyle(pressed)]}
        >
          <Text style={s.primaryBtnTxt}>{busy ? "Launching…" : "Spawn Subagent"}</Text>
        </Pressable>
      </ScrollView>
    </SheetModal>
  );
}

// ============================================================
// 3. BLACKBOARD, MEMORY & KNOWLEDGE DRAWER MODAL
// ============================================================

export function BlackboardMemoryModal({
  visible,
  host,
  runId,
  workspace,
  dir,
  onClose,
}: {
  visible: boolean;
  host: PairedHost;
  runId: string | null;
  workspace: string;
  dir: string;
  onClose: () => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [tab, setTab] = useState<"board" | "memory" | "docs">("board");
  const [notes, setNotes] = useState<BoardNoteRecord[]>([]);
  const [topic, setTopic] = useState("note");
  const [noteBody, setNoteBody] = useState("");
  const [memoryText, setMemoryText] = useState("");
  const [savedMemoryText, setSavedMemoryText] = useState("");
  const [knowledge, setKnowledge] = useState<KnowledgeListResponse | null>(null);
  const [selectedDocIdx, setSelectedDocIdx] = useState(0);
  const [docContent, setDocContent] = useState("");
  const [savedDocContent, setSavedDocContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const boardDirty = noteBody.trim().length > 0;
  const memoryDirty = memoryText !== savedMemoryText;
  const docDirty = docContent !== savedDocContent;
  const isAnyDirty = boardDirty || memoryDirty || docDirty;

  const loadAll = useCallback(async () => {
    setLoading(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      const [bRes, kRes] = await Promise.all([
        runId ? duetApi.runBoardList(host, runId).catch(() => []) : Promise.resolve([]),
        duetApi.knowledgeGet(host, dir || ".", workspace || "home").catch(() => null),
      ]);
      setNotes(Array.isArray(bRes) ? bRes : []);
      if (kRes) {
        setKnowledge(kRes);
        const memVal = kRes.memory?.content || "";
        setMemoryText(memVal);
        setSavedMemoryText(memVal);
        const firstDoc = kRes.docs?.[0];
        if (firstDoc) {
          setSelectedDocIdx(0);
          const firstContent = firstDoc.content || "";
          setDocContent(firstContent);
          setSavedDocContent(firstContent);
        } else {
          setSelectedDocIdx(0);
          setDocContent("");
          setSavedDocContent("");
        }
      } else {
        const mem = await duetApi.memoryGet(host, workspace || "home").catch(() => null);
        if (mem) {
          const memVal = mem.content || "";
          setMemoryText(memVal);
          setSavedMemoryText(memVal);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [host, runId, dir, workspace]);

  useEffect(() => {
    if (visible) {
      setTab(runId ? "board" : "memory");
      setNoteBody("");
      setStatusMsg("");
      setErrorMsg("");
      void loadAll();
    }
  }, [visible, runId, loadAll]);

  const confirmDiscard = (message: string, onDiscard: () => void) => {
    Alert.alert("Discard Unsaved Changes?", message, [
      { text: "Keep Editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: onDiscard },
    ]);
  };

  const requestClose = () => {
    if (!isAnyDirty) {
      onClose();
      return;
    }
    confirmDiscard("You have unsaved edits. Discard them and close?", () => {
      setNoteBody("");
      setMemoryText(savedMemoryText);
      setDocContent(savedDocContent);
      setStatusMsg("");
      setErrorMsg("");
      onClose();
    });
  };

  const requestTabSwitch = (nextTab: "board" | "memory" | "docs") => {
    if (nextTab === tab) return;
    const currentDirty =
      (tab === "board" && boardDirty) ||
      (tab === "memory" && memoryDirty) ||
      (tab === "docs" && docDirty);
    if (!currentDirty) {
      setTab(nextTab);
      return;
    }
    confirmDiscard("You have unsaved edits on this tab. Discard them before switching?", () => {
      if (tab === "board") setNoteBody("");
      else if (tab === "memory") setMemoryText(savedMemoryText);
      else if (tab === "docs") setDocContent(savedDocContent);
      setStatusMsg("");
      setErrorMsg("");
      setTab(nextTab);
    });
  };

  const requestDocSwitch = (nextIdx: number) => {
    if (nextIdx === selectedDocIdx) return;
    const nextDoc = knowledge?.docs?.[nextIdx];
    if (!nextDoc) return;
    const applySwitch = () => {
      const nextContent = nextDoc.content || "";
      setSelectedDocIdx(nextIdx);
      setDocContent(nextContent);
      setSavedDocContent(nextContent);
      setStatusMsg("");
      setErrorMsg("");
    };
    if (!docDirty) {
      applySwitch();
      return;
    }
    confirmDiscard("Switching documents will discard your unsaved edits.", applySwitch);
  };

  const handlePostNote = async () => {
    if (!runId || !noteBody.trim() || saving) return;
    setSaving(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      const created = await duetApi.runBoardPost(host, runId, {
        author: "user",
        topic: topic.trim() || "note",
        content: noteBody.trim(),
      });
      setNotes((prev) => [created, ...prev]);
      setNoteBody("");
      setStatusMsg("Posted to blackboard");
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Post failed");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMemory = async () => {
    if (saving) return;
    setSaving(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      await duetApi.memorySave(host, {
        workspace: workspace || "home",
        cwd: dir || ".",
        content: memoryText,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setSavedMemoryText(memoryText);
      setStatusMsg("Project memory saved");
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDoc = async () => {
    const doc = knowledge?.docs?.[selectedDocIdx];
    if (!doc || saving) return;
    setSaving(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      const res = await duetApi.knowledgeSave(host, {
        workspace: workspace || "home",
        dir: dir || ".",
        path: doc.path,
        content: docContent,
      });
      if (!res.ok) throw new Error(res.error || "Save failed");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setSavedDocContent(docContent);
      setKnowledge((prev) =>
        prev
          ? {
              ...prev,
              docs: prev.docs.map((d, idx) =>
                idx === selectedDocIdx ? { ...d, content: docContent, exists: true } : d,
              ),
            }
          : prev,
      );
      setStatusMsg(`Saved ${doc.label}`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      beforeClose={() => {
        if (!isAnyDirty) return true;
        requestClose();
        return false;
      }}
      sheetStyle={{ maxHeight: "90%" }}
    >
      <SheetHeader title="Blackboard & Knowledge" onClose={requestClose} />

      <View style={s.tabBar}>
        {(
          [
            ...(runId ? [{ id: "board" as const, label: `Board (${notes.length})` }] : []),
            { id: "memory" as const, label: "Memory" },
            {
              id: "docs" as const,
              label: `Docs & Skills (${(knowledge?.docs?.length ?? 0) + (knowledge?.skills?.length ?? 0)})`,
            },
          ]
        ).map((t) => (
          <Pressable
            key={t.id}
            onPress={() => requestTabSwitch(t.id)}
            style={({ pressed }) => [[s.tabBtn, tab === t.id && s.tabBtnOn], pressStyle(pressed)]}
          >
            <Text style={[s.tabTxt, tab === t.id && s.tabTxtOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      {errorMsg ? (
        <View
          style={{
            marginHorizontal: 16,
            marginTop: 8,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.err,
            backgroundColor: theme.errBg,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, fontWeight: "600", color: theme.err }}>
            {errorMsg}
          </Text>
          <Pressable hitSlop={8} onPress={() => setErrorMsg("")}>
            <Text style={{ fontSize: 13, fontWeight: "700", color: theme.err }}>✕</Text>
          </Pressable>
        </View>
      ) : statusMsg ? (
        <Text style={[s.subLabel, { paddingHorizontal: 16, paddingTop: 6, color: theme.ok }]}>
          {statusMsg}
        </Text>
      ) : null}

      <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
        {loading ? (
          <ActivityIndicator color={theme.accent} style={{ marginVertical: 20 }} />
        ) : tab === "board" && runId ? (
          <>
            <View style={s.card}>
              <Text style={s.cardLabel}>Post a shared note for agents</Text>
              <View style={[s.chipWrap, { marginBottom: 6 }]}>
                {["note", "decision", "warning", "finding"].map((t) => (
                  <ModalChip key={t} label={t} active={topic === t} onPress={() => setTopic(t)} s={s} />
                ))}
              </View>
              <TextInput
                style={[s.input, s.textarea]}
                value={noteBody}
                onChangeText={setNoteBody}
                placeholder="Share a constraint, decision, or clue with all workers…"
                placeholderTextColor={theme.textDim}
                multiline
              />
              <Pressable
                onPress={() => void handlePostNote()}
                disabled={saving || !noteBody.trim()}
                style={({ pressed }) => [s.primaryBtn, { marginTop: 8 }, !noteBody.trim() && { opacity: 0.45 }, pressStyle(pressed)]}
              >
                <Text style={s.primaryBtnTxt}>{saving ? "Posting…" : "Post to Board"}</Text>
              </Pressable>
            </View>
            {notes.length === 0 ? (
              <Text style={s.emptyTxt}>No blackboard notes on this thread yet.</Text>
            ) : (
              notes.map((n) => (
                <View key={n.id} style={s.card}>
                  <View style={s.fieldRow}>
                    <Text style={s.cardLabel}>
                      {n.author || "agent"} · #{n.topic || "note"}
                    </Text>
                    <Text style={s.subLabel}>
                      {n.created_at ? new Date(n.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
                    </Text>
                  </View>
                  <Text style={s.bodyTxt}>{n.content}</Text>
                  {n.files ? <Text style={s.monoSmall}>{n.files}</Text> : null}
                </View>
              ))
            )}
          </>
        ) : tab === "memory" ? (
          <View style={s.field}>
            <Text style={s.label}>Workspace Memory ({workspace || "home"})</Text>
            <Text style={s.subLabel}>Persistent facts injected into future threads for this project.</Text>
            <TextInput
              style={[s.input, { minHeight: 220, textAlignVertical: "top", marginTop: 8 }]}
              value={memoryText}
              onChangeText={setMemoryText}
              multiline
              placeholder="Write architecture notes, conventions, commands…"
              placeholderTextColor={theme.textDim}
            />
            <Pressable
              onPress={() => void handleSaveMemory()}
              disabled={saving}
              style={({ pressed }) => [[s.primaryBtn, { marginTop: 10 }], pressStyle(pressed)]}
            >
              <Text style={s.primaryBtnTxt}>{saving ? "Saving…" : "Save Memory"}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {knowledge?.docs && knowledge.docs.length > 0 ? (
              <View style={s.field}>
                <Text style={s.label}>Project Rules Docs (AGENTS.md / CLAUDE.md)</Text>
                <View style={s.chipWrap}>
                  {knowledge.docs.map((d, i) => (
                    <ModalChip
                      key={d.id || d.path}
                      label={`${d.label}${d.exists ? "" : " (new)"}`}
                      active={selectedDocIdx === i}
                      onPress={() => requestDocSwitch(i)}
                      s={s}
                    />
                  ))}
                </View>
                <TextInput
                  style={[s.input, { minHeight: 180, textAlignVertical: "top", marginTop: 8, fontFamily: MONO_FONT, fontSize: 12 }]}
                  value={docContent}
                  onChangeText={setDocContent}
                  multiline
                  placeholder="Edit project rules file…"
                  placeholderTextColor={theme.textDim}
                />
                <Pressable
                  onPress={() => void handleSaveDoc()}
                  disabled={saving}
                  style={({ pressed }) => [[s.primaryBtn, { marginTop: 8 }], pressStyle(pressed)]}
                >
                  <Text style={s.primaryBtnTxt}>{saving ? "Saving…" : "Save Doc"}</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={s.field}>
              <Text style={s.label}>Discovered Skills ({knowledge?.skills?.length ?? 0})</Text>
              {(knowledge?.skills ?? []).length === 0 ? (
                <Text style={s.emptyTxt}>No repo or global skills discovered.</Text>
              ) : (
                (knowledge?.skills ?? []).map((sk) => (
                  <View key={`${sk.source}:${sk.name}`} style={s.card}>
                    <Text style={s.cardLabel}>/{sk.name}</Text>
                    {sk.description ? <Text style={s.subLabel}>{sk.description}</Text> : null}
                    <Text style={s.monoSmall}>{sk.source}</Text>
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>
    </SheetModal>
  );
}

// ============================================================
// 4. CONTEXT & TOKEN USAGE + CUSTOM COMPACT MODAL
// ============================================================

export function ContextUsageModal({
  visible,
  host,
  run,
  onClose,
  onCompacted,
}: {
  visible: boolean;
  host: PairedHost;
  run: RunRecord | null;
  onClose: () => void;
  onCompacted: () => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState(false);

  const ctxTok = run?.context_tokens ?? ((run?.input_tokens ?? 0) + (run?.output_tokens ?? 0));
  const ctxCap = 200_000;
  const pct = Math.min(100, Math.round((ctxTok / ctxCap) * 100));

  const runCompact = async () => {
    if (!run || busy) return;
    setBusy(true);
    try {
      await duetApi.compactRun(host, run.id, focus.trim());
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setFocus("");
      onClose();
      onCompacted();
    } catch (e) {
      Alert.alert("Compact failed", e instanceof Error ? e.message : "Could not compact");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ maxHeight: "78%" }}>
      <SheetHeader title="Context & Thread Usage" onClose={onClose} />
      <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
        {run ? (
          <>
            <View style={s.card}>
              <View style={s.fieldRow}>
                <Text style={s.cardLabel}>Estimated Context Window</Text>
                <Text style={[s.cardLabel, { color: pct >= 80 ? theme.warn : theme.accent }]}>
                  {fmtTokens(ctxTok)} ({pct}%)
                </Text>
              </View>
              <View style={s.barTrack}>
                <View
                  style={[
                    s.barFill,
                    {
                      width: `${Math.max(2, pct)}%`,
                      backgroundColor: pct >= 80 ? theme.warn : theme.accent,
                    },
                  ]}
                />
              </View>
              <View style={s.statsGrid}>
                {[
                  ["Est. Cost", fmtUsd((run.cost_micros ?? 0) / 1_000_000)],
                  ["Input", fmtTokens(run.input_tokens)],
                  ["Output", fmtTokens(run.output_tokens)],
                  ["Cache Read", fmtTokens(run.cache_read_tokens)],
                ].map(([lbl, val]) => (
                  <View key={lbl} style={s.statCell}>
                    <Text style={s.subLabel}>{lbl}</Text>
                    <Text style={s.statVal}>{val}</Text>
                  </View>
                ))}
              </View>
            </View>

            <View style={s.field}>
              <Text style={s.label}>Compact Context Focus (optional)</Text>
              <TextInput
                style={s.input}
                value={focus}
                onChangeText={setFocus}
                placeholder="e.g. Preserve auth flow decisions and failing test output…"
                placeholderTextColor={theme.textDim}
              />
            </View>

            <Pressable
              onPress={() => void runCompact()}
              disabled={busy}
              style={({ pressed }) => [[s.primaryBtn, busy && { opacity: 0.5 }], pressStyle(pressed)]}
            >
              <Text style={s.primaryBtnTxt}>
                {busy ? "Compacting…" : "Compact Context in Place"}
              </Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    </SheetModal>
  );
}

// ============================================================
// 5. EDIT & REWIND / BRANCH MODAL (on any User Turn)
// ============================================================

export function EditBranchModal({
  visible,
  host,
  run,
  step,
  prevStepId,
  initialPrompt,
  onClose,
  onBranched,
}: {
  visible: boolean;
  host: PairedHost;
  run: RunRecord | null;
  step: StepRecord | null;
  prevStepId: string;
  initialPrompt: string;
  onClose: () => void;
  onBranched: (newRunId: string) => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [prompt, setPrompt] = useState(initialPrompt);
  const [rewindCode, setRewindCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const stepId = step?.step_id || "";
  useEffect(() => {
    if (visible) {
      setPrompt(initialPrompt);
      // Explicit opt-in: never default destructive repository code rewind ON
      setRewindCode(false);
      setErr("");
    }
  }, [visible, stepId, initialPrompt]);

  const executeSubmit = async () => {
    if (!run || !step || !prompt.trim() || busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await duetApi.rewindBranchRun(host, run.id, {
        step_id: step.step_id,
        prev_step_id: prevStepId,
        prompt: prompt.trim(),
        rewind_code: rewindCode,
        op_id: step.op_id || "",
        provider: step.provider || "",
        model: step.model || "",
        workspace: run.workspace || "",
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const newId = res.run?.id || (res as { run_id?: string }).run_id || "";
      onClose();
      if (newId) onBranched(newId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not branch from turn");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = () => {
    if (!run || !step || !prompt.trim() || busy) return;
    if (rewindCode) {
      Alert.alert(
        "Rewind Repository Code?",
        step.op_id
          ? `Uncommitted repository changes will be reverted back to checkpoint ${step.op_id.slice(0, 10)} before branching and re-running. This cannot be undone.`
          : "Uncommitted repository changes will be reverted back to this turn before branching and re-running. This cannot be undone.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Rewind & Branch",
            style: "destructive",
            onPress: () => void executeSubmit(),
          },
        ],
      );
      return;
    }
    void executeSubmit();
  };

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ maxHeight: "82%" }}>
      <SheetHeader title="Edit & Branch Turn" onClose={onClose} closeLabel="Cancel" />
      <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
        <View style={s.field}>
          <Text style={s.label}>Edited Prompt</Text>
          <TextInput
            style={[s.input, { minHeight: 120, textAlignVertical: "top" }]}
            value={prompt}
            onChangeText={setPrompt}
            multiline
            placeholder="Edit your prompt…"
            placeholderTextColor={theme.textDim}
          />
        </View>
        <View style={s.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.label}>Also rewind repository code</Text>
            <Text style={[s.subLabel, rewindCode && { color: theme.warn }]}>
              {step?.op_id
                ? `Reverts working tree to checkpoint ${step.op_id.slice(0, 10)}`
                : "Reverts uncommitted changes back to this turn"}
            </Text>
          </View>
          <Switch value={rewindCode} onValueChange={setRewindCode} />
        </View>
        {err ? <Text style={s.errTxt}>{err}</Text> : null}
        <Pressable
          onPress={handleSubmit}
          disabled={busy || !prompt.trim()}
          style={({ pressed }) => [s.primaryBtn, (busy || !prompt.trim()) && { opacity: 0.45 }, pressStyle(pressed)]}
        >
          <Text style={s.primaryBtnTxt}>{busy ? "Branching…" : "Branch & Re-run"}</Text>
        </Pressable>
      </ScrollView>
    </SheetModal>
  );
}

// ============================================================
// 6. INLINE RENAME THREAD MODAL
// ============================================================

export function RenameThreadModal({
  visible,
  host,
  run,
  onClose,
  onRenamed,
}: {
  visible: boolean;
  host: PairedHost;
  run: RunRecord | null;
  onClose: () => void;
  onRenamed: () => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const runId = run?.id || "";
  const runTitleRef = useRef(run?.title || "");
  runTitleRef.current = run?.title || "";
  useEffect(() => {
    if (visible && runId) {
      setTitle(runTitleRef.current);
    }
  }, [visible, runId]);

  const save = async () => {
    if (!run || !title.trim() || busy) return;
    setBusy(true);
    try {
      await duetApi.updateRunMeta(host, run.id, { title: title.trim() });
      onClose();
      onRenamed();
    } catch (e) {
      Alert.alert("Rename failed", e instanceof Error ? e.message : "Could not rename");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetModal visible={visible} onClose={onClose} keepKeyboard sheetStyle={{ maxHeight: "55%" }}>
      <SheetHeader title="Rename Thread" onClose={onClose} closeLabel="Cancel" />
      <View style={s.body}>
        <TextInput
          style={s.input}
          value={title}
          onChangeText={setTitle}
          placeholder="Thread title…"
          placeholderTextColor={theme.textDim}
          autoFocus
        />
        <Pressable
          onPress={() => void save()}
          disabled={busy || !title.trim()}
          style={({ pressed }) => [s.primaryBtn, { marginTop: 12 }, !title.trim() && { opacity: 0.45 }, pressStyle(pressed)]}
        >
          <Text style={s.primaryBtnTxt}>{busy ? "Saving…" : "Save Title"}</Text>
        </Pressable>
      </View>
    </SheetModal>
  );
}

// ============================================================
// 7. HAND OFF TO REMOTE MODAL
// ============================================================

export function HandoffRemoteModal({
  visible,
  host,
  run,
  onClose,
}: {
  visible: boolean;
  host: PairedHost;
  run: RunRecord | null;
  onClose: () => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [remotes, setRemotes] = useState<ConnectionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [result, setResult] = useState("");

  useEffect(() => {
    if (!visible) return;
    setResult("");
    setLoading(true);
    void duetApi
      .connectionsList(host)
      .then((res) => {
        setRemotes((res.connections || []).filter((c) => c.kind === "remote" && c.enabled));
      })
      .catch(() => setRemotes([]))
      .finally(() => setLoading(false));
  }, [visible, host]);

  const handoff = async (conn: ConnectionRecord) => {
    if (!run || busyId) return;
    setBusyId(conn.id);
    setResult("");
    try {
      const res = await duetApi.handoffRun(host, run.id, conn.id);
      if (!res.ok) throw new Error(res.error || "Handoff failed");
      setResult(res.detail || `Handed off to ${conn.name}`);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setResult(e instanceof Error ? e.message : "Handoff failed");
    } finally {
      setBusyId("");
    }
  };

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ maxHeight: "75%" }}>
      <SheetHeader title="Hand Off to Remote" onClose={onClose} />
      <ScrollView style={s.body}>
        {loading ? (
          <ActivityIndicator color={theme.accent} style={{ marginVertical: 18 }} />
        ) : remotes.length === 0 ? (
          <Text style={s.emptyTxt}>
            No remote SSH or Duet peer connections configured on this host yet.
          </Text>
        ) : (
          remotes.map((c) => (
            <View key={c.id} style={s.card}>
              <View style={s.fieldRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.cardLabel}>{c.name}</Text>
                  <Text style={s.subLabel}>{c.endpoint || c.target}</Text>
                </View>
                <Pressable
                  onPress={() => void handoff(c)}
                  disabled={Boolean(busyId)}
                  style={({ pressed }) => [s.miniBtn, pressStyle(pressed)]}
                >
                  <Text style={s.miniBtnTxt}>{busyId === c.id ? "…" : "Hand Off"}</Text>
                </Pressable>
              </View>
            </View>
          ))
        )}
        {result ? <Text style={[s.monoSmall, { marginTop: 8 }]}>{result}</Text> : null}
      </ScrollView>
    </SheetModal>
  );
}

// ============================================================
// 8. TURN OUTLINE & BOOKMARKS MODAL
// ============================================================

export function TurnOutlineModal({
  visible,
  steps,
  runPrompt = "",
  hasEarlierSteps = false,
  workflowName = "",
  bookmarkedIds,
  onToggleBookmark,
  onJumpToStep,
  onRewindStep,
  onClose,
}: {
  visible: boolean;
  steps: StepRecord[];
  runPrompt?: string;
  hasEarlierSteps?: boolean;
  workflowName?: string;
  bookmarkedIds: Record<string, boolean>;
  onToggleBookmark: (stepId: string) => void;
  onJumpToStep: (stepId: string) => void;
  onRewindStep: (step: StepRecord) => void;
  onClose: () => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);

  const visibleSteps = useMemo(
    () => (onlyBookmarked ? steps.filter((st) => bookmarkedIds[st.step_id]) : steps),
    [steps, onlyBookmarked, bookmarkedIds],
  );

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ maxHeight: "82%" }}>
      <SheetHeader
        title={`Turns & Bookmarks (${steps.length})`}
        onClose={onClose}
        closeLabel="Close"
        rightExtra={
          <ModalChip
            label="★ Starred"
            active={onlyBookmarked}
            onPress={() => setOnlyBookmarked((v) => !v)}
            s={s}
          />
        }
      />
      <ScrollView style={s.body}>
        {visibleSteps.length === 0 ? (
          <Text style={s.emptyTxt}>
            {onlyBookmarked ? "No starred turns yet." : "No turns yet."}
          </Text>
        ) : (
          visibleSteps.map((st, idx) => {
            const starred = Boolean(bookmarkedIds[st.step_id]);
            const isFirstOfRun = !hasEarlierSteps && steps[0]?.step_id === st.step_id;
            const resolved = resolveStepUserPrompt(
              st,
              isFirstOfRun ? runPrompt : "",
              isFirstOfRun,
              workflowName,
            );
            const cleanText = parseUserTextAndImages(resolved).text;
            const preview = (cleanText || st.title || "Turn").replace(/\s+/g, " ").trim().slice(0, 90);
            return (
              <View key={st.step_id} style={s.card}>
                <View style={s.fieldRow}>
                  <Pressable
                    onPress={() => {
                      onClose();
                      onJumpToStep(st.step_id);
                    }}
                    style={{ flex: 1 }}
                  >
                    <Text style={s.cardLabel} numberOfLines={1}>
                      #{idx + 1} · {preview}
                    </Text>
                    <Text style={s.subLabel}>
                      {formatRunStatusLabel(st.status)} {st.model ? `· ${st.model}` : ""} {st.op_id ? `· cp:${st.op_id.slice(0, 7)}` : ""}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => onToggleBookmark(st.step_id)}
                    style={({ pressed }) => [s.miniBtn, pressStyle(pressed)]}
                  >
                    <Text style={[s.miniBtnTxt, starred && { color: theme.warn }]}>
                      {starred ? "★" : "☆"}
                    </Text>
                  </Pressable>
                  {st.op_id ? (
                    <Pressable
                      onPress={() => {
                        onClose();
                        onRewindStep(st);
                      }}
                      style={({ pressed }) => [s.miniBtn, pressStyle(pressed)]}
                    >
                      <Text style={s.miniBtnTxt}>↺</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </SheetModal>
  );
}

// ============================================================
// 9. SNOOZE OPTIONS MODAL (Custom presets + Rate-Limit Auto-Resume)
// ============================================================

export function SnoozeOptionsModal({
  visible,
  host,
  run,
  onClose,
  onSnoozed,
}: {
  visible: boolean;
  host: PairedHost;
  run: RunRecord | null;
  onClose: () => void;
  onSnoozed: () => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [limitAutoResume, setLimitAutoResume] = useState(false);
  const [customMins, setCustomMins] = useState("");
  const [busy, setBusy] = useState(false);

  const runId = run?.id || "";
  const hasRateLimitRef = useRef(Boolean(run?.rate_limit_msg));
  hasRateLimitRef.current = Boolean(run?.rate_limit_msg);
  useEffect(() => {
    if (visible) {
      setLimitAutoResume(hasRateLimitRef.current);
      setCustomMins("");
    }
  }, [visible, runId]);

  const applySnooze = async (opts: { duration_mins?: number; until_ms?: number }) => {
    if (!run || busy) return;
    setBusy(true);
    try {
      await duetApi.snoozeRun(host, run.id, {
        ...opts,
        limit_auto_resume: limitAutoResume,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
      onSnoozed();
    } catch (e) {
      Alert.alert("Snooze failed", e instanceof Error ? e.message : "Could not snooze");
    } finally {
      setBusy(false);
    }
  };

  const tomorrow9amMs = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  };

  const nextMonday9amMs = () => {
    const d = new Date();
    const days = ((8 - d.getDay()) % 7) || 7;
    d.setDate(d.getDate() + days);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  };

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ maxHeight: "75%" }}>
      <SheetHeader title="Snooze Thread" onClose={onClose} closeLabel="Cancel" />
      <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
        <View style={s.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.label}>Auto-resume on rate limit reset</Text>
            <Text style={s.subLabel}>Automatically wake &amp; continue when quota window resets</Text>
          </View>
          <Switch value={limitAutoResume} onValueChange={setLimitAutoResume} />
        </View>

        <View style={s.chipWrap}>
          {[
            { label: "15 min", opts: { duration_mins: 15 } },
            { label: "30 min", opts: { duration_mins: 30 } },
            { label: "1 hour", opts: { duration_mins: 60 } },
            { label: "2 hours", opts: { duration_mins: 120 } },
            { label: "4 hours", opts: { duration_mins: 240 } },
            { label: "Tomorrow 9 AM", opts: { until_ms: tomorrow9amMs() } },
            { label: "Next Monday 9 AM", opts: { until_ms: nextMonday9amMs() } },
          ].map((p) => (
            <ModalChip
              key={p.label}
              label={p.label}
              disabled={busy}
              onPress={() => void applySnooze(p.opts)}
              s={s}
            />
          ))}
        </View>

        <View style={[s.field, { marginTop: 14 }]}>
          <Text style={s.label}>Custom minutes</Text>
          <View style={s.fieldRow}>
            <TextInput
              style={[s.input, { flex: 1 }]}
              value={customMins}
              onChangeText={setCustomMins}
              placeholder="e.g. 90"
              placeholderTextColor={theme.textDim}
              keyboardType="number-pad"
            />
            <Pressable
              disabled={busy || !Number(customMins)}
              onPress={() => void applySnooze({ duration_mins: Math.max(1, Number(customMins) || 30) })}
              style={({ pressed }) => [s.miniBtn, pressStyle(pressed)]}
            >
              <Text style={[s.miniBtnTxt, { color: theme.accent }]}>Snooze</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </SheetModal>
  );
}

// ============================================================
// 10. THREAD GROUPS MANAGER & ASSIGNER MODAL
// ============================================================

const GROUP_ICONS = ["", "●", "◆", "▲", "■", "◇", "◎", "❖"];
const GROUP_COLORS = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#ec4899", "#06b6d4"];

export function ThreadGroupManagerModal({
  visible,
  host,
  groups,
  assignRun,
  onClose,
  onChanged,
}: {
  visible: boolean;
  host: PairedHost;
  groups: ThreadGroupRecord[];
  assignRun?: RunRecord | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { theme, s } = useExtrasStyles();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("");
  const [color, setColor] = useState("#6366f1");
  const [busy, setBusy] = useState(false);

  const createGroup = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await duetApi.threadGroupsUpsert(host, {
        name: name.trim(),
        icon,
        color,
        tint: true,
      });
      setName("");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onChanged();
    } catch (e) {
      Alert.alert("Could not create group", e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const assignToGroup = async (groupId: string) => {
    if (!assignRun || busy) return;
    setBusy(true);
    try {
      await duetApi.bulkTriageRuns(host, {
        run_ids: [assignRun.id],
        action: "group",
        group_id: groupId,
      });
      void Haptics.selectionAsync();
      onChanged();
      onClose();
    } catch (e) {
      Alert.alert("Assign failed", e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const deleteGroup = (g: ThreadGroupRecord) => {
    Alert.alert("Delete Group?", `Remove "${g.name}"? Threads stay intact.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void duetApi
            .threadGroupsDelete(host, g.id)
            .then(() => onChanged())
            .catch(() => {});
        },
      },
    ]);
  };

  return (
    <SheetModal visible={visible} onClose={onClose} sheetStyle={{ maxHeight: "84%" }}>
      <SheetHeader title={assignRun ? "Assign Thread Group" : "Thread Groups"} onClose={onClose} />
      <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
        {assignRun && assignRun.thread_group_id ? (
          <Pressable
            onPress={() => void assignToGroup("")}
            style={({ pressed }) => [s.card, pressStyle(pressed)]}
          >
            <Text style={[s.cardLabel, { color: theme.warn }]}>Remove from current group</Text>
          </Pressable>
        ) : null}

        {groups.map((g) => {
          const active = Boolean(assignRun && assignRun.thread_group_id === g.id);
          return (
            <View
              key={g.id}
              style={[s.card, active && { borderColor: theme.accent, backgroundColor: theme.accentBg }]}
            >
              <View style={s.fieldRow}>
                <Pressable
                  style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}
                  onPress={() => {
                    if (assignRun) void assignToGroup(g.id);
                  }}
                >
                  <StatusDot color={g.color || theme.accent} size={10} />
                  <Text style={s.cardLabel}>
                    {g.icon ? `${g.icon} ` : ""}{g.name} {active ? "✓" : ""}
                  </Text>
                </Pressable>
                <Pressable onPress={() => deleteGroup(g)} style={s.miniBtn}>
                  <Text style={[s.miniBtnTxt, { color: theme.err }]}>Del</Text>
                </Pressable>
              </View>
            </View>
          );
        })}

        <View style={[s.card, { marginTop: 6 }]}>
          <Text style={s.label}>Create New Group</Text>
          <TextInput
            style={s.input}
            value={name}
            onChangeText={setName}
            placeholder="Group name (e.g. Launch Blockers)…"
            placeholderTextColor={theme.textDim}
          />
          <View style={[s.chipWrap, { marginTop: 8 }]}>
            {GROUP_ICONS.map((ic) => (
              <Pressable
                key={ic}
                onPress={() => setIcon(ic)}
                style={[s.chip, icon === ic && s.chipOn]}
              >
                <Text style={{ fontSize: 14 }}>{ic}</Text>
              </Pressable>
            ))}
          </View>
          <View style={[s.chipWrap, { marginTop: 8 }]}>
            {GROUP_COLORS.map((col) => (
              <Pressable
                key={col}
                onPress={() => setColor(col)}
                style={[
                  {
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    backgroundColor: col,
                    borderWidth: color === col ? 2.5 : 0,
                    borderColor: theme.text,
                  },
                ]}
              />
            ))}
          </View>
          <Pressable
            onPress={() => void createGroup()}
            disabled={busy || !name.trim()}
            style={({ pressed }) => [
              s.primaryBtn,
              { marginTop: 10, marginBottom: 0 },
              (!name.trim() || busy) && { opacity: 0.45 },
              pressStyle(pressed),
            ]}
          >
            <Text style={s.primaryBtnTxt}>+ Create Group</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SheetModal>
  );
}

function makeStyles(c: ThemePalette) {
  return StyleSheet.create({
    body: { paddingHorizontal: 16, paddingVertical: 12 },
    tabBar: {
      flexDirection: "row",
      gap: 6,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    tabBtn: {
      flex: 1,
      paddingVertical: 7,
      borderRadius: 9,
      backgroundColor: c.bgElevated,
      alignItems: "center",
    },
    tabBtnOn: { backgroundColor: c.accentBg, borderWidth: 1, borderColor: c.accentBorder },
    tabTxt: { color: c.textMuted, fontSize: 12, fontWeight: "600" },
    tabTxtOn: { color: c.accent },
    field: { marginBottom: 14 },
    fieldRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    label: { color: c.text, fontSize: 13, fontWeight: "600", marginBottom: 4 },
    subLabel: { color: c.textMuted, fontSize: 11 },
    input: {
      backgroundColor: c.bgInput,
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: c.text,
      fontSize: 14,
    },
    textarea: { minHeight: 84, textAlignVertical: "top" },
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 10,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: c.border,
      marginBottom: 14,
    },
    card: {
      backgroundColor: c.bgCard,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      padding: 12,
      marginBottom: 10,
    },
    cardLabel: { color: c.text, fontSize: 13, fontWeight: "600" },
    cardMeta: { color: c.textSoft, fontSize: 12, marginTop: 2 },
    bodyTxt: { color: c.textSoft, fontSize: 13, marginTop: 6, lineHeight: 19 },
    monoSmall: {
      color: c.textMuted,
      fontFamily: MONO_FONT,
      fontSize: 11,
      marginTop: 6,
    },
    chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
    chip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: c.bgElevated,
      borderWidth: 1,
      borderColor: c.border,
    },
    chipOn: { backgroundColor: c.accentBg, borderColor: c.accentBorder },
    chipTxt: { color: c.textSoft, fontSize: 12, fontWeight: "600" },
    chipTxtOn: { color: c.accent },
    miniBtn: {
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 8,
      backgroundColor: c.bgElevated,
      borderWidth: 1,
      borderColor: c.borderStrong,
    },
    miniBtnTxt: { color: c.textSoft, fontSize: 12, fontWeight: "600" },
    primaryBtn: {
      backgroundColor: c.accent,
      borderRadius: 11,
      paddingVertical: 12,
      alignItems: "center",
      marginBottom: 16,
    },
    primaryBtnTxt: { color: c.accentText, fontSize: 14, fontWeight: "700" },
    errTxt: { color: c.err, fontSize: 12, marginBottom: 10 },
    emptyTxt: { color: c.textMuted, fontSize: 13, textAlign: "center", marginVertical: 20 },
    barTrack: {
      height: 7,
      borderRadius: 4,
      backgroundColor: c.bgElevated,
      marginTop: 8,
      overflow: "hidden",
    },
    barFill: { height: 7, borderRadius: 4 },
    statsGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
      marginTop: 12,
    },
    statCell: {
      minWidth: "44%",
      flex: 1,
      backgroundColor: c.bgElevated,
      borderRadius: 9,
      padding: 8,
    },
    statVal: { color: c.text, fontSize: 14, fontWeight: "700", marginTop: 2 },
  });
}
