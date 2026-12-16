import type {
  BootstrapResponse,
  ComputerScreenshotResponse,
  ComputerStatusResponse,
  ConflictRadarResponse,
  DiffAuditResponse,
  EventRecord,
  FileReadResponse,
  FileTreeEntry,
  GitOverviewResponse,
  IssuesListResponse,
  MergeWorktreeResponse,
  MobileAppSettings,
  PairedHost,
  PermissionAuditResponse,
  PrListResponse,
  RaceAdoptResponse,
  RaceScorecardResponse,
  RunDetailResponse,
  RunPromptRecord,
  RunRecord,
  ScheduleRecord,
  SyncStatePayload,
  TerminalInfo,
  UploadResponse,
  VoiceTranscribeResponse,
  WorkflowFileInfo,
} from "./types";

async function hostFetch<T>(
  host: PairedHost,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${host.activeUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${host.token}`,
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

/** Builds a full authenticated URL for loading /api/uploads/... images on native iOS/Android. */
export function authAssetUrl(host: PairedHost, rawUrl: string): string {
  const u = (rawUrl || "").trim();
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u;
  const path = u.startsWith("/") ? u : `/${u}`;
  const sep = path.includes("?") ? "&" : "?";
  return `${host.activeUrl}${path}${sep}token=${encodeURIComponent(host.token)}`;
}

export const duetApi = {
  bootstrap: (host: PairedHost) => hostFetch<BootstrapResponse>(host, "/api/bootstrap"),
  runs: (host: PairedHost) => hostFetch<RunRecord[]>(host, "/api/runs"),
  runDetail: (host: PairedHost, id: string) =>
    hostFetch<RunDetailResponse>(host, `/api/runs/${encodeURIComponent(id)}`),
  syncRun: (host: PairedHost, id: string) =>
    hostFetch<{ ok: boolean; changed: boolean; source: string; detail: string }>(
      host,
      `/api/runs/${encodeURIComponent(id)}/sync`,
      { method: "POST", body: "{}" },
    ),
  syncState: (host: PairedHost) => hostFetch<SyncStatePayload>(host, "/api/sync/state"),
  createRun: (
    host: PairedHost,
    payload: {
      workspace: string;
      workflow?: string;
      prompt: string;
      provider: string;
      model?: string;
      cwd?: string;
      effort?: string;
      mode?: string;
      use_worktree?: boolean;
      verify_loop_max?: number;
    },
  ) =>
    hostFetch<RunDetailResponse>(host, "/api/runs", {
      method: "POST",
      body: JSON.stringify({
        workspace: payload.workspace || "home",
        workflow: payload.workflow || "quick",
        prompt: payload.prompt,
        provider: payload.provider,
        model: payload.model ?? "",
        cwd: payload.cwd ?? ".",
        parent_run_id: "",
        thread_kind: "main",
        role: "",
        use_worktree: payload.use_worktree ?? false,
        effort: payload.effort ?? "",
        mode: payload.mode ?? "default",
        verify_loop_max: payload.verify_loop_max ?? 0,
      }),
    }),
  workflows: (host: PairedHost) => hostFetch<WorkflowFileInfo[]>(host, "/api/workflows"),
  raceScorecard: (host: PairedHost, runIds: string[], runVerify = false) =>
    hostFetch<RaceScorecardResponse>(host, "/api/race/scorecard", {
      method: "POST",
      body: JSON.stringify({ run_ids: runIds, run_verify: runVerify, command: "" }),
    }),
  raceAdopt: (
    host: PairedHost,
    payload: {
      winner_run_id: string;
      loser_run_ids: string[];
      base_dir: string;
      apply_changes: boolean;
    },
  ) =>
    hostFetch<RaceAdoptResponse>(host, "/api/race/adopt", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  steerRun: (
    host: PairedHost,
    runId: string,
    payload: { note: string; provider?: string; model?: string; effort?: string },
  ) =>
    hostFetch<{ ok: boolean }>(host, `/api/runs/${encodeURIComponent(runId)}/steer`, {
      method: "POST",
      body: JSON.stringify({
        note: payload.note,
        provider: payload.provider ?? "",
        model: payload.model ?? "",
        effort: payload.effort ?? "",
        mode: "default",
      }),
    }),
  cancelRun: (host: PairedHost, runId: string) =>
    hostFetch<{ ok: boolean }>(host, `/api/runs/${encodeURIComponent(runId)}/cancel`, {
      method: "POST",
      body: "{}",
    }),
  settleRun: (host: PairedHost, runId: string) =>
    hostFetch<{ ok: boolean }>(host, `/api/runs/${encodeURIComponent(runId)}/settle`, {
      method: "POST",
      body: JSON.stringify({ note: "", cleanup_worktree: false, commit_message: "" }),
    }),
  unarchiveRun: (host: PairedHost, runId: string) =>
    hostFetch<{ ok: boolean }>(host, `/api/runs/${encodeURIComponent(runId)}/unarchive`, {
      method: "POST",
      body: "{}",
    }),
  approveStep: (host: PairedHost, runId: string, stepId: string) =>
    hostFetch<{ ok: boolean }>(
      host,
      `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}/approve`,
      { method: "POST", body: "{}" },
    ),
  rejectStep: (host: PairedHost, runId: string, stepId: string) =>
    hostFetch<{ ok: boolean }>(
      host,
      `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}/reject`,
      { method: "POST", body: "{}" },
    ),
  retryStep: (host: PairedHost, runId: string, stepId: string) =>
    hostFetch<{ ok: boolean }>(
      host,
      `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}/retry`,
      { method: "POST", body: "{}" },
    ),
  rewindRun: (host: PairedHost, runId: string) =>
    hostFetch<{ ok: boolean }>(host, `/api/runs/${encodeURIComponent(runId)}/rewind`, {
      method: "POST",
      body: JSON.stringify({ op_id: "" }),
    }),
  registerPushToken: (host: PairedHost, push_token: string) =>
    hostFetch<{ ok: boolean }>(host, "/api/connect/push-token", {
      method: "POST",
      body: JSON.stringify({ push_token }),
    }),
  uploadImage: (host: PairedHost, name: string, data_base64: string) =>
    hostFetch<UploadResponse>(host, "/api/uploads", {
      method: "POST",
      body: JSON.stringify({ name, data_base64 }),
    }),
  transcribeVoice: (host: PairedHost, mime_type: string, data_base64: string) =>
    hostFetch<VoiceTranscribeResponse>(host, "/api/voice/transcribe", {
      method: "POST",
      body: JSON.stringify({ mime_type, data_base64 }),
    }),
  filesTree: (host: PairedHost, dir = ".") =>
    hostFetch<FileTreeEntry[]>(host, `/api/files/tree?dir=${encodeURIComponent(dir)}`),
  filesRead: (host: PairedHost, path: string, dir = ".") =>
    hostFetch<FileReadResponse>(
      host,
      `/api/files/read?dir=${encodeURIComponent(dir)}&path=${encodeURIComponent(path)}`,
    ),
  gitOverview: (host: PairedHost, dir = ".") =>
    hostFetch<GitOverviewResponse>(host, `/api/git/overview?dir=${encodeURIComponent(dir)}`),
  gitFileDiff: (host: PairedHost, dir: string, path: string) =>
    hostFetch<{ diff: string }>(
      host,
      `/api/git/diff?dir=${encodeURIComponent(dir)}&path=${encodeURIComponent(path)}`,
    ),
  vcsCommit: (host: PairedHost, cwd: string, message: string) =>
    hostFetch<{ ok: boolean; output: string; error: string }>(host, "/api/vcs/commit", {
      method: "POST",
      body: JSON.stringify({ cwd, message }),
    }),
  prsList: (host: PairedHost, dir = ".") =>
    hostFetch<PrListResponse>(host, `/api/prs?dir=${encodeURIComponent(dir)}`),
  computerStatus: (host: PairedHost) =>
    hostFetch<ComputerStatusResponse>(host, "/api/computer/status"),
  computerScreenshot: (host: PairedHost, windowId = 0) =>
    hostFetch<ComputerScreenshotResponse>(host, "/api/computer/screenshot", {
      method: "POST",
      body: JSON.stringify({ window_id: windowId }),
    }),
  computerAction: (
    host: PairedHost,
    payload: { action: string; x?: number; y?: number; text?: string; window_id?: number; command?: string },
  ) =>
    hostFetch<{ ok: boolean; output: string; error: string }>(host, "/api/computer/action", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createTerminal: (host: PairedHost, cwd = ".") =>
    hostFetch<TerminalInfo>(host, "/api/terminals", {
      method: "POST",
      body: JSON.stringify({ cwd, cols: 80, rows: 24, ssh_target: "" }),
    }),
  terminalInput: (host: PairedHost, id: string, data: string) =>
    hostFetch<{ ok: boolean }>(host, `/api/terminals/${encodeURIComponent(id)}/input`, {
      method: "POST",
      body: JSON.stringify({ data }),
    }),
  deleteTerminal: (host: PairedHost, id: string) =>
    hostFetch<{ ok: boolean }>(host, `/api/terminals/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  answerPrompt: (host: PairedHost, runId: string, promptId: string, responseJson: string) =>
    hostFetch<RunPromptRecord>(
      host,
      `/api/runs/${encodeURIComponent(runId)}/prompts/${encodeURIComponent(promptId)}/answer`,
      {
        method: "POST",
        body: JSON.stringify({ response_json: responseJson }),
      },
    ),
  dismissPrompt: (host: PairedHost, runId: string, promptId: string) =>
    hostFetch<RunPromptRecord>(
      host,
      `/api/runs/${encodeURIComponent(runId)}/prompts/${encodeURIComponent(promptId)}/dismiss`,
      {
        method: "POST",
        body: "{}",
      },
    ),
  issuesList: (host: PairedHost, dir = "", workspace = "") => {
    const parts: string[] = [];
    if (dir) parts.push(`dir=${encodeURIComponent(dir)}`);
    if (workspace) parts.push(`workspace=${encodeURIComponent(workspace)}`);
    const suffix = parts.length > 0 ? `?${parts.join("&")}` : "";
    return hostFetch<IssuesListResponse>(host, `/api/issues${suffix}`);
  },
  setRunLoop: (host: PairedHost, runId: string, maxIters: number, command = "") =>
    hostFetch<{ ok: boolean; run_id: string }>(
      host,
      `/api/runs/${encodeURIComponent(runId)}/loop`,
      {
        method: "POST",
        body: JSON.stringify({ max_iters: maxIters, command }),
      },
    ),
  diffAudit: (host: PairedHost, payload: { dir: string; diff?: string; provider?: string }) =>
    hostFetch<DiffAuditResponse>(host, "/api/diff/audit", {
      method: "POST",
      body: JSON.stringify({
        dir: payload.dir || ".",
        diff: payload.diff ?? "",
        author_provider: "",
        provider: payload.provider ?? "",
      }),
    }),
  vcsConflicts: (host: PairedHost, dir = ".", workspace = "") =>
    hostFetch<ConflictRadarResponse>(
      host,
      `/api/vcs/conflicts?dir=${encodeURIComponent(dir || ".")}&workspace=${encodeURIComponent(workspace)}`,
    ),
  vcsMergeWorktree: (
    host: PairedHost,
    payload: { run_id: string; base_dir: string; run_verify?: boolean; cleanup?: boolean },
  ) =>
    hostFetch<MergeWorktreeResponse>(host, "/api/vcs/merge-worktree", {
      method: "POST",
      body: JSON.stringify({
        run_id: payload.run_id,
        base_dir: payload.base_dir || ".",
        run_verify: payload.run_verify ?? true,
        cleanup: payload.cleanup ?? true,
      }),
    }),
  getSettings: (host: PairedHost) => hostFetch<MobileAppSettings>(host, "/api/settings"),
  saveSettings: (host: PairedHost, settings: MobileAppSettings) =>
    hostFetch<MobileAppSettings>(host, "/api/settings", {
      method: "POST",
      body: JSON.stringify(settings),
    }),
  listSchedules: (host: PairedHost) => hostFetch<ScheduleRecord[]>(host, "/api/schedules"),
  toggleSchedule: (host: PairedHost, id: string, enabled: boolean) =>
    hostFetch<{ ok: boolean }>(host, `/api/schedules/${encodeURIComponent(id)}/toggle`, {
      method: "POST",
      body: JSON.stringify({ enabled }),
    }),
  permissionsAudit: (host: PairedHost) =>
    hostFetch<PermissionAuditResponse>(host, "/api/permissions/audit"),
  permissionsRevoke: (host: PairedHost, run_id: string) =>
    hostFetch<{ ok: boolean }>(host, "/api/permissions/revoke", {
      method: "POST",
      body: JSON.stringify({ run_id }),
    }),
};

export function subscribeTerminalStream(
  host: PairedHost,
  termId: string,
  handlers: {
    onChunk: (data: string) => void;
    onExit: (code: number) => void;
  },
): () => void {
  let closed = false;
  const req = new XMLHttpRequest();
  let offset = 0;
  let buffer = "";

  const url = `${host.activeUrl}/api/terminals/${encodeURIComponent(
    termId,
  )}/stream?token=${encodeURIComponent(host.token)}`;
  req.open("GET", url, true);
  req.setRequestHeader("Authorization", `Bearer ${host.token}`);
  req.setRequestHeader("Accept", "text/event-stream");

  const flush = () => {
    const text = req.responseText || "";
    if (text.length <= offset) return;
    buffer += text.slice(offset);
    offset = text.length;

    let sep = buffer.indexOf("\n\n");
    while (sep >= 0) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      sep = buffer.indexOf("\n\n");

      let evName = "message";
      const dataLines: string[] = [];
      for (const rawLine of block.split("\n")) {
        const line = rawLine.replace(/\r$/, "");
        if (!line || line.startsWith(":")) continue;
        if (line.startsWith("event:")) evName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
      }
      if (dataLines.length === 0) continue;
      try {
        const parsed = JSON.parse(dataLines.join("\n"));
        if ((evName === "chunk" || evName === "data") && typeof parsed.data === "string") {
          handlers.onChunk(parsed.data);
        } else if (evName === "exit") {
          handlers.onExit(Number(parsed.code ?? 0));
        }
      } catch {
        // ignore
      }
    }
  };

  req.onprogress = () => {
    if (!closed) flush();
  };
  req.onreadystatechange = () => {
    if (!closed && (req.readyState === 3 || req.readyState === 4)) flush();
  };
  try {
    req.send();
  } catch {
    // ignore
  }

  return () => {
    closed = true;
    try {
      req.abort();
    } catch {
      // ignore
    }
  };
}

/**
 * Native React Native SSE subscriber using incremental XMLHttpRequest progress.
 * Authenticates via Bearer token and auto-reconnects with Last-Event-ID.
 */
export function subscribeDuetStream(
  host: PairedHost,
  handlers: {
    onStatus: (connected: boolean) => void;
    onEvent: (ev: EventRecord) => void;
    onDisconnect?: () => void;
  },
): () => void {
  let closed = false;
  let lastId = 0;
  let retryDelay = 500;
  let xhr: XMLHttpRequest | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const isRelayTarget = host.activeUrl.includes("/m/");

  const connect = () => {
    if (closed) return;
    const req = new XMLHttpRequest();
    xhr = req;
    let offset = 0;
    let buffer = "";

    const url = `${host.activeUrl}/api/stream?token=${encodeURIComponent(host.token)}${
      lastId > 0 ? `&after=${lastId}` : ""
    }`;

    req.open("GET", url, true);
    req.setRequestHeader("Authorization", `Bearer ${host.token}`);
    req.setRequestHeader("Accept", "text/event-stream");
    if (lastId > 0) {
      req.setRequestHeader("Last-Event-ID", String(lastId));
    }

    const flushFrames = () => {
      const text = req.responseText || "";
      if (text.length <= offset) return;
      buffer += text.slice(offset);
      offset = text.length;

      let sep = buffer.indexOf("\n\n");
      while (sep >= 0) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        sep = buffer.indexOf("\n\n");

        let evName = "message";
        let evId = "";
        const dataLines: string[] = [];
        for (const rawLine of block.split("\n")) {
          const line = rawLine.replace(/\r$/, "");
          if (!line || line.startsWith(":")) continue;
          if (line.startsWith("event:")) evName = line.slice(6).trim();
          else if (line.startsWith("id:")) evId = line.slice(3).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        if (evId) {
          const parsedId = Number(evId);
          if (!Number.isNaN(parsedId) && parsedId > lastId) lastId = parsedId;
        }
        if (evName === "ready") {
          retryDelay = 500;
          handlers.onStatus(true);
        } else if (evName === "duet" && dataLines.length > 0) {
          retryDelay = 500;
          handlers.onStatus(true);
          try {
            const parsed = JSON.parse(dataLines.join("\n")) as EventRecord;
            if (parsed.id > lastId) lastId = parsed.id;
            handlers.onEvent(parsed);
          } catch {
            // ignore malformed frame
          }
        }
      }
    };

    req.onprogress = () => {
      if (!closed) flushFrames();
    };
    req.onreadystatechange = () => {
      if (closed) return;
      if (req.readyState === 3) {
        flushFrames();
      } else if (req.readyState === 4) {
        flushFrames();
        // Clean relay once=1 burst completion: reconnect immediately without flashing offline
        if (isRelayTarget && req.status === 200) {
          retryDelay = 500;
          if (!closed) {
            retryTimer = setTimeout(connect, 120);
          }
          return;
        }
        handlers.onStatus(false);
        handlers.onDisconnect?.();
        if (!closed) {
          const wait = retryDelay;
          retryDelay = Math.min(10_000, Math.round(retryDelay * 1.8));
          retryTimer = setTimeout(connect, wait);
        }
      }
    };
    req.onerror = () => {
      if (closed) return;
      handlers.onStatus(false);
    };

    try {
      req.send();
    } catch {
      handlers.onStatus(false);
      if (!closed) retryTimer = setTimeout(connect, 2500);
    }
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (xhr) {
      try {
        xhr.abort();
      } catch {
        // ignore
      }
    }
  };
}
