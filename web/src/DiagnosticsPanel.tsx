import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { formatTimePref, t } from "./i18n";
import type {
  AboutInfoResponse,
  DiagnosticsResourcesResponse,
  StorageMaintenanceResponse,
} from "./types";

export interface DiagnosticsPanelProps {
  onToast?: (msg: string) => void;
}

type PowerProfile = "balanced" | "performance" | "battery";

const POWER_PROFILE_KEY = "duet.powerProfile.v1";
const LABS_FLAGS_KEY = "duet.labs.v1";

interface LabFlagDef {
  id: string;
  label: string;
  description: string;
}

const LAB_FLAG_DEFS: LabFlagDef[] = [
  {
    id: "swarm_grid",
    label: "Experimental Swarm Split-Grid",
    description: "Render parallel subagent streams side-by-side inside a unified column grid.",
  },
  {
    id: "inline_diff_hints",
    label: "Inline Diff Semantic Hints",
    description: "Annotate diff hunks with local static symbol references and risk badges.",
  },
  {
    id: "adaptive_compaction",
    label: "Aggressive Context Compaction",
    description: "Trigger early summary compaction on long multi-turn threads to reduce token cost.",
  },
  {
    id: "gpu_glass_blur",
    label: "GPU Backdrop Compositing",
    description: "Enable layered frosted translucency on floating dialogs and HUD overlays.",
  },
  {
    id: "local_vad_voice",
    label: "Continuous Voice Activity Detection",
    description: "Auto-segment spoken prompts hands-free while voice mode is active.",
  },
];

const OSS_LICENSES: Array<{ name: string; license: string; purpose: string }> = [
  { name: "SolidJS & @solidjs/web", license: "MIT", purpose: "Fine-grained reactive UI runtime" },
  { name: "xterm.js & addons", license: "MIT", purpose: "Embedded interactive PTY terminal" },
  { name: "marked", license: "MIT", purpose: "Markdown parser & renderer" },
  { name: "DOMPurify", license: "Apache-2.0 / MPL-2.0", purpose: "HTML & SVG XSS sanitization" },
  { name: "highlight.js", license: "BSD-3-Clause", purpose: "Code & diff syntax highlighting" },
  { name: "KaTeX", license: "MIT", purpose: "Fast mathematical typesetting" },
  { name: "Mermaid", license: "MIT", purpose: "Diagram & flowchart rendering" },
  { name: "node-qrcode", license: "MIT", purpose: "Pairing QR code generation" },
  { name: "SQLite", license: "Public Domain", purpose: "Embedded local state & ledger database" },
];

function loadPowerProfile(): PowerProfile {
  try {
    const raw = localStorage.getItem(POWER_PROFILE_KEY);
    if (raw === "performance" || raw === "battery") return raw;
  } catch {
    // ignore
  }
  return "balanced";
}

function loadLabFlags(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(LABS_FLAGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const out: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(parsed)) {
        out[k] = Boolean(v);
      }
      return out;
    }
  } catch {
    // ignore
  }
  return {};
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function fmtCpuTime(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "0s";
  const total = Math.floor(secs);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const rem = total % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${rem}s`;
  return `${secs.toFixed(1)}s`;
}

export function DiagnosticsPanel(props: DiagnosticsPanelProps) {
  const [resources, setResources] = createSignal<DiagnosticsResourcesResponse | null>(null);
  const [resLoading, setResLoading] = createSignal(false);
  const [autoRefresh, setAutoRefresh] = createSignal(false);
  const [catFilter, setCatFilter] = createSignal("all");
  const [pendingKill, setPendingKill] = createSignal<{
    pid: number;
    signal: "SIGINT" | "SIGKILL";
  } | null>(null);
  const [killingPid, setKillingPid] = createSignal<number | null>(null);

  const [storage, setStorage] = createSignal<StorageMaintenanceResponse | null>(null);
  const [storageBusy, setStorageBusy] = createSignal<string>("");
  const [storageMsg, setStorageMsg] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [pendingCleanup, setPendingCleanup] = createSignal<"worktrees" | "browser" | "logs" | null>(null);

  const [powerProfile, setPowerProfile] = createSignal<PowerProfile>(loadPowerProfile());

  const [about, setAbout] = createSignal<AboutInfoResponse | null>(null);
  const [installingCli, setInstallingCli] = createSignal(false);
  const [cliMsg, setCliMsg] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [licensesOpen, setLicensesOpen] = createSignal(false);
  const [labFlags, setLabFlags] = createSignal<Record<string, boolean>>(loadLabFlags());

  const sampleResources = async () => {
    setResLoading(true);
    try {
      setResources(await api.diagnosticsResources());
    } catch (err) {
      props.onToast?.(err instanceof Error ? err.message : "Failed to sample resources");
    } finally {
      setResLoading(false);
    }
  };

  const refreshStorage = async () => {
    try {
      setStorage(await api.maintenanceStorage());
    } catch {
      // ignore
    }
  };

  const refreshAbout = async () => {
    try {
      setAbout(await api.aboutGet());
    } catch {
      // ignore
    }
  };

  const handleKillConfirm = async (pid: number, signal: "SIGINT" | "SIGKILL") => {
    setKillingPid(pid);
    setPendingKill(null);
    try {
      const res = await api.diagnosticsKill(pid, signal);
      if (res.ok) {
        props.onToast?.(`Sent ${signal} to PID ${pid}`);
        await sampleResources();
      } else {
        props.onToast?.(`Failed to signal PID ${pid}`);
      }
    } catch (err) {
      props.onToast?.(err instanceof Error ? err.message : `Failed to signal PID ${pid}`);
    } finally {
      setKillingPid(null);
    }
  };

  const handleVacuum = async () => {
    setStorageBusy("vacuum");
    setStorageMsg(null);
    setPendingCleanup(null);
    try {
      const res = await api.maintenanceVacuum();
      if (res.ok) {
        setStorageMsg({ ok: true, text: "SQLite VACUUM complete." });
        props.onToast?.("Reclaimed database space (VACUUM)");
        await refreshStorage();
      } else {
        setStorageMsg({ ok: false, text: "VACUUM failed." });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "VACUUM failed";
      setStorageMsg({ ok: false, text: msg });
      props.onToast?.(msg);
    } finally {
      setStorageBusy("");
    }
  };

  const handleCleanup = async (
    target: "worktrees" | "browser" | "logs",
    label: string,
    days: number,
  ) => {
    setPendingCleanup(null);
    setStorageBusy(target);
    setStorageMsg(null);
    try {
      const res = await api.maintenanceCleanup(target, days);
      const freed = fmtBytes(res.freed_bytes || 0);
      const count = (res.removed ?? []).length;
      const summary = `${label}: removed ${count} item(s), freed ${freed}.`;
      setStorageMsg({ ok: true, text: summary });
      props.onToast?.(summary);
      await refreshStorage();
    } catch (err) {
      const msg = err instanceof Error ? err.message : `${label} failed`;
      setStorageMsg({ ok: false, text: msg });
      props.onToast?.(msg);
    } finally {
      setStorageBusy("");
    }
  };

  const updatePowerProfile = (next: PowerProfile) => {
    setPowerProfile(next);
    try {
      localStorage.setItem(POWER_PROFILE_KEY, next);
    } catch {
      // ignore
    }
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-power-profile", next);
    }
    props.onToast?.(`Power policy set to ${next}`);
  };

  const handleInstallCli = async () => {
    setInstallingCli(true);
    setCliMsg(null);
    try {
      const res = await api.cliInstallPath();
      if (res.ok) {
        setCliMsg({ ok: true, text: "Installed `duet` into PATH." });
        props.onToast?.("Installed duet CLI to PATH");
        await refreshAbout();
      } else {
        setCliMsg({ ok: false, text: "Could not install CLI to PATH." });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "CLI install failed";
      setCliMsg({ ok: false, text: msg });
      props.onToast?.(msg);
    } finally {
      setInstallingCli(false);
    }
  };

  const toggleLabFlag = (id: string) => {
    setLabFlags((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(LABS_FLAGS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const categories = createMemo(() => {
    const procs = resources()?.processes ?? [];
    const set = new Set<string>();
    for (const p of procs) {
      if (p.category) set.add(p.category);
    }
    return ["all", ...Array.from(set).sort()];
  });

  const filteredProcesses = createMemo(() => {
    const procs = resources()?.processes ?? [];
    const filter = catFilter();
    const list = filter === "all" ? procs : procs.filter((p) => p.category === filter);
    return [...list].sort((a, b) => (b.rss_mb || 0) - (a.rss_mb || 0));
  });

  // Initial load
  createEffect(
    () => true,
    () => {
      void sampleResources();
      void refreshStorage();
      void refreshAbout();
    },
  );

  // Auto-refresh polling
  createEffect(
    () => [autoRefresh(), powerProfile()] as const,
    ([active, profile]) => {
      if (!active) return;
      const intervalMs = profile === "battery" ? 6000 : 3000;
      const timer = window.setInterval(() => {
        if (document.hidden || resLoading()) return;
        void sampleResources();
      }, intervalMs);
      return () => window.clearInterval(timer);
    },
  );

  return (
    <div style="display:flex;flex-direction:column;gap:16px;">
      {/* 1. Live Resource Monitor */}
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div>
            <div class="menu-section-label" style="margin:0;">
              {t("diag.resources", "Live Resource Monitor")}
            </div>
            <Show when={resources()?.sampled_at}>
              <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">
                Last sampled: {formatTimePref(resources()!.sampled_at, { includeSeconds: true })}
              </div>
            </Show>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--text-soft);cursor:pointer;">
              <input
                type="checkbox"
                checked={autoRefresh()}
                onChange={(e) => setAutoRefresh(e.currentTarget.checked)}
              />
              {t("diag.autoRefresh", "Auto-refresh")}
            </label>
            <button
              type="button"
              class="mini-btn"
              disabled={resLoading()}
              onClick={() => void sampleResources()}
            >
              {resLoading() ? "Sampling…" : t("diag.sampleNow", "Sample now")}
            </button>
          </div>
        </div>

        <Show when={resources()}>
          {(res) => {
            const host = () => res().host ?? {};
            const ramUsedMb = () =>
              Math.max(0, (host().mem_total_mb ?? 0) - (host().mem_avail_mb ?? 0));
            const ramPct = () =>
              (host().mem_total_mb ?? 0) > 0
                ? Math.min(100, (ramUsedMb() / host().mem_total_mb!) * 100)
                : 0;
            return (
              <>
                <Show when={host().low_disk}>
                  <div
                    style="padding:9px 12px;border-radius:8px;border:1px solid var(--warn-border);background:var(--warn-soft);color:var(--warn);font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;"
                  >
                    <strong>Low disk space warning</strong>
                    <span style="font-family:var(--mono);">
                      {(host().disk_free_gb ?? 0).toFixed(1)} GB free ({(host().disk_used_pct ?? 0).toFixed(0)}% used)
                    </span>
                  </div>
                </Show>

                {/* Host Summary Cards */}
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;">
                  <div style="padding:10px 12px;border-radius:9px;border:1px solid var(--border);background:var(--surface-elevated);">
                    <div style="font-size:11px;color:var(--text-muted);">CPU Load (1m / 5m / 15m)</div>
                    <div style="font-size:15px;font-weight:600;font-family:var(--mono);color:var(--text);margin-top:4px;">
                      {(host().load_1m ?? 0).toFixed(2)} · {(host().load_5m ?? 0).toFixed(2)} ·{" "}
                      {(host().load_15m ?? 0).toFixed(2)}
                    </div>
                  </div>

                  <div style="padding:10px 12px;border-radius:9px;border:1px solid var(--border);background:var(--surface-elevated);">
                    <div style="font-size:11px;color:var(--text-muted);">Host RAM (Free / Total)</div>
                    <div style="font-size:15px;font-weight:600;font-family:var(--mono);color:var(--text);margin-top:4px;">
                      {((host().mem_avail_mb ?? 0) / 1024).toFixed(1)} /{" "}
                      {((host().mem_total_mb ?? 0) / 1024).toFixed(1)} GB
                    </div>
                    <div style="height:4px;border-radius:999px;background:var(--surface-3);margin-top:6px;overflow:hidden;">
                      <div
                        style={`height:100%;width:${ramPct().toFixed(0)}%;background:${
                          ramPct() > 88 ? "var(--err)" : "var(--accent)"
                        };`}
                      />
                    </div>
                  </div>

                  <div style="padding:10px 12px;border-radius:9px;border:1px solid var(--border);background:var(--surface-elevated);">
                    <div style="font-size:11px;color:var(--text-muted);">Disk Free</div>
                    <div
                      style={`font-size:15px;font-weight:600;font-family:var(--mono);margin-top:4px;color:${
                        host().low_disk ? "var(--warn)" : "var(--text)"
                      };`}
                    >
                      {(host().disk_free_gb ?? 0).toFixed(1)} GB
                    </div>
                    <div style="font-size:10.5px;color:var(--text-muted);font-family:var(--mono);margin-top:2px;">
                      {(host().disk_used_pct ?? 0).toFixed(0)}% of {(host().disk_total_gb ?? 0).toFixed(0)} GB
                    </div>
                  </div>

                  <div style="padding:10px 12px;border-radius:9px;border:1px solid var(--border);background:var(--surface-elevated);">
                    <div style="font-size:11px;color:var(--text-muted);">Duet Footprint</div>
                    <div style="font-size:15px;font-weight:600;font-family:var(--mono);color:var(--text);margin-top:4px;">
                      {(res().total_rss_mb ?? 0).toFixed(1)} MB
                    </div>
                    <div style="font-size:10.5px;color:var(--text-muted);font-family:var(--mono);margin-top:2px;">
                      {res().process_count} proc · {(res().total_cpu_pct ?? 0).toFixed(1)}% CPU
                    </div>
                  </div>
                </div>

                {/* Category Filter Pills */}
                <Show when={categories().length > 2}>
                  <div style="display:flex;flex-wrap:wrap;gap:5px;">
                    <For each={categories()}>
                      {(cat) => (
                        <button
                          type="button"
                          class={`seg-btn ${catFilter() === cat ? "active" : ""}`}
                          style="border:1px solid var(--border);border-radius:999px;padding:2px 9px;font-size:11px;"
                          onClick={() => setCatFilter(cat)}
                        >
                          {cat === "all" ? `All (${res().processes.length})` : cat}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>

                {/* Categorized Process Table */}
                <div style="border:1px solid var(--border);border-radius:10px;overflow-x:auto;background:var(--surface-elevated);">
                  <table style="width:100%;border-collapse:collapse;font-size:11.5px;">
                    <thead>
                      <tr style="border-bottom:1px solid var(--border);color:var(--text-muted);text-align:left;font-size:10.5px;">
                        <th style="padding:7px 9px;">PID</th>
                        <th style="padding:7px 9px;">Category</th>
                        <th style="padding:7px 9px;">Name</th>
                        <th style="padding:7px 9px;text-align:right;">CPU %</th>
                        <th style="padding:7px 9px;text-align:right;">CPU Time</th>
                        <th style="padding:7px 9px;text-align:right;">RAM MB</th>
                        <th style="padding:7px 9px;text-align:right;">I/O R / W</th>
                        <th style="padding:7px 9px;">Command</th>
                        <th style="padding:7px 9px;text-align:right;">Signal</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={filteredProcesses()}>
                        {(p) => {
                          const confirmingInt = () =>
                            pendingKill()?.pid === p.pid && pendingKill()?.signal === "SIGINT";
                          const confirmingKill = () =>
                            pendingKill()?.pid === p.pid && pendingKill()?.signal === "SIGKILL";
                          return (
                            <tr style="border-bottom:1px solid var(--border);">
                              <td style="padding:7px 9px;font-family:var(--mono);color:var(--text-soft);">
                                {p.pid}
                              </td>
                              <td style="padding:7px 9px;">
                                <span
                                  class="status-pill"
                                  style="background:var(--surface-2);border-color:var(--border);color:var(--text-soft);font-size:10px;"
                                >
                                  {p.category || "proc"}
                                </span>
                              </td>
                              <td style="padding:7px 9px;font-weight:500;color:var(--text);">
                                {p.name}
                              </td>
                              <td style="padding:7px 9px;text-align:right;font-family:var(--mono);">
                                {(p.cpu_pct ?? 0).toFixed(1)}%
                              </td>
                              <td style="padding:7px 9px;text-align:right;font-family:var(--mono);color:var(--text-muted);">
                                {fmtCpuTime(p.cpu_secs)}
                              </td>
                              <td style="padding:7px 9px;text-align:right;font-family:var(--mono);">
                                {(p.rss_mb ?? 0).toFixed(1)}
                              </td>
                              <td style="padding:7px 9px;text-align:right;font-family:var(--mono);color:var(--text-muted);white-space:nowrap;">
                                {fmtBytes(p.io_read_bytes)} / {fmtBytes(p.io_write_bytes)}
                              </td>
                              <td
                                style="padding:7px 9px;font-family:var(--mono);font-size:10.5px;color:var(--text-muted);max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                                title={p.command}
                              >
                                {p.command}
                              </td>
                              <td style="padding:7px 9px;text-align:right;white-space:nowrap;">
                                <Show
                                  when={p.killable}
                                  fallback={
                                    <span style="font-size:10px;color:var(--text-dim);">protected</span>
                                  }
                                >
                                  <Show
                                    when={confirmingInt() || confirmingKill()}
                                    fallback={
                                      <div style="display:inline-flex;gap:4px;">
                                        <button
                                          type="button"
                                          class="mini-btn"
                                          disabled={killingPid() === p.pid}
                                          onClick={() => setPendingKill({ pid: p.pid, signal: "SIGINT" })}
                                        >
                                          SIGINT
                                        </button>
                                        <button
                                          type="button"
                                          class="mini-btn"
                                          style="color:var(--err);border-color:rgba(251,113,133,0.35);"
                                          disabled={killingPid() === p.pid}
                                          onClick={() => setPendingKill({ pid: p.pid, signal: "SIGKILL" })}
                                        >
                                          SIGKILL
                                        </button>
                                      </div>
                                    }
                                  >
                                    <div style="display:inline-flex;gap:4px;align-items:center;">
                                      <button
                                        type="button"
                                        class="mini-btn"
                                        style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                                        onClick={() =>
                                          void handleKillConfirm(p.pid, pendingKill()!.signal)
                                        }
                                      >
                                        Confirm {pendingKill()!.signal}
                                      </button>
                                      <button
                                        type="button"
                                        class="mini-btn"
                                        onClick={() => setPendingKill(null)}
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  </Show>
                                </Show>
                              </td>
                            </tr>
                          );
                        }}
                      </For>
                    </tbody>
                  </table>
                </div>
              </>
            );
          }}
        </Show>
      </div>

      {/* 2. Storage & Database Maintenance */}
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div class="menu-section-label" style="margin:0;">
          {t("diag.storage", "Storage & Database Maintenance")}
        </div>

        <div class="settings-section-card" style="display:flex;flex-direction:column;gap:12px;">
          <Show when={storage()}>
            {(st) => (
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;">
                <div style="padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);">
                  <div style="font-size:10.5px;color:var(--text-muted);">SQLite DB</div>
                  <div style="font-size:13.5px;font-family:var(--mono);font-weight:600;margin-top:2px;">
                    {fmtBytes(st().db_bytes)}
                  </div>
                </div>
                <div style="padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);">
                  <div style="font-size:10.5px;color:var(--text-muted);">WAL Journal</div>
                  <div style="font-size:13.5px;font-family:var(--mono);font-weight:600;margin-top:2px;">
                    {fmtBytes(st().wal_bytes)}
                  </div>
                </div>
                <div style="padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);">
                  <div style="font-size:10.5px;color:var(--text-muted);">Reclaimable Freelist</div>
                  <div style="font-size:13.5px;font-family:var(--mono);font-weight:600;color:var(--ok);margin-top:2px;">
                    {fmtBytes(st().reclaimable_bytes)}
                  </div>
                </div>
                <div style="padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);">
                  <div style="font-size:10.5px;color:var(--text-muted);">Worktrees ({st().worktrees_count})</div>
                  <div style="font-size:13.5px;font-family:var(--mono);font-weight:600;margin-top:2px;">
                    {fmtBytes(st().worktrees_bytes)}
                  </div>
                </div>
                <div style="padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);">
                  <div style="font-size:10.5px;color:var(--text-muted);">Uploads ({st().uploads_count})</div>
                  <div style="font-size:13.5px;font-family:var(--mono);font-weight:600;margin-top:2px;">
                    {fmtBytes(st().uploads_bytes)}
                  </div>
                </div>
                <div style="padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);">
                  <div style="font-size:10.5px;color:var(--text-muted);">Browser Cache</div>
                  <div style="font-size:13.5px;font-family:var(--mono);font-weight:600;margin-top:2px;">
                    {fmtBytes(st().browser_bytes)}
                  </div>
                </div>
                <div style="padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);">
                  <div style="font-size:10.5px;color:var(--text-muted);">Audit Logs</div>
                  <div style="font-size:13.5px;font-family:var(--mono);font-weight:600;margin-top:2px;">
                    {fmtBytes(st().logs_bytes)}
                  </div>
                </div>
              </div>
            )}
          </Show>

          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
            <button
              type="button"
              class="mini-btn"
              disabled={storageBusy() !== ""}
              onClick={() => void handleVacuum()}
            >
              {storageBusy() === "vacuum"
                ? "Running VACUUM…"
                : t("diag.vacuum", "Reclaim DB Space (VACUUM)")}
            </button>
            <Show
              when={pendingCleanup() === "worktrees"}
              fallback={
                <button
                  type="button"
                  class="mini-btn"
                  disabled={storageBusy() !== ""}
                  onClick={() => setPendingCleanup("worktrees")}
                >
                  {storageBusy() === "worktrees" ? "Cleaning…" : "Clean Unused Worktrees"}
                </button>
              }
            >
              <span style="display:inline-flex;gap:4px;align-items:center;">
                <button
                  type="button"
                  class="mini-btn"
                  style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                  disabled={storageBusy() !== ""}
                  onClick={() => void handleCleanup("worktrees", "Unused Worktrees", 7)}
                >
                  Confirm clean worktrees?
                </button>
                <button type="button" class="mini-btn" onClick={() => setPendingCleanup(null)}>
                  Cancel
                </button>
              </span>
            </Show>
            <Show
              when={pendingCleanup() === "browser"}
              fallback={
                <button
                  type="button"
                  class="mini-btn"
                  disabled={storageBusy() !== ""}
                  onClick={() => setPendingCleanup("browser")}
                >
                  {storageBusy() === "browser" ? "Clearing…" : "Clear Browser Cache"}
                </button>
              }
            >
              <span style="display:inline-flex;gap:4px;align-items:center;">
                <button
                  type="button"
                  class="mini-btn"
                  style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                  disabled={storageBusy() !== ""}
                  onClick={() => void handleCleanup("browser", "Browser Cache", 0)}
                >
                  Confirm clear cache?
                </button>
                <button type="button" class="mini-btn" onClick={() => setPendingCleanup(null)}>
                  Cancel
                </button>
              </span>
            </Show>
            <Show
              when={pendingCleanup() === "logs"}
              fallback={
                <button
                  type="button"
                  class="mini-btn"
                  disabled={storageBusy() !== ""}
                  onClick={() => setPendingCleanup("logs")}
                >
                  {storageBusy() === "logs" ? "Trimming…" : "Trim Logs"}
                </button>
              }
            >
              <span style="display:inline-flex;gap:4px;align-items:center;">
                <button
                  type="button"
                  class="mini-btn"
                  style="background:var(--err);color:#fff;border-color:transparent;font-weight:600;"
                  disabled={storageBusy() !== ""}
                  onClick={() => void handleCleanup("logs", "Audit Logs", 7)}
                >
                  Confirm trim logs?
                </button>
                <button type="button" class="mini-btn" onClick={() => setPendingCleanup(null)}>
                  Cancel
                </button>
              </span>
            </Show>
          </div>

          <Show when={storageMsg()}>
            {(msg) => (
              <div style={`font-size:11.5px;color:${msg().ok ? "var(--ok)" : "var(--err)"};`}>
                {msg().text}
              </div>
            )}
          </Show>

          {/* Power / Background Activity Policy */}
          <div class="settings-opt-row" style="border-top:1px solid var(--border);padding-top:10px;">
            <div>
              <strong>{t("diag.powerPolicy", "Power & Background Activity Policy")}</strong>
              <div class="settings-prov-detail">
                {powerProfile() === "performance"
                  ? "Fastest polling, live previews active in background, full animations."
                  : powerProfile() === "battery"
                    ? "Throttled background polling, paused hidden-tab animations, lower CPU wakeups."
                    : "Smart adaptive refresh that throttles idle workspaces while keeping active threads instant."}
              </div>
            </div>
            <div class="segmented-group">
              {(
                [
                  { id: "balanced", label: "Balanced" },
                  { id: "performance", label: "Performance" },
                  { id: "battery", label: "Battery saver" },
                ] as Array<{ id: PowerProfile; label: string }>
              ).map((opt) => (
                <button
                  type="button"
                  class={`seg-btn ${powerProfile() === opt.id ? "active" : ""}`}
                  onClick={() => updatePowerProfile(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 3. About, CLI PATH Installer & Labs */}
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div class="menu-section-label" style="margin:0;">
          {t("diag.about", "About, CLI PATH & Labs")}
        </div>

        <div class="settings-section-card" style="display:flex;flex-direction:column;gap:12px;">
          <Show when={about()}>
            {(info) => (
              <>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;font-size:12px;">
                  <div>
                    <div style="font-size:10.5px;color:var(--text-muted);">Version &amp; Channel</div>
                    <div style="font-family:var(--mono);color:var(--text);margin-top:2px;">
                      v{info().version} ({info().channel}) · {info().os}
                    </div>
                  </div>
                  <div>
                    <div style="font-size:10.5px;color:var(--text-muted);">Server Port</div>
                    <div style="font-family:var(--mono);color:var(--text);margin-top:2px;">
                      :{info().port}
                    </div>
                  </div>
                  <div style="grid-column:1 / -1;">
                    <div style="font-size:10.5px;color:var(--text-muted);">Database Path</div>
                    <div style="font-family:var(--mono);font-size:11px;color:var(--text-soft);word-break:break-all;margin-top:2px;">
                      {info().db_path}
                    </div>
                  </div>
                </div>

                <Show when={info().cli_shadowed}>
                  <div
                    style="padding:8px 11px;border-radius:8px;border:1px solid var(--warn-border);background:var(--warn-soft);color:var(--warn);font-size:11.5px;"
                  >
                    <strong>Shadowed CLI detected:</strong> <code>{info().cli_in_path}</code> shadows{" "}
                    <code>{info().local_bin}</code>. Re-install to PATH or reorder your shell PATH so the latest binary runs first.
                  </div>
                </Show>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:10px;">
                  <div style="font-size:11.5px;color:var(--text-muted);font-family:var(--mono);">
                    PATH binary: {info().cli_in_path || "not found in PATH"}
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;">
                    <button
                      type="button"
                      class="mini-btn"
                      disabled={installingCli()}
                      onClick={() => void handleInstallCli()}
                    >
                      {installingCli()
                        ? "Installing…"
                        : t("diag.installCli", "Install duet to PATH")}
                    </button>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => setLicensesOpen((v) => !v)}
                    >
                      {licensesOpen() ? "Hide Licenses" : "Open Source Licenses"}
                    </button>
                  </div>
                </div>

                <Show when={cliMsg()}>
                  {(msg) => (
                    <div style={`font-size:11.5px;color:${msg().ok ? "var(--ok)" : "var(--err)"};`}>
                      {msg().text}
                    </div>
                  )}
                </Show>
              </>
            )}
          </Show>

          <Show when={licensesOpen()}>
            <div style="border:1px solid var(--border);border-radius:8px;padding:10px 12px;background:var(--surface-2);display:flex;flex-direction:column;gap:6px;">
              <strong style="font-size:11.5px;color:var(--text);">Third-Party Open Source Notices</strong>
              <For each={OSS_LICENSES}>
                {(item) => (
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:11.5px;border-bottom:1px solid var(--border);padding-bottom:4px;">
                    <div>
                      <span style="color:var(--text);font-weight:500;">{item.name}</span>
                      <span style="color:var(--text-muted);margin-left:8px;">{item.purpose}</span>
                    </div>
                    <span style="font-family:var(--mono);font-size:10.5px;color:var(--accent);">
                      {item.license}
                    </span>
                  </div>
                )}
              </For>
            </div>
          </Show>

          {/* Labs Feature Flags */}
          <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
            <strong style="font-size:12px;color:var(--text);">Labs Feature Flags</strong>
            <For each={LAB_FLAG_DEFS}>
              {(flag) => (
                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
                  <div>
                    <div style="font-size:12px;color:var(--text);font-weight:500;">{flag.label}</div>
                    <div style="font-size:11px;color:var(--text-muted);">{flag.description}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={labFlags()[flag.id] ? "true" : "false"}
                    aria-label={flag.label}
                    class={`toggle-switch sm ${labFlags()[flag.id] ? "on" : ""}`}
                    onClick={() => toggleLabFlag(flag.id)}
                  >
                    <span class="toggle-thumb" />
                  </button>
                </div>
              )}
            </For>
          </div>
        </div>
      </div>
    </div>
  );
}
