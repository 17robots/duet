import type {
  BootstrapResponse,
  EventRecord,
  PairedHost,
  RunDetailResponse,
  RunRecord,
  SyncStatePayload,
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

export const duetApi = {
  bootstrap: (host: PairedHost) => hostFetch<BootstrapResponse>(host, "/api/bootstrap"),
  runs: (host: PairedHost) => hostFetch<RunRecord[]>(host, "/api/runs"),
  runDetail: (host: PairedHost, id: string) =>
    hostFetch<RunDetailResponse>(host, `/api/runs/${encodeURIComponent(id)}`),
  syncState: (host: PairedHost) => hostFetch<SyncStatePayload>(host, "/api/sync/state"),
  createRun: (
    host: PairedHost,
    payload: {
      workspace: string;
      prompt: string;
      provider: string;
      model?: string;
      cwd?: string;
      effort?: string;
    },
  ) =>
    hostFetch<RunDetailResponse>(host, "/api/runs", {
      method: "POST",
      body: JSON.stringify({
        workspace: payload.workspace || "home",
        workflow: "quick",
        prompt: payload.prompt,
        provider: payload.provider,
        model: payload.model ?? "",
        cwd: payload.cwd ?? ".",
        parent_run_id: "",
        thread_kind: "main",
        role: "",
        use_worktree: false,
        effort: payload.effort ?? "",
        mode: "default",
      }),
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
};

/**
 * Native React Native SSE subscriber using incremental XMLHttpRequest progress.
 * Authenticates via Bearer token and auto-reconnects with Last-Event-ID.
 */
export function subscribeDuetStream(
  host: PairedHost,
  handlers: {
    onStatus: (connected: boolean) => void;
    onEvent: (ev: EventRecord) => void;
  },
): () => void {
  let closed = false;
  let lastId = 0;
  let xhr: XMLHttpRequest | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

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
          handlers.onStatus(true);
        } else if (evName === "duet" && dataLines.length > 0) {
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
        handlers.onStatus(false);
        if (!closed) {
          retryTimer = setTimeout(connect, 2200);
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
