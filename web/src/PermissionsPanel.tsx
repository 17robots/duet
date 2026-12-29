import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { IconChevronDown, ProviderIcon } from "./icons";
import { SettingsSectionCard, SettingsSegmentedRow, SettingsToggleRow } from "./SettingsPrimitives";
import { getProviderPermissionCapability, type ProviderPermCapability } from "./stallAndPermissions";
export { getProviderPermissionCapability, type ProviderPermCapability };
import type {
  AppSettings,
  BudgetStatusResponse,
  PermissionAuditResponse,
  PermissionPolicy,
  ProviderPermissionOverride,
  ProviderStatus,
} from "./types";

export interface PermissionsPanelProps {
  settings: AppSettings;
  providers: ProviderStatus[];
  onUpdate: (patch: Partial<AppSettings>) => void;
}

export function PermissionsPanel(props: PermissionsPanelProps) {
  const [expandedProv, setExpandedProv] = createSignal("");
  const [auditOpen, setAuditOpen] = createSignal(false);
  const [auditLoading, setAuditLoading] = createSignal(false);
  const [auditErr, setAuditErr] = createSignal("");
  const [budgetErr, setBudgetErr] = createSignal("");
  const [auditData, setAuditData] = createSignal<PermissionAuditResponse>({
    entries: [],
    allowlists: [],
  });
  const [budgetStatus, setBudgetStatus] = createSignal<BudgetStatusResponse | null>(null);
  const [confirmClearAudit, setConfirmClearAudit] = createSignal(false);
  const [confirmRevokeRunId, setConfirmRevokeRunId] = createSignal("");
  let confirmTimer: number | undefined;

  onCleanup(() => {
    if (confirmTimer !== undefined) window.clearTimeout(confirmTimer);
  });

  createEffect(
    () => props.settings.daily_budget_usd,
    () => {
      void api
        .budgetStatus()
        .then((b) => setBudgetStatus(b))
        .catch(() => {});
    },
  );

  const parsedProviderPerms = createMemo<Record<string, ProviderPermissionOverride>>(() => {
    try {
      const parsed = JSON.parse(props.settings.provider_permissions_json || "{}");
      if (parsed && typeof parsed === "object") {
        return parsed as Record<string, ProviderPermissionOverride>;
      }
    } catch {}
    return {};
  });

  const updateProviderPerm = (provId: string, patch: Partial<ProviderPermissionOverride>) => {
    const cur = parsedProviderPerms();
    const prev = cur[provId] ?? {};
    const next = { ...cur, [provId]: { ...prev, ...patch } };
    props.onUpdate({ provider_permissions_json: JSON.stringify(next) });
  };

  const refreshAudit = async () => {
    setAuditLoading(true);
    setAuditErr("");
    try {
      setAuditData(await api.permissionsAudit());
    } catch (err) {
      setAuditErr(err instanceof Error ? err.message : "Failed to load audit log");
    } finally {
      setAuditLoading(false);
    }
  };

  const handleRevoke = async (target: string) => {
    setAuditErr("");
    try {
      await api.permissionsRevoke(target);
      await refreshAudit();
    } catch (err) {
      setAuditErr(err instanceof Error ? err.message : "Failed to update permissions");
    }
  };

  const handleBudgetUpdate = (field: "daily_budget_usd" | "thread_budget_usd", raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setBudgetErr("");
      props.onUpdate({ [field]: "" });
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setBudgetErr("Budget cap must be a non-negative number (or blank for unlimited).");
      return;
    }
    setBudgetErr("");
    props.onUpdate({ [field]: trimmed });
  };

  createEffect(
    () => auditOpen(),
    (isOpen) => {
      if (isOpen) void refreshAudit();
    },
  );

  const fmtTime = (ts: number) => {
    if (!ts) return "";
    try {
      return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch {
      return "";
    }
  };

  return (
    <SettingsSectionCard label="Permissions & Tool Approvals">
        <SettingsSegmentedRow
          title="Global Permission Policy"
          description={
            props.settings.permission_policy === "read_only"
              ? "Safe read-only — agents can inspect & plan, never edit files or run shell commands."
              : props.settings.permission_policy === "ask"
                ? "Prompt before edits & shell commands: pops live Duet approval cards (Alt+Y) on Live Hook providers (Claude Code, Antigravity), and applies Sandbox Policy / CLI Flags on others."
                : props.settings.permission_policy === "full_auto"
                  ? "Skip tool confirmation prompts across providers (auto-approve edits & commands)."
                  : "Auto-approve file edits; pop live Duet approval cards before shell commands on Live Hook providers (Claude Code, Antigravity) and apply workspace-write / CLI flags on others."
          }
          value={(props.settings.permission_policy || "accept_edits") as PermissionPolicy}
          options={[
            { id: "read_only" as PermissionPolicy, label: "Read-only" },
            { id: "ask" as PermissionPolicy, label: "Ask" },
            { id: "accept_edits" as PermissionPolicy, label: "Accept Edits" },
            { id: "full_auto" as PermissionPolicy, label: "Full Auto" },
          ]}
          onChange={(id) => props.onUpdate({ permission_policy: id })}
        />
        <SettingsToggleRow
          title="Dangerous Command Guard"
          description={
            props.settings.dangerous_cmd_guard === false ? (
              <>
                Disabled — destructive commands (<code>rm -rf</code>,{" "}
                <code>git push --force</code>, <code>git reset --hard</code>, <code>sudo</code>) follow your active
                permission policy and auto-approve in Full Auto / Auto mode (including Codex full-access bypass).
              </>
            ) : (
              <>
                Always pause for a live Duet approval card on destructive commands (<code>rm -rf</code>,{" "}
                <code>git push --force</code>, <code>git reset --hard</code>, <code>sudo</code>) — even in Full Auto.
                Turn off to auto-approve them in Full Auto / Auto mode.
              </>
            )
          }
          checked={props.settings.dangerous_cmd_guard !== false}
          onChange={() =>
            props.onUpdate({
              dangerous_cmd_guard: props.settings.dangerous_cmd_guard === false,
            })
          }
        />

        <div class="perm-prov-list">
          <For each={props.providers.filter((p) => p.kind !== "mock")} keyed={(p) => p.id}>
            {(prov) => {
              const ov = () => parsedProviderPerms()[prov().id] ?? {};
              const isOpen = () => expandedProv() === prov().id;
              const cap = () => getProviderPermissionCapability(prov().kind, prov().id);
              const hasCustom = () =>
                Boolean(
                  ov().policy ||
                    ov().sandbox ||
                    ov().allowed_tools ||
                    ov().disallowed_tools ||
                    ov().extra_args,
                );
              return (
                <div class={`perm-prov-row ${isOpen() ? "open" : ""}`}>
                  <div class="perm-prov-head">
                    <button
                      type="button"
                      class="perm-prov-toggle"
                      onClick={() =>
                        setExpandedProv((cur) => (cur === prov().id ? "" : prov().id))
                      }
                    >
                      <ProviderIcon provider={prov().id} size={13} />
                      <strong>{prov().label}</strong>
                      <span
                        class={`perm-cap-badge perm-cap-${cap().tone}`}
                        title={cap().summary}
                      >
                        {cap().badge}
                      </span>
                      <Show when={hasCustom()}>
                        <span class="tp-tag">custom</span>
                      </Show>
                      <span class="spacer" />
                      <span class="perm-prov-summary">
                        {ov().policy
                          ? ov().policy === "read_only"
                            ? "Read-only"
                            : ov().policy === "ask"
                              ? "Ask"
                              : ov().policy === "full_auto"
                                ? "Full Auto"
                                : "Accept Edits"
                          : "Inherit global"}
                      </span>
                      <IconChevronDown size={11} />
                    </button>
                  </div>
                  <Show when={isOpen()}>
                    <div class="perm-prov-body">
                      <div class="perm-cap-note">{cap().summary}</div>
                      <div class="perm-field-row">
                        <label>Policy override</label>
                        <select
                          class="settings-select"
                          value={ov().policy || ""}
                          onChange={(e) =>
                            updateProviderPerm(prov().id, {
                              policy: e.currentTarget.value as "" | PermissionPolicy,
                            })
                          }
                        >
                          <option value="">Inherit global</option>
                          <option value="read_only">Read-only (safe)</option>
                          <option value="ask">Ask before edits &amp; shell</option>
                          <option value="accept_edits">Accept edits, ask on shell</option>
                          <option value="full_auto">Full Auto (skip checks)</option>
                        </select>
                      </div>
                      <Show when={prov().kind === "codex-cli"}>
                        <div class="perm-field-row">
                          <label>Codex sandbox</label>
                          <select
                            class="settings-select"
                            value={ov().sandbox || ""}
                            onChange={(e) =>
                              updateProviderPerm(prov().id, {
                                sandbox: e.currentTarget.value as ProviderPermissionOverride["sandbox"],
                              })
                            }
                          >
                            <option value="">Auto from policy</option>
                            <option value="read-only">read-only</option>
                            <option value="workspace-write">workspace-write</option>
                            <option value="danger-full-access">danger-full-access</option>
                          </select>
                        </div>
                      </Show>
                      <Show when={prov().kind === "claude-cli"}>
                        <div class="perm-field-row">
                          <label>Allowed tools</label>
                          <input
                            type="text"
                            class="settings-input"
                            placeholder="e.g. Bash(git status:*), Read, Edit"
                            value={ov().allowed_tools || ""}
                            onChange={(e) =>
                              updateProviderPerm(prov().id, {
                                allowed_tools: e.currentTarget.value.trim(),
                              })
                            }
                          />
                        </div>
                        <div class="perm-field-row">
                          <label>Disallowed tools</label>
                          <input
                            type="text"
                            class="settings-input"
                            placeholder="e.g. Bash(rm:*), WebFetch"
                            value={ov().disallowed_tools || ""}
                            onChange={(e) =>
                              updateProviderPerm(prov().id, {
                                disallowed_tools: e.currentTarget.value.trim(),
                              })
                            }
                          />
                        </div>
                      </Show>
                      <div class="perm-field-row">
                        <label>Extra CLI flags</label>
                        <input
                          type="text"
                          class="settings-input"
                          placeholder="e.g. --max-turns 20"
                          value={ov().extra_args || ""}
                          onChange={(e) =>
                            updateProviderPerm(prov().id, {
                              extra_args: e.currentTarget.value.trim(),
                            })
                          }
                        />
                      </div>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>

        {/* Collapsible Tool Approval Audit Log & Active Thread Allowlist Revocation */}
        <div class="perm-audit-wrap">
          <button
            type="button"
            class="perm-prov-toggle"
            onClick={() => setAuditOpen((v) => !v)}
          >
            <strong>Tool Approval Audit Log &amp; Thread Allowlists</strong>
            <span class="spacer" />
            <span class="perm-prov-summary">
              {auditOpen() ? "Hide" : "Inspect / Revoke"}
            </span>
            <IconChevronDown size={11} />
          </button>
          <Show when={auditOpen()}>
            <div class="perm-audit-body">
              <div class="perm-audit-toolbar">
                <span class="tp-tag">
                  {auditData().entries.length} decision{auditData().entries.length === 1 ? "" : "s"} ·{" "}
                  {auditData().allowlists.length} active allowlist{auditData().allowlists.length === 1 ? "" : "s"}
                </span>
                <span class="spacer" />
                <button
                  type="button"
                  class="mini-btn"
                  disabled={auditLoading()}
                  onClick={() => void refreshAudit()}
                >
                  ↻ Refresh
                </button>
                <Show when={auditData().entries.length > 0}>
                  <button
                    type="button"
                    class={`mini-btn ${confirmClearAudit() ? "danger" : ""}`}
                    onClick={() => {
                      if (!confirmClearAudit()) {
                        setConfirmClearAudit(true);
                        if (confirmTimer !== undefined) window.clearTimeout(confirmTimer);
                        confirmTimer = window.setTimeout(() => {
                          confirmTimer = undefined;
                          setConfirmClearAudit(false);
                        }, 4000);
                        return;
                      }
                      setConfirmClearAudit(false);
                      void handleRevoke("__clear_audit__");
                    }}
                  >
                    {confirmClearAudit() ? "Confirm clear?" : "Clear log"}
                  </button>
                </Show>
              </div>

              <Show when={auditErr()}>
                <div class="turn-error" style="margin-bottom:6px;">
                  {auditErr()}
                </div>
              </Show>

              <Show when={auditData().allowlists.length > 0}>
                <div class="perm-allowlist-sec">
                  <div class="menu-section-label">Active &ldquo;Allow for thread&rdquo; overrides</div>
                  <For each={auditData().allowlists} keyed={(a) => a.run_id}>
                    {(al) => (
                      <div class="perm-allow-row">
                        <span class="tp-tag mono">{al().run_id}</span>
                        <span class="perm-allow-tools">{al().tools.join(", ")}</span>
                        <span class="spacer" />
                        <button
                          type="button"
                          class="mini-btn danger"
                          onClick={() => {
                            const rid = al().run_id;
                            if (confirmRevokeRunId() !== rid) {
                              setConfirmRevokeRunId(rid);
                              if (confirmTimer !== undefined) window.clearTimeout(confirmTimer);
                              confirmTimer = window.setTimeout(() => {
                                confirmTimer = undefined;
                                setConfirmRevokeRunId("");
                              }, 4000);
                              return;
                            }
                            setConfirmRevokeRunId("");
                            void handleRevoke(rid);
                          }}
                        >
                          {confirmRevokeRunId() === al().run_id ? "Confirm revoke?" : "Revoke"}
                        </button>
                      </div>
                    )}
                  </For>
                </div>
              </Show>

              <Show
                when={auditData().entries.length > 0}
                fallback={
                  <div class="files-empty" style="padding:12px;">
                    No tool approval decisions recorded yet.
                  </div>
                }
              >
                <div class="perm-audit-list">
                  <For each={auditData().entries}>
                    {(ent) => (
                      <div class="perm-audit-row">
                        <span class={`status-pill ${ent.decision === "allow" ? "st-ok" : "st-err"}`}>
                          {ent.decision}
                        </span>
                        <strong>{ent.tool}</strong>
                        <span class="perm-audit-detail" title={ent.detail || ent.reason}>
                          {ent.detail || ent.reason}
                        </span>
                        <span class="spacer" />
                        <span class="perm-prov-summary">{fmtTime(ent.ts)}</span>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </Show>
        </div>

        {/* Spend Guardrails & Repo .duet.dcf hint */}
        <div class="perm-budget-box">
          <div class="perm-audit-toolbar">
            <strong>Spend Guardrails</strong>
            <Show when={budgetStatus()}>
              {(b) => (
                <span class={`tp-tag ${b().over_daily ? "st-err" : ""}`}>
                  24h spend: ${b().today_usd}
                  {b().daily_limit_usd ? ` / $${b().daily_limit_usd}` : ""}
                </span>
              )}
            </Show>
            <span class="spacer" />
            <span class="perm-prov-summary">Repo overrides: .duet.dcf</span>
          </div>
          <div class="perm-budget-grid">
            <label class="perm-field-row">
              <span>Daily cap (USD)</span>
              <input
                type="number"
                min="0"
                step="0.50"
                class="settings-input"
                placeholder="e.g. 25.00 (blank = unlimited)"
                value={props.settings.daily_budget_usd || ""}
                onChange={(e) => handleBudgetUpdate("daily_budget_usd", e.currentTarget.value)}
              />
            </label>
            <label class="perm-field-row">
              <span>Per-thread cap (USD)</span>
              <input
                type="number"
                min="0"
                step="0.25"
                class="settings-input"
                placeholder="e.g. 5.00 (blank = unlimited)"
                value={props.settings.thread_budget_usd || ""}
                onChange={(e) => handleBudgetUpdate("thread_budget_usd", e.currentTarget.value)}
              />
            </label>
          </div>
          <Show when={budgetErr()}>
            <div class="turn-error" style="margin-top:6px;">
              {budgetErr()}
            </div>
          </Show>
        </div>
    </SettingsSectionCard>
  );
}
