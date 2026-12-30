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
import {
  workflowDisplayDescription,
  workflowDisplayName,
  workflowStepCount,
  type PairedHost,
  type ScheduleRecord,
  type WorkflowFileInfo,
  type WorkflowQuestionRecord,
} from "./types";
import { pressStyle } from "./ui";

const SCHEDULE_TEMPLATES = [
  {
    name: "Daily PR Triage",
    interval_mins: 1440,
    prompt: "Check all open PRs, summarize failing CI checks, and flag any PRs ready to merge.",
  },
  {
    name: "Nightly Test Sweep",
    interval_mins: 1440,
    prompt: "Run the full test and check suite, diagnose any regressions, and summarize results.",
  },
  {
    name: "Hourly Health Check",
    interval_mins: 60,
    prompt: "Check repository status, recent errors, and pending worktrees.",
  },
];

export function WorkflowsPanel({
  host,
  workspace,
  onRunTriggered,
  onClose,
}: {
  host: PairedHost;
  workspace: string;
  onRunTriggered: (runId: string) => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const s = useMemo(() => makeStyles(theme), [theme]);
  const [workflows, setWorkflows] = useState<WorkflowFileInfo[]>([]);
  const [questions, setQuestions] = useState<WorkflowQuestionRecord[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(true);
  const delivReqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [statusMsg, setStatusMsg] = useState("");
  const [err, setErr] = useState("");
  const [answerReasons, setAnswerReasons] = useState<Record<string, string>>({});
  const [wfRunName, setWfRunName] = useState<string | null>(null);
  const [wfPrompt, setWfPrompt] = useState("");
  const [creatingSched, setCreatingSched] = useState(false);
  const [newSchedName, setNewSchedName] = useState("");
  const [newSchedMins, setNewSchedMins] = useState("60");
  const [newSchedPrompt, setNewSchedPrompt] = useState("");
  const [deliveriesId, setDeliveriesId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<Array<Record<string, unknown>>>([]);
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const [wfs, qs, sch] = await Promise.all([
        duetApi.workflows(host).catch(() => []),
        duetApi.workflowQuestionsList(host).catch(() => ({ questions: [] })),
        duetApi.listSchedules(host).catch(() => []),
      ]);
      setWorkflows(Array.isArray(wfs) ? wfs : []);
      setQuestions((qs.questions || []).filter((q) => q.status === "pending"));
      setSchedules(Array.isArray(sch) ? sch : []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load workflows");
    } finally {
      setLoading(false);
    }
  }, [host]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const answerQuestion = async (q: WorkflowQuestionRecord, choice: string) => {
    setBusy(true);
    try {
      await duetApi.workflowQuestionAnswer(host, q.id, choice, answerReasons[q.id] || "");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setStatusMsg(`Answered "${q.title}" → ${choice}`);
      void loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed answering question");
    } finally {
      setBusy(false);
    }
  };

  const launchWorkflow = async () => {
    if (!wfRunName || !wfPrompt.trim() || busy) return;
    const matched = workflows.find((w, i) => (w.file || w.name || `wf-${i}`) === wfRunName);
    const workflowName = matched ? workflowDisplayName(matched) : wfRunName;
    setBusy(true);
    try {
      const res = await duetApi.createRun(host, {
        workspace: workspace || "home",
        workflow: workflowName,
        prompt: wfPrompt.trim(),
        provider: "",
      });
      const newId = res.run?.id || (res as { run_id?: string }).run_id || "";
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (newId) onRunTriggered(newId);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed starting workflow");
    } finally {
      setBusy(false);
    }
  };

  const createSchedule = async () => {
    if (!newSchedName.trim() || !newSchedPrompt.trim() || busy) return;
    setBusy(true);
    try {
      await duetApi.scheduleCreate(host, {
        name: newSchedName.trim(),
        workspace: workspace || "home",
        prompt: newSchedPrompt.trim(),
        interval_mins: Math.max(5, Number(newSchedMins) || 60),
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setCreatingSched(false);
      setNewSchedName("");
      setNewSchedPrompt("");
      setStatusMsg("Schedule created.");
      void loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create schedule");
    } finally {
      setBusy(false);
    }
  };

  const deleteSchedule = (sched: ScheduleRecord) => {
    Alert.alert("Delete Schedule?", `Remove "${sched.name}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void duetApi
            .scheduleDelete(host, sched.id)
            .then(() => {
              setStatusMsg(`Deleted ${sched.name}`);
              void loadAll();
            })
            .catch((e) => setErr(e instanceof Error ? e.message : "Delete failed"));
        },
      },
    ]);
  };

  const toggleDeliveries = async (id: string) => {
    if (deliveriesId === id) {
      delivReqRef.current += 1;
      setDeliveriesId(null);
      return;
    }
    const seq = ++delivReqRef.current;
    setDeliveriesId(id);
    setDeliveries([]);
    try {
      const res = await duetApi.scheduleDeliveries(host, id);
      if (mountedRef.current && delivReqRef.current === seq) {
        setDeliveries(Array.isArray(res.deliveries) ? res.deliveries : []);
      }
    } catch {
      if (mountedRef.current && delivReqRef.current === seq) {
        setDeliveries([]);
      }
    }
  };

  return (
    <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
      <View style={s.rowBetween}>
        <Text style={s.secLabel}>NEEDS YOU · WORKFLOWS · SCHEDULES</Text>
        <Pressable onPress={() => void loadAll()} style={s.smallBtn}>
          <Text style={s.smallTxt}>↻ Refresh</Text>
        </Pressable>
      </View>

      {statusMsg ? <Text style={[s.msgTxt, { color: theme.ok }]}>{statusMsg}</Text> : null}
      {err ? <Text style={[s.msgTxt, { color: theme.err }]}>{err}</Text> : null}

      {loading ? (
        <ActivityIndicator color={theme.accent} style={{ marginVertical: 28 }} />
      ) : (
        <>
          {/* Needs You Decision Queue */}
          {questions.length > 0 && (
            <>
              <Text style={[s.secLabel, { color: theme.warn }]}>
                NEEDS YOU ({questions.length} PENDING)
              </Text>
              {questions.map((q) => {
                let choices: string[] = ["Approve", "Reject"];
                try {
                  const parsed = JSON.parse(q.choices_json || "[]");
                  if (Array.isArray(parsed) && parsed.length > 0) choices = parsed.map(String);
                } catch {}
                return (
                  <View key={q.id} style={[s.card, { borderColor: theme.warn }]}>
                    <Text style={s.cardTitle}>{q.title}</Text>
                    <Text style={s.subTxt}>{q.workflow_name} · {q.kind}</Text>
                    {q.body ? <Text style={s.bodyTxt}>{q.body}</Text> : null}
                    <TextInput
                      style={s.input}
                      placeholder="Optional note / reason…"
                      placeholderTextColor={theme.textDim}
                      value={answerReasons[q.id] || ""}
                      onChangeText={(t) => setAnswerReasons((prev) => ({ ...prev, [q.id]: t }))}
                    />
                    <View style={s.chipWrap}>
                      {choices.map((ch) => (
                        <Pressable
                          key={ch}
                          disabled={busy}
                          onPress={() => void answerQuestion(q, ch)}
                          style={({ pressed }) => [s.primaryChip, pressStyle(pressed)]}
                        >
                          <Text style={s.primaryChipTxt}>{ch}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                );
              })}
            </>
          )}

          {/* Workflows */}
          <Text style={s.secLabel}>WORKFLOWS ({workflows.length})</Text>
          {workflows.length === 0 ? (
            <Text style={s.emptyTxt}>No custom workflows found on host.</Text>
          ) : (
            workflows.map((wf, wfIdx) => {
              const name = workflowDisplayName(wf);
              const wfKey = wf.file || wf.name || `wf-${wfIdx}`;
              const desc = workflowDisplayDescription(wf);
              const steps = wf.workflow?.steps ?? [];
              const expanded = wfRunName === wfKey;
              const isValid = wf.valid !== false;
              return (
                <View key={wfKey} style={s.card}>
                  <View style={s.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.cardTitle}>{name}</Text>
                      {desc ? <Text style={s.subTxt}>{desc}</Text> : null}
                      {!isValid && wf.error ? (
                        <Text style={[s.subTxt, { color: theme.err }]}>{wf.error}</Text>
                      ) : null}
                    </View>
                    <Pressable
                      disabled={!isValid}
                      onPress={() => {
                        setWfRunName(expanded ? null : wfKey);
                        setWfPrompt("");
                      }}
                      style={[s.smallBtn, !isValid && { opacity: 0.4 }]}
                    >
                      <Text style={[s.smallTxt, { color: theme.accent }]}>
                        {expanded ? "Cancel" : "▶ Run"}
                      </Text>
                    </Pressable>
                  </View>
                  {steps.length > 0 ? (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 5, paddingTop: 6 }}>
                      {steps.map((st, idx) => (
                        <View key={st.id || idx} style={s.stagePill}>
                          <Text style={s.stageTxt}>
                            {idx + 1}. {st.title || st.id} ({st.kind}){st.approval ? " [approval]" : ""}
                          </Text>
                        </View>
                      ))}
                    </ScrollView>
                  ) : (
                    <Text style={s.subTxt}>{workflowStepCount(wf)} steps</Text>
                  )}
                  {expanded && (
                    <View style={{ marginTop: 8, gap: 6 }}>
                      <TextInput
                        style={s.input}
                        value={wfPrompt}
                        onChangeText={setWfPrompt}
                        placeholder={`Goal for ${name} workflow…`}
                        placeholderTextColor={theme.textDim}
                        multiline
                      />
                      <Pressable
                        onPress={() => void launchWorkflow()}
                        disabled={busy || !wfPrompt.trim()}
                        style={[s.primaryBtn, !wfPrompt.trim() && { opacity: 0.45 }]}
                      >
                        <Text style={s.primaryBtnTxt}>Launch {name}</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              );
            })
          )}

          {/* Schedules Manager */}
          <View style={s.rowBetween}>
            <Text style={s.secLabel}>SCHEDULES ({schedules.length})</Text>
            <Pressable
              onPress={() => setCreatingSched((v) => !v)}
              style={[s.smallBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
            >
              <Text style={[s.smallTxt, { color: theme.accent }]}>
                {creatingSched ? "Cancel" : "+ New Schedule"}
              </Text>
            </Pressable>
          </View>

          {creatingSched && (
            <View style={s.card}>
              <Text style={s.subTxt}>Starter Templates:</Text>
              <View style={s.chipWrap}>
                {SCHEDULE_TEMPLATES.map((tpl) => (
                  <Pressable
                    key={tpl.name}
                    onPress={() => {
                      setNewSchedName(tpl.name);
                      setNewSchedMins(String(tpl.interval_mins));
                      setNewSchedPrompt(tpl.prompt);
                    }}
                    style={s.stagePill}
                  >
                    <Text style={s.stageTxt}>{tpl.name}</Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                style={s.input}
                value={newSchedName}
                onChangeText={setNewSchedName}
                placeholder="Schedule name…"
                placeholderTextColor={theme.textDim}
              />
              <TextInput
                style={s.input}
                value={newSchedMins}
                onChangeText={setNewSchedMins}
                placeholder="Interval in minutes (e.g. 60)"
                placeholderTextColor={theme.textDim}
                keyboardType="number-pad"
              />
              <TextInput
                style={[s.input, { minHeight: 64, textAlignVertical: "top" }]}
                value={newSchedPrompt}
                onChangeText={setNewSchedPrompt}
                placeholder="Prompt to execute on schedule…"
                placeholderTextColor={theme.textDim}
                multiline
              />
              <Pressable
                onPress={() => void createSchedule()}
                disabled={busy || !newSchedName.trim() || !newSchedPrompt.trim()}
                style={[
                  s.primaryBtn,
                  (!newSchedName.trim() || !newSchedPrompt.trim()) && { opacity: 0.45 },
                ]}
              >
                <Text style={s.primaryBtnTxt}>Create Schedule</Text>
              </Pressable>
            </View>
          )}

          {schedules.length === 0 ? (
            <Text style={s.emptyTxt}>No schedules configured yet.</Text>
          ) : (
            schedules.map((sch) => (
              <View key={sch.id} style={s.card}>
                <View style={s.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.cardTitle}>{sch.name}</Text>
                    <Text style={s.subTxt}>
                      /{sch.workspace || "home"} · every {sch.interval_mins}m · {sch.enabled ? "Active" : "Paused"}
                    </Text>
                  </View>
                  <Pressable
                    disabled={busy}
                    onPress={() => {
                      setBusy(true);
                      setErr("");
                      void duetApi
                        .toggleSchedule(host, sch.id, !sch.enabled)
                        .then(() => loadAll())
                        .catch((e) => {
                          if (mountedRef.current) {
                            setErr(e instanceof Error ? e.message : "Toggle schedule failed");
                          }
                        })
                        .finally(() => {
                          if (mountedRef.current) setBusy(false);
                        });
                    }}
                    style={s.smallBtn}
                  >
                    <Text style={[s.smallTxt, { color: sch.enabled ? theme.ok : theme.textMuted }]}>
                      {sch.enabled ? "On" : "Off"}
                    </Text>
                  </Pressable>
                </View>
                <Text style={s.bodyTxt} numberOfLines={2}>{sch.prompt}</Text>
                <View style={[s.chipWrap, { marginTop: 4 }]}>
                  <Pressable
                    disabled={busy}
                    onPress={() => {
                      setBusy(true);
                      setErr("");
                      void duetApi
                        .createRun(host, {
                          workspace: sch.workspace || "home",
                          workflow: sch.workflow || "quick",
                          prompt: sch.prompt,
                          provider: sch.provider || "",
                          model: sch.model || "",
                          cwd: sch.cwd || ".",
                        })
                        .then((r) => {
                          const newId = r.run?.id || (r as { run_id?: string }).run_id || "";
                          if (newId) onRunTriggered(newId);
                          onClose();
                        })
                        .catch((e) => {
                          if (mountedRef.current) {
                            setErr(e instanceof Error ? e.message : "Failed starting schedule");
                          }
                        })
                        .finally(() => {
                          if (mountedRef.current) setBusy(false);
                        });
                    }}
                    style={[s.smallBtn, busy && { opacity: 0.45 }]}
                  >
                    <Text style={[s.smallTxt, { color: theme.accent }]}>▶ Run Now</Text>
                  </Pressable>
                  <Pressable onPress={() => void toggleDeliveries(sch.id)} style={s.smallBtn}>
                    <Text style={s.smallTxt}>
                      {deliveriesId === sch.id ? "Hide History" : "History"}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => deleteSchedule(sch)}
                    style={[s.smallBtn, { borderColor: theme.err }]}
                  >
                    <Text style={[s.smallTxt, { color: theme.err }]}>Delete</Text>
                  </Pressable>
                </View>
                {deliveriesId === sch.id && (
                  <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.border, gap: 4 }}>
                    {deliveries.length === 0 ? (
                      <Text style={s.subTxt}>No delivery history recorded yet.</Text>
                    ) : (
                      deliveries.slice(0, 8).map((d, idx) => (
                        <Text key={idx} style={s.monoSmall}>
                          {String(d.status || "ok")} ·{" "}
                          {String(d.payload_preview || d.rendered_prompt || d.summary || d.run_id || "").slice(0, 120)}
                        </Text>
                      ))
                    )}
                  </View>
                )}
              </View>
            ))
          )}
        </>
      )}
    </ScrollView>
  );
}

function makeStyles(c: ThemePalette) {
  return StyleSheet.create({
    body: { padding: 14, paddingBottom: 32, gap: 10 },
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
    cardTitle: { color: c.text, fontSize: 13.5, fontWeight: "700" },
    subTxt: { color: c.textMuted, fontSize: 11.5 },
    bodyTxt: { color: c.textSoft, fontSize: 12.5, lineHeight: 18 },
    monoSmall: { color: c.textMuted, fontFamily: MONO_FONT, fontSize: 11 },
    input: {
      backgroundColor: c.bgInput,
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 8,
      color: c.text,
      fontSize: 13,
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
    stagePill: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 7,
      backgroundColor: c.bgElevated,
      borderWidth: 1,
      borderColor: c.border,
    },
    stageTxt: { color: c.textSoft, fontSize: 11, fontFamily: MONO_FONT },
    primaryChip: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 8,
      backgroundColor: c.accent,
    },
    primaryChipTxt: { color: c.accentText, fontSize: 12, fontWeight: "700" },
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
