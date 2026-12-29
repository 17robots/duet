import type { EventRecord } from "./types";

export interface StallWarningState {
  silentSecs: number;
  stepId: string;
  ts: number;
}

export function formatStallDuration(secs: number): string {
  const s = Math.max(1, Math.floor(secs));
  if (s < 60) return `${s}s`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem >= 15 ? `${m}m ${rem}s` : `${m}m`;
  }
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function parseStallWarningState(
  runStatus: string,
  events: EventRecord[],
  nowMs: number,
): StallWarningState | null {
  if (runStatus !== "running" || !events || events.length === 0) return null;
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (!ev) continue;
    const k = ev.kind;
    if (k === "stall_warning") {
      let baseSilent = 60;
      let stepId = ev.step_id || "";
      const raw = (ev.text || "").trim();
      if (raw.startsWith("{")) {
        try {
          const parsed = JSON.parse(raw) as { silent_secs?: number; step_id?: string };
          if (typeof parsed.silent_secs === "number" && Number.isFinite(parsed.silent_secs)) {
            baseSilent = Math.max(1, Math.floor(parsed.silent_secs));
          }
          if (typeof parsed.step_id === "string" && parsed.step_id) {
            stepId = parsed.step_id;
          }
        } catch {
          // ignore malformed payload
        }
      } else if (/^\d+$/.test(raw)) {
        baseSilent = Math.max(1, Number(raw));
      }
      const evTs = ev.ts || nowMs;
      const extra = nowMs > evTs ? Math.floor((nowMs - evTs) / 1000) : 0;
      return { silentSecs: baseSilent + extra, stepId, ts: evTs };
    }
    if (
      k === "chunk" ||
      k === "thought" ||
      k === "tool" ||
      k === "command" ||
      k === "log" ||
      k === "info" ||
      k === "error" ||
      k === "tasks" ||
      k === "steer" ||
      k === "step_started" ||
      k === "step_completed" ||
      k === "step_failed" ||
      k === "step_cancelled" ||
      k === "run_completed" ||
      k === "run_failed" ||
      k === "run_cancelled" ||
      k === "prompt_needed" ||
      k === "approval_needed"
    ) {
      return null;
    }
  }
  return null;
}

export interface ProviderPermCapability {
  badge: string;
  tone: "live" | "sandbox" | "flags";
  summary: string;
}

export function getProviderPermissionCapability(kind: string, id = ""): ProviderPermCapability {
  const k = (kind || "").toLowerCase();
  const lowId = (id || "").toLowerCase();
  if (k === "claude-cli" || k === "antigravity-cli" || lowId === "antigravity") {
    return {
      badge: "Live Hook Approvals",
      tone: "live",
      summary:
        "Supports live PreToolUse hook interception — Ask & Accept Edits pause on interactive Duet approval cards (Alt+Y) and enforce the Dangerous Command Guard.",
    };
  }
  if (k === "codex-cli") {
    return {
      badge: "Sandbox Policy",
      tone: "sandbox",
      summary:
        "Enforced via Codex CLI sandbox & approval flags (read-only / workspace-write / danger-full-access) rather than interactive Duet PreToolUse cards.",
    };
  }
  return {
    badge: "CLI Flags Only",
    tone: "flags",
    summary:
      "Enforced via provider CLI flags where supported; does not emit live Duet PreToolUse approval cards.",
  };
}
