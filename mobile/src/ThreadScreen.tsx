import { Audio } from "expo-av";
import * as Clipboard from "expo-clipboard";
import * as FileSystem from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { authAssetUrl, duetApi } from "./api";
import { MarkdownView } from "./MarkdownView";
import { useTheme } from "./theme";
import {
  importSourceLabel,
  isT3SyncedRun,
  type EventRecord,
  type IssueSummary,
  type PairedHost,
  type ProviderStatus,
  type RaceEntryResult,
  type RunDetailResponse,
  type RunPromptRecord,
  type RunRecord,
  type WorkflowFileInfo,
} from "./types";

interface ThreadScreenProps {
  host: PairedHost;
  connected: boolean;
  detail: RunDetailResponse | null;
  providers: ProviderStatus[];
  workflows: WorkflowFileInfo[];
  defaultProvider: string;
  workspaces: string[];
  activeWorkspace: string;
  wsColumns: RunRecord[];
  draftWorkspace: string;
  issues?: IssueSummary[];
  activeRace?: {
    gid: string;
    runIds: string[];
    entries: RaceEntryResult[];
    verifying: boolean;
    adoptingId: string;
  } | null;
  onChangeDraftWorkspace: (ws: string) => void;
  onSelectColumn: (run: RunRecord) => void;
  onGlideColumn: (delta: -1 | 1) => void;
  onGlideWorkspace: (delta: -1 | 1) => void;
  onStartNewThread: (payload: {
    workspace: string;
    workflow?: string;
    prompt: string;
    provider: string;
    mode: "default" | "plan" | "auto" | "conductor";
    verifyLoopMax: number;
  }) => Promise<void>;
  onStartRace: (payload: {
    workspace: string;
    prompt: string;
    providers: string[];
    useWorktree: boolean;
    autoVerify: boolean;
    mode: "default" | "plan" | "auto" | "conductor";
  }) => Promise<void>;
  onVerifyRace?: (gid: string) => void;
  onAdoptRaceWinner?: (gid: string, winnerRunId: string) => void;
  onOpenDrawer: () => void;
  onOpenOverview: () => void;
  onNewChat: () => void;
  onOpenTools: () => void;
  onBack: () => void;
  onOptimisticSteer?: (runId: string, prompt: string, provider?: string) => string;
  onRollbackOptimisticSteer?: (runId: string, tempId: string) => void;
  onRefresh: () => void;
  onOpenFile: (path: string, line?: number) => void;
}

interface ParsedAttachment {
  name: string;
  url: string;
}

function parseUserTextAndImages(raw: string): { text: string; images: ParsedAttachment[] } {
  const images: ParsedAttachment[] = [];
  const cleaned = (raw || "")
    .replace(/\[Attached image:\s*([^\]]+)\]\(([^)]+)\)/gi, (_m, name: string, url: string) => {
      images.push({ name: name.trim(), url: url.trim() });
      return "";
    })
    .replace(/\[Attached file:\s*([^\]]+)\]\(([^)]+)\)/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: cleaned, images };
}

function formatDuration(startMs: number, endMs: number): string {
  if (!startMs) return "";
  const diff = Math.max(0, (endMs > 0 ? endMs : Date.now()) - startMs);
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
}

function MobilePromptCard({
  prompt,
  onSubmit,
  onDismiss,
}: {
  prompt: RunPromptRecord;
  onSubmit: (answers: Record<string, unknown>) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const { theme } = useTheme();
  const parsed = useMemo(() => {
    try {
      const obj = JSON.parse(prompt.spec_json) as {
        questions?: Array<{
          id?: string;
          type?: string;
          question?: string;
          options?: Array<string | { value?: string; label?: string }>;
          placeholder?: string;
          yesLabel?: string;
          noLabel?: string;
        }>;
      };
      return Array.isArray(obj?.questions) ? obj.questions : [];
    } catch {
      return [];
    }
  }, [prompt.spec_json]);

  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);

  const isT3Synced = prompt.id.startsWith("t3prm_");
  const resolvedAnswers = useMemo<Record<string, unknown>>(() => {
    if (!prompt.response_json) return {};
    try {
      const obj = JSON.parse(prompt.response_json) as Record<string, unknown>;
      if (obj && typeof obj === "object" && obj.answers && typeof obj.answers === "object") {
        return obj.answers as Record<string, unknown>;
      }
      return obj && typeof obj === "object" ? obj : {};
    } catch {
      return {};
    }
  }, [prompt.response_json]);

  if (prompt.status !== "pending") {
    return (
      <View
        style={[
          styles.promptCard,
          { borderColor: theme.border, backgroundColor: theme.bgCard },
        ]}
      >
        <Text style={[styles.promptTitle, { color: theme.textMuted }]}>
          {prompt.status === "answered" ? "✓ Answered · " : "Dismissed · "}
          {prompt.title}
          {isT3Synced ? " · T3 Code" : ""}
        </Text>
        {prompt.status === "answered" && !prompt.is_secret && parsed.map((q, idx) => {
          const qid = q.id || `q${idx + 1}`;
          const raw = resolvedAnswers[qid];
          if (raw === undefined || raw === null || raw === "") return null;
          const opts = (q.options ?? []).map((o) =>
            typeof o === "string"
              ? { value: o.replace(/^\(recommended\)\s*/i, ""), label: o.replace(/^\(recommended\)\s*/i, "") }
              : { value: o.value || o.label || "", label: (o.label || o.value || "").replace(/^\(recommended\)\s*/i, "") },
          );
          const lookup = (v: string) => opts.find((o) => o.value === v || o.label === v)?.label || v;
          const disp = Array.isArray(raw) ? raw.map((x) => lookup(String(x))).join(", ") : lookup(String(raw));
          return (
            <Text key={qid} style={{ fontSize: 12, color: theme.textMuted, marginTop: 2 }}>
              {q.question}: <Text style={{ color: theme.text }}>{disp}</Text>
            </Text>
          );
        })}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.promptCard,
        {
          borderColor: prompt.is_secret ? theme.warn : theme.accent,
          backgroundColor: theme.bgCard,
        },
      ]}
    >
      <Text style={[styles.promptTitle, { color: theme.text }]}>
        {prompt.is_secret ? "🔒 " : ""}
        {prompt.title || "Question"}
      </Text>
      {parsed.map((q, idx) => {
        const qid = q.id || `q${idx + 1}`;
        const opts = (q.options ?? []).map((o) =>
          typeof o === "string"
            ? { value: o.replace(/^\(recommended\)\s*/i, ""), label: o.replace(/^\(recommended\)\s*/i, "") }
            : { value: o.value || o.label || "", label: o.label || o.value || "" },
        );
        const qtype = (q.type || (opts.length > 0 ? "single" : "text")).toLowerCase();
        return (
          <View key={qid} style={{ gap: 6 }}>
            <Text style={[styles.promptQ, { color: theme.text }]}>{q.question}</Text>
            {qtype === "single" || qtype === "multi" ? (
              <View style={{ gap: 6 }}>
                {opts.map((opt) => {
                  const cur = answers[qid];
                  const selected =
                    qtype === "multi"
                      ? Array.isArray(cur) && cur.includes(opt.value)
                      : cur === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      style={[
                        styles.promptOpt,
                        {
                          borderColor: selected ? theme.accent : theme.border,
                          backgroundColor: selected ? theme.accentBg : theme.bgInput,
                        },
                      ]}
                      onPress={() => {
                        if (qtype === "multi") {
                          const arr = Array.isArray(cur) ? [...(cur as string[])] : [];
                          const i = arr.indexOf(opt.value);
                          if (i >= 0) arr.splice(i, 1);
                          else arr.push(opt.value);
                          setAnswers((p) => ({ ...p, [qid]: arr }));
                        } else {
                          setAnswers((p) => ({ ...p, [qid]: opt.value }));
                        }
                      }}
                    >
                      <Text style={{ color: theme.text, fontSize: 13 }}>{opt.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : qtype === "confirm" ? (
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Pressable
                  style={[
                    styles.promptOpt,
                    {
                      flex: 1,
                      alignItems: "center",
                      borderColor: answers[qid] === true ? theme.ok : theme.border,
                      backgroundColor: answers[qid] === true ? theme.okBg : theme.bgInput,
                    },
                  ]}
                  onPress={() => setAnswers((p) => ({ ...p, [qid]: true }))}
                >
                  <Text style={{ color: theme.text, fontWeight: "600" }}>
                    {q.yesLabel || "Yes"}
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.promptOpt,
                    {
                      flex: 1,
                      alignItems: "center",
                      borderColor: answers[qid] === false ? theme.err : theme.border,
                      backgroundColor: answers[qid] === false ? theme.errBg : theme.bgInput,
                    },
                  ]}
                  onPress={() => setAnswers((p) => ({ ...p, [qid]: false }))}
                >
                  <Text style={{ color: theme.text, fontWeight: "600" }}>
                    {q.noLabel || "No"}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <TextInput
                style={[
                  styles.promptInput,
                  { borderColor: theme.borderStrong, backgroundColor: theme.bgInput, color: theme.text },
                ]}
                secureTextEntry={qtype === "secret"}
                keyboardType={qtype === "number" ? "numeric" : "default"}
                placeholder={q.placeholder || "Type answer…"}
                placeholderTextColor={theme.textDim}
                value={String(answers[qid] ?? "")}
                onChangeText={(txt) => setAnswers((p) => ({ ...p, [qid]: txt }))}
              />
            )}
          </View>
        );
      })}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
        {!isT3Synced && (
          <Pressable
            style={[styles.retryBtn, { borderColor: theme.borderStrong }]}
            disabled={busy}
            onPress={() => {
              setBusy(true);
              void onDismiss().finally(() => setBusy(false));
            }}
          >
            <Text style={[styles.retryTxt, { color: theme.textMuted }]}>Dismiss</Text>
          </Pressable>
        )}
        <Pressable
          style={[styles.approveBtn, { backgroundColor: theme.accent }]}
          disabled={busy}
          onPress={() => {
            setBusy(true);
            void onSubmit(answers).finally(() => setBusy(false));
          }}
        >
          <Text style={[styles.approveTxt, { color: theme.accentText }]}>
            {busy ? "Sending…" : isT3Synced ? "Reply in Duet" : "Submit"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function ThreadScreen({
  host,
  connected,
  detail,
  providers,
  workflows,
  defaultProvider,
  workspaces,
  activeWorkspace,
  wsColumns,
  draftWorkspace,
  issues = [],
  activeRace = null,
  onChangeDraftWorkspace,
  onSelectColumn,
  onGlideColumn,
  onGlideWorkspace,
  onStartNewThread,
  onStartRace,
  onVerifyRace,
  onAdoptRaceWinner,
  onOpenDrawer,
  onOpenOverview,
  onNewChat,
  onOpenTools,
  onBack,
  onOptimisticSteer,
  onRollbackOptimisticSteer,
  onRefresh,
  onOpenFile,
}: ThreadScreenProps) {
  const { theme } = useTheme();
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [recordingSec, setRecordingSec] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [attachments, setAttachments] = useState<ParsedAttachment[]>([]);
  const [selectedProvider, setSelectedProvider] = useState(
    detail?.steps[0]?.provider || defaultProvider || "",
  );
  const [selectedMode, setSelectedMode] = useState<"default" | "plan" | "auto" | "conductor">(
    draftWorkspace === "home" ? "conductor" : "default",
  );
  const [selectedWorkflow, setSelectedWorkflow] = useState<string>("quick");
  const [raceMode, setRaceMode] = useState(false);
  const [raceProviders, setRaceProviders] = useState<string[]>([]);
  const [raceWorktree, setRaceWorktree] = useState(true);
  const [raceAutoVerify, setRaceAutoVerify] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ uri: string; name: string } | null>(null);
  const [htmlPreview, setHtmlPreview] = useState<{
    title: string;
    url: string;
    html: string;
    loading: boolean;
    showSource: boolean;
  } | null>(null);
  const [queuedMsgs, setQueuedMsgs] = useState<string[]>([]);
  const [actionErr, setActionErr] = useState("");
  const [expandedChildren, setExpandedChildren] = useState<Record<string, boolean>>({});
  const [showEarlierSubagents, setShowEarlierSubagents] = useState(false);
  const [childSteers, setChildSteers] = useState<Record<string, string>>({});
  const [childSteerBusy, setChildSteerBusy] = useState<string>("");
  const [loopBusy, setLoopBusy] = useState(false);
  const [loopMax, setLoopMax] = useState<number>(detail?.run.verify_loop_max ?? 0);
  const scrollRef = useRef<ScrollView>(null);
  const isNearBottomRef = useRef(true);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const prevPendingPromptsRef = useRef(0);
  const prevRunningRef = useRef(false);

  const run = detail?.run ?? null;
  const isRunning = run?.status === "running";
  const isT3Synced = Boolean(run && isT3SyncedRun(run.external_ref));
  const sourceLabel = run ? importSourceLabel(run.external_ref, run.workflow_name) : "";
  const title = run
    ? (run.title || "").trim() || parseUserTextAndImages(run.prompt).text.slice(0, 48) || "Thread"
    : draftWorkspace === "home"
      ? "Home"
      : `/${draftWorkspace}`;

  // 2D Niri header gesture:
  // - Swipe Left/Right -> glide across columns in current workspace
  // - Swipe Up/Down -> step up/down between workspaces (long pull down -> Niri Overview)
  const onGlideRef = useRef(onGlideColumn);
  onGlideRef.current = onGlideColumn;
  const onGlideWsRef = useRef(onGlideWorkspace);
  onGlideWsRef.current = onGlideWorkspace;
  const onOpenOverviewRef = useRef(onOpenOverview);
  onOpenOverviewRef.current = onOpenOverview;
  const onOpenDrawerRef = useRef(onOpenDrawer);
  onOpenDrawerRef.current = onOpenDrawer;

  const headerPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        Math.abs(gs.dx) > 18 || Math.abs(gs.dy) > 18,
      onPanResponderRelease: (_evt, gs) => {
        if (Math.abs(gs.dx) > Math.abs(gs.dy) * 1.25) {
          if (gs.dx < -40) {
            void Haptics.selectionAsync();
            onGlideRef.current(1);
          } else if (gs.dx > 40) {
            void Haptics.selectionAsync();
            onGlideRef.current(-1);
          }
        } else if (Math.abs(gs.dy) > 34) {
          if (gs.dy > 96) {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onOpenOverviewRef.current();
          } else if (gs.dy > 34) {
            void Haptics.selectionAsync();
            onGlideWsRef.current(-1);
          } else if (gs.dy < -34) {
            void Haptics.selectionAsync();
            onGlideWsRef.current(1);
          }
        }
      },
    }),
  ).current;

  // Right-edge vertical Niri Workspace Rail gesture (swipe up/down anytime with thumb)
  const railPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_evt, gs) => Math.abs(gs.dy) > 10,
      onPanResponderRelease: (_evt, gs) => {
        if (gs.dy < -24) {
          void Haptics.selectionAsync();
          onGlideWsRef.current(1);
        } else if (gs.dy > 24) {
          void Haptics.selectionAsync();
          onGlideWsRef.current(-1);
        } else {
          void Haptics.selectionAsync();
          onOpenOverviewRef.current();
        }
      },
    }),
  ).current;

  const toggleRaceProvider = (id: string) => {
    setRaceProviders((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  // Full-screen horizontal gesture:
  // - Left edge swipe right -> open Slide-out Drawer
  // - Mid-screen clear horizontal swipe -> glide prev/next thread column
  const edgePan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (evt, gs) => {
        const fromLeftEdge = evt.nativeEvent.pageX < 34;
        if (fromLeftEdge) {
          return gs.dx > 18 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.4;
        }
        return Math.abs(gs.dx) > 36 && Math.abs(gs.dx) > Math.abs(gs.dy) * 2.1;
      },
      onPanResponderRelease: (evt, gs) => {
        if (evt.nativeEvent.pageX < 64 && gs.dx > 48 && gs.x0 < 34) {
          void Haptics.selectionAsync();
          onOpenDrawerRef.current();
        } else if (gs.dx < -60) {
          void Haptics.selectionAsync();
          onGlideRef.current(1);
        } else if (gs.dx > 60) {
          void Haptics.selectionAsync();
          onGlideRef.current(-1);
        }
      },
    }),
  ).current;

  useEffect(() => {
    setLoopMax(detail?.run.verify_loop_max ?? 0);
    if (detail?.steps[0]?.provider) {
      setSelectedProvider(detail.steps[0].provider);
    } else if (!selectedProvider && defaultProvider) {
      setSelectedProvider(defaultProvider);
    }
  }, [detail?.run.id, detail?.run.verify_loop_max, defaultProvider]);

  const toggleVerifyLoop = async () => {
    if (loopBusy) return;
    const nextMax = loopMax > 0 ? 0 : 3;
    setLoopMax(nextMax);
    void Haptics.selectionAsync();
    if (!run) return;
    setLoopBusy(true);
    try {
      await duetApi.setRunLoop(host, run.id, nextMax);
      onRefresh();
    } catch (err) {
      setLoopMax(detail?.run.verify_loop_max ?? 0);
      setActionErr(err instanceof Error ? err.message : "Failed to toggle verify loop");
    } finally {
      setLoopBusy(false);
    }
  };

  const steerChildAgent = async (childId: string) => {
    const note = (childSteers[childId] || "").trim();
    if (!note || childSteerBusy) return;
    setChildSteerBusy(childId);
    try {
      await duetApi.steerRun(host, childId, { note });
      setChildSteers((p) => ({ ...p, [childId]: "" }));
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Failed to steer subagent");
    } finally {
      setChildSteerBusy("");
    }
  };

  // Haptic pulse when a new interactive prompt arrives needing user input
  useEffect(() => {
    const pendingCount = (detail?.prompts ?? []).filter((p) => p.status === "pending").length;
    if (pendingCount > prevPendingPromptsRef.current) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
    prevPendingPromptsRef.current = pendingCount;
  }, [detail?.prompts]);

  // Auto-dispatch next queued follow-up message when the active turn finishes
  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = isRunning;
    if (wasRunning && !isRunning && queuedMsgs.length > 0 && !sending && run) {
      const [nextMsg, ...rest] = queuedMsgs;
      setQueuedMsgs(rest);
      void dispatchSteer(nextMsg);
    }
  }, [isRunning, queuedMsgs, sending, run]);

  const dispatchSteer = async (full: string) => {
    if (!run) return;
    setSending(true);
    setActionErr("");
    const tempId = onOptimisticSteer ? onOptimisticSteer(run.id, full, selectedProvider || defaultProvider) : "";
    isNearBottomRef.current = true;
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    try {
      await duetApi.steerRun(host, run.id, {
        note: full,
        provider: selectedProvider || undefined,
      });
      onRefresh();
    } catch (err) {
      if (tempId && onRollbackOptimisticSteer) {
        onRollbackOptimisticSteer(run.id, tempId);
      }
      setActionErr(err instanceof Error ? err.message : "Failed sending reply");
    } finally {
      setSending(false);
    }
  };

  const openHtmlPreview = async (titleText: string, rawUrl: string) => {
    const fullUrl = authAssetUrl(host, rawUrl);
    setHtmlPreview({ title: titleText, url: fullUrl, html: "", loading: true, showSource: false });
    try {
      const res = await fetch(fullUrl);
      const txt = await res.text();
      setHtmlPreview((cur) => (cur ? { ...cur, html: txt, loading: false } : null));
    } catch {
      setHtmlPreview((cur) => (cur ? { ...cur, html: "", loading: false } : null));
    }
  };

  const activityByStep = useMemo(() => {
    const map: Record<string, EventRecord[]> = {};
    for (const ev of detail?.events ?? []) {
      if (ev.kind === "thought" || ev.kind === "command" || ev.kind === "tool") {
        (map[ev.step_id] ??= []).push(ev);
      }
    }
    return map;
  }, [detail?.events]);

  const sendReply = async () => {
    const text = reply.trim();
    if ((!text && attachments.length === 0) || sending) return;
    const attLines = attachments.map((a) => `[Attached image: ${a.name}](${a.url})`).join("\n");
    const full = attLines ? `${attLines}\n\n${text}`.trim() : text;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setReply("");
    setAttachments([]);
    if (!run) {
      setSending(true);
      setActionErr("");
      try {
        if (raceMode) {
          const avail = providers.filter((p) => p.available).map((p) => p.id);
          const chosen =
            raceProviders.length >= 2
              ? raceProviders
              : avail.slice(0, Math.min(2, avail.length));
          if (chosen.length < 2) {
            setActionErr("Select at least 2 available providers to run a Race.");
            return;
          }
          await onStartRace({
            workspace: draftWorkspace || "home",
            prompt: full,
            providers: chosen,
            useWorktree: raceWorktree && (draftWorkspace || "home") !== "home",
            autoVerify: raceAutoVerify,
            mode: selectedMode,
          });
          setRaceMode(false);
        } else {
          await onStartNewThread({
            workspace: draftWorkspace || "home",
            workflow: selectedWorkflow || "quick",
            prompt: full,
            provider: selectedProvider || defaultProvider,
            mode: selectedMode,
            verifyLoopMax: loopMax,
          });
        }
      } catch (err) {
        setActionErr(err instanceof Error ? err.message : "Failed starting chat");
      } finally {
        setSending(false);
      }
      return;
    }
    if (isRunning) {
      setQueuedMsgs((prev) => [...prev, full]);
      return;
    }
    await dispatchSteer(full);
  };

  const sendQueuedNow = async (idx: number) => {
    if (!run) return;
    const msg = queuedMsgs[idx];
    if (!msg) return;
    setQueuedMsgs((prev) => prev.filter((_, i) => i !== idx));
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await duetApi.cancelRun(host, run.id);
    } catch {}
    await dispatchSteer(msg);
  };

  const handleSync = async () => {
    if (!run || syncing) return;
    setSyncing(true);
    void Haptics.selectionAsync();
    try {
      await duetApi.syncRun(host, run.id);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const handleAttachPhoto = async () => {
    setActionErr("");
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setActionErr("Photo library permission denied.");
        return;
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        base64: true,
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets[0]?.base64) return;
      const asset = picked.assets[0];
      setUploading(true);
      const fname = asset.fileName || `photo-${Date.now()}.jpg`;
      const uploaded = await duetApi.uploadImage(host, fname, asset.base64!);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setAttachments((prev) => [...prev, { name: uploaded.name || fname, url: uploaded.url }]);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleToggleVoice = async () => {
    setActionErr("");
    if (recording) {
      if (recTimerRef.current) {
        clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      setTranscribing(true);
      try {
        await recording.stopAndUnloadAsync();
        const uri = recording.getURI();
        setRecording(null);
        setRecordingSec(0);
        if (!uri) return;
        const b64 = await FileSystem.readAsStringAsync(uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        const res = await duetApi.transcribeVoice(host, "audio/m4a", b64);
        if (res.ok && res.text.trim()) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setReply((prev) => (prev ? `${prev} ${res.text.trim()}` : res.text.trim()));
        } else if (!res.ok) {
          setActionErr(res.error || "Voice transcription failed");
        }
      } catch (err) {
        setActionErr(err instanceof Error ? err.message : "Voice transcription failed");
      } finally {
        setTranscribing(false);
      }
      return;
    }

    try {
      const perm = await Audio.requestPermissionsAsync();
      if (!perm.granted) {
        setActionErr("Microphone permission required for voice input.");
        return;
      }
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });
      const rec = new Audio.Recording();
      await rec.prepareToRecordAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
      await rec.startAsync();
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setRecording(rec);
      setRecordingSec(0);
      recTimerRef.current = setInterval(() => setRecordingSec((s) => s + 1), 1000);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Could not start recording");
    }
  };

  const [copiedKey, setCopiedKey] = useState("");
  const copySnippet = (key: string, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    void Clipboard.setStringAsync(clean);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? "" : cur));
    }, 1300);
  };

  const nextWaitingCol = useMemo(
    () =>
      wsColumns.find(
        (c) =>
          c.id !== run?.id &&
          (c.status === "waiting_approval" || c.status === "waiting_input" || c.status === "rate_limited"),
      ) ?? null,
    [wsColumns, run?.id],
  );

  const handleApprove = async (stepId: string, approve: boolean, jumpNext = false) => {
    if (!run) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      if (approve) await duetApi.approveStep(host, run.id, stepId);
      else await duetApi.rejectStep(host, run.id, stepId);
      onRefresh();
      if (jumpNext && nextWaitingCol) {
        onSelectColumn(nextWaitingCol);
      }
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Action failed");
    }
  };

  const handleRetry = async (stepId: string) => {
    if (!run) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await duetApi.retryStep(host, run.id, stepId);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Retry failed");
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.wrap, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      {...edgePan.panHandlers}
    >
      {/* Slim Chat-First Header: Drawer ≡ · Title (Swipe L/R to Glide Columns) · Overview ◈ · Tools ⊞ */}
      <View
        style={[styles.header, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}
        {...headerPan.panHandlers}
      >
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenDrawer();
          }}
          style={styles.backBtn}
          hitSlop={10}
        >
          <Text style={[styles.drawerGlyph, { color: theme.text }]}>≡</Text>
        </Pressable>
        <View style={styles.headerMid}>
          <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
            {title}
          </Text>
          <View style={styles.headerMetaRow}>
            <View
              style={[
                styles.syncDot,
                { backgroundColor: connected ? theme.ok : theme.warn },
              ]}
            />
            <Text style={[styles.headerWs, { color: theme.textMuted }]} numberOfLines={1}>
              {run
                ? `${run.workspace === "home" ? "Home" : `/${run.workspace}`}${
                    run.workflow_name && run.workflow_name !== "quick" && run.workflow_name !== "imported"
                      ? ` · ⑂ ${run.workflow_name}`
                      : ""
                  }`
                : host.name}
            </Text>
            {sourceLabel ? (
              <Pressable
                style={[styles.syncPill, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                onPress={() => void handleSync()}
              >
                <View style={[styles.syncDot, { backgroundColor: isRunning ? theme.warn : theme.ok }]} />
                <Text style={[styles.syncTxt, { color: theme.textSoft }]}>
                  {syncing ? "Syncing…" : `${sourceLabel} ↻`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.headerRight}>
          {isRunning && run ? (
            <Pressable
              style={[styles.stopPill, { borderColor: theme.err, backgroundColor: theme.errBg }]}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                void duetApi.cancelRun(host, run.id).then(() => onRefresh());
              }}
            >
              <Text style={[styles.stopTxt, { color: theme.err }]}>Stop</Text>
            </Pressable>
          ) : (
            <>
              <Pressable
                style={[styles.hdrIconBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                hitSlop={6}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenOverview();
                }}
              >
                <Text style={[styles.hdrIconTxt, { color: theme.textSoft }]}>◈</Text>
              </Pressable>
              {run && (
                <Pressable
                  style={[styles.hdrIconBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onNewChat();
                  }}
                >
                  <Text style={[styles.hdrIconTxt, { color: theme.text }]}>+</Text>
                </Pressable>
              )}
              <Pressable
                style={[styles.hdrIconBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                hitSlop={6}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenTools();
                }}
              >
                <Text style={[styles.hdrIconTxt, { color: theme.accent }]}>⊞</Text>
              </Pressable>
              {run && (
                <Pressable
                  style={styles.moreBtn}
                  hitSlop={8}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setMenuOpen(true);
                  }}
                >
                  <Text style={[styles.moreGlyph, { color: theme.textMuted }]}>···</Text>
                </Pressable>
              )}
            </>
          )}
        </View>
      </View>

      {/* Niri Horizontal Workspace Column Strip (when workspace has active columns) */}
      {wsColumns.length > 1 && (
        <View style={[styles.niriStripBar, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.niriStripContent}
          >
            {wsColumns.map((colRun) => {
              const active = run?.id === colRun.id;
              const colDot =
                colRun.status === "running" || colRun.status === "waiting_approval"
                  ? theme.warn
                  : colRun.status === "failed"
                    ? theme.err
                    : theme.ok;
              const colLabel =
                (colRun.title || "").trim() ||
                parseUserTextAndImages(colRun.prompt).text.slice(0, 22) ||
                "Thread";
              return (
                <Pressable
                  key={colRun.id}
                  style={[
                    styles.niriColPill,
                    { borderColor: active ? theme.accent : theme.border },
                    active && { backgroundColor: theme.accentBg },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectColumn(colRun);
                  }}
                >
                  <View style={[styles.syncDot, { backgroundColor: colDot }]} />
                  <Text
                    style={[
                      styles.niriColTxt,
                      { color: active ? theme.text : theme.textMuted },
                    ]}
                    numberOfLines={1}
                  >
                    {colLabel}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              style={[styles.niriColAdd, { borderColor: theme.border }]}
              onPress={() => {
                void Haptics.selectionAsync();
                onNewChat();
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "600", color: theme.textMuted }}>+</Text>
            </Pressable>
          </ScrollView>
        </View>
      )}

      {/* Multi-Model Race Arena Scorecard Bar (when viewing a Race contender) */}
      {activeRace && run && (
        <View style={[styles.raceBar, { borderBottomColor: theme.border, backgroundColor: theme.bgCard }]}>
          <View style={styles.raceBarTop}>
            <Text style={[styles.raceBarTitle, { color: theme.accent }]}>⚔ Race Arena</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {onVerifyRace && (
                <Pressable
                  style={[styles.raceMiniBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
                  disabled={activeRace.verifying}
                  onPress={() => onVerifyRace(activeRace.gid)}
                >
                  <Text style={[styles.raceMiniTxt, { color: theme.textSoft }]}>
                    {activeRace.verifying ? "Verifying…" : "↻ Verify All"}
                  </Text>
                </Pressable>
              )}
              {onAdoptRaceWinner && (
                <Pressable
                  style={[styles.raceMiniBtn, { borderColor: theme.accent, backgroundColor: theme.accent }]}
                  disabled={Boolean(activeRace.adoptingId)}
                  onPress={() => onAdoptRaceWinner(activeRace.gid, run.id)}
                >
                  <Text style={[styles.raceMiniTxt, { color: theme.accentText, fontWeight: "700" }]}>
                    {activeRace.adoptingId === run.id ? "Adopting…" : "🏆 Adopt This"}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, paddingTop: 6 }}
          >
            {activeRace.runIds.map((rid) => {
              const entry = activeRace.entries.find((e) => e.run_id === rid);
              const colRun = wsColumns.find((c) => c.id === rid);
              const isCur = run.id === rid;
              const label = entry?.model || entry?.provider || colRun?.title?.slice(0, 18) || rid.slice(0, 6);
              return (
                <Pressable
                  key={rid}
                  style={[
                    styles.raceChip,
                    {
                      borderColor: isCur ? theme.accent : theme.border,
                      backgroundColor: isCur ? theme.accentBg : theme.bgElevated,
                    },
                  ]}
                  onPress={() => {
                    if (colRun) onSelectColumn(colRun);
                  }}
                >
                  <Text style={[styles.raceChipTxt, { color: isCur ? theme.text : theme.textSoft }]}>
                    {label}
                  </Text>
                  {entry && (entry.additions > 0 || entry.deletions > 0) ? (
                    <Text style={{ fontFamily: "monospace", fontSize: 10, color: theme.ok }}>
                      +{entry.additions} -{entry.deletions}
                    </Text>
                  ) : null}
                  {entry?.verify_ran ? (
                    <Text style={{ fontSize: 10, fontWeight: "700", color: entry.verify_ok ? theme.ok : theme.err }}>
                      {entry.verify_ok ? "✓" : "✗"}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      {actionErr ? (
        <Pressable style={[styles.errBanner, { backgroundColor: theme.errBg }]} onPress={() => setActionErr("")}>
          <Text style={[styles.errText, { color: theme.err }]}>{actionErr}</Text>
        </Pressable>
      ) : null}

      {/* Blank New Chat Canvas OR Live Conversation Stream */}
      {!detail || !run ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.blankContent}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={styles.blankWsRow}
          >
            {workspaces.map((ws) => {
              const sel = draftWorkspace === ws;
              return (
                <Pressable
                  key={ws}
                  style={[
                    styles.blankWsChip,
                    { borderColor: sel ? theme.accent : theme.border },
                    sel && { backgroundColor: theme.accentBg },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onChangeDraftWorkspace(ws);
                    if (ws === "home") setSelectedMode("conductor");
                  }}
                >
                  <Text style={[styles.blankWsTxt, { color: sel ? theme.accent : theme.textMuted }]}>
                    {ws === "home" ? "⌂ Home" : `/${ws}`}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.blankHero}>
            <Text style={[styles.blankTitle, { color: theme.text }]}>
              {draftWorkspace === "home" ? "Home Conductor" : `Chat in /${draftWorkspace}`}
            </Text>
            <Text style={[styles.blankSub, { color: theme.textMuted }]}>
              Swipe right from the left edge for threads &amp; issues, or tap ⊞ for Files, Diff, Shell &amp; Screen.
            </Text>
          </View>

          <View style={styles.quickStarters}>
            {[
              "Check git status and summarize recent changes",
              "Run tests and fix any failing checks",
              "Review current diff for bugs and edge cases",
            ].map((starter) => (
              <Pressable
                key={starter}
                style={[styles.starterPill, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                onPress={() => setReply(starter)}
              >
                <Text style={[styles.starterTxt, { color: theme.textSoft }]}>{starter}</Text>
              </Pressable>
            ))}
          </View>

          {issues.length > 0 && (
            <View style={[styles.blankIssues, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
              <Text style={[styles.blankIssuesTitle, { color: theme.textMuted }]}>
                OPEN ISSUES ({issues.length})
              </Text>
              {issues.slice(0, 3).map((iss) => {
                const refKey = iss.key || `#${iss.number}`;
                return (
                  <Pressable
                    key={`${iss.source || "gh"}-${refKey}`}
                    style={[styles.blankIssueRow, { borderTopColor: theme.border }]}
                    onPress={() =>
                      void onStartNewThread({
                        workspace: iss.workspace || "home",
                        prompt: `Resolve issue ${refKey} ("${iss.title}")${iss.url ? `\nURL: ${iss.url}` : ""}\nInspect the repo, implement the fix, and verify tests pass.`,
                        provider: selectedProvider || defaultProvider,
                        mode: "conductor",
                        verifyLoopMax: 3,
                      })
                    }
                  >
                    <Text style={[styles.blankIssueKey, { color: theme.accent }]}>{refKey}</Text>
                    <Text style={[styles.blankIssueTxt, { color: theme.text }]} numberOfLines={1}>
                      {iss.title}
                    </Text>
                    <Text style={{ fontSize: 11, fontWeight: "600", color: theme.accent }}>✦</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>
      ) : (
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        scrollEventThrottle={80}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          const distFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
          isNearBottomRef.current = distFromBottom < 96;
        }}
        onContentSizeChange={() => {
          if (isRunning && isNearBottomRef.current) {
            scrollRef.current?.scrollToEnd({ animated: false });
          }
        }}
      >
        {detail.steps.map((step, idx) => {
          const rawPrompt = idx === 0 && !step.prompt?.trim() ? run.prompt || "" : step.prompt || "";
          const parsedUser = parseUserTextAndImages(rawPrompt);
          const acts = activityByStep[step.step_id] ?? [];
          const expanded = Boolean(expandedSteps[step.step_id]);
          const stepRunning = step.status === "running";
          const dur = formatDuration(step.started_at, step.finished_at);

          return (
            <View key={step.step_id} style={styles.turnBlock}>
              {/* Right-aligned User Bubble + Inline Uploaded Images */}
              {(parsedUser.text || parsedUser.images.length > 0) && (
                <View style={styles.userRow}>
                  {parsedUser.images.length > 0 && (
                    <View style={styles.userImgList}>
                      {parsedUser.images.map((im, i) => {
                        const uri = authAssetUrl(host, im.url);
                        return (
                          <Pressable
                            key={`${im.url}-${i}`}
                            style={[styles.userImgCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                            onPress={() => setLightbox({ uri, name: im.name })}
                          >
                            <Image source={{ uri }} style={styles.userImg} resizeMode="cover" />
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                  {parsedUser.text ? (
                    <View style={styles.userBubbleRow}>
                      <Pressable
                        hitSlop={8}
                        style={[styles.copyChipBtn, { borderColor: theme.border }]}
                        onPress={() => copySnippet(`u:${step.step_id}`, parsedUser.text)}
                      >
                        <Text
                          style={[
                            styles.copyChipTxt,
                            { color: copiedKey === `u:${step.step_id}` ? theme.ok : theme.textMuted },
                          ]}
                        >
                          {copiedKey === `u:${step.step_id}` ? "✓" : "⧉"}
                        </Text>
                      </Pressable>
                      <View style={[styles.userBubble, { backgroundColor: theme.bgBubble, borderColor: theme.border }]}>
                        <Text selectable style={[styles.userText, { color: theme.text }]}>
                          {parsedUser.text}
                        </Text>
                      </View>
                    </View>
                  ) : null}
                </View>
              )}

              {/* Collapsible Thinking / Tool Drawer */}
              {(acts.length > 0 || stepRunning) && (
                <View style={styles.activityWrap}>
                  <Pressable
                    style={styles.activityToggle}
                    onPress={() =>
                      setExpandedSteps((prev) => ({ ...prev, [step.step_id]: !prev[step.step_id] }))
                    }
                  >
                    {stepRunning && <ActivityIndicator size="small" color={theme.textMuted} style={{ transform: [{ scale: 0.7 }] }} />}
                    <Text style={[styles.activityLabel, { color: theme.textMuted }]}>
                      {stepRunning
                        ? `Working${dur ? ` for ${dur}` : ""}…`
                        : `Worked${dur ? ` for ${dur}` : ""}`}
                      {acts.length > 0 ? ` · ${acts.length} steps` : ""} {expanded ? "▾" : "›"}
                    </Text>
                  </Pressable>

                  {(expanded || (stepRunning && acts.length > 0)) && (
                    <View style={[styles.activityDrawer, { borderLeftColor: theme.borderStrong }]}>
                      {(expanded ? acts : acts.slice(-3)).map((ev) => (
                        <Text
                          key={ev.id}
                          style={[
                            styles.activityLine,
                            { color: ev.kind === "thought" ? theme.textMuted : theme.textSoft },
                          ]}
                          numberOfLines={expanded ? 4 : 2}
                        >
                          {ev.kind === "command" ? "$ " : ev.kind === "tool" ? "› " : ""}
                          {ev.text.trim()}
                        </Text>
                      ))}
                    </View>
                  )}
                </View>
              )}

              {/* Approval Bar */}
              {step.status === "waiting_approval" && (
                <View style={[styles.approvalBox, { borderColor: theme.warn, backgroundColor: theme.warnBg }]}>
                  <Text style={[styles.approvalTitle, { color: theme.warn }]}>Approval required</Text>
                  <View style={styles.approvalBtns}>
                    <Pressable
                      style={[styles.approveBtn, { backgroundColor: theme.ok }]}
                      onPress={() => void handleApprove(step.step_id, true)}
                    >
                      <Text style={styles.approveTxt}>Approve</Text>
                    </Pressable>
                    {nextWaitingCol && (
                      <Pressable
                        style={[styles.approveBtn, { backgroundColor: theme.accent }]}
                        onPress={() => void handleApprove(step.step_id, true, true)}
                      >
                        <Text style={styles.approveTxt}>Approve &amp; Next</Text>
                      </Pressable>
                    )}
                    <Pressable
                      style={[styles.rejectBtn, { borderColor: theme.err }]}
                      onPress={() => void handleApprove(step.step_id, false)}
                    >
                      <Text style={[styles.rejectTxt, { color: theme.err }]}>Reject</Text>
                    </Pressable>
                  </View>
                </View>
              )}

              {/* Assistant Prose (borderless, calm) */}
              {step.output ? (
                <View style={styles.assistantWrap}>
                  <MarkdownView
                    text={step.output}
                    host={host}
                    onOpenFile={onOpenFile}
                    onPreviewImage={(uri, alt) => setLightbox({ uri, name: alt })}
                  />
                  <View style={styles.msgCopyRow}>
                    <Pressable
                      hitSlop={8}
                      style={[styles.copyChipBtn, { borderColor: theme.border }]}
                      onPress={() => copySnippet(`a:${step.step_id}`, step.output)}
                    >
                      <Text
                        style={[
                          styles.copyChipTxt,
                          { color: copiedKey === `a:${step.step_id}` ? theme.ok : theme.textMuted },
                        ]}
                      >
                        {copiedKey === `a:${step.step_id}` ? "✓ Copied" : "⧉ Copy"}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {/* Step Error + Retry */}
              {step.error ? (
                <View style={[styles.stepErrBox, { borderColor: theme.err, backgroundColor: theme.errBg }]}>
                  <Text selectable style={[styles.stepErrTxt, { color: theme.err }]}>
                    {step.error}
                  </Text>
                  <Pressable
                    style={[styles.retryBtn, { borderColor: theme.borderStrong }]}
                    onPress={() => void handleRetry(step.step_id)}
                  >
                    <Text style={[styles.retryTxt, { color: theme.text }]}>Retry</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })}

        {/* Live Tasks Progress Card */}
        {(() => {
          const evs = detail.events ?? [];
          let tasks: Array<{ text: string; status: string }> = [];
          for (let i = evs.length - 1; i >= 0; i--) {
            if (evs[i].kind === "tasks" && evs[i].text) {
              try {
                const arr = JSON.parse(evs[i].text) as Array<{ text?: string; title?: string; status?: string }>;
                if (Array.isArray(arr) && arr.length > 0) {
                  tasks = arr
                    .map((t) => ({
                      text: String(t.text ?? t.title ?? "").trim(),
                      status: String(t.status ?? "pending").toLowerCase(),
                    }))
                    .filter((t) => t.text.length > 0);
                  break;
                }
              } catch {}
            }
          }
          const doneCnt = tasks.filter((t) => t.status === "done" || t.status === "completed" || t.status === "skipped").length;
          if (tasks.length === 0 || doneCnt === tasks.length) return null;
          return (
            <View style={[styles.promptCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
              <Text style={[styles.promptTitle, { color: theme.text }]}>
                Tasks · {doneCnt}/{tasks.length}
              </Text>
              {tasks.map((t, i) => {
                const isDone = t.status === "done" || t.status === "completed";
                const isRunning = t.status === "in_progress" || t.status === "running";
                return (
                  <Text
                    key={`task-${i}`}
                    style={{
                      fontSize: 12.5,
                      color: isRunning ? theme.text : isDone ? theme.textMuted : theme.textSoft,
                      fontWeight: isRunning ? "600" : "400",
                    }}
                  >
                    {isDone ? "✓ " : isRunning ? "● " : "○ "}
                    {t.text}
                  </Text>
                );
              })}
            </View>
          );
        })()}

        {/* Live Inspectable Subagents (finished subagents from earlier prompts hidden behind toggle) */}
        {(detail.children ?? []).length > 0 && (() => {
          const allChildren = detail.children ?? [];
          const latestStep = detail.steps.length > 1 ? detail.steps[detail.steps.length - 1] : null;
          const cutoff = latestStep && latestStep.started_at > 0 ? latestStep.started_at : 0;
          const currentChildren = allChildren.filter((c) => {
            const st = c.run.status;
            const live =
              st === "running" ||
              st === "pending" ||
              st === "waiting_approval" ||
              st === "waiting_input";
            return live || cutoff === 0 || !c.run.created_at || c.run.created_at + 2000 >= cutoff;
          });
          const earlierChildren = allChildren.filter((c) => !currentChildren.includes(c));
          const visibleChildren = showEarlierSubagents
            ? [...currentChildren, ...earlierChildren]
            : currentChildren;
          return (
          <View style={{ gap: 8, marginVertical: 4 }}>
            {visibleChildren.map((child) => {
              const cid = child.run.id;
              const cRun = child.run;
              const cRunning = cRun.status === "running";
              const isOpen = expandedChildren[cid] ?? false;
              const cActs = (child.events ?? []).filter(
                (e) => e.kind === "thought" || e.kind === "command" || e.kind === "tool",
              );
              const lastOut =
                child.steps
                  .map((s) => s.output || "")
                  .filter(Boolean)
                  .join("\n")
                  .trim() || "";
              const dotCol =
                cRunning
                  ? theme.warn
                  : cRun.status === "failed"
                    ? theme.err
                    : theme.ok;
              return (
                <View
                  key={cid}
                  style={[
                    styles.subCard,
                    {
                      borderColor: cRunning ? theme.accent : theme.border,
                      backgroundColor: theme.bgCard,
                    },
                  ]}
                >
                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <Pressable
                      style={[styles.subHead, { flex: 1 }]}
                      onPress={() => onSelectColumn(cRun)}
                    >
                      <View style={[styles.subDot, { backgroundColor: dotCol }]} />
                      <Text style={[styles.subTitle, { color: theme.accent }]} numberOfLines={1}>
                        {cRun.role || cRun.title || "Subagent"}
                      </Text>
                      <Text style={[styles.subMeta, { color: theme.textMuted }]}>
                        {child.steps[0]?.provider || ""} · {cRun.status} ↗
                      </Text>
                    </Pressable>
                    <Pressable
                      style={{ paddingHorizontal: 10, paddingVertical: 8 }}
                      onPress={() =>
                        setExpandedChildren((prev) => ({ ...prev, [cid]: !isOpen }))
                      }
                    >
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                        {isOpen ? "▾" : "▸"}
                      </Text>
                    </Pressable>
                  </View>
                  {isOpen && (
                    <View style={styles.subBody}>
                      {cActs.length > 0 && (
                        <View style={[styles.activityDrawer, { borderLeftColor: theme.borderStrong }]}>
                          {cActs.slice(-4).map((ev) => (
                            <Text
                              key={ev.id}
                              style={[
                                styles.activityLine,
                                { color: ev.kind === "thought" ? theme.textMuted : theme.textSoft },
                              ]}
                              numberOfLines={2}
                            >
                              {ev.kind === "command" ? "$ " : ev.kind === "tool" ? "› " : ""}
                              {ev.text.trim()}
                            </Text>
                          ))}
                        </View>
                      )}
                      {lastOut ? (
                        <Text
                          selectable
                          style={[styles.subOutput, { color: theme.textSoft }]}
                          numberOfLines={10}
                        >
                          {lastOut}
                        </Text>
                      ) : null}
                      <View style={styles.subSteerRow}>
                        <TextInput
                          style={[
                            styles.subSteerInput,
                            {
                              borderColor: theme.border,
                              backgroundColor: theme.bgInput,
                              color: theme.text,
                            },
                          ]}
                          placeholder="Steer subagent…"
                          placeholderTextColor={theme.textDim}
                          value={childSteers[cid] || ""}
                          onChangeText={(txt) =>
                            setChildSteers((prev) => ({ ...prev, [cid]: txt }))
                          }
                        />
                        <Pressable
                          style={[
                            styles.subSteerBtn,
                            {
                              backgroundColor: theme.accent,
                              opacity: (childSteers[cid] || "").trim() ? 1 : 0.4,
                            },
                          ]}
                          disabled={!(childSteers[cid] || "").trim() || childSteerBusy === cid}
                          onPress={() => void steerChildAgent(cid)}
                        >
                          <Text style={[styles.subSteerBtnTxt, { color: theme.accentText }]}>
                            {childSteerBusy === cid ? "…" : "Steer"}
                          </Text>
                        </Pressable>
                        {cRunning && (
                          <Pressable
                            style={[styles.subStopBtn, { borderColor: theme.err }]}
                            onPress={() =>
                              void duetApi.cancelRun(host, cid).then(() => onRefresh())
                            }
                          >
                            <Text style={{ fontSize: 11, fontWeight: "600", color: theme.err }}>
                              Stop
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
            {earlierChildren.length > 0 && (
              <Pressable
                style={{
                  alignSelf: "flex-start",
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: theme.border,
                }}
                onPress={() => setShowEarlierSubagents((v) => !v)}
              >
                <Text style={{ fontSize: 11, color: theme.textMuted }}>
                  {showEarlierSubagents
                    ? `Hide ${earlierChildren.length} earlier ${earlierChildren.length === 1 ? "subagent" : "subagents"} ▾`
                    : `${earlierChildren.length} earlier ${earlierChildren.length === 1 ? "subagent" : "subagents"} ▸`}
                </Text>
              </Pressable>
            )}
          </View>
          );
        })()}

        {/* HTML Render Cards (tap to open interactive page) */}
        {(detail.events ?? [])
          .filter((e) => e.kind === "html_render")
          .map((ev) => {
            let title = "Interactive HTML";
            let url = "";
            try {
              const p = JSON.parse(ev.text) as { title?: string; url?: string };
              if (p.title) title = p.title;
              if (p.url) url = p.url;
            } catch {
              // ignore
            }
            if (!url) return null;
            return (
              <Pressable
                key={`hr-${ev.id}`}
                style={[styles.promptCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                onPress={() => void openHtmlPreview(title, url)}
              >
                <Text style={[styles.promptTitle, { color: theme.accent }]}>
                  HTML · {title} ↗
                </Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>
                  Tap to preview or open in browser
                </Text>
              </Pressable>
            );
          })}

        {/* Interactive Multi-Type Prompt Cards */}
        {(detail.prompts ?? []).map((prm) => (
          <MobilePromptCard
            key={prm.id}
            prompt={prm}
            onSubmit={async (ans) => {
              await duetApi.answerPrompt(host, run.id, prm.id, JSON.stringify({ answers: ans }));
              if (prm.id.startsWith("t3prm_")) {
                const lines = Object.entries(ans)
                  .filter(([, v]) => v !== undefined && v !== "")
                  .map(([k, v]) => `- **${k}**: ${Array.isArray(v) ? v.join(", ") : String(v)}`);
                if (lines.length > 0) {
                  await duetApi.steerRun(host, run.id, { note: lines.join("\n") });
                }
              }
              onRefresh();
            }}
            onDismiss={async () => {
              await duetApi.dismissPrompt(host, run.id, prm.id);
              onRefresh();
            }}
          />
        ))}
      </ScrollView>
      )}

      {/* Sticky 1-Tap Live Tool Approval Banner (from duet hook-approve) */}
      {(() => {
        const toolPrm = (detail?.prompts ?? []).find((p) => {
          if (p.status !== "pending") return false;
          try {
            const spec = JSON.parse(p.spec_json || "{}");
            return spec?.questions?.[0]?.id === "decision";
          } catch {
            return false;
          }
        });
        if (!toolPrm || !run) return null;
        let opts: string[] = ["Allow once", "Deny"];
        try {
          const spec = JSON.parse(toolPrm.spec_json || "{}");
          if (Array.isArray(spec?.questions?.[0]?.options)) {
            opts = spec.questions[0].options.map(String);
          }
        } catch {}
        const allowThreadOpt = opts.find((o) => o.toLowerCase().includes("for thread"));
        const isDangerous = toolPrm.title.includes("Dangerous") || toolPrm.title.includes("⚠");
        const answerTool = async (choice: string) => {
          void Haptics.notificationAsync(
            choice === "Deny"
              ? Haptics.NotificationFeedbackType.Warning
              : Haptics.NotificationFeedbackType.Success,
          );
          await duetApi.answerPrompt(
            host,
            run.id,
            toolPrm.id,
            JSON.stringify({ answers: { decision: choice } }),
          );
          onRefresh();
        };
        return (
          <View
            style={[
              styles.toolApproveBar,
              {
                backgroundColor: isDangerous ? theme.errBg : theme.warnBg,
                borderTopColor: isDangerous ? theme.err : theme.warn,
              },
            ]}
          >
            <View style={{ gap: 2 }}>
              <Text style={[styles.toolApproveTitle, { color: theme.text }]} numberOfLines={1}>
                {toolPrm.title}
              </Text>
              {toolPrm.description ? (
                <Text style={[styles.toolApproveDesc, { color: theme.textSoft }]} numberOfLines={2}>
                  {toolPrm.description}
                </Text>
              ) : null}
            </View>
            <View style={styles.toolApproveBtns}>
              <Pressable
                style={[styles.toolApproveBtn, { backgroundColor: theme.ok }]}
                onPress={() => void answerTool("Allow once")}
              >
                <Text style={[styles.toolApproveBtnTxt, { color: "#09090b" }]}>Allow once</Text>
              </Pressable>
              {allowThreadOpt ? (
                <Pressable
                  style={[styles.toolApproveBtn, { backgroundColor: theme.accent }]}
                  onPress={() => void answerTool(allowThreadOpt)}
                >
                  <Text style={[styles.toolApproveBtnTxt, { color: theme.accentText }]}>
                    Allow thread
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                style={[styles.toolApproveBtn, { backgroundColor: theme.err }]}
                onPress={() => void answerTool("Deny")}
              >
                <Text style={[styles.toolApproveBtnTxt, { color: "#fff" }]}>Deny</Text>
              </Pressable>
            </View>
          </View>
        );
      })()}

      {/* Bottom Unified Composer (works for Blank New Chat, Live Threads & T3 Code follow-ups) */}
      {/* Subtle Right-Edge Vertical Niri Workspace Rail (swipe up/down to change workspace, tap for Overview) */}
      {workspaces.length > 1 && (
        <View style={styles.wsRailWrap} {...railPan.panHandlers}>
          {workspaces.map((ws) => {
            const on = ws === activeWorkspace;
            return (
              <View
                key={ws}
                style={[
                  styles.wsRailDot,
                  {
                    backgroundColor: on ? theme.accent : theme.borderStrong,
                    height: on ? 18 : 6,
                  },
                ]}
              />
            );
          })}
        </View>
      )}
      <View style={[styles.composerOuter, { borderTopColor: theme.border, backgroundColor: theme.bg }]}>
          {queuedMsgs.length > 0 && (
            <View style={{ paddingHorizontal: 12, paddingTop: 6, gap: 4 }}>
              <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textMuted }}>
                Queued ({queuedMsgs.length}) · sends when turn finishes
              </Text>
              {queuedMsgs.map((qm, idx) => (
                <View
                  key={`qm-${idx}`}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bgCard,
                  }}
                >
                  <Text style={{ flex: 1, fontSize: 12, color: theme.textSoft }} numberOfLines={1}>
                    {qm}
                  </Text>
                  <Pressable onPress={() => void sendQueuedNow(idx)}>
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                      Send now
                    </Text>
                  </Pressable>
                  <Pressable onPress={() => setQueuedMsgs((prev) => prev.filter((_, i) => i !== idx))}>
                    <Text style={{ fontSize: 13, color: theme.textMuted, paddingHorizontal: 4 }}>×</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}
          {attachments.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.attStrip}>
              {attachments.map((att, idx) => (
                <Pressable
                  key={`${att.url}-${idx}`}
                  style={[styles.attChip, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                  onPress={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Image source={{ uri: authAssetUrl(host, att.url) }} style={styles.attThumb} />
                  <Text style={[styles.attName, { color: theme.textSoft }]} numberOfLines={1}>
                    {att.name} ×
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          {recording ? (
            <View style={[styles.voiceBar, { borderColor: theme.err, backgroundColor: theme.bgCard }]}>
              <View style={[styles.recDot, { backgroundColor: theme.err }]} />
              <Text style={[styles.voiceTxt, { color: theme.text }]}>
                Listening… {recordingSec}s
              </Text>
              <Pressable
                style={[styles.voiceDoneBtn, { backgroundColor: theme.accent }]}
                onPress={() => void handleToggleVoice()}
              >
                <Text style={[styles.voiceDoneTxt, { color: theme.accentText }]}>Done</Text>
              </Pressable>
            </View>
          ) : (
            <View style={[styles.composerBox, { borderColor: theme.borderStrong, backgroundColor: theme.bgCard }]}>
              <TextInput
                style={[styles.input, { color: theme.text }]}
                placeholder={
                  !run
                    ? `Message ${draftWorkspace === "home" ? "Home Conductor" : `/${draftWorkspace}`}…`
                    : isT3Synced
                      ? "Send a local Duet follow-up…"
                      : "Ask a follow-up…"
                }
                placeholderTextColor={theme.textDim}
                value={reply}
                onChangeText={setReply}
                multiline
                maxLength={8000}
              />
              <View style={styles.composerRow}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ flex: 1 }}
                  contentContainerStyle={styles.composerLeft}
                >
                  <Pressable
                    style={[styles.toolBtn, { borderColor: theme.border }]}
                    onPress={() => void handleAttachPhoto()}
                    disabled={uploading}
                  >
                    <Text style={[styles.toolTxt, { color: theme.textSoft }]}>
                      {uploading ? "…" : "+"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.toolBtn, { borderColor: theme.border }]}
                    onPress={() => void handleToggleVoice()}
                    disabled={transcribing}
                  >
                    <Text style={[styles.toolTxt, { color: theme.textSoft }]}>
                      {transcribing ? "…" : "Mic"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.provChip, { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated }]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setPickerOpen(true);
                    }}
                  >
                    <Text style={[styles.provTxt, { color: theme.text }]}>
                      {!run && raceMode
                        ? `⚔ Race (${Math.max(2, raceProviders.length)})`
                        : !run && selectedWorkflow !== "quick"
                          ? `⑂ ${selectedWorkflow}`
                          : `${selectedProvider || defaultProvider || "model"}${
                              !run && selectedMode === "conductor" ? " · ✦" : ""
                            }`}{" "}
                      ▾
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.provChip,
                      {
                        borderColor: loopMax > 0 ? theme.accent : theme.border,
                        backgroundColor: loopMax > 0 ? theme.accentBg : "transparent",
                      },
                    ]}
                    disabled={loopBusy}
                    onPress={() => void toggleVerifyLoop()}
                  >
                    <Text
                      style={[
                        styles.provTxt,
                        { color: loopMax > 0 ? theme.accent : theme.textMuted },
                      ]}
                    >
                      {loopMax > 0 ? `↻ Loop ${loopMax}` : "↻ Loop"}
                    </Text>
                  </Pressable>
                </ScrollView>

                <Pressable
                  style={[
                    styles.sendBtn,
                    {
                      backgroundColor: theme.accent,
                      opacity: (reply.trim() || attachments.length > 0) && !sending ? 1 : 0.32,
                    },
                  ]}
                  disabled={(!reply.trim() && attachments.length === 0) || sending}
                  onPress={() => void sendReply()}
                >
                  <Text style={[styles.sendTxt, { color: theme.accentText }]}>
                    {sending ? "…" : isRunning ? "+" : "↑"}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
      </View>

      {/* Provider, Workflow & Race Arena Picker Sheet */}
      <Modal visible={pickerOpen} transparent animationType="fade" onRequestClose={() => setPickerOpen(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setPickerOpen(false)}>
          <Pressable
            style={[styles.sheetCard, { backgroundColor: theme.bgCard, borderColor: theme.borderStrong, padding: 14, gap: 12 }]}
            onPress={() => {}}
          >
            <Text style={[styles.promptTitle, { color: theme.text }]}>
              {!run ? "Workflow, Provider & Race" : "Provider"}
            </Text>

            {!run && (
              <>
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                  WORKFLOW / RACE ARENA
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  <Pressable
                    style={[
                      styles.blankWsChip,
                      { borderColor: !raceMode && selectedWorkflow === "quick" ? theme.accent : theme.border },
                      !raceMode && selectedWorkflow === "quick" && { backgroundColor: theme.accentBg },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setRaceMode(false);
                      setSelectedWorkflow("quick");
                    }}
                  >
                    <Text
                      style={[
                        styles.blankWsTxt,
                        { color: !raceMode && selectedWorkflow === "quick" ? theme.accent : theme.textMuted },
                      ]}
                    >
                      Quick Chat
                    </Text>
                  </Pressable>
                  {workflows
                    .filter((w) => w.name !== "quick")
                    .map((wf) => {
                      const active = !raceMode && selectedWorkflow === wf.name;
                      return (
                        <Pressable
                          key={wf.name}
                          style={[
                            styles.blankWsChip,
                            { borderColor: active ? theme.accent : theme.border },
                            active && { backgroundColor: theme.accentBg },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setRaceMode(false);
                            setSelectedWorkflow(wf.name);
                          }}
                        >
                          <Text style={[styles.blankWsTxt, { color: active ? theme.accent : theme.text }]}>
                            ⑂ {wf.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  {providers.filter((p) => p.available).length >= 2 && (
                    <Pressable
                      style={[
                        styles.blankWsChip,
                        { borderColor: raceMode ? theme.accent : theme.border },
                        raceMode && { backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        const next = !raceMode;
                        setRaceMode(next);
                        if (next && raceProviders.length < 2) {
                          setRaceProviders(
                            providers
                              .filter((p) => p.available)
                              .slice(0, 2)
                              .map((p) => p.id),
                          );
                        }
                      }}
                    >
                      <Text style={[styles.blankWsTxt, { color: raceMode ? theme.accent : theme.text }]}>
                        ⚔ Race Arena
                      </Text>
                    </Pressable>
                  )}
                </View>
              </>
            )}

            <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
              {!run && raceMode ? `RACE CONTENDERS (${raceProviders.length}/3)` : "PROVIDER"}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {providers
                .filter((p) => p.available)
                .map((p) => {
                  const active =
                    !run && raceMode
                      ? raceProviders.includes(p.id)
                      : (selectedProvider || defaultProvider) === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      style={[
                        styles.blankWsChip,
                        { borderColor: active ? theme.accent : theme.border },
                        active && { backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        if (!run && raceMode) toggleRaceProvider(p.id);
                        else setSelectedProvider(p.id);
                      }}
                    >
                      <Text style={[styles.blankWsTxt, { color: active ? theme.accent : theme.text }]}>
                        {p.label || p.id}
                      </Text>
                    </Pressable>
                  );
                })}
            </View>

            {!run && raceMode && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {draftWorkspace !== "home" && (
                  <Pressable
                    style={[
                      styles.blankWsChip,
                      { borderColor: raceWorktree ? theme.accent : theme.border },
                      raceWorktree && { backgroundColor: theme.accentBg },
                    ]}
                    onPress={() => setRaceWorktree((v) => !v)}
                  >
                    <Text style={[styles.blankWsTxt, { color: raceWorktree ? theme.accent : theme.textMuted }]}>
                      ⎇ Isolated worktrees
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  style={[
                    styles.blankWsChip,
                    { borderColor: raceAutoVerify ? theme.accent : theme.border },
                    raceAutoVerify && { backgroundColor: theme.accentBg },
                  ]}
                  onPress={() => setRaceAutoVerify((v) => !v)}
                >
                  <Text style={[styles.blankWsTxt, { color: raceAutoVerify ? theme.accent : theme.textMuted }]}>
                    ↻ Auto-verify
                  </Text>
                </Pressable>
              </View>
            )}

            {!run && (
              <>
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                  INTERACTION MODE
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {(["conductor", "default", "plan", "auto"] as const).map((m) => {
                    const active = selectedMode === m;
                    return (
                      <Pressable
                        key={m}
                        style={[
                          styles.blankWsChip,
                          { borderColor: active ? theme.accent : theme.border },
                          active && { backgroundColor: theme.accentBg },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setSelectedMode(m);
                        }}
                      >
                        <Text style={[styles.blankWsTxt, { color: active ? theme.accent : theme.textMuted }]}>
                          {m === "conductor" ? "✦ Conductor" : m}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            )}
            <Pressable
              style={[styles.approveBtn, { backgroundColor: theme.accent, alignItems: "center", paddingVertical: 9 }]}
              onPress={() => setPickerOpen(false)}
            >
              <Text style={[styles.approveTxt, { color: theme.accentText }]}>Done</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* In-App HTML Preview Sheet */}
      <Modal visible={!!htmlPreview} transparent animationType="slide" onRequestClose={() => setHtmlPreview(null)}>
        <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: 48 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 14,
              paddingBottom: 10,
              borderBottomWidth: 1,
              borderBottomColor: theme.border,
              gap: 8,
            }}
          >
            <Text style={{ flex: 1, fontSize: 14, fontWeight: "600", color: theme.text }} numberOfLines={1}>
              {htmlPreview?.title || "Interactive HTML"}
            </Text>
            <Pressable
              style={[styles.retryBtn, { borderColor: theme.border }]}
              onPress={() =>
                setHtmlPreview((cur) => (cur ? { ...cur, showSource: !cur.showSource } : null))
              }
            >
              <Text style={{ fontSize: 12, color: theme.textSoft }}>
                {htmlPreview?.showSource ? "Reader" : "Source"}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.retryBtn, { borderColor: theme.accent, backgroundColor: theme.accent }]}
              onPress={() => {
                if (htmlPreview?.url) void Linking.openURL(htmlPreview.url);
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: theme.accentText }}>Browser ↗</Text>
            </Pressable>
            <Pressable onPress={() => setHtmlPreview(null)}>
              <Text style={{ fontSize: 16, color: theme.textMuted, paddingHorizontal: 6 }}>✕</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 14 }}>
            {htmlPreview?.loading ? (
              <ActivityIndicator color={theme.accent} />
            ) : htmlPreview?.showSource ? (
              <Text selectable style={{ fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 11.5, color: theme.textSoft }}>
                {htmlPreview?.html || "(empty)"}
              </Text>
            ) : (
              <Text selectable style={{ fontSize: 13.5, lineHeight: 20, color: theme.text }}>
                {(htmlPreview?.html || "")
                  .replace(/<style[\s\S]*?<\/style>/gi, "")
                  .replace(/<script[\s\S]*?<\/script>/gi, "")
                  .replace(/<[^>]+>/g, "\n")
                  .replace(/\n{3,}/g, "\n\n")
                  .trim() || "Tap Browser ↗ above to view full interactive visuals."}
              </Text>
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* Overflow Actions Sheet */}
      <Modal visible={menuOpen && Boolean(run)} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setMenuOpen(false)}>
          <View style={[styles.sheetCard, { backgroundColor: theme.bgCard, borderColor: theme.borderStrong }]}>
            <Pressable
              style={[styles.sheetRow, { borderBottomColor: theme.border }]}
              onPress={() => {
                setMenuOpen(false);
                void handleSync();
              }}
            >
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Refresh Thread</Text>
            </Pressable>
            {run && (
              <Pressable
                style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                onPress={() => {
                  setMenuOpen(false);
                  void duetApi.rewindRun(host, run.id).then(() => onRefresh());
                }}
              >
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Rewind Changes</Text>
              </Pressable>
            )}
            {run && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  setMenuOpen(false);
                  void duetApi.settleRun(host, run.id).then(() => {
                    onRefresh();
                    onBack();
                  });
                }}
              >
                <Text style={[styles.sheetRowTxt, { color: theme.ok }]}>Settle Thread</Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      </Modal>

      {/* Fullscreen Image Lightbox */}
      <Modal visible={Boolean(lightbox)} transparent animationType="fade" onRequestClose={() => setLightbox(null)}>
        <View style={styles.lightboxBg}>
          <View style={styles.lightboxHead}>
            <Text style={styles.lightboxTitle} numberOfLines={1}>
              {lightbox?.name || "Image"}
            </Text>
            <Pressable style={styles.lightboxClose} onPress={() => setLightbox(null)}>
              <Text style={styles.lightboxCloseTxt}>Done</Text>
            </Pressable>
          </View>
          {lightbox && (
            <Image source={{ uri: lightbox.uri }} style={styles.lightboxImg} resizeMode="contain" />
          )}
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { width: 28, height: 30, alignItems: "center", justifyContent: "center" },
  backGlyph: { fontSize: 25, lineHeight: 27, fontWeight: "300" },
  headerMid: { flex: 1, minWidth: 0 },
  headerTitle: { fontSize: 14, fontWeight: "500" },
  headerMetaRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 1 },
  headerWs: { fontSize: 11, fontFamily: "monospace" },
  syncPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 0,
  },
  syncDot: { width: 5, height: 5, borderRadius: 3 },
  syncTxt: { fontSize: 10.5, fontWeight: "500" },
  stopPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  stopTxt: { fontSize: 12, fontWeight: "600" },
  moreBtn: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  moreGlyph: { fontSize: 18, fontWeight: "700", letterSpacing: 1 },
  errBanner: { paddingHorizontal: 14, paddingVertical: 8 },
  errText: { fontSize: 12.5 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 14, paddingVertical: 12, gap: 14 },
  turnBlock: { gap: 8 },
  userRow: { alignItems: "flex-end", gap: 5 },
  userBubble: {
    maxWidth: "86%",
    borderRadius: 13,
    borderWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  userText: { fontSize: 14, lineHeight: 20 },
  userImgList: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6 },
  userImgCard: {
    width: 168,
    height: 116,
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
  },
  userImg: { width: "100%", height: "100%" },
  activityWrap: { gap: 4 },
  activityToggle: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 },
  activityLabel: { fontSize: 12.5, fontWeight: "500" },
  activityDrawer: {
    borderLeftWidth: 2,
    paddingLeft: 10,
    paddingVertical: 3,
    gap: 4,
  },
  activityLine: { fontSize: 12, fontFamily: "monospace", lineHeight: 17 },
  assistantWrap: { paddingVertical: 2 },
  userBubbleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
  },
  msgCopyRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 4,
  },
  copyChipBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  copyChipTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  approvalBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  approvalTitle: { fontSize: 13, fontWeight: "600" },
  approvalBtns: { flexDirection: "row", gap: 8 },
  approveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  approveTxt: { color: "#052e16", fontSize: 12.5, fontWeight: "700" },
  rejectBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  rejectTxt: { fontSize: 12.5, fontWeight: "600" },
  stepErrBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 8,
  },
  stepErrTxt: { fontSize: 12.5, fontFamily: "monospace" },
  retryBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  retryTxt: { fontSize: 12, fontWeight: "500" },
  readonlyBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  readonlyTxt: { fontSize: 12.5 },
  readonlySyncBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  readonlySyncTxt: { fontSize: 12, fontWeight: "500" },
  composerOuter: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  attStrip: { gap: 6 },
  attChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingRight: 8,
    paddingLeft: 4,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  attThumb: { width: 22, height: 22, borderRadius: 5 },
  attName: { fontSize: 11.5, maxWidth: 110 },
  composerBox: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 6,
  },
  input: {
    fontSize: 14.5,
    lineHeight: 20,
    maxHeight: 110,
    paddingVertical: 2,
  },
  composerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  composerLeft: { flexDirection: "row", alignItems: "center", gap: 6 },
  toolBtn: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  toolTxt: { fontSize: 12, fontWeight: "500" },
  provChip: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  provTxt: { fontSize: 11.5, fontFamily: "monospace" },
  sendBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  sendTxt: { fontSize: 16, fontWeight: "700" },
  voiceBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    height: 46,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  recDot: { width: 8, height: 8, borderRadius: 4 },
  voiceTxt: { flex: 1, fontSize: 13.5, fontWeight: "500" },
  voiceDoneBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  voiceDoneTxt: { fontSize: 12, fontWeight: "600" },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-end",
    padding: 14,
  },
  sheetCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  sheetRow: {
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetRowTxt: { fontSize: 15, fontWeight: "500" },
  lightboxBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.95)",
    justifyContent: "center",
  },
  lightboxHead: {
    position: "absolute",
    top: 48,
    left: 16,
    right: 16,
    zIndex: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  lightboxTitle: { color: "#e4e4e7", fontSize: 13.5, fontFamily: "monospace", flex: 1 },
  lightboxClose: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  lightboxCloseTxt: { color: "#ffffff", fontSize: 13, fontWeight: "600" },
  lightboxImg: { width: "100%", height: "78%" },
  promptCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
    marginVertical: 6,
  },
  promptTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  promptQ: {
    fontSize: 13.5,
    fontWeight: "500",
  },
  promptOpt: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  promptInput: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  subCard: {
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
  },
  subHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  subDot: { width: 7, height: 7, borderRadius: 4 },
  subTitle: { fontSize: 13, fontWeight: "600", flex: 1 },
  subMeta: { fontSize: 11, fontFamily: "monospace" },
  subBody: { paddingHorizontal: 11, paddingBottom: 10, gap: 8 },
  subOutput: { fontSize: 12.5, lineHeight: 18 },
  subSteerRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  subSteerInput: {
    flex: 1,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    fontSize: 12.5,
  },
  subSteerBtn: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  subSteerBtnTxt: { fontSize: 11.5, fontWeight: "600" },
  subStopBtn: {
    height: 32,
    paddingHorizontal: 9,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  drawerGlyph: { fontSize: 22, lineHeight: 24, fontWeight: "400" },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  hdrIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  hdrIconTxt: { fontSize: 15, fontWeight: "600" },
  blankContent: { padding: 16, gap: 16, flexGrow: 1 },
  blankWsRow: { gap: 6 },
  blankWsChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  blankWsTxt: { fontSize: 12, fontWeight: "600" },
  blankHero: { paddingTop: 26, gap: 6 },
  blankTitle: { fontSize: 22, fontWeight: "700", letterSpacing: -0.3 },
  blankSub: { fontSize: 13.5, lineHeight: 19 },
  quickStarters: { gap: 8, marginTop: 6 },
  starterPill: {
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  starterTxt: { fontSize: 13, fontWeight: "500" },
  blankIssues: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
    marginTop: 6,
  },
  blankIssuesTitle: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  blankIssueRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  blankIssueKey: { fontSize: 11.5, fontFamily: "monospace", fontWeight: "700" },
  blankIssueTxt: { flex: 1, fontSize: 13, fontWeight: "500" },
  niriStripBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
  },
  niriStripContent: {
    paddingHorizontal: 12,
    gap: 6,
    alignItems: "center",
  },
  niriColPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    maxWidth: 165,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  niriColTxt: { fontSize: 11, fontWeight: "500" },
  niriColAdd: {
    width: 24,
    height: 22,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  raceBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  raceBarTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  raceBarTitle: { fontSize: 12, fontWeight: "700" },
  raceMiniBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  raceMiniTxt: { fontSize: 11, fontWeight: "600" },
  raceChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  raceChipTxt: { fontSize: 11, fontWeight: "600" },
  wsRailWrap: {
    position: "absolute",
    right: 2,
    top: "38%",
    paddingVertical: 14,
    paddingHorizontal: 6,
    alignItems: "center",
    gap: 5,
    zIndex: 8,
  },
  wsRailDot: {
    width: 4,
    borderRadius: 99,
  },
  toolApproveBar: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderTopWidth: 1,
    gap: 8,
  },
  toolApproveTitle: { fontSize: 13, fontWeight: "700" },
  toolApproveDesc: { fontSize: 11.5, fontFamily: "monospace" },
  toolApproveBtns: {
    flexDirection: "row",
    gap: 7,
  },
  toolApproveBtn: {
    flex: 1,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  toolApproveBtnTxt: { fontSize: 12, fontWeight: "700" },
});
