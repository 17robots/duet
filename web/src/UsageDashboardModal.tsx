import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { attachModalFocusTrap } from "./modalFocus";
import { IconCheck, ProviderIcon } from "./icons";
import { t } from "./i18n";
import type { ProviderStatus, UsageDashboardResponse } from "./types";

export interface UsageDashboardModalProps {
  open: boolean;
  onClose: () => void;
  providers: ProviderStatus[];
  onSelectFallbackModel?: (model: string) => void;
  onToast?: (msg: string) => void;
}

const CONSENT_KEY = "duet.usageConsent.v1";
const SHOW_LEFT_KEY = "duet.usageShowLeft.v1";
const FALLBACK_MODEL_KEY = "duet.fallbackModel.v1";

interface UsageConsentState {
  acknowledged: boolean;
  providers: Record<string, boolean>;
}

function loadConsent(): UsageConsentState {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UsageConsentState>;
      return {
        acknowledged: Boolean(parsed.acknowledged),
        providers:
          parsed.providers && typeof parsed.providers === "object"
            ? (parsed.providers as Record<string, boolean>)
            : {},
      };
    }
  } catch {
    // ignore
  }
  return { acknowledged: false, providers: {} };
}

function saveConsent(state: UsageConsentState): void {
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

function loadShowLeft(): boolean {
  try {
    return localStorage.getItem(SHOW_LEFT_KEY) === "1";
  } catch {
    return false;
  }
}

function loadFallbackModel(): string {
  try {
    return localStorage.getItem(FALLBACK_MODEL_KEY) || "";
  } catch {
    return "";
  }
}

const PROVIDER_PALETTE = [
  "#7dd3fc",
  "#a78bfa",
  "#34d399",
  "#fbbf24",
  "#fb7185",
  "#38bdf8",
  "#f472b6",
  "#2dd4bf",
];

function providerColor(key: string, idx: number): string {
  const low = key.toLowerCase();
  if (low.includes("claude") || low.includes("anthropic")) return "#d97757";
  if (low.includes("codex") || low.includes("openai") || low.includes("gpt")) return "#34d399";
  if (low.includes("gemini") || low.includes("google") || low.includes("antigravity")) return "#60a5fa";
  if (low.includes("opencode")) return "#c084fc";
  if (low.includes("pi")) return "#fbbf24";
  return PROVIDER_PALETTE[idx % PROVIDER_PALETTE.length];
}

function fmtUsd(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return "$0.00";
  if (v < 0.01) return `$${v.toFixed(4)}`;
  if (v < 10) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function fmtCountdown(resetsAt: number, nowMs: number): string {
  if (!resetsAt || resetsAt <= 0) return "Reset unknown";
  const targetMs = resetsAt < 1e12 ? resetsAt * 1000 : resetsAt;
  const diff = Math.max(0, targetMs - nowMs);
  if (diff <= 1000) return "Resets now";
  const totalMins = Math.floor(diff / 60_000);
  const days = Math.floor(totalMins / (60 * 24));
  const hrs = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  const secs = Math.floor((diff % 60_000) / 1000);
  if (days > 0) return `Resets in ${days}d ${hrs}h`;
  if (hrs > 0) return `Resets in ${hrs}h ${mins}m`;
  if (mins > 0) return `Resets in ${mins}m ${secs}s`;
  return `Resets in ${secs}s`;
}

function fmtBucketLabel(ts: number, period: "24h" | "7d" | "30d"): string {
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  if (period === "24h") {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function UsageDashboardModal(props: UsageDashboardModalProps) {
  let dialogRef: HTMLDivElement | undefined;
  const [period, setPeriod] = createSignal<"24h" | "7d" | "30d">("7d");
  const [metric, setMetric] = createSignal<"cost" | "tokens">("cost");
  const [data, setData] = createSignal<UsageDashboardResponse | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [errorMsg, setErrorMsg] = createSignal("");
  const [consent, setConsent] = createSignal<UsageConsentState>(loadConsent());
  const [consentOpen, setConsentOpen] = createSignal(!loadConsent().acknowledged);
  const [showLeft, setShowLeft] = createSignal<boolean>(loadShowLeft());
  const [fallbackModel, setFallbackModel] = createSignal<string>(loadFallbackModel());
  const [nowMs, setNowMs] = createSignal<number>(Date.now());
  const [hoveredIdx, setHoveredIdx] = createSignal<number | null>(null);

  // Custom pricing editor form state
  const [priceModelId, setPriceModelId] = createSignal("");
  const [priceMapTo, setPriceMapTo] = createSignal("");
  const [priceIn, setPriceIn] = createSignal("");
  const [priceOut, setPriceOut] = createSignal("");
  const [priceCr, setPriceCr] = createSignal("");
  const [priceCw, setPriceCw] = createSignal("");
  const [savingPrice, setSavingPrice] = createSignal(false);
  const [priceStatus, setPriceStatus] = createSignal("");

  let pricingInputRef: HTMLInputElement | undefined;

  const isProviderAllowed = (provId: string): boolean => {
    const map = consent().providers;
    if (provId in map) return Boolean(map[provId]);
    return true;
  };

  const toggleProviderConsent = (provId: string) => {
    setConsent((prev) => {
      const next: UsageConsentState = {
        ...prev,
        providers: {
          ...prev.providers,
          [provId]: !isProviderAllowed(provId),
        },
      };
      saveConsent(next);
      return next;
    });
  };

  const acknowledgeConsent = () => {
    setConsent((prev) => {
      const next: UsageConsentState = { ...prev, acknowledged: true };
      saveConsent(next);
      return next;
    });
    setConsentOpen(false);
  };

  const toggleShowLeft = (val: boolean) => {
    setShowLeft(val);
    try {
      localStorage.setItem(SHOW_LEFT_KEY, val ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const handleFallbackChange = (val: string) => {
    setFallbackModel(val);
    try {
      localStorage.setItem(FALLBACK_MODEL_KEY, val);
    } catch {
      // ignore
    }
    props.onSelectFallbackModel?.(val);
    if (val) {
      props.onToast?.(`Auto-fallback model set to ${val}`);
    } else {
      props.onToast?.("Auto-fallback model disabled");
    }
  };

  let refreshSeq = 0;
  const refresh = async (p: "24h" | "7d" | "30d" = period()) => {
    const seq = ++refreshSeq;
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await api.usageDashboard(p);
      if (seq !== refreshSeq) return;
      setData(res);
    } catch (err) {
      if (seq !== refreshSeq) return;
      setErrorMsg(err instanceof Error ? err.message : "Failed to load usage dashboard");
    } finally {
      if (seq === refreshSeq) setLoading(false);
    }
  };

  const prefillPriceEditor = (modelId: string) => {
    const existing = (data()?.custom_prices ?? []).find((c) => c.model_id === modelId);
    setPriceModelId(modelId);
    setPriceMapTo(existing?.map_to ?? "");
    setPriceIn(existing && existing.in >= 0 ? String(existing.in) : "");
    setPriceOut(existing && existing.out >= 0 ? String(existing.out) : "");
    setPriceCr(existing && existing.cr >= 0 ? String(existing.cr) : "");
    setPriceCw(existing && existing.cw >= 0 ? String(existing.cw) : "");
    setPriceStatus("");
    requestAnimationFrame(() => {
      pricingInputRef?.scrollIntoView({ behavior: "smooth", block: "center" });
      pricingInputRef?.focus();
    });
  };

  const handleSavePricing = async () => {
    const modelId = priceModelId().trim();
    if (!modelId) {
      setPriceStatus("Enter a model ID first.");
      return;
    }
    const mapTo = priceMapTo().trim();
    const inVal = priceIn().trim() === "" ? 0 : Number(priceIn());
    const outVal = priceOut().trim() === "" ? 0 : Number(priceOut());
    const crTrim = priceCr().trim();
    const cwTrim = priceCw().trim();
    const crVal = crTrim === "" ? -1 : Number(crTrim);
    const cwVal = cwTrim === "" ? -1 : Number(cwTrim);
    if (
      !Number.isFinite(inVal) ||
      !Number.isFinite(outVal) ||
      !Number.isFinite(crVal) ||
      !Number.isFinite(cwVal) ||
      inVal < 0 ||
      outVal < 0 ||
      (crTrim !== "" && crVal < 0) ||
      (cwTrim !== "" && cwVal < 0)
    ) {
      setPriceStatus("Enter valid non-negative $/1M values.");
      return;
    }
    setSavingPrice(true);
    setPriceStatus("");
    try {
      await api.usagePricingSave({
        model_id: modelId,
        map_to: mapTo,
        input_per_m: inVal,
        output_per_m: outVal,
        cache_read_per_m: crVal,
        cache_write_per_m: cwVal,
      });
      setPriceStatus(`Saved pricing for ${modelId} — recalculated totals.`);
      props.onToast?.(`Updated pricing for ${modelId}`);
      await refresh(period());
    } catch (err) {
      setPriceStatus(err instanceof Error ? err.message : "Failed to save pricing");
    } finally {
      setSavingPrice(false);
    }
  };

  const fallbackOptions = createMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ value: string; label: string }> = [];
    for (const p of props.providers) {
      if (p.model && !seen.has(p.model)) {
        seen.add(p.model);
        list.push({ value: p.model, label: `${p.label} · ${p.model}` });
      }
    }
    const defaults = [
      "claude-sonnet-4-5",
      "claude-haiku-4-5",
      "gpt-5.2-codex",
      "gpt-4.1-mini",
      "gemini-2.5-pro",
      "gemini-2.5-flash",
    ];
    for (const m of defaults) {
      if (!seen.has(m)) {
        seen.add(m);
        list.push({ value: m, label: m });
      }
    }
    return list;
  });

  const visibleQuotas = createMemo(() => {
    const all = data()?.quotas ?? [];
    return all.filter((q) => isProviderAllowed(q.provider));
  });

  const seriesProviders = createMemo(() => {
    const keys = new Set<string>();
    for (const pt of data()?.series ?? []) {
      for (const k of Object.keys(pt.by_provider ?? {})) {
        if (isProviderAllowed(k)) keys.add(k);
      }
    }
    for (const p of data()?.by_provider ?? []) {
      if (isProviderAllowed(p.provider)) keys.add(p.provider);
    }
    return Array.from(keys);
  });

  const bucketAllowedTotal = (
    pt: { cost: number; tokens: number; by_provider?: Record<string, number> },
    m: "cost" | "tokens",
  ): number => {
    const provMap = pt.by_provider ?? {};
    const allEntries = Object.entries(provMap);
    if (allEntries.length === 0) {
      return m === "cost" ? pt.cost : pt.tokens;
    }
    let allSum = 0;
    let allowedSum = 0;
    for (const [k, v] of allEntries) {
      if (v > 0) {
        allSum += v;
        if (isProviderAllowed(k)) allowedSum += v;
      }
    }
    if (m === "cost") return allowedSum;
    if (allSum <= 0) return allowedSum > 0 ? pt.tokens : 0;
    return pt.tokens * (allowedSum / allSum);
  };

  const chartMaxVal = createMemo(() => {
    const pts = data()?.series ?? [];
    const m = metric();
    let max = 0;
    for (const pt of pts) {
      const val = bucketAllowedTotal(pt, m);
      if (val > max) max = val;
    }
    return max > 0 ? max : 1;
  });

  const totalProviderCost = createMemo(() => {
    const list = (data()?.by_provider ?? []).filter((p) => isProviderAllowed(p.provider));
    return list.reduce((sum, p) => sum + (p.cost || 0), 0);
  });

  const consentProviderList = createMemo(() => {
    const ids = new Map<string, string>();
    for (const p of props.providers) {
      ids.set(p.id, p.label || p.id);
    }
    for (const q of data()?.quotas ?? []) {
      if (!ids.has(q.provider)) ids.set(q.provider, q.label || q.provider);
    }
    return Array.from(ids.entries()).map(([id, label]) => ({ id, label }));
  });

  createEffect(
    () => [props.open, period()] as const,
    ([isOpen, p]) => {
      if (!isOpen) return;
      void refresh(p);
    },
  );

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setNowMs(Date.now());
      const timer = window.setInterval(() => {
        if (!document.hidden) setNowMs(Date.now());
      }, 10_000);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey, true);
      const cleanupTrap = attachModalFocusTrap(dialogRef);
      return () => {
        window.clearInterval(timer);
        window.removeEventListener("keydown", onKey, true);
        cleanupTrap();
      };
    },
  );

  return (
    <Show when={props.open}>
      <div
        class="ql-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          ref={(el) => (dialogRef = el)}
          class="glass-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={t("usage.title", "Usage & Rate Limits")}
          onMouseDown={(e) => e.stopPropagation()}
          style="width:min(980px,95vw);max-height:88vh;border-radius:12px;display:flex;flex-direction:column;overflow:hidden;"
        >
          {/* Header */}
          <div
            class="proj-modal-head"
            style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;"
          >
            <div style="display:flex;align-items:center;gap:10px;">
              <strong style="font-size:14.5px;color:var(--text);">
                {t("usage.title", "Usage & Rate Limits")}
              </strong>
              <span class="status-pill" style="background:var(--surface-2);border-color:var(--border);color:var(--text-muted);">
                Local-only ledger
              </span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <div class="segmented-group">
                {(["24h", "7d", "30d"] as const).map((p) => (
                  <button
                    type="button"
                    class={`seg-btn ${period() === p ? "active" : ""}`}
                    onClick={() => setPeriod(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <div class="segmented-group">
                <button
                  type="button"
                  class={`seg-btn ${metric() === "cost" ? "active" : ""}`}
                  onClick={() => setMetric("cost")}
                >
                  Cost $
                </button>
                <button
                  type="button"
                  class={`seg-btn ${metric() === "tokens" ? "active" : ""}`}
                  onClick={() => setMetric("tokens")}
                >
                  Tokens
                </button>
              </div>
              <button
                type="button"
                class="mini-btn"
                onClick={() => setConsentOpen((v) => !v)}
              >
                Privacy
              </button>
              <button
                type="button"
                class="mini-btn"
                disabled={loading()}
                onClick={() => void refresh(period())}
              >
                {loading() ? "Syncing…" : t("common.refresh", "Refresh")}
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Close (Esc)"
                onClick={() => props.onClose()}
              >
                ×
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div style="flex:1;min-height:0;overflow-y:auto;padding:16px 18px;display:flex;flex-direction:column;gap:16px;">
            {/* Privacy Consent Banner */}
            <Show when={consentOpen() || !consent().acknowledged}>
              <div
                style="padding:12px 14px;border-radius:10px;border:1px solid var(--focus-border);background:var(--accent-soft);display:flex;flex-direction:column;gap:10px;"
              >
                <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                  <div>
                    <strong style="font-size:12.5px;color:var(--text);">
                      Local Usage &amp; Rate-Limit Tracking Consent
                    </strong>
                    <div style="font-size:11.5px;color:var(--text-soft);margin-top:2px;">
                      Token counts, estimated spend, and subscription quota windows are computed strictly on this machine from your local Duet database and CLI headers. Choose which providers to display:
                    </div>
                  </div>
                  <Show when={!consent().acknowledged}>
                    <button
                      type="button"
                      class="mini-btn"
                      style="background:var(--accent);color:#0b0d12;border-color:transparent;font-weight:600;padding:5px 12px;"
                      onClick={acknowledgeConsent}
                    >
                      <IconCheck size={12} /> Enable Local Dashboard
                    </button>
                  </Show>
                </div>
                <Show when={consentProviderList().length > 0}>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;">
                    <For each={consentProviderList()}>
                      {(prov) => (
                        <button
                          type="button"
                          class="mini-btn"
                          style={`display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:999px;border:1px solid ${
                            isProviderAllowed(prov.id) ? "var(--focus-border)" : "var(--border)"
                          };background:${
                            isProviderAllowed(prov.id) ? "var(--surface)" : "transparent"
                          };opacity:${isProviderAllowed(prov.id) ? "1" : "0.55"};`}
                          onClick={() => toggleProviderConsent(prov.id)}
                        >
                          <ProviderIcon provider={prov.id} size={13} />
                          <span>{prov.label}</span>
                          <span style="font-size:10px;color:var(--text-muted);">
                            {isProviderAllowed(prov.id) ? "ON" : "OFF"}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </Show>

            <Show when={errorMsg()}>
              <div style="padding:10px 12px;border-radius:8px;border:1px solid var(--err);color:var(--err);font-size:12px;">
                {errorMsg()}
              </div>
            </Show>

            {/* Subscription Rate-Limits & Quotas + Auto-Fallback */}
            <div style="display:flex;flex-direction:column;gap:10px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <span class="menu-section-label" style="margin:0;">
                  Subscription Rate Limits &amp; Quota Pace
                </span>
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                  <div style="display:flex;align-items:center;gap:6px;">
                    <span style="font-size:11.5px;color:var(--text-muted);">
                      {t("usage.autoFallback", "Auto-Fallback Model")}:
                    </span>
                    <select
                      class="settings-input"
                      style="height:26px;font-size:11.5px;padding:0 8px;min-width:170px;"
                      value={fallbackModel()}
                      onChange={(e) => handleFallbackChange(e.currentTarget.value)}
                    >
                      <option value="">Disabled (stay on provider)</option>
                      <For each={fallbackOptions()}>
                        {(opt) => <option value={opt.value}>{opt.label}</option>}
                      </For>
                    </select>
                  </div>
                  <div class="segmented-group">
                    <button
                      type="button"
                      class={`seg-btn ${!showLeft() ? "active" : ""}`}
                      onClick={() => toggleShowLeft(false)}
                    >
                      {t("usage.usedPct", "Used %")}
                    </button>
                    <button
                      type="button"
                      class={`seg-btn ${showLeft() ? "active" : ""}`}
                      onClick={() => toggleShowLeft(true)}
                    >
                      {t("usage.leftPct", "Left %")}
                    </button>
                  </div>
                </div>
              </div>

              <Show
                when={visibleQuotas().length > 0}
                fallback={
                  <div style="padding:14px;border-radius:10px;border:1px dashed var(--border-strong);color:var(--text-muted);font-size:12px;text-align:center;">
                    No active provider quota windows recorded yet for this period.
                  </div>
                }
              >
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:10px;">
                  <For each={visibleQuotas()}>
                    {(q) => (
                      <div
                        style="padding:12px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:10px;"
                      >
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                          <div style="display:flex;align-items:center;gap:7px;">
                            <ProviderIcon provider={q.provider} size={15} />
                            <strong style="font-size:12.5px;color:var(--text);">
                              {q.label || q.provider}
                            </strong>
                          </div>
                          <Show when={q.rate_limited}>
                            <span
                              class="status-pill"
                              style="background:rgba(251,113,133,0.14);border-color:rgba(251,113,133,0.4);color:var(--err);"
                              title={q.rate_limit_msg || "Rate limited"}
                            >
                              Rate limited
                            </span>
                          </Show>
                        </div>

                        <Show when={q.rate_limited && q.rate_limit_msg}>
                          <div style="font-size:11px;color:var(--err);background:rgba(251,113,133,0.08);padding:5px 8px;border-radius:6px;">
                            {q.rate_limit_msg}
                          </div>
                        </Show>

                        <For each={q.windows ?? []}>
                          {(w) => {
                            const usedPct = () => Math.max(0, Math.min(100, w.used_pct || 0));
                            const pacePct = () => Math.max(0, Math.min(100, w.pace_pct || 0));
                            const displayPct = () => (showLeft() ? Math.max(0, 100 - usedPct()) : usedPct());
                            const markerLeft = () => (showLeft() ? Math.max(0, 100 - pacePct()) : pacePct());
                            const barColor = () =>
                              usedPct() >= 90
                                ? "var(--err)"
                                : w.ahead_of_pace || usedPct() >= 75
                                  ? "var(--warn)"
                                  : "var(--accent)";
                            return (
                              <div style="display:flex;flex-direction:column;gap:5px;">
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px;">
                                  <div style="display:flex;align-items:center;gap:6px;">
                                    <span style="color:var(--text-soft);font-weight:500;">{w.name}</span>
                                    <Show when={w.ahead_of_pace}>
                                      <span
                                        class="status-pill"
                                        style="background:var(--warn-soft);border-color:var(--warn-border);color:var(--warn);font-size:10px;padding:1px 6px;"
                                      >
                                        {t("usage.aheadOfPace", "Ahead of pace")}
                                      </span>
                                    </Show>
                                  </div>
                                  <span style="font-family:var(--mono);color:var(--text);">
                                    {displayPct().toFixed(0)}% {showLeft() ? "left" : "used"}
                                  </span>
                                </div>

                                <div
                                  style="position:relative;height:8px;border-radius:999px;background:var(--surface-3);overflow:visible;"
                                  title={`${w.name}: ${usedPct().toFixed(1)}% used · Even pace ${pacePct().toFixed(1)}%`}
                                >
                                  <div
                                    style={`height:100%;border-radius:999px;width:${displayPct()}%;background:${barColor()};transition:width 220ms var(--ease);`}
                                  />
                                  <div
                                    style={`position:absolute;top:-3px;bottom:-3px;width:2px;border-radius:2px;background:var(--text);left:${markerLeft()}%;transform:translateX(-1px);opacity:0.85;`}
                                    title={`Even pace mark (${pacePct().toFixed(0)}% elapsed)`}
                                  />
                                </div>

                                <div style="display:flex;align-items:center;justify-content:space-between;font-size:10.5px;color:var(--text-muted);font-family:var(--mono);">
                                  <span>{fmtCountdown(w.resets_at, nowMs())}</span>
                                  <span>{fmtTokens(w.tokens)} tok · pace {pacePct().toFixed(0)}%</span>
                                </div>
                              </div>
                            );
                          }}
                        </For>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>

            {/* Summary KPI Cards */}
            <Show when={data()}>
              {(dash) => (
                <>
                  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;">
                    <div style="padding:12px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);">
                      <div style="font-size:11px;color:var(--text-muted);">{t("usage.totalSpend", "Total Spend")} ({period()})</div>
                      <div style="font-size:20px;font-weight:650;font-family:var(--mono);color:var(--text);margin-top:4px;">
                        {fmtUsd(dash().totals.cost_usd)}
                      </div>
                      <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">
                        {dash().totals.runs} {t("usage.runs", "Runs").toLowerCase()}
                      </div>
                    </div>

                    <div style="padding:12px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);">
                      <div style="font-size:11px;color:var(--text-muted);">{t("usage.cacheHit", "Cache Hit Rate")}</div>
                      <div style="font-size:20px;font-weight:650;font-family:var(--mono);color:var(--ok);margin-top:4px;">
                        {dash().totals.cache_hit_pct.toFixed(1)}%
                      </div>
                      <div style="font-size:11px;color:var(--ok);margin-top:2px;">
                        {fmtUsd(dash().totals.cache_savings_usd)} {t("usage.cacheSavings", "saved").toLowerCase()}
                      </div>
                    </div>

                    <div style="padding:12px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);">
                      <div style="font-size:11px;color:var(--text-muted);">Input / Output</div>
                      <div style="font-size:16px;font-weight:600;font-family:var(--mono);color:var(--text);margin-top:6px;">
                        {fmtTokens(dash().totals.input_tokens)} / {fmtTokens(dash().totals.output_tokens)}
                      </div>
                      <div style="font-size:11px;color:var(--text-muted);margin-top:3px;">
                        Total {fmtTokens(dash().totals.input_tokens + dash().totals.output_tokens)}
                      </div>
                    </div>

                    <div style="padding:12px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);">
                      <div style="font-size:11px;color:var(--text-muted);">Cached / Reasoning</div>
                      <div style="font-size:16px;font-weight:600;font-family:var(--mono);color:var(--text);margin-top:6px;">
                        {fmtTokens(dash().totals.cache_read_tokens)} / {fmtTokens(dash().totals.reasoning_tokens)}
                      </div>
                      <div style="font-size:11px;color:var(--text-muted);margin-top:3px;">
                        Write: {fmtTokens(dash().totals.cache_write_tokens)}
                      </div>
                    </div>
                  </div>

                  {/* Stacked Bar Chart */}
                  <div style="padding:14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:10px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                      <strong style="font-size:12.5px;color:var(--text);">
                        {period() === "24h" ? "Hourly" : "Daily"} {metric() === "cost" ? "Spend ($)" : "Token Volume"} by Provider
                      </strong>
                      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                        <For each={seriesProviders()}>
                          {(prov, i) => (
                            <span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--text-soft);">
                              <span
                                style={`width:8px;height:8px;border-radius:2px;background:${providerColor(prov, i())};display:inline-block;`}
                              />
                              {prov}
                            </span>
                          )}
                        </For>
                      </div>
                    </div>

                    <Show
                      when={(dash().series ?? []).length > 0}
                      fallback={
                        <div style="height:120px;display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:12px;">
                          No usage activity recorded in this time window.
                        </div>
                      }
                    >
                      <div style="position:relative;width:100%;height:175px;">
                        <svg
                          viewBox={`0 0 ${Math.max(480, dash().series.length * 28)} 160`}
                          preserveAspectRatio="none"
                          style="width:100%;height:145px;display:block;overflow:visible;"
                        >
                          {/* Horizontal guide lines */}
                          {[0.25, 0.5, 0.75, 1].map((frac) => (
                            <line
                              x1="0"
                              x2={Math.max(480, dash().series.length * 28)}
                              y1={140 - frac * 124}
                              y2={140 - frac * 124}
                              stroke="var(--border)"
                              stroke-dasharray="3 3"
                              stroke-width="1"
                            />
                          ))}

                          <For each={dash().series}>
                            {(pt, idx) => {
                              const totalW = Math.max(480, dash().series.length * 28);
                              const slotW = totalW / Math.max(1, dash().series.length);
                              const barW = Math.max(6, Math.min(26, slotW * 0.64));
                              const x = () => idx() * slotW + (slotW - barW) / 2;
                              const totalVal = () => bucketAllowedTotal(pt, metric());
                              const totalH = () => Math.max(totalVal() > 0 ? 2 : 0, (totalVal() / chartMaxVal()) * 124);
                              const segments = () => {
                                const entries = Object.entries(pt.by_provider ?? {}).filter(
                                  ([k, v]) => isProviderAllowed(k) && v > 0,
                                );
                                if (entries.length === 0) {
                                  const hasAnyProv = Object.keys(pt.by_provider ?? {}).length > 0;
                                  return !hasAnyProv && totalH() > 0
                                    ? [{ provider: "all", y: 140 - totalH(), h: totalH(), color: "var(--accent)" }]
                                    : [];
                                }
                                const sumRaw = entries.reduce((acc, [, v]) => acc + v, 0) || 1;
                                let curY = 140;
                                return entries.map(([prov, val], segIdx) => {
                                  const h = (val / sumRaw) * totalH();
                                  curY -= h;
                                  return {
                                    provider: prov,
                                    y: curY,
                                    h: Math.max(1, h),
                                    color: providerColor(prov, segIdx),
                                  };
                                });
                              };
                              return (
                                <g
                                  onMouseEnter={() => setHoveredIdx(idx())}
                                  onMouseLeave={() => setHoveredIdx((prev) => (prev === idx() ? null : prev))}
                                  style="cursor:pointer;"
                                >
                                  <rect
                                    x={idx() * slotW}
                                    y="0"
                                    width={slotW}
                                    height="145"
                                    fill={hoveredIdx() === idx() ? "rgba(255,255,255,0.04)" : "transparent"}
                                  />
                                  <For each={segments()}>
                                    {(seg) => (
                                      <rect
                                        x={x()}
                                        y={seg.y}
                                        width={barW}
                                        height={seg.h}
                                        rx="2"
                                        fill={seg.color}
                                        opacity={hoveredIdx() === null || hoveredIdx() === idx() ? "0.92" : "0.45"}
                                      />
                                    )}
                                  </For>
                                </g>
                              );
                            }}
                          </For>
                        </svg>

                        {/* X-axis tick labels */}
                        <div style="display:flex;justify-content:space-between;font-size:10px;color:var(--text-muted);font-family:var(--mono);margin-top:4px;">
                          <span>{fmtBucketLabel(dash().series[0].ts, period())}</span>
                          <Show when={dash().series.length > 2}>
                            <span>
                              {fmtBucketLabel(
                                dash().series[Math.floor(dash().series.length / 2)].ts,
                                period(),
                              )}
                            </span>
                          </Show>
                          <span>
                            {fmtBucketLabel(
                              dash().series[dash().series.length - 1].ts,
                              period(),
                            )}
                          </span>
                        </div>

                        {/* Interactive Tooltip */}
                        <Show when={hoveredIdx() !== null ? dash().series[hoveredIdx()!] : undefined}>
                          {(ptAccessor) => {
                            const pt = () => ptAccessor();
                            const entries = () =>
                              Object.entries(pt().by_provider ?? {}).filter(
                                ([k, v]) => isProviderAllowed(k) && v > 0,
                              );
                            const allowedCost = () => bucketAllowedTotal(pt(), "cost");
                            const allowedTok = () => bucketAllowedTotal(pt(), "tokens");
                            return (
                              <div
                                style="position:absolute;top:6px;right:6px;pointer-events:none;background:var(--surface);border:1px solid var(--border-strong);border-radius:8px;padding:7px 10px;font-size:11px;box-shadow:0 8px 20px rgba(0,0,0,0.45);min-width:155px;"
                              >
                                <div style="font-weight:600;color:var(--text);margin-bottom:4px;">
                                  {fmtBucketLabel(pt().ts, period())}
                                </div>
                                <div style="font-family:var(--mono);color:var(--accent);">
                                  {fmtUsd(allowedCost())} · {fmtTokens(allowedTok())} tok
                                </div>
                                <Show when={entries().length > 0}>
                                  <div style="margin-top:4px;border-top:1px solid var(--border);padding-top:4px;display:flex;flex-direction:column;gap:2px;">
                                    <Show when={metric() === "tokens"}>
                                      <div style="font-size:9.5px;color:var(--text-muted);margin-bottom:1px;">
                                        Provider breakdown (USD cost)
                                      </div>
                                    </Show>
                                    <For each={entries()}>
                                      {([k, v], i) => (
                                        <div style="display:flex;justify-content:space-between;gap:10px;font-family:var(--mono);font-size:10.5px;">
                                          <span style={`color:${providerColor(k, i())};`}>{k}</span>
                                          <span style="color:var(--text-soft);">
                                            {fmtUsd(v)}
                                          </span>
                                        </div>
                                      )}
                                    </For>
                                  </div>
                                </Show>
                              </div>
                            );
                          }}
                        </Show>
                      </div>
                    </Show>
                  </div>

                  {/* Provider Breakdown */}
                  <div style="display:flex;flex-direction:column;gap:8px;">
                    <span class="menu-section-label" style="margin:0;">Provider Breakdown</span>
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;">
                      <For each={(dash().by_provider ?? []).filter((p) => isProviderAllowed(p.provider))}>
                        {(p, idx) => {
                          const share = () =>
                            totalProviderCost() > 0 ? (p.cost / totalProviderCost()) * 100 : 0;
                          return (
                            <div style="padding:10px 12px;border-radius:9px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:6px;">
                              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                                <div style="display:flex;align-items:center;gap:6px;">
                                  <ProviderIcon provider={p.provider} size={14} />
                                  <strong style="font-size:12px;color:var(--text);">{p.provider}</strong>
                                </div>
                                <span style="font-family:var(--mono);font-size:12px;font-weight:600;color:var(--text);">
                                  {fmtUsd(p.cost)}
                                </span>
                              </div>
                              <div style="height:5px;border-radius:999px;background:var(--surface-3);overflow:hidden;">
                                <div
                                  style={`height:100%;width:${Math.min(100, share())}%;background:${providerColor(p.provider, idx())};`}
                                />
                              </div>
                              <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text-muted);font-family:var(--mono);">
                                <span>{p.runs} runs · {fmtTokens(p.tokens)} tok</span>
                                <span>cache {fmtTokens(p.cache_read)}</span>
                              </div>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </div>

                  {/* Model Breakdown Table */}
                  <div style="display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <span class="menu-section-label" style="margin:0;">Model Breakdown</span>
                      <Show when={(dash().unpriced_models ?? []).length > 0}>
                        <span
                          class="status-pill"
                          style="background:var(--warn-soft);border-color:var(--warn-border);color:var(--warn);"
                        >
                          {dash().unpriced_models.length} unpriced model(s)
                        </span>
                      </Show>
                    </div>

                    <div style="border:1px solid var(--border);border-radius:10px;overflow-x:auto;background:var(--surface-elevated);">
                      <table style="width:100%;border-collapse:collapse;font-size:12px;">
                        <thead>
                          <tr style="border-bottom:1px solid var(--border);text-align:left;color:var(--text-muted);font-size:11px;">
                            <th style="padding:8px 10px;">Model</th>
                            <th style="padding:8px 10px;">Provider</th>
                            <th style="padding:8px 10px;text-align:right;">Runs</th>
                            <th style="padding:8px 10px;text-align:right;">Input</th>
                            <th style="padding:8px 10px;text-align:right;">Output</th>
                            <th style="padding:8px 10px;text-align:right;">Cache</th>
                            <th style="padding:8px 10px;text-align:right;">Reason</th>
                            <th style="padding:8px 10px;text-align:right;">Cost</th>
                            <th style="padding:8px 10px;text-align:right;">Pricing</th>
                          </tr>
                        </thead>
                        <tbody>
                          <For each={(dash().by_model ?? []).filter((m) => isProviderAllowed(m.provider))}>
                            {(m) => (
                              <tr style="border-bottom:1px solid var(--border);">
                                <td style="padding:8px 10px;font-family:var(--mono);font-size:11.5px;color:var(--text);">
                                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <span>{m.model || "(default)"}</span>
                                    <Show when={!m.priced}>
                                      <span
                                        class="status-pill"
                                        style="background:var(--warn-soft);border-color:var(--warn-border);color:var(--warn);font-size:10px;padding:1px 6px;"
                                      >
                                        {t("usage.unpriced", "Unpriced")}
                                      </span>
                                    </Show>
                                  </div>
                                </td>
                                <td style="padding:8px 10px;color:var(--text-soft);">{m.provider}</td>
                                <td style="padding:8px 10px;text-align:right;font-family:var(--mono);">{m.runs}</td>
                                <td style="padding:8px 10px;text-align:right;font-family:var(--mono);">{fmtTokens(m.input)}</td>
                                <td style="padding:8px 10px;text-align:right;font-family:var(--mono);">{fmtTokens(m.output)}</td>
                                <td style="padding:8px 10px;text-align:right;font-family:var(--mono);">{fmtTokens(m.cache_read)}</td>
                                <td style="padding:8px 10px;text-align:right;font-family:var(--mono);">{fmtTokens(m.reasoning)}</td>
                                <td style="padding:8px 10px;text-align:right;font-family:var(--mono);font-weight:600;">
                                  {fmtUsd(m.cost)}
                                </td>
                                <td style="padding:8px 10px;text-align:right;">
                                  <button
                                    type="button"
                                    class="mini-btn"
                                    onClick={() => prefillPriceEditor(m.model)}
                                  >
                                    {t("usage.setPrice", "Set price")}
                                  </button>
                                </td>
                              </tr>
                            )}
                          </For>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Custom Model Prices & Mapping Editor */}
                  <div style="padding:14px;border-radius:10px;border:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:10px;">
                    <div>
                      <strong style="font-size:12.5px;color:var(--text);">
                        Custom Model Prices &amp; Alias Mapping
                      </strong>
                      <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                        Override per-1M token rates or map a custom/proxy model ID onto an existing priced model. Saving recalculates spend retroactively.
                      </div>
                    </div>

                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;">
                      <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--text-muted);">
                        Model ID
                        <input
                          ref={pricingInputRef}
                          class="settings-input"
                          placeholder="e.g. my-proxy/sonnet"
                          value={priceModelId()}
                          onInput={(e) => setPriceModelId(e.currentTarget.value)}
                        />
                      </label>
                      <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--text-muted);">
                        Map to (optional)
                        <input
                          class="settings-input"
                          placeholder="e.g. claude-sonnet-4-5"
                          value={priceMapTo()}
                          onInput={(e) => setPriceMapTo(e.currentTarget.value)}
                        />
                      </label>
                      <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--text-muted);">
                        Input $/1M
                        <input
                          class="settings-input"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="3.00"
                          value={priceIn()}
                          onInput={(e) => setPriceIn(e.currentTarget.value)}
                        />
                      </label>
                      <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--text-muted);">
                        Output $/1M
                        <input
                          class="settings-input"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="15.00"
                          value={priceOut()}
                          onInput={(e) => setPriceOut(e.currentTarget.value)}
                        />
                      </label>
                      <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--text-muted);">
                        Cache Read $/1M
                        <input
                          class="settings-input"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="0.30"
                          value={priceCr()}
                          onInput={(e) => setPriceCr(e.currentTarget.value)}
                        />
                      </label>
                      <label style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--text-muted);">
                        Cache Write $/1M
                        <input
                          class="settings-input"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="3.75"
                          value={priceCw()}
                          onInput={(e) => setPriceCw(e.currentTarget.value)}
                        />
                      </label>
                    </div>

                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                      <span style="font-size:11.5px;color:var(--text-soft);">{priceStatus()}</span>
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={savingPrice()}
                        style="background:var(--accent);color:#0b0d12;border-color:transparent;font-weight:600;padding:5px 14px;"
                        onClick={() => void handleSavePricing()}
                      >
                        {savingPrice() ? "Saving…" : "Save Price & Recalculate"}
                      </button>
                    </div>

                    <Show when={(dash().custom_prices ?? []).length > 0}>
                      <div style="display:flex;flex-wrap:wrap;gap:6px;padding-top:6px;border-top:1px solid var(--border);">
                        <For each={dash().custom_prices}>
                          {(cp) => (
                            <button
                              type="button"
                              class="mini-btn"
                              style="font-family:var(--mono);font-size:11px;"
                              onClick={() => prefillPriceEditor(cp.model_id)}
                            >
                              {cp.model_id}
                              {cp.map_to ? ` → ${cp.map_to}` : ` ($${cp.in}/$${cp.out})`}
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </>
              )}
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}
