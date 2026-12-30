import { For, Show, createEffect, createSignal } from "solid-js";
import { api, getApiTarget } from "./api";
import { formatTimePref } from "./i18n";
import { IconPlay, IconPlus, IconRefresh } from "./icons";
import { SegmentedGroup, SettingsConfirmButton } from "./SettingsPrimitives";
import type { ProviderStatus, ScheduleRecord, WorkflowFileInfo } from "./types";

type ScheduleTypeMode = "interval" | "time" | "once" | "webhook";
type ScheduleThreadMode = "new" | "continue" | "fresh";
type ScheduleWorkspaceMode = "checkout" | "worktree";

interface ScheduleExtendedFields {
  schedule_type?: ScheduleTypeMode | string;
  weekdays?: string;
  run_at?: string;
  gate_script?: string;
  thread_mode?: ScheduleThreadMode | string;
  target_run_id?: string;
  workspace_mode?: ScheduleWorkspaceMode | string;
  has_webhook_secret?: boolean;
  webhook_filter?: string;
  coalesce_secs?: number;
}

type RichScheduleRecord = ScheduleRecord & ScheduleExtendedFields;

interface ScheduleDeliveryItem {
  id: number;
  status: string;
  signature_ok: boolean;
  payload_preview: string;
  rendered_prompt: string;
  run_id: string;
  created_at: number;
}

const SCHEDULE_WEEKDAYS: Array<{ code: string; label: string }> = [
  { code: "Su", label: "Su" },
  { code: "Mo", label: "Mo" },
  { code: "Tu", label: "Tu" },
  { code: "We", label: "We" },
  { code: "Th", label: "Th" },
  { code: "Fr", label: "Fr" },
  { code: "Sa", label: "Sa" },
];

const SCHEDULE_STARTER_TEMPLATES: Array<{
  id: string;
  label: string;
  name: string;
  schedule_type: ScheduleTypeMode;
  interval_mins: number;
  weekdays: string;
  run_at: string;
  gate_script: string;
  thread_mode: ScheduleThreadMode;
  workspace_mode: ScheduleWorkspaceMode;
  webhook_filter: string;
  coalesce_secs: number;
  prompt: string;
}> = [
  {
    id: "daily-pr-triage",
    label: "Daily PR Triage",
    name: "Daily PR Triage",
    schedule_type: "time",
    interval_mins: 1440,
    weekdays: "Mo,Tu,We,Th,Fr",
    run_at: "09:00",
    gate_script: "gh pr list --state open --json number | grep -q number",
    thread_mode: "new",
    workspace_mode: "checkout",
    webhook_filter: "",
    coalesce_secs: 0,
    prompt:
      "Review all open Pull Requests in this repository, summarize failing CI checks, identify stale reviews, and suggest prioritized next actions.",
  },
  {
    id: "nightly-test-sweep",
    label: "Nightly Test Sweep",
    name: "Nightly Test Sweep",
    schedule_type: "time",
    interval_mins: 1440,
    weekdays: "Su,Mo,Tu,We,Th,Fr,Sa",
    run_at: "02:00",
    gate_script: "",
    thread_mode: "fresh",
    workspace_mode: "worktree",
    webhook_filter: "",
    coalesce_secs: 0,
    prompt:
      "Run the full test suite and typechecker, diagnose any regressions or flaky tests, and propose a minimal verified fix.",
  },
  {
    id: "ci-failure-watcher",
    label: "CI Failure Watcher",
    name: "CI Failure Watcher",
    schedule_type: "webhook",
    interval_mins: 60,
    weekdays: "",
    run_at: "",
    gate_script: "",
    thread_mode: "new",
    workspace_mode: "worktree",
    webhook_filter: "conclusion==failure",
    coalesce_secs: 45,
    prompt:
      "Inspect the failing CI workflow run from the webhook payload, reproduce the failure locally, and draft a targeted fix with verification output.",
  },
];

const SCHEDULE_META_STORAGE_KEY = "duet.schedules.meta.v1";

function loadScheduleMetaCache(): Record<string, ScheduleExtendedFields> {
  try {
    const raw = localStorage.getItem(SCHEDULE_META_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, ScheduleExtendedFields>;
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {}
  return {};
}

function saveScheduleMetaCache(map: Record<string, ScheduleExtendedFields>): void {
  try {
    localStorage.setItem(SCHEDULE_META_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

export interface SettingsSchedulesTabProps {
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  providers: ProviderStatus[];
  defaultProvider: string;
  onNotify: (text: string, ok?: boolean) => void;
  onClearSaveMsg: () => void;
  onRefreshRuns?: () => void;
  onCountChange?: (count: number) => void;
}

export function SettingsSchedulesTab(props: SettingsSchedulesTabProps) {
  const [schedules, setSchedules] = createSignal<RichScheduleRecord[]>([]);
  const [schExtendedCache, setSchExtendedCache] = createSignal<Record<string, ScheduleExtendedFields>>(
    loadScheduleMetaCache(),
  );
  const [editingSchId, setEditingSchId] = createSignal<string | null>(null);
  const [schName, setSchName] = createSignal("");
  const [schWorkspace, setSchWorkspace] = createSignal<string>(props.workspaces[0] || "main");
  const [schProvider, setSchProvider] = createSignal<string>("");
  const [schModel, setSchModel] = createSignal<string>("");
  const [schWorkflow, setSchWorkflow] = createSignal<string>("quick");
  const [schPrompt, setSchPrompt] = createSignal("");
  const [schType, setSchType] = createSignal<ScheduleTypeMode>("interval");
  const [schMins, setSchMins] = createSignal(60);
  const [schWeekdays, setSchWeekdays] = createSignal<string>("Mo,Tu,We,Th,Fr");
  const [schRunAt, setSchRunAt] = createSignal<string>("09:00");
  const [schGateScript, setSchGateScript] = createSignal<string>("");
  const [schThreadMode, setSchThreadMode] = createSignal<ScheduleThreadMode>("new");
  const [schTargetRunId, setSchTargetRunId] = createSignal<string>("");
  const [schWorkspaceMode, setSchWorkspaceMode] = createSignal<ScheduleWorkspaceMode>("checkout");
  const [schWebhookSecret, setSchWebhookSecret] = createSignal<string>("");
  const [schHasWebhookSecret, setSchHasWebhookSecret] = createSignal<boolean>(false);
  const [schClearWebhookSecret, setSchClearWebhookSecret] = createSignal<boolean>(false);
  const [schWebhookFilter, setSchWebhookFilter] = createSignal<string>("");
  const [schCoalesceSecs, setSchCoalesceSecs] = createSignal<number>(0);
  const [schSaving, setSchSaving] = createSignal(false);
  const [workflowsList, setWorkflowsList] = createSignal<WorkflowFileInfo[]>([]);
  const [deliveriesSchId, setDeliveriesSchId] = createSignal<string | null>(null);
  const [deliveriesMap, setDeliveriesMap] = createSignal<Record<string, ScheduleDeliveryItem[]>>({});
  const [deliveriesLoading, setDeliveriesLoading] = createSignal(false);
  const [confirmDeleteSchId, setConfirmDeleteSchId] = createSignal("");
  const [formOpen, setFormOpen] = createSignal(false);
  const [copiedWebhookKey, setCopiedWebhookKey] = createSignal("");
  const [runNowError, setRunNowError] = createSignal("");

  const webhookEndpointUrl = (): string => {
    const remote = getApiTarget()?.url?.replace(/\/+$/, "");
    const base =
      remote || (typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:4321");
    return `${base}/api/webhooks/trigger`;
  };

  const copyWebhookEndpoint = (copyKey: string) => {
    const url = webhookEndpointUrl();
    void navigator.clipboard
      ?.writeText(url)
      .then(() => {
        setCopiedWebhookKey(copyKey);
        props.onNotify("Copied webhook endpoint URL.");
        window.setTimeout(() => {
          if (copiedWebhookKey() === copyKey) setCopiedWebhookKey("");
        }, 2000);
      })
      .catch(() => {
        props.onNotify("Could not copy URL to clipboard.", false);
      });
  };

  const mergeScheduleWithMeta = (item: RichScheduleRecord): RichScheduleRecord => {
    const cached = schExtendedCache()[item.id];
    if (!cached) return item;
    return {
      ...cached,
      ...item,
      schedule_type: item.schedule_type || cached.schedule_type || "interval",
      weekdays: item.weekdays !== undefined ? item.weekdays : (cached.weekdays ?? ""),
      run_at: item.run_at !== undefined ? item.run_at : (cached.run_at ?? ""),
      gate_script: item.gate_script !== undefined ? item.gate_script : (cached.gate_script ?? ""),
      thread_mode: item.thread_mode || cached.thread_mode || "new",
      target_run_id:
        item.target_run_id !== undefined ? item.target_run_id : (cached.target_run_id ?? ""),
      workspace_mode: item.workspace_mode || cached.workspace_mode || "checkout",
      has_webhook_secret:
        item.has_webhook_secret !== undefined
          ? item.has_webhook_secret
          : Boolean(cached.has_webhook_secret),
      webhook_filter:
        item.webhook_filter !== undefined ? item.webhook_filter : (cached.webhook_filter ?? ""),
      coalesce_secs:
        item.coalesce_secs !== undefined ? item.coalesce_secs : (cached.coalesce_secs ?? 0),
    };
  };

  const loadSchedules = async () => {
    try {
      const list = (await api.schedulesList()) as RichScheduleRecord[];
      const merged = list.map(mergeScheduleWithMeta);
      setSchedules(merged);
      props.onCountChange?.(merged.length);
    } catch {}
  };

  const loadWorkflowsList = async () => {
    try {
      setWorkflowsList(await api.workflows());
    } catch {}
  };

  createEffect(
    () => true,
    () => {
      void loadSchedules();
      void loadWorkflowsList();
    },
  );

  const resetScheduleForm = (closeForm = false) => {
    setEditingSchId(null);
    if (closeForm) setFormOpen(false);
    setSchName("");
    setSchWorkspace(props.workspaces[0] || "main");
    setSchProvider("");
    setSchModel("");
    setSchWorkflow("quick");
    setSchPrompt("");
    setSchType("interval");
    setSchMins(60);
    setSchWeekdays("Mo,Tu,We,Th,Fr");
    setSchRunAt("09:00");
    setSchGateScript("");
    setSchThreadMode("new");
    setSchTargetRunId("");
    setSchWorkspaceMode("checkout");
    setSchWebhookSecret("");
    setSchHasWebhookSecret(false);
    setSchClearWebhookSecret(false);
    setSchWebhookFilter("");
    setSchCoalesceSecs(0);
  };

  const startEditSchedule = (raw: RichScheduleRecord) => {
    const s = mergeScheduleWithMeta(raw);
    setFormOpen(true);
    setEditingSchId(s.id);
    setSchName(s.name || "");
    setSchWorkspace(s.workspace || props.workspaces[0] || "main");
    setSchProvider(s.provider || "");
    setSchModel(s.model || "");
    setSchWorkflow(s.workflow || "quick");
    setSchPrompt(s.prompt || "");
    const st = (s.schedule_type as ScheduleTypeMode) || "interval";
    setSchType(st === "time" || st === "once" || st === "webhook" ? st : "interval");
    setSchMins(Math.max(1, s.interval_mins || 60));
    setSchWeekdays(s.weekdays || "Mo,Tu,We,Th,Fr");
    setSchRunAt(s.run_at || (st === "time" ? "09:00" : ""));
    setSchGateScript(s.gate_script || "");
    const tm = (s.thread_mode as ScheduleThreadMode) || "new";
    setSchThreadMode(tm === "continue" || tm === "fresh" ? tm : "new");
    setSchTargetRunId(s.target_run_id || "");
    setSchWorkspaceMode(s.workspace_mode === "worktree" ? "worktree" : "checkout");
    setSchWebhookSecret("");
    setSchHasWebhookSecret(Boolean(s.has_webhook_secret));
    setSchClearWebhookSecret(false);
    setSchWebhookFilter(s.webhook_filter || "");
    setSchCoalesceSecs(Number(s.coalesce_secs || 0));
  };

  const toggleScheduleWeekday = (code: string) => {
    const current = schWeekdays()
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const has = current.includes(code);
    const next = has ? current.filter((x) => x !== code) : [...current, code];
    const ordered = SCHEDULE_WEEKDAYS.map((d) => d.code).filter((c) => next.includes(c));
    setSchWeekdays(ordered.join(","));
  };

  const applyScheduleTemplate = (tplId: string) => {
    const tpl = SCHEDULE_STARTER_TEMPLATES.find((x) => x.id === tplId);
    if (!tpl) return;
    setFormOpen(true);
    setEditingSchId(null);
    setSchName(tpl.name);
    setSchType(tpl.schedule_type);
    setSchMins(tpl.interval_mins);
    setSchWeekdays(tpl.weekdays);
    setSchRunAt(tpl.run_at);
    setSchGateScript(tpl.gate_script);
    setSchThreadMode(tpl.thread_mode);
    setSchWorkspaceMode(tpl.workspace_mode);
    setSchWebhookSecret("");
    setSchHasWebhookSecret(false);
    setSchClearWebhookSecret(false);
    setSchWebhookFilter(tpl.webhook_filter);
    setSchCoalesceSecs(tpl.coalesce_secs);
    setSchPrompt(tpl.prompt);
  };

  const submitScheduleForm = async () => {
    if (!schPrompt().trim()) return;
    setSchSaving(true);
    props.onClearSaveMsg();
    const ws = schWorkspace() || props.workspaces[0] || "main";
    const cwd = props.workspaceDirs[ws] || ".";
    const provider = schProvider().trim() || props.defaultProvider;
    const editId = editingSchId();
    const enteredSecret = schType() === "webhook" ? schWebhookSecret().trim() : "";
    const clearWebhookSecret = Boolean(
      editId && schType() === "webhook" && schClearWebhookSecret() && !enteredSecret,
    );
    const nextHasSecret =
      schType() === "webhook"
        ? enteredSecret
          ? true
          : clearWebhookSecret
            ? false
            : schHasWebhookSecret()
        : false;
    const extended: ScheduleExtendedFields = {
      schedule_type: schType(),
      weekdays: schType() === "time" ? schWeekdays() : "",
      run_at: schType() === "time" || schType() === "once" ? schRunAt().trim() : "",
      gate_script: schGateScript().trim(),
      thread_mode: schThreadMode(),
      target_run_id: schThreadMode() === "continue" ? schTargetRunId().trim() : "",
      workspace_mode: schWorkspaceMode(),
      has_webhook_secret: nextHasSecret,
      webhook_filter: schType() === "webhook" ? schWebhookFilter().trim() : "",
      coalesce_secs: schType() === "webhook" ? Math.max(0, Number(schCoalesceSecs()) || 0) : 0,
    };
    const fullPayload = {
      name: schName().trim() || "Recurring Check",
      workspace: ws,
      workflow: schWorkflow().trim() || "quick",
      provider,
      model: schModel().trim(),
      prompt: schPrompt().trim(),
      cwd,
      interval_mins: Math.max(1, Number(schMins()) || 60),
      ...extended,
      webhook_secret: enteredSecret,
      clear_webhook_secret: clearWebhookSecret,
    };
    try {
      const cacheEntry: ScheduleExtendedFields = { ...extended };
      if (editId) {
        await api.scheduleUpdate(editId, fullPayload);
        const nextCache = { ...schExtendedCache(), [editId]: cacheEntry };
        setSchExtendedCache(nextCache);
        saveScheduleMetaCache(nextCache);
        props.onNotify(`Updated schedule "${fullPayload.name}".`);
      } else {
        const created = await api.scheduleCreate({
          name: fullPayload.name,
          workspace: fullPayload.workspace,
          workflow: fullPayload.workflow,
          provider: fullPayload.provider,
          model: fullPayload.model,
          prompt: fullPayload.prompt,
          cwd: fullPayload.cwd,
          interval_mins: fullPayload.interval_mins,
        });
        if (created?.id) {
          await api.scheduleUpdate(created.id, fullPayload);
          const nextCache = { ...schExtendedCache(), [created.id]: cacheEntry };
          setSchExtendedCache(nextCache);
          saveScheduleMetaCache(nextCache);
        }
        props.onNotify(`Created schedule "${fullPayload.name}".`);
      }
      resetScheduleForm(true);
      await loadSchedules();
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : "Failed saving schedule", false);
    } finally {
      setSchSaving(false);
    }
  };

  const toggleScheduleDeliveries = async (id: string) => {
    if (deliveriesSchId() === id) {
      setDeliveriesSchId(null);
      return;
    }
    setDeliveriesSchId(id);
    setDeliveriesLoading(true);
    try {
      const res = await api.scheduleDeliveries(id);
      setDeliveriesMap((prev) => ({
        ...prev,
        [id]: (res.deliveries ?? []) as ScheduleDeliveryItem[],
      }));
    } catch {
      setDeliveriesMap((prev) => ({ ...prev, [id]: [] }));
    } finally {
      setDeliveriesLoading(false);
    }
  };

  return (
    <div class="settings-scroll">
      {/* Top Action Bar: Saved Schedules count + New Schedule toggle */}
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <strong style="font-size:12.5px;">Saved Schedules</strong>
          <span class="tp-tag">{schedules().length}</span>
        </div>
        <button
          type="button"
          class={formOpen() ? "mini-btn" : "primary-btn"}
          style={formOpen() ? undefined : "height:26px;padding:0 10px;font-size:11.5px;display:inline-flex;align-items:center;gap:5px;"}
          onClick={() => {
            if (formOpen()) {
              resetScheduleForm(true);
            } else {
              resetScheduleForm(false);
              setFormOpen(true);
            }
          }}
        >
          <Show when={!formOpen()} fallback={<span>Close Form</span>}>
            <IconPlus size={11} />
            <span>New Schedule</span>
          </Show>
        </button>
      </div>

      {/* Inline error banner for Run now / schedule execution failures */}
      <Show when={runNowError()}>
        <div
          class="turn-error"
          role="alert"
          style="margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:8px;"
        >
          <span>{runNowError()}</span>
          <button
            type="button"
            class="mini-btn"
            aria-label="Dismiss schedule error"
            onClick={() => setRunNowError("")}
          >
            ×
          </button>
        </div>
      </Show>

      {/* Configured Schedules List (pinned above the fold) */}
      <div class="settings-prov-grid" style="margin-bottom:12px;">
        <For
          each={schedules()}
          keyed={(s) => s.id}
          fallback={
            <div class="files-empty">
              No scheduled runs yet. Click <strong>+ New Schedule</strong> or pick a starter template below.
            </div>
          }
        >
          {(sch) => {
            const triggerBadge = () => {
              const s = sch();
              if (s.schedule_type === "time") {
                return `${s.weekdays || "Daily"} @ ${s.run_at || "09:00"}`;
              }
              if (s.schedule_type === "once") {
                return `Once ${s.run_at || ""}`.trim();
              }
              if (s.schedule_type === "webhook") {
                return s.webhook_filter ? `Webhook (${s.webhook_filter})` : "On webhook";
              }
              return `every ${s.interval_mins}m`;
            };
            const deliveriesOpen = () => deliveriesSchId() === sch().id;
            const deliveries = () => deliveriesMap()[sch().id] ?? [];
            return (
              <div class={`settings-prov-card ${sch().enabled ? "active" : ""}`}>
                <div class="settings-prov-top" style="flex-wrap:wrap;gap:6px;">
                  <span class={sch().enabled ? "t-dot ok" : "t-dot"} />
                  <strong>{sch().name}</strong>
                  <span class="tp-tag">{triggerBadge()}</span>
                  <span class="tp-tag">/{sch().workspace}</span>
                  <Show when={sch().provider}>
                    <span class="tp-tag">{sch().provider}</span>
                  </Show>
                  <Show when={sch().model}>
                    <span class="tp-tag mono">{sch().model}</span>
                  </Show>
                  <Show when={sch().workflow && sch().workflow !== "quick"}>
                    <span class="tp-tag">wf:{sch().workflow}</span>
                  </Show>
                  <Show when={sch().workspace_mode === "worktree"}>
                    <span class="tp-tag">worktree</span>
                  </Show>
                  <Show when={sch().gate_script}>
                    <span class="tp-tag" title={`Gate: ${sch().gate_script}`}>
                      gate
                    </span>
                  </Show>
                  <span class="spacer" />
                  <button
                    type="button"
                    class="mini-btn"
                    title="Trigger this scheduled prompt immediately"
                    onClick={() => {
                      const s = sch();
                      setRunNowError("");
                      const rawDir = (s.cwd || "").trim();
                      const dir =
                        rawDir && rawDir !== "."
                          ? rawDir
                          : (props.workspaceDirs[s.workspace] || "").trim();
                      void api
                        .createRun({
                          workflow: s.workflow || "quick",
                          prompt: s.prompt,
                          provider: s.provider || props.defaultProvider,
                          model: s.model || "",
                          workspace: s.workspace || "main",
                          cwd: dir,
                          use_worktree: s.workspace_mode === "worktree",
                        })
                        .then(() => {
                          props.onRefreshRuns?.();
                          props.onNotify(`Triggered "${s.name}" now.`);
                          void loadSchedules();
                        })
                        .catch((err) => {
                          const msg =
                            err instanceof Error
                              ? `Failed running "${s.name}": ${err.message}`
                              : `Failed running "${s.name}".`;
                          setRunNowError(msg);
                          props.onNotify(msg, false);
                        });
                    }}
                  >
                    <IconPlay size={10} /> Run now
                  </button>
                  <button
                    type="button"
                    class={`mini-btn ${editingSchId() === sch().id ? "active" : ""}`}
                    onClick={() => startEditSchedule(sch())}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    class={`mini-btn ${deliveriesOpen() ? "active" : ""}`}
                    onClick={() => void toggleScheduleDeliveries(sch().id)}
                  >
                    Deliveries
                  </button>
                  <button
                    type="button"
                    class="mini-btn"
                    onClick={() =>
                      void api
                        .scheduleToggle(sch().id)
                        .then(() => loadSchedules())
                        .catch((err) =>
                          props.onNotify(
                            err instanceof Error ? err.message : "Failed toggling schedule",
                            false,
                          ),
                        )
                    }
                  >
                    {sch().enabled ? "Pause" : "Resume"}
                  </button>
                  <SettingsConfirmButton
                    confirming={confirmDeleteSchId() === sch().id}
                    triggerClass="mini-btn"
                    triggerLabel="Delete"
                    confirmClass="mini-btn"
                    confirmLabel="Confirm delete?"
                    onRequestConfirm={() => setConfirmDeleteSchId(sch().id)}
                    onConfirm={() => {
                      const delId = sch().id;
                      setConfirmDeleteSchId("");
                      void api
                        .scheduleDelete(delId)
                        .then(() => {
                          const nextCache = { ...schExtendedCache() };
                          delete nextCache[delId];
                          setSchExtendedCache(nextCache);
                          saveScheduleMetaCache(nextCache);
                          if (editingSchId() === delId) resetScheduleForm(true);
                          void loadSchedules();
                        })
                        .catch((err) =>
                          props.onNotify(
                            err instanceof Error ? err.message : "Failed deleting schedule",
                            false,
                          ),
                        );
                    }}
                    onCancel={() => setConfirmDeleteSchId("")}
                  />
                </div>
                <div class="settings-prov-detail">{sch().prompt}</div>

                {/* Copyable Webhook Receiver URL on webhook schedules */}
                <Show when={sch().schedule_type === "webhook"}>
                  <div style="margin-top:6px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:5px 8px;border-radius:6px;border:1px solid var(--border);background:var(--surface-2);font-size:11px;">
                    <span style="color:var(--text-muted);font-weight:500;">POST</span>
                    <code
                      style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--mono);font-size:10.5px;"
                      title={webhookEndpointUrl()}
                    >
                      {webhookEndpointUrl()}
                    </code>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => copyWebhookEndpoint(`card:${sch().id}`)}
                    >
                      {copiedWebhookKey() === `card:${sch().id}` ? "Copied ✓" : "Copy URL"}
                    </button>
                  </div>
                </Show>

                {/* Webhook Deliveries Inspector */}
                <Show when={deliveriesOpen()}>
                  <div style="margin-top:8px;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);display:flex;flex-direction:column;gap:6px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <strong style="font-size:11.5px;">Webhook Deliveries Inspector</strong>
                      <button
                        type="button"
                        class="mini-btn"
                        onClick={() => {
                          setDeliveriesSchId(null);
                          void toggleScheduleDeliveries(sch().id);
                        }}
                      >
                        <IconRefresh size={10} /> Refresh
                      </button>
                    </div>
                    <Show
                      when={!deliveriesLoading()}
                      fallback={
                        <div style="font-size:11px;color:var(--text-muted);">
                          Loading deliveries…
                        </div>
                      }
                    >
                      <Show
                        when={deliveries().length > 0}
                        fallback={
                          <div style="font-size:11px;color:var(--text-muted);">
                            No webhook deliveries recorded for this schedule yet.
                          </div>
                        }
                      >
                        <For each={deliveries()}>
                          {(d) => (
                            <div style="padding:6px 8px;border-radius:6px;border:1px solid var(--border);background:var(--surface);display:flex;flex-direction:column;gap:3px;font-size:11px;">
                              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                <span class={`t-dot ${d.status === "ok" || d.status === "dispatched" ? "ok" : "err"}`} />
                                <strong>#{d.id}</strong>
                                <span class="tp-tag">{d.status}</span>
                                <span class={`tp-tag ${d.signature_ok ? "" : "err"}`}>
                                  HMAC: {d.signature_ok ? "valid" : "unverified"}
                                </span>
                                <Show when={d.run_id}>
                                  <span class="tp-tag mono">run:{d.run_id.slice(0, 8)}</span>
                                </Show>
                                <span class="spacer" />
                                <span style="color:var(--text-muted);font-family:var(--mono);font-size:10px;">
                                  {formatTimePref(d.created_at, { includeDate: true, includeSeconds: true })}
                                </span>
                              </div>
                              <Show when={d.payload_preview}>
                                <div style="font-family:var(--mono);font-size:10.5px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                  {d.payload_preview}
                                </div>
                              </Show>
                            </div>
                          )}
                        </For>
                      </Show>
                    </Show>
                  </div>
                </Show>
              </div>
            );
          }}
        </For>
      </div>

      {/* Starter Templates (clicking any expands the form pre-filled) */}
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
        <span style="font-size:11px;color:var(--text-muted);font-weight:500;">
          Starter templates:
        </span>
        <For each={SCHEDULE_STARTER_TEMPLATES}>
          {(tpl) => (
            <button
              type="button"
              class="preset-chip"
              onClick={() => applyScheduleTemplate(tpl.id)}
            >
              + {tpl.label}
            </button>
          )}
        </For>
      </div>

      {/* Collapsible Create / Edit Schedule Form */}
      <Show when={formOpen()}>
        <form
          class="settings-section-card"
          style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px;"
          onSubmit={(e) => {
            e.preventDefault();
            void submitScheduleForm();
          }}
        >
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:12.5px;">
              {editingSchId() ? "Edit Schedule" : "New Scheduled Run"}
            </strong>
            <button
              type="button"
              class="mini-btn"
              onClick={() => resetScheduleForm(true)}
            >
              {editingSchId() ? "Cancel Edit" : "Cancel"}
            </button>
          </div>

          <div class="conn-form-row3">
            <label class="ws-preset-field">
              <span>Name</span>
              <input
                class="ws-slim-input"
                type="text"
                placeholder="e.g. Daily PR Triage"
                value={schName()}
                onInput={(e) => setSchName(e.currentTarget.value)}
              />
            </label>
            <label class="ws-preset-field">
              <span>Workspace</span>
              <select
                class="settings-select slim"
                value={schWorkspace()}
                onChange={(e) => setSchWorkspace(e.currentTarget.value)}
              >
                <For each={props.workspaces}>
                  {(ws) => (
                    <option value={ws}>{ws === "home" ? "Home" : `/${ws}`}</option>
                  )}
                </For>
              </select>
            </label>
            <label class="ws-preset-field">
              <span>Workflow</span>
              <select
                class="settings-select slim"
                value={schWorkflow()}
                onChange={(e) => setSchWorkflow(e.currentTarget.value)}
              >
                <option value="quick">quick (Single turn)</option>
                <For
                  each={workflowsList().filter(
                    (w) => w.valid && w.workflow?.name && w.workflow.name !== "quick",
                  )}
                >
                  {(wf) => (
                    <option value={wf.workflow.name}>{wf.workflow.name}</option>
                  )}
                </For>
              </select>
            </label>
          </div>

          <div class="conn-form-row2">
            <label class="ws-preset-field">
              <span>Provider</span>
              <select
                class="settings-select slim"
                value={schProvider()}
                onChange={(e) => setSchProvider(e.currentTarget.value)}
              >
                <option value="">Default ({props.defaultProvider})</option>
                <For each={props.providers}>
                  {(p) => <option value={p.id}>{p.label}</option>}
                </For>
              </select>
            </label>
            <label class="ws-preset-field">
              <span>Model (optional override)</span>
              <input
                class="ws-slim-input mono"
                type="text"
                placeholder="Provider default model"
                value={schModel()}
                onInput={(e) => setSchModel(e.currentTarget.value)}
              />
            </label>
          </div>

          {/* Schedule Trigger Type */}
          <div style="display:flex;flex-direction:column;gap:8px;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <span style="font-size:11.5px;font-weight:500;color:var(--text-soft);">
                Schedule Type
              </span>
              <SegmentedGroup
                value={schType()}
                options={[
                  { id: "interval" as ScheduleTypeMode, label: "Every interval" },
                  { id: "time" as ScheduleTypeMode, label: "At a time" },
                  { id: "once" as ScheduleTypeMode, label: "Once" },
                  { id: "webhook" as ScheduleTypeMode, label: "On webhook" },
                ]}
                onChange={(id) => setSchType(id)}
              />
            </div>

            <Show when={schType() === "interval"}>
              <div style="display:flex;align-items:center;gap:8px;">
                <span style="font-size:11.5px;color:var(--text-muted);">Run every</span>
                <input
                  class="settings-path-input tiny"
                  type="number"
                  min={1}
                  value={schMins()}
                  onInput={(e) => setSchMins(Math.max(1, Number(e.currentTarget.value) || 60))}
                />
                <span class="tp-tag">minutes</span>
              </div>
            </Show>

            <Show when={schType() === "time"}>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <div style="display:flex;align-items:center;gap:4px;">
                  <For each={SCHEDULE_WEEKDAYS}>
                    {(day) => {
                      const active = () =>
                        schWeekdays()
                          .split(",")
                          .map((x) => x.trim())
                          .includes(day.code);
                      return (
                        <button
                          type="button"
                          class={`seg-btn ${active() ? "active" : ""}`}
                          style="border:1px solid var(--border);border-radius:6px;padding:2px 7px;font-size:11px;"
                          onClick={() => toggleScheduleWeekday(day.code)}
                        >
                          {day.label}
                        </button>
                      );
                    }}
                  </For>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span style="font-size:11px;color:var(--text-muted);">At</span>
                  <input
                    type="time"
                    class="ws-slim-input mono"
                    style="width:110px;"
                    value={schRunAt() || "09:00"}
                    onInput={(e) => setSchRunAt(e.currentTarget.value)}
                  />
                </div>
              </div>
            </Show>

            <Show when={schType() === "once"}>
              <div style="display:flex;align-items:center;gap:8px;">
                <span style="font-size:11.5px;color:var(--text-muted);">Run once at</span>
                <input
                  type="datetime-local"
                  class="ws-slim-input mono"
                  style="max-width:220px;"
                  value={schRunAt()}
                  onInput={(e) => setSchRunAt(e.currentTarget.value)}
                />
              </div>
            </Show>

            <Show when={schType() === "webhook"}>
              {/* Copyable Webhook Receiver Endpoint URL */}
              <div style="display:flex;flex-direction:column;gap:4px;padding:7px 9px;border-radius:6px;border:1px solid var(--border);background:var(--surface);">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                  <span style="font-size:11px;font-weight:500;color:var(--text-soft);">
                    Webhook Receiver Endpoint
                  </span>
                  <span style="font-size:10px;color:var(--text-muted);">
                    POST JSON · Header: <code>X-Duet-Secret</code>
                  </span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <input
                    class="ws-slim-input mono"
                    type="text"
                    readonly
                    aria-label="Webhook receiver endpoint URL"
                    style="flex:1;font-size:11px;"
                    value={webhookEndpointUrl()}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <button
                    type="button"
                    class="mini-btn"
                    onClick={() => copyWebhookEndpoint("form")}
                  >
                    {copiedWebhookKey() === "form" ? "Copied ✓" : "Copy URL"}
                  </button>
                </div>
              </div>

              <div class="conn-form-row3">
                <label class="ws-preset-field">
                  <span>HMAC Secret</span>
                  <input
                    class="ws-slim-input mono"
                    type="password"
                    placeholder={
                      schHasWebhookSecret() && !schClearWebhookSecret()
                        ? "Leave blank to keep existing secret"
                        : "Optional HMAC-SHA256 secret"
                    }
                    value={schWebhookSecret()}
                    onInput={(e) => {
                      const v = e.currentTarget.value;
                      setSchWebhookSecret(v);
                      if (v.trim()) setSchClearWebhookSecret(false);
                    }}
                  />
                </label>
                <label class="ws-preset-field">
                  <span>JSON Filter</span>
                  <input
                    class="ws-slim-input mono"
                    type="text"
                    placeholder="e.g. conclusion==failure"
                    value={schWebhookFilter()}
                    onInput={(e) => setSchWebhookFilter(e.currentTarget.value)}
                  />
                </label>
                <label class="ws-preset-field">
                  <span>Coalesce (secs)</span>
                  <input
                    class="ws-slim-input mono"
                    type="number"
                    min={0}
                    value={schCoalesceSecs()}
                    onInput={(e) =>
                      setSchCoalesceSecs(Math.max(0, Number(e.currentTarget.value) || 0))
                    }
                  />
                </label>
              </div>
              <Show
                when={schWebhookSecret().trim()}
                fallback={
                  <Show when={schHasWebhookSecret()}>
                    <div style="font-size:11px;color:var(--text-muted);display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      <Show
                        when={schClearWebhookSecret()}
                        fallback={
                          <>
                            <span>HMAC secret configured (leave blank to keep existing secret)</span>
                            <button
                              type="button"
                              class="mini-btn"
                              onClick={() => setSchClearWebhookSecret(true)}
                            >
                              Clear secret
                            </button>
                          </>
                        }
                      >
                        <span>Existing HMAC secret will be cleared on save</span>
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() => setSchClearWebhookSecret(false)}
                        >
                          Keep existing
                        </button>
                      </Show>
                    </div>
                  </Show>
                }
              >
                <div style="font-size:11px;color:var(--text-muted);display:flex;align-items:center;gap:6px;">
                  <span>New HMAC secret entered:</span>
                  <span class="mono">•••••••••••• (masked)</span>
                </div>
              </Show>
            </Show>
          </div>

          {/* Gate Script, Thread Destination & Workspace Mode */}
          <div class="conn-form-row2">
            <label class="ws-preset-field">
              <span>Pre-run Gate Script (optional)</span>
              <input
                class="ws-slim-input mono"
                type="text"
                placeholder="e.g. git status --porcelain | grep -q ."
                value={schGateScript()}
                onInput={(e) => setSchGateScript(e.currentTarget.value)}
              />
            </label>
            <div style="display:flex;flex-direction:column;gap:4px;">
              <span style="font-size:11px;color:var(--text-muted);">Workspace Mode</span>
              <SegmentedGroup
                value={schWorkspaceMode()}
                options={[
                  { id: "checkout" as ScheduleWorkspaceMode, label: "Checkout" },
                  { id: "worktree" as ScheduleWorkspaceMode, label: "New worktree" },
                ]}
                onChange={(id) => setSchWorkspaceMode(id)}
              />
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-size:11px;color:var(--text-muted);">Thread Destination</span>
              <SegmentedGroup
                value={schThreadMode()}
                options={[
                  { id: "new" as ScheduleThreadMode, label: "New thread" },
                  { id: "continue" as ScheduleThreadMode, label: "Continue thread" },
                  { id: "fresh" as ScheduleThreadMode, label: "Fresh session" },
                ]}
                onChange={(id) => setSchThreadMode(id)}
              />
            </div>
            <Show when={schThreadMode() === "continue"}>
              <input
                class="ws-slim-input mono"
                style="width:200px;"
                type="text"
                placeholder="Target run ID (optional)"
                value={schTargetRunId()}
                onInput={(e) => setSchTargetRunId(e.currentTarget.value)}
              />
            </Show>
          </div>

          <label class="ws-preset-field">
            <span>Prompt</span>
            <textarea
              class="ws-slim-input"
              rows={3}
              placeholder="Prompt to execute automatically when triggered…"
              value={schPrompt()}
              onInput={(e) => setSchPrompt(e.currentTarget.value)}
            />
          </label>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span class="conn-sec-note">
              Dir: <code>{props.workspaceDirs[schWorkspace()] || "."}</code>
            </span>
            <div style="display:flex;gap:6px;">
              <button
                type="button"
                class="mini-btn"
                onClick={() => resetScheduleForm(true)}
              >
                Cancel
              </button>
              <button
                type="submit"
                class="primary-btn"
                disabled={schSaving() || !schPrompt().trim()}
              >
                {schSaving()
                  ? "Saving…"
                  : editingSchId()
                    ? "Save Changes"
                    : "Add Schedule"}
              </button>
            </div>
          </div>
        </form>
      </Show>
    </div>
  );
}
