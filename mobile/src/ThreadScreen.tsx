import { Audio } from "expo-av";
import * as FileSystem from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { duetApi } from "./api";
import { MarkdownView } from "./MarkdownView";
import { COLORS } from "./theme";
import type { EventRecord, PairedHost, ProviderStatus, RunDetailResponse } from "./types";

interface ThreadScreenProps {
  host: PairedHost;
  detail: RunDetailResponse;
  providers: ProviderStatus[];
  onBack: () => void;
  onRefresh: () => void;
}

export function ThreadScreen({ host, detail, providers, onBack, onRefresh }: ThreadScreenProps) {
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState("");
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [actionErr, setActionErr] = useState("");
  const [attachedPrefix, setAttachedPrefix] = useState<string[]>([]);
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const run = detail.run;
  const isRunning = run.status === "running";

  const eventsByStep = useMemo(() => {
    const map: Record<string, EventRecord[]> = {};
    for (const ev of detail.events ?? []) {
      if (!ev.step_id) continue;
      if (ev.kind === "thought" || ev.kind === "tool" || ev.kind === "command") {
        (map[ev.step_id] ??= []).push(ev);
      }
    }
    return map;
  }, [detail.events]);

  useEffect(() => {
    const timer = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 80);
    return () => clearTimeout(timer);
  }, [detail.steps.length, detail.events.length]);

  const sendReply = async () => {
    const body = replyText.trim();
    const note = [...attachedPrefix, body].filter(Boolean).join("\n\n").trim();
    if (!note || sending) return;
    setSending(true);
    setActionErr("");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await duetApi.steerRun(host, run.id, {
        note,
        provider: selectedProvider || detail.steps[detail.steps.length - 1]?.provider || "",
      });
      setReplyText("");
      setAttachedPrefix([]);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Failed sending message");
    } finally {
      setSending(false);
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
        quality: 0.8,
      });
      if (picked.canceled || !picked.assets?.[0]?.base64) return;
      const asset = picked.assets[0];
      const fname = asset.fileName || `photo-${Date.now()}.jpg`;
      const uploaded = await duetApi.uploadImage(host, fname, asset.base64!);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setAttachedPrefix((prev) => [
        ...prev,
        `[Attached image "${uploaded.name}" saved at: ${uploaded.path}]`,
      ]);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Photo upload failed");
    }
  };

  const handleToggleVoice = async () => {
    setActionErr("");
    if (recording) {
      setTranscribing(true);
      try {
        await recording.stopAndUnloadAsync();
        const uri = recording.getURI();
        setRecording(null);
        if (!uri) return;
        const b64 = await FileSystem.readAsStringAsync(uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        const res = await duetApi.transcribeVoice(host, "audio/m4a", b64);
        if (res.ok && res.text?.trim()) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setReplyText((prev) => (prev ? `${prev} ${res.text.trim()}` : res.text.trim()));
        } else {
          setActionErr(res.error || "No speech transcribed");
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
        setActionErr("Microphone permission denied.");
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
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Could not start recording");
    }
  };

  const handleRewind = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await duetApi.rewindRun(host, run.id);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Rewind failed");
    }
  };

  const handleApprove = async (stepId: string, approve: boolean) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      if (approve) await duetApi.approveStep(host, run.id, stepId);
      else await duetApi.rejectStep(host, run.id, stepId);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Action failed");
    }
  };

  const handleRetry = async (stepId: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await duetApi.retryStep(host, run.id, stepId);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Retry failed");
    }
  };

  const handleCancel = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await duetApi.cancelRun(host, run.id);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Cancel failed");
    }
  };

  const handleSettle = async () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      await duetApi.settleRun(host, run.id);
      onRefresh();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : "Settle failed");
    }
  };

  const availableProviders = providers.filter((p) => p.available);

  return (
    <KeyboardAvoidingView
      style={styles.wrap}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? 12 : 0}
    >
      {/* Top Thread Bar */}
      <View style={styles.header}>
        <Pressable style={styles.backBtn} onPress={onBack} hitSlop={10}>
          <Text style={styles.backTxt}>‹ Back</Text>
        </Pressable>
        <View style={styles.headCenter}>
          <Text style={styles.headTitle} numberOfLines={1}>
            {run.title || run.prompt || "Thread"}
          </Text>
          <Text style={styles.headSub} numberOfLines={1}>
            {run.workspace === "home" ? "⌂ Home" : `/${run.workspace || "main"}`} · {run.status}
          </Text>
        </View>
        {isRunning ? (
          <Pressable style={styles.stopBtn} onPress={() => void handleCancel()}>
            <Text style={styles.stopTxt}>Stop</Text>
          </Pressable>
        ) : (
          <View style={styles.headRightBtns}>
            <Pressable style={styles.settleBtn} onPress={() => void handleRewind()}>
              <Text style={styles.settleTxt}>↶</Text>
            </Pressable>
            <Pressable style={styles.settleBtn} onPress={() => void handleSettle()}>
              <Text style={styles.settleTxt}>{run.settled_at ? "Settled" : "Settle"}</Text>
            </Pressable>
          </View>
        )}
      </View>

      {actionErr ? (
        <View style={styles.errBar}>
          <Text style={styles.errBarTxt}>{actionErr}</Text>
        </View>
      ) : null}

      {/* Conversation Turns */}
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardDismissMode="interactive"
      >
        {detail.steps.map((step) => {
          const actEvs = eventsByStep[step.step_id] ?? [];
          const thoughts = actEvs
            .filter((e) => e.kind === "thought")
            .map((e) => e.text)
            .join("");
          const tools = actEvs.filter((e) => e.kind === "tool" || e.kind === "command");
          const isOpen = !!expandedSteps[step.step_id];
          const durSec =
            step.started_at > 0 && step.finished_at >= step.started_at
              ? ((step.finished_at - step.started_at) / 1000).toFixed(1)
              : "";

          return (
            <View key={step.step_id} style={styles.turn}>
              {/* User Bubble */}
              {step.prompt ? (
                <View style={styles.userBubble}>
                  <Text selectable style={styles.userText}>
                    {step.prompt}
                  </Text>
                </View>
              ) : null}

              {/* Assistant Card */}
              <View style={styles.asstBlock}>
                <View style={styles.asstMeta}>
                  <View
                    style={[
                      styles.stepDot,
                      step.status === "running"
                        ? styles.dotRunning
                        : step.status === "failed"
                          ? styles.dotErr
                          : step.status === "waiting_approval"
                            ? styles.dotWarn
                            : styles.dotOk,
                    ]}
                  />
                  <Text style={styles.asstProv}>
                    {step.provider || "agent"}
                    {step.model ? ` · ${step.model}` : ""}
                  </Text>
                  {durSec ? <Text style={styles.asstDur}>{durSec}s</Text> : null}
                  {step.status === "failed" ? (
                    <Pressable onPress={() => void handleRetry(step.step_id)}>
                      <Text style={styles.retryLink}>Retry</Text>
                    </Pressable>
                  ) : null}
                </View>

                {/* Collapsible Thinking & Tool Activity */}
                {thoughts.length > 0 || tools.length > 0 ? (
                  <View style={styles.activityWrap}>
                    <Pressable
                      style={styles.activityHeader}
                      onPress={() =>
                        setExpandedSteps((prev) => ({ ...prev, [step.step_id]: !prev[step.step_id] }))
                      }
                    >
                      <Text style={styles.activitySummary}>
                        {isOpen ? "▾" : "▸"}{" "}
                        {step.status === "running" ? "Working" : "Worked"}
                        {tools.length > 0
                          ? ` · ${tools.length} tool${tools.length === 1 ? "" : "s"}`
                          : ""}
                        {thoughts.length > 0 ? " · thoughts" : ""}
                      </Text>
                    </Pressable>
                    {isOpen ? (
                      <View style={styles.activityBody}>
                        {thoughts ? (
                          <Text selectable style={styles.thoughtTxt}>
                            {thoughts.slice(0, 4000)}
                          </Text>
                        ) : null}
                        {tools.slice(-14).map((t) => (
                          <Text key={t.id} style={styles.toolLine} numberOfLines={2}>
                            • {t.text}
                          </Text>
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {/* Waiting Approval Action Card */}
                {step.status === "waiting_approval" ? (
                  <View style={styles.approvalCard}>
                    <Text style={styles.approvalTitle}>Approval Required</Text>
                    <View style={styles.approvalBtns}>
                      <Pressable
                        style={styles.approveBtn}
                        onPress={() => void handleApprove(step.step_id, true)}
                      >
                        <Text style={styles.approveBtnTxt}>Approve</Text>
                      </Pressable>
                      <Pressable
                        style={styles.rejectBtn}
                        onPress={() => void handleApprove(step.step_id, false)}
                      >
                        <Text style={styles.rejectBtnTxt}>Reject</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {step.error ? (
                  <View style={styles.stepErrBox}>
                    <Text selectable style={styles.stepErrTxt}>
                      {step.error}
                    </Text>
                  </View>
                ) : null}

                {step.output ? (
                  <MarkdownView text={step.output} />
                ) : step.status === "running" ? (
                  <View style={styles.streamingRow}>
                    <ActivityIndicator size="small" color={COLORS.accent} />
                    <Text style={styles.streamingTxt}>Streaming live…</Text>
                  </View>
                ) : null}
              </View>
            </View>
          );
        })}
      </ScrollView>

      {/* Provider Switcher Strip + Sticky Composer */}
      <View style={styles.composerWrap}>
        {availableProviders.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.provStrip}
          >
            {availableProviders.map((p) => {
              const active =
                (selectedProvider || detail.steps[detail.steps.length - 1]?.provider) === p.id;
              return (
                <Pressable
                  key={p.id}
                  style={[styles.provChip, active && styles.provChipActive]}
                  onPress={() => setSelectedProvider(p.id)}
                >
                  <Text style={[styles.provChipTxt, active && styles.provChipTxtActive]}>
                    {p.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        {attachedPrefix.length > 0 ? (
          <View style={styles.attachRow}>
            <Text style={styles.attachTxt}>
              📷 {attachedPrefix.length} image{attachedPrefix.length === 1 ? "" : "s"} attached
            </Text>
            <Pressable onPress={() => setAttachedPrefix([])}>
              <Text style={styles.attachClear}>Clear</Text>
            </Pressable>
          </View>
        ) : null}
        <View style={styles.composerRow}>
          <Pressable style={styles.mediaBtn} onPress={() => void handleAttachPhoto()}>
            <Text style={styles.mediaBtnTxt}>📷</Text>
          </Pressable>
          <Pressable
            style={[styles.mediaBtn, recording && styles.mediaBtnRec]}
            disabled={transcribing}
            onPress={() => void handleToggleVoice()}
          >
            {transcribing ? (
              <ActivityIndicator size="small" color={COLORS.accent} />
            ) : (
              <Text style={styles.mediaBtnTxt}>{recording ? "■" : "🎤"}</Text>
            )}
          </Pressable>
          <TextInput
            style={styles.composerInput}
            placeholder={
              recording
                ? "Listening… tap ■ to transcribe"
                : isRunning
                  ? "Steer running thread…"
                  : "Reply or continue thread…"
            }
            placeholderTextColor={COLORS.textDim}
            multiline
            value={replyText}
            onChangeText={setReplyText}
          />
          <Pressable
            style={[
              styles.sendBtn,
              ((!replyText.trim() && attachedPrefix.length === 0) || sending) && styles.sendBtnDisabled,
            ]}
            disabled={(!replyText.trim() && attachedPrefix.length === 0) || sending}
            onPress={() => void sendReply()}
          >
            {sending ? (
              <ActivityIndicator size="small" color="#07101f" />
            ) : (
              <Text style={styles.sendBtnTxt}>↑</Text>
            )}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
  },
  backBtn: { paddingVertical: 4, paddingRight: 4 },
  backTxt: { color: COLORS.accent, fontSize: 16, fontWeight: "600" },
  headCenter: { flex: 1, minWidth: 0 },
  headTitle: { color: COLORS.text, fontSize: 15, fontWeight: "700" },
  headSub: { color: COLORS.textMuted, fontSize: 11.5, fontFamily: "monospace" },
  stopBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: COLORS.errBg,
    borderWidth: 1,
    borderColor: "rgba(248,113,113,0.35)",
  },
  stopTxt: { color: COLORS.err, fontSize: 12.5, fontWeight: "700" },
  settleBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: COLORS.bgElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  settleTxt: { color: COLORS.textSoft, fontSize: 12.5, fontWeight: "600" },
  errBar: { padding: 10, backgroundColor: COLORS.errBg },
  errBarTxt: { color: "#fecaca", fontSize: 12.5 },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, gap: 18, paddingBottom: 24 },
  turn: { gap: 12 },
  userBubble: {
    alignSelf: "flex-end",
    maxWidth: "88%",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: COLORS.bgElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  userText: { color: COLORS.text, fontSize: 15, lineHeight: 21 },
  asstBlock: { gap: 8 },
  asstMeta: { flexDirection: "row", alignItems: "center", gap: 7 },
  stepDot: { width: 7, height: 7, borderRadius: 4 },
  dotRunning: { backgroundColor: COLORS.accent },
  dotOk: { backgroundColor: COLORS.ok },
  dotWarn: { backgroundColor: COLORS.warn },
  dotErr: { backgroundColor: COLORS.err },
  asstProv: { color: COLORS.textMuted, fontSize: 12, fontFamily: "monospace", flex: 1 },
  asstDur: { color: COLORS.textDim, fontSize: 11.5, fontFamily: "monospace" },
  retryLink: { color: COLORS.accent, fontSize: 12.5, fontWeight: "600" },
  activityWrap: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    overflow: "hidden",
  },
  activityHeader: { paddingHorizontal: 10, paddingVertical: 8 },
  activitySummary: { color: COLORS.textMuted, fontSize: 12.5, fontWeight: "600" },
  activityBody: {
    paddingHorizontal: 10,
    paddingBottom: 10,
    gap: 5,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 8,
  },
  thoughtTxt: { color: COLORS.textMuted, fontSize: 12.5, lineHeight: 18 },
  toolLine: { color: COLORS.textSoft, fontFamily: "monospace", fontSize: 11.5 },
  approvalCard: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(251,191,36,0.35)",
    backgroundColor: COLORS.warnBg,
    gap: 10,
  },
  approvalTitle: { color: COLORS.warn, fontSize: 13.5, fontWeight: "700" },
  approvalBtns: { flexDirection: "row", gap: 10 },
  approveBtn: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    backgroundColor: COLORS.ok,
    alignItems: "center",
    justifyContent: "center",
  },
  approveBtnTxt: { color: "#052e16", fontSize: 14, fontWeight: "700" },
  rejectBtn: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    backgroundColor: COLORS.errBg,
    borderWidth: 1,
    borderColor: "rgba(248,113,113,0.4)",
    alignItems: "center",
    justifyContent: "center",
  },
  rejectBtnTxt: { color: COLORS.err, fontSize: 14, fontWeight: "700" },
  stepErrBox: {
    padding: 10,
    borderRadius: 9,
    backgroundColor: COLORS.errBg,
    borderWidth: 1,
    borderColor: "rgba(248,113,113,0.3)",
  },
  stepErrTxt: { color: "#fecaca", fontFamily: "monospace", fontSize: 12 },
  streamingRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  streamingTxt: { color: COLORS.textMuted, fontSize: 13 },
  composerWrap: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.bgCard,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 8,
  },
  provStrip: { gap: 6 },
  provChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgInput,
  },
  provChipActive: { borderColor: COLORS.accentBorder, backgroundColor: COLORS.accentBg },
  provChipTxt: { color: COLORS.textMuted, fontSize: 12, fontWeight: "600" },
  provChipTxtActive: { color: COLORS.accent },
  composerRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  composerInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 130,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgInput,
    color: COLORS.text,
    fontSize: 15,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: COLORS.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnDisabled: { opacity: 0.4 },
  sendBtnTxt: { color: "#07101f", fontSize: 20, fontWeight: "800" },
  headRightBtns: { flexDirection: "row", gap: 6, alignItems: "center" },
  mediaBtn: {
    width: 38,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgInput,
    alignItems: "center",
    justifyContent: "center",
  },
  mediaBtnRec: {
    borderColor: "rgba(248,113,113,0.5)",
    backgroundColor: COLORS.errBg,
  },
  mediaBtnTxt: { fontSize: 15, color: COLORS.text },
  attachRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: COLORS.accentBg,
  },
  attachTxt: { color: COLORS.accent, fontSize: 12, fontWeight: "600" },
  attachClear: { color: COLORS.textMuted, fontSize: 12, fontWeight: "600" },
});
