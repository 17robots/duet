import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { duetApi } from "./api";
import { MONO_FONT, useTheme } from "./theme";
import type { AnalyticsResponse, BudgetStatusResponse, PairedHost, UsageDashboardResponse } from "./types";
import { fmtTokens, fmtUsd } from "./ui";

function fmtReset(ms: number): string {
  if (!ms || ms <= Date.now()) return "soon";
  const diffM = Math.max(1, Math.round((ms - Date.now()) / 60_000));
  if (diffM < 60) return `resets in ${diffM}m`;
  const h = Math.floor(diffM / 60);
  const m = diffM % 60;
  if (h < 24) return `resets in ${h}h${m > 0 ? ` ${m}m` : ""}`;
  return `resets in ${Math.floor(h / 24)}d ${h % 24}h`;
}

export function UsagePanel({ host }: { host: PairedHost }) {
  const { theme } = useTheme();
  const [period, setPeriod] = useState<"24h" | "7d" | "30d">("7d");
  const [data, setData] = useState<UsageDashboardResponse | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [budget, setBudget] = useState<BudgetStatusResponse | null>(null);
  const [priceModel, setPriceModel] = useState("");
  const [priceIn, setPriceIn] = useState("");
  const [priceOut, setPriceOut] = useState("");
  const [priceSavedMsg, setPriceSavedMsg] = useState("");
  const [priceErr, setPriceErr] = useState("");
  const [savingPricing, setSavingPricing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const reqIdRef = useRef(0);
  const mountedRef = useRef(true);
  const savingPricingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(
    async (p: "24h" | "7d" | "30d") => {
      const reqId = ++reqIdRef.current;
      setLoading(true);
      setErr("");
      try {
        const [res, ana, bud] = await Promise.all([
          duetApi.usageDashboard(host, p),
          duetApi.analyticsGet(host).catch(() => null),
          duetApi.budgetStatus(host).catch(() => null),
        ]);
        if (!mountedRef.current || reqId !== reqIdRef.current) return;
        setData(res);
        setAnalytics(ana);
        setBudget(bud);
      } catch (e) {
        if (!mountedRef.current || reqId !== reqIdRef.current) return;
        setErr(e instanceof Error ? e.message : "Could not load usage");
      } finally {
        if (mountedRef.current && reqId === reqIdRef.current) setLoading(false);
      }
    },
    [host],
  );

  const handleSavePricing = async () => {
    if (savingPricingRef.current) return;
    const modelId = priceModel.trim();
    if (!modelId) {
      setPriceErr("Enter a model ID.");
      setPriceSavedMsg("");
      return;
    }
    const rawIn = priceIn.trim();
    const rawOut = priceOut.trim();
    const inVal = rawIn === "" ? NaN : Number(rawIn);
    const outVal = rawOut === "" ? NaN : Number(rawOut);
    if (!Number.isFinite(inVal) || inVal < 0 || !Number.isFinite(outVal) || outVal < 0) {
      setPriceErr("Enter valid non-negative numbers for input and output $/1M.");
      setPriceSavedMsg("");
      return;
    }
    savingPricingRef.current = true;
    setSavingPricing(true);
    setPriceErr("");
    setPriceSavedMsg("");
    try {
      await duetApi.usagePricingSave(host, {
        model_id: modelId,
        input_per_m: inVal,
        output_per_m: outVal,
      });
      if (!mountedRef.current) return;
      setPriceSavedMsg(`Saved pricing for ${modelId}`);
      setPriceModel("");
      setPriceIn("");
      setPriceOut("");
      void load(period);
    } catch (e) {
      if (mountedRef.current) {
        setPriceErr(e instanceof Error ? e.message : "Save pricing failed");
      }
    } finally {
      savingPricingRef.current = false;
      if (mountedRef.current) setSavingPricing(false);
    }
  };

  useEffect(() => {
    void load(period);
    return () => {
      reqIdRef.current += 1;
    };
  }, [period, load]);

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <View style={styles.periodRow}>
        {(["24h", "7d", "30d"] as const).map((p) => {
          const active = period === p;
          return (
            <Pressable
              key={p}
              style={[
                styles.periodChip,
                {
                  borderColor: active ? theme.accent : theme.border,
                  backgroundColor: active ? theme.accentBg : theme.bgCard,
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setPeriod(p);
              }}
            >
              <Text style={[styles.periodTxt, { color: active ? theme.accent : theme.textMuted }]}>
                {p}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          style={[styles.refreshBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onPress={() => void load(period)}
        >
          <Text style={[styles.periodTxt, { color: theme.textSoft }]}>↻ Refresh</Text>
        </Pressable>
      </View>

      {err ? <Text style={[styles.errTxt, { color: theme.err }]}>{err}</Text> : null}

      {loading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : data ? (
        <>
          {/* 5h / 7d Rate-Limit Quotas with Even-Pace Markers */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            RATE-LIMIT QUOTAS (5H / 7D EVEN-PACE)
          </Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
            {(data.quotas ?? []).length === 0 ? (
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                No active quota windows recorded yet.
              </Text>
            ) : (
              (data.quotas ?? []).map((q, qi) => (
                <View
                  key={q.provider}
                  style={[
                    styles.quotaBlock,
                    qi > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <View style={styles.quotaHead}>
                    <Text style={[styles.quotaTitle, { color: theme.text }]}>
                      {q.label || q.provider}
                    </Text>
                    {q.rate_limited ? (
                      <View style={[styles.pill, { backgroundColor: theme.errBg }]}>
                        <Text style={[styles.pillTxt, { color: theme.err }]}>RATE LIMITED</Text>
                      </View>
                    ) : null}
                  </View>
                  {q.rate_limit_msg ? (
                    <Text style={[styles.subTxt, { color: theme.err }]}>{q.rate_limit_msg}</Text>
                  ) : null}
                  {(q.windows ?? []).map((w) => {
                    const pct = Math.max(0, Math.min(100, Math.round(w.used_pct || 0)));
                    const pace = Math.max(0, Math.min(100, Math.round(w.pace_pct || 0)));
                    const barColor =
                      pct >= 90 ? theme.err : w.ahead_of_pace || pct >= 75 ? theme.warn : theme.accent;
                    return (
                      <View key={`${q.provider}-${w.name}`} style={styles.winRow}>
                        <View style={styles.winTop}>
                          <Text style={[styles.winName, { color: theme.textSoft }]}>{w.name}</Text>
                          <Text style={[styles.winMeta, { color: w.ahead_of_pace ? theme.warn : theme.textMuted }]}>
                            {pct}% used · pace {pace}% · {fmtReset(w.resets_at)}
                          </Text>
                        </View>
                        <View style={[styles.barTrack, { backgroundColor: theme.bgElevated }]}>
                          <View
                            style={[
                              styles.barFill,
                              { width: `${pct}%`, backgroundColor: barColor },
                            ]}
                          />
                          {pace > 0 && pace < 100 && (
                            <View
                              style={[
                                styles.paceTick,
                                { left: `${pace}%`, backgroundColor: theme.text },
                              ]}
                            />
                          )}
                        </View>
                        <Text style={[styles.winTok, { color: theme.textDim }]}>
                          {fmtTokens(w.tokens)} tokens{w.ahead_of_pace ? " · Ahead of even pace" : " · On pace"}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ))
            )}
          </View>

          {/* Summary KPI Grid */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            SPEND &amp; CACHE EFFICIENCY ({period.toUpperCase()})
          </Text>
          <View style={styles.kpiGrid}>
            <View style={[styles.kpiCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
              <Text style={[styles.kpiLbl, { color: theme.textMuted }]}>Total Cost</Text>
              <Text style={[styles.kpiVal, { color: theme.text }]}>
                {fmtUsd(data.totals?.cost_usd ?? 0)}
              </Text>
              <Text style={[styles.kpiSub, { color: theme.textDim }]}>
                {data.totals?.runs ?? 0} runs
              </Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
              <Text style={[styles.kpiLbl, { color: theme.textMuted }]}>Cache Saved</Text>
              <Text style={[styles.kpiVal, { color: theme.ok }]}>
                {fmtUsd(data.totals?.cache_savings_usd ?? 0)}
              </Text>
              <Text style={[styles.kpiSub, { color: theme.textDim }]}>
                {Math.round(data.totals?.cache_hit_pct ?? 0)}% hit rate
              </Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
              <Text style={[styles.kpiLbl, { color: theme.textMuted }]}>Input / Output</Text>
              <Text style={[styles.kpiVal, { color: theme.text }]}>
                {fmtTokens(data.totals?.input_tokens ?? 0)} / {fmtTokens(data.totals?.output_tokens ?? 0)}
              </Text>
              <Text style={[styles.kpiSub, { color: theme.textDim }]}>
                Cache R: {fmtTokens(data.totals?.cache_read_tokens ?? 0)}
              </Text>
            </View>
            <View style={[styles.kpiCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
              <Text style={[styles.kpiLbl, { color: theme.textMuted }]}>Reasoning</Text>
              <Text style={[styles.kpiVal, { color: theme.accent }]}>
                {fmtTokens(data.totals?.reasoning_tokens ?? 0)}
              </Text>
              <Text style={[styles.kpiSub, { color: theme.textDim }]}>
                Cache W: {fmtTokens(data.totals?.cache_write_tokens ?? 0)}
              </Text>
            </View>
          </View>

          {/* Budget Guardrail Status */}
          {budget && (
            <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: budget.over_daily ? theme.err : theme.border, padding: 11, gap: 3 }]}>
              <Text style={[styles.kpiLbl, { color: budget.over_daily ? theme.err : theme.textMuted }]}>
                TODAY SPEND GUARDRAIL
              </Text>
              <Text style={[styles.modelName, { color: theme.text }]}>
                Today: ${budget.today_usd || "0.00"}
                {budget.daily_limit_usd ? ` / $${budget.daily_limit_usd} daily` : ""}
                {budget.thread_limit_usd ? ` · $${budget.thread_limit_usd}/thread` : ""}
              </Text>
            </View>
          )}

          {/* Visual Spend Bar Chart */}
          {(data.series ?? []).length > 1 && (() => {
            const pts = (data.series ?? []).slice(-24);
            const maxVal = Math.max(0.0001, ...pts.map((pt) => pt.cost || 0));
            return (
              <>
                <Text style={[styles.secLabel, { color: theme.textMuted }]}>SPEND TIMELINE</Text>
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12 }]}>
                  <View style={{ flexDirection: "row", alignItems: "flex-end", height: 74, gap: 3 }}>
                    {pts.map((pt, idx) => {
                      const h = Math.max(4, Math.round(((pt.cost || 0) / maxVal) * 66));
                      return (
                        <View
                          key={`${pt.ts}-${idx}`}
                          style={{
                            flex: 1,
                            height: h,
                            borderRadius: 3,
                            backgroundColor: pt.cost > 0 ? theme.accent : theme.bgElevated,
                          }}
                        />
                      );
                    })}
                  </View>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 6 }}>
                    <Text style={[styles.subTxt, { color: theme.textDim }]}>
                      {pts[0]?.ts ? new Date(pts[0].ts).toLocaleDateString() : ""}
                    </Text>
                    <Text style={[styles.subTxt, { color: theme.textDim }]}>Peak {fmtUsd(maxVal)}</Text>
                  </View>
                </View>
              </>
            );
          })()}

          {/* Breakdown by Provider */}
          {(data.by_provider ?? []).length > 0 && (
            <>
              <Text style={[styles.secLabel, { color: theme.textMuted }]}>BY PROVIDER</Text>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                {(data.by_provider ?? []).map((p, idx) => (
                  <View
                    key={p.provider}
                    style={[
                      styles.modelRow,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.modelName, { color: theme.text }]}>{p.provider}</Text>
                      <Text style={[styles.subTxt, { color: theme.textMuted }]}>
                        {p.runs} runs · {fmtTokens(p.tokens)} tokens
                      </Text>
                    </View>
                    <Text style={[styles.costTxt, { color: theme.text }]}>{fmtUsd(p.cost)}</Text>
                  </View>
                ))}
              </View>
            </>
          )}

          {/* Breakdown by Model */}
          {(data.by_model ?? []).length > 0 && (
            <>
              <Text style={[styles.secLabel, { color: theme.textMuted }]}>BY MODEL</Text>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                {(data.by_model ?? []).slice(0, 12).map((m, idx) => (
                  <View
                    key={`${m.provider}-${m.model}-${idx}`}
                    style={[
                      styles.modelRow,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    ]}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.modelName, { color: theme.text }]} numberOfLines={1}>
                        {m.model || m.provider}
                      </Text>
                      <Text style={[styles.subTxt, { color: theme.textMuted }]}>
                        {m.provider} · {m.runs} runs · {fmtTokens(m.input)} in / {fmtTokens(m.output)} out
                        {m.cache_read > 0 ? ` · ${fmtTokens(m.cache_read)} cache` : ""}
                      </Text>
                    </View>
                    <Text style={[styles.costTxt, { color: m.priced ? theme.text : theme.textMuted }]}>
                      {m.priced ? fmtUsd(m.cost) : "unpriced"}
                    </Text>
                  </View>
                ))}
              </View>
            </>
          )}

          {/* Unpriced Models & Custom Pricing */}
          <Text style={[styles.secLabel, { color: theme.textMuted }]}>
            CUSTOM MODEL PRICING ($ / 1M TOKENS)
          </Text>
          <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 11, gap: 7 }]}>
            {(data.unpriced_models ?? []).length > 0 && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                {(data.unpriced_models ?? []).map((um) => (
                  <Pressable
                    key={um}
                    onPress={() => setPriceModel(um)}
                    style={[styles.periodChip, { borderColor: theme.warn, backgroundColor: theme.warnBg, paddingVertical: 3, paddingHorizontal: 8 }]}
                  >
                    <Text style={{ fontSize: 11, color: theme.warn, fontFamily: MONO_FONT }}>{um}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            <TextInput
              style={{ borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bgInput, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, color: theme.text, fontSize: 12, fontFamily: MONO_FONT }}
              placeholder="Model ID (e.g. gpt-5.4)"
              placeholderTextColor={theme.textDim}
              value={priceModel}
              onChangeText={setPriceModel}
              autoCapitalize="none"
            />
            <View style={{ flexDirection: "row", gap: 6 }}>
              <TextInput
                style={{ flex: 1, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bgInput, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, color: theme.text, fontSize: 12 }}
                placeholder="Input $/1M"
                placeholderTextColor={theme.textDim}
                keyboardType="decimal-pad"
                value={priceIn}
                onChangeText={setPriceIn}
              />
              <TextInput
                style={{ flex: 1, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bgInput, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, color: theme.text, fontSize: 12 }}
                placeholder="Output $/1M"
                placeholderTextColor={theme.textDim}
                keyboardType="decimal-pad"
                value={priceOut}
                onChangeText={setPriceOut}
              />
              <Pressable
                disabled={savingPricing}
                onPress={() => void handleSavePricing()}
                style={{
                  backgroundColor: theme.accent,
                  borderRadius: 8,
                  paddingHorizontal: 12,
                  justifyContent: "center",
                  opacity: savingPricing ? 0.55 : 1,
                }}
              >
                <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: "700" }}>
                  {savingPricing ? "Saving…" : "Save"}
                </Text>
              </Pressable>
            </View>
            {priceErr ? <Text style={{ color: theme.err, fontSize: 11.5 }}>{priceErr}</Text> : null}
            {priceSavedMsg ? <Text style={{ color: theme.ok, fontSize: 11.5 }}>{priceSavedMsg}</Text> : null}
          </View>

          {/* Provider Reliability Analytics */}
          {analytics && (analytics.by_provider ?? []).length > 0 && (
            <>
              <Text style={[styles.secLabel, { color: theme.textMuted }]}>PROVIDER SCORECARD</Text>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                {analytics.by_provider.map((pm, idx) => (
                  <View
                    key={pm.provider}
                    style={[
                      styles.modelRow,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.modelName, { color: theme.text }]}>{pm.provider}</Text>
                      <Text style={[styles.subTxt, { color: theme.textMuted }]}>
                        {pm.completed_runs} ok · {pm.failed_runs} failed · avg {Math.round((pm.avg_duration_ms || 0) / 1000)}s
                      </Text>
                    </View>
                    <Text style={[styles.costTxt, { color: theme.accent }]}>{pm.total_runs} runs</Text>
                  </View>
                ))}
              </View>
            </>
          )}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 14, paddingBottom: 32, gap: 10 },
  center: { paddingVertical: 40, alignItems: "center" },
  periodRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  periodChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  refreshBtn: {
    marginLeft: "auto",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  periodTxt: { fontSize: 12, fontWeight: "600" },
  errTxt: { fontSize: 12.5 },
  secLabel: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.7, marginTop: 4 },
  card: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  emptyTxt: { padding: 14, fontSize: 12.5 },
  quotaBlock: { padding: 12, gap: 8 },
  quotaHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  quotaTitle: { fontSize: 13.5, fontWeight: "700" },
  pill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  pillTxt: { fontSize: 10, fontWeight: "800" },
  winRow: { gap: 4 },
  winTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 4 },
  winName: { fontSize: 12, fontWeight: "600", flexShrink: 1 },
  winMeta: { fontSize: 11, fontFamily: MONO_FONT, flexShrink: 1 },
  barTrack: {
    height: 8,
    borderRadius: 4,
    overflow: "hidden",
    position: "relative",
  },
  barFill: { height: "100%", borderRadius: 4 },
  paceTick: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 2,
    opacity: 0.85,
  },
  winTok: { fontSize: 10.5 },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kpiCard: {
    flexBasis: "46%",
    flexGrow: 1,
    borderRadius: 12,
    borderWidth: 1,
    padding: 11,
    gap: 3,
  },
  kpiLbl: { fontSize: 11, fontWeight: "600" },
  kpiVal: { fontSize: 17, fontWeight: "800" },
  kpiSub: { fontSize: 11 },
  modelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modelName: { fontSize: 12.8, fontWeight: "600" },
  subTxt: { fontSize: 11 },
  costTxt: { fontSize: 12.5, fontWeight: "700", fontFamily: MONO_FONT },
});
