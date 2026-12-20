import type {
  ActivePairingCode,
  AnalyticsResponse,
  AppSettings,
  BoardNoteRecord,
  BootstrapResponse,
  BridgeTestResponse,
  BrowserCommandResponse,
  CommandInfo,
  CommandReadResponse,
  CompactRunResponse,
  ConfigResponse,
  ConflictRadarResponse,
  ConnectStatusResponse,
  ComputerActionResponse,
  ComputerScreenshotResponse,
  ComputerStatusResponse,
  ConnectionRecord,
  ConnectionsListResponse,
  ConnectionTestResponse,
  CreateProjectResponse,
  DiffAuditResponse,
  DiscoveryResponse,
  ProjectDiscoverResponse,
  FileReadResponse,
  FileSearchResponse,
  FileTreeEntry,
  FileWriteResponse,
  GitDiffStatResponse,
  GitOverviewResponse,
  HandoffRunResponse,
  HtmlPreviewResponse,
  HtmlRenderResponse,
  ImportApplyResponse,
  ImportFileResponse,
  ImportScanResponse,
  IssuesListResponse,
  JjActionResponse,
  JjStatusResponse,
  KnowledgeListResponse,
  LabLanguageInfo,
  LabRunResponse,
  LinkedRemoteHost,
  MergeWorktreeResponse,
  OpenUrlResponse,
  PairRemoteHostResponse,
  BudgetStatusResponse,
  GitBranchesResponse,
  GitCommitMsgResponse,
  PermissionAuditResponse,
  RepoDuetConfig,
  PrActionResponse,
  PrChecksResponse,
  PrDetailResponse,
  PrInspectResponse,
  PrListResponse,
  PrRerunResponse,
  PrViewedFilesResponse,
  ProjectContextResponse,
  ProjectMemoryRecord,
  ProjectVerifyResponse,
  ProviderMutationResponse,
  ProviderStatus,
  RaceAdoptResponse,
  RaceScorecardResponse,
  RelayStatusResponse,
  RemoteLaunchResponse,
  RemoteSessionResponse,
  RunDetailResponse,
  RunExportResponse,
  RunPromptRecord,
  RunRecord,
  RunSearchHit,
  SaveConfigResponse,
  SaveWorkflowResponse,
  ScheduleRecord,
  SettleAllResponse,
  SettleInfoResponse,
  SettleRunResponse,
  SkillInfo,
  SkillReadResponse,
  SyncStatePayload,
  TailscaleServeResponse,
  TerminalTailResponse,
  WorkspaceSummaryItem,
  TerminalInfo,
  UploadResponse,
  UsageSummaryResponse,
  ValidateWorkflowResponse,
  VcsCommitResponse,
  VcsPrCreateResponse,
  VcsShipStatusResponse,
  VoiceTranscribeResponse,
  WorkflowFileInfo,
} from "./types";

export interface ApiTarget {
  id: string;
  name: string;
  url: string;
  token: string;
}

let activeApiTarget: ApiTarget | null = null;

let runsEtagCache: { targetKey: string; etag: string; data: RunRecord[] } | null = null;

export function clearRunsListCache(): void {
  runsEtagCache = null;
}

type ApiTargetChangeListener = (target: ApiTarget | null) => void;
const apiTargetChangeListeners = new Set<ApiTargetChangeListener>();

export function onApiTargetChange(listener: ApiTargetChangeListener): () => void {
  apiTargetChangeListeners.add(listener);
  return () => {
    apiTargetChangeListeners.delete(listener);
  };
}

export function setApiTarget(target: ApiTarget | null): void {
  runsEtagCache = null;
  activeApiTarget = target
    ? { ...target, url: target.url.replace(/\/+$/, "") }
    : null;
  for (const listener of apiTargetChangeListeners) {
    try {
      listener(activeApiTarget);
    } catch {
      // Ignore subscriber errors on target switch
    }
  }
}

export function getApiTarget(): ApiTarget | null {
  return activeApiTarget;
}

export function getActiveApiHeaders(): Record<string, string> {
  return activeApiTarget && activeApiTarget.token
    ? { Authorization: `Bearer ${activeApiTarget.token}` }
    : {};
}

export function resolveStreamUrl(path = "/api/stream"): string {
  if (!activeApiTarget) return path;
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${activeApiTarget.url}${p}`;
}

export function isRemoteApiTarget(): boolean {
  return Boolean(activeApiTarget && activeApiTarget.token);
}

export function stripAuthTokenFromUrl(rawUrl: string): string {
  const s = (rawUrl || "").trim();
  if (!s) return "";
  if (!/[?&#]token=/i.test(s)) return s;
  const isRelative = s.startsWith("/") && !/^\/[\\/]/.test(s);
  try {
    const base = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1";
    const parsed = new URL(s, base);
    let changed = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (key.toLowerCase() === "token") {
        parsed.searchParams.delete(key);
        changed = true;
      }
    }
    if (parsed.hash && /(?:^|[#&])token=/i.test(parsed.hash)) {
      const hp = new URLSearchParams(parsed.hash.replace(/^#/, ""));
      for (const key of Array.from(hp.keys())) {
        if (key.toLowerCase() === "token") {
          hp.delete(key);
          changed = true;
        }
      }
      const nextHash = hp.toString();
      parsed.hash = nextHash ? `#${nextHash}` : "";
    }
    if (!changed) return s;
    return isRelative
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : parsed.toString();
  } catch {
    return s
      .replace(/([?&])token=[^&#]*&?/gi, "$1")
      .replace(/[?&](?=#|$)/, "");
  }
}

export function resolveAssetUrl(rawUrl: string): string {
  if (!activeApiTarget || !rawUrl || /^(?:https?:|data:|blob:|\/[\\/])/i.test(rawUrl)) return rawUrl;
  const p = rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`;
  return `${activeApiTarget.url}${p}`;
}

export function needsAuthorizedFetch(rawUrl: string): boolean {
  const s = (rawUrl || "").trim();
  if (!s || !activeApiTarget || !activeApiTarget.token) return false;
  if (/^(?:blob:|data:)/i.test(s) || /^\/[\\/]/.test(s)) return false;
  if (/^https?:\/\//i.test(s)) {
    return s.startsWith(`${activeApiTarget.url}/`);
  }
  return s.startsWith("/");
}

export async function fetchAuthenticatedText(
  rawPath: string,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetchAuthorized(rawPath, { signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return await res.text();
}

export interface EventStreamErrorInfo {
  managedReconnect: boolean;
  closed: boolean;
}

export interface EventStreamHandlers {
  events?: string[];
  onOpen?: () => void;
  onMessage?: (event: string, data: string, id?: string) => void;
  onError?: (err?: unknown, info?: EventStreamErrorInfo) => void;
}

export function openEventStream(
  path: string,
  handlers: EventStreamHandlers,
): { close: () => void; managedReconnect: boolean; isClosed: () => boolean } {
  const fullUrl = resolveStreamUrl(path);
  const token = activeApiTarget?.token || "";

  // Local / unauthenticated: use native EventSource (no token in URL)
  if (!token) {
    const es = new EventSource(fullUrl);
    const eventNames = handlers.events ?? ["message", "ping", "ready", "duet", "data", "exit"];
    const listeners: Array<[string, EventListener]> = [];
    for (const evName of eventNames) {
      const fn: EventListener = (msg) => {
        const me = msg as MessageEvent;
        handlers.onMessage?.(
          evName,
          typeof me.data === "string" ? me.data : String(me.data ?? ""),
          me.lastEventId || undefined,
        );
      };
      es.addEventListener(evName, fn);
      listeners.push([evName, fn]);
    }
    es.onopen = () => handlers.onOpen?.();
    es.onerror = (err) =>
      handlers.onError?.(err, {
        managedReconnect: false,
        closed: es.readyState === EventSource.CLOSED,
      });
    return {
      close: () => {
        for (const [evName, fn] of listeners) {
          es.removeEventListener(evName, fn);
        }
        es.onopen = null;
        es.onerror = null;
        es.close();
      },
      managedReconnect: false,
      isClosed: () => es.readyState === EventSource.CLOSED,
    };
  }

  // Remote authenticated: fetch() + ReadableStream SSE parser with Authorization: Bearer header
  const MAX_SSE_BUFFER_BYTES = 4 * 1024 * 1024;
  const allowedEvents = new Set(
    handlers.events ?? ["message", "ping", "ready", "duet", "data", "exit"],
  );
  let closed = false;
  let ctrl: AbortController | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let retryMs = 500;
  let lastEventId = "";

  const scheduleReconnect = () => {
    if (closed) return;
    if (reconnectTimer !== null) return;
    const delay = retryMs;
    retryMs = Math.min(retryMs * 2, 10_000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!closed) void connect();
    }, delay);
  };

  const connect = async () => {
    if (closed) return;
    ctrl = new AbortController();
    try {
      const headers: Record<string, string> = {
        Accept: "text/event-stream",
        Authorization: `Bearer ${token}`,
      };
      if (lastEventId) {
        headers["Last-Event-ID"] = lastEventId;
      }
      const res = await fetch(fullUrl, {
        headers,
        cache: "no-store",
        signal: ctrl.signal,
      });
      if (res.status === 401 || res.status === 403) {
        closed = true;
        handlers.onError?.(new Error(`HTTP ${res.status}`), {
          managedReconnect: true,
          closed: true,
        });
        return;
      }
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }
      retryMs = 500;
      handlers.onOpen?.();

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let curEvent = "";
      let curData: string[] = [];
      let curId = "";

      const dispatch = () => {
        if (curData.length === 0) {
          curEvent = "";
          curId = "";
          return;
        }
        const evName = curEvent || "message";
        const payload = curData.join("\n");
        const evId = curId || undefined;
        if (curId) lastEventId = curId;
        curEvent = "";
        curData = [];
        curId = "";
        if (allowedEvents.has(evName)) {
          handlers.onMessage?.(evName, payload, evId);
        }
      };

      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        if (buf.length > MAX_SSE_BUFFER_BYTES) {
          buf = "";
          curData = [];
          try {
            await reader.cancel();
          } catch {}
          throw new Error("SSE buffer limit exceeded (4 MiB)");
        }
        let nlIdx = buf.indexOf("\n");
        while (nlIdx !== -1) {
          let line = buf.slice(0, nlIdx);
          buf = buf.slice(nlIdx + 1);
          if (line.endsWith("\r")) line = line.slice(0, -1);
          if (line === "") {
            dispatch();
          } else if (!line.startsWith(":")) {
            const colon = line.indexOf(":");
            const field = colon === -1 ? line : line.slice(0, colon);
            let val = colon === -1 ? "" : line.slice(colon + 1);
            if (val.startsWith(" ")) val = val.slice(1);
            if (field === "event") curEvent = val;
            else if (field === "data") curData.push(val);
            else if (field === "id" && !val.includes("\0")) curId = val;
          }
          nlIdx = buf.indexOf("\n");
        }
      }
      if (!closed) {
        handlers.onError?.(new Error("SSE stream closed"), {
          managedReconnect: true,
          closed: false,
        });
        scheduleReconnect();
      }
    } catch (err) {
      if (closed) return;
      handlers.onError?.(err, {
        managedReconnect: true,
        closed: false,
      });
      scheduleReconnect();
    }
  };

  void connect();

  return {
    close: () => {
      closed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ctrl) {
        ctrl.abort();
        ctrl = null;
      }
    },
    managedReconnect: true,
    isClosed: () => closed,
  };
}

export async function fetchAuthorized(rawPath: string, init?: RequestInit): Promise<Response> {
  if (/^\/[\\/]/.test((rawPath || "").trim())) {
    throw new Error("Blocked protocol-relative URL");
  }
  const url = resolveAssetUrl(rawPath);
  const headers = new Headers(init?.headers ?? {});
  const isTargetUrl =
    Boolean(activeApiTarget && activeApiTarget.token) &&
    (!/^(?:https?:|data:|blob:|\/[\\/])/i.test(rawPath) ||
      url.startsWith(`${activeApiTarget!.url}/`));
  if (isTargetUrl && activeApiTarget?.token) {
    headers.set("Authorization", `Bearer ${activeApiTarget.token}`);
  }
  return fetch(url, { ...init, headers });
}

export async function fetchAuthorizedBlobUrl(
  rawPath: string,
  opts?: { signal?: AbortSignal; forceMimeType?: string },
): Promise<{ url: string; revoke: () => void; contentType: string }> {
  const res = await fetchAuthorized(rawPath, { signal: opts?.signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const rawBlob = await res.blob();
  const contentType = opts?.forceMimeType || rawBlob.type || res.headers.get("content-type") || "";
  const blob =
    opts?.forceMimeType && rawBlob.type !== opts.forceMimeType
      ? new Blob([rawBlob], { type: opts.forceMimeType })
      : rawBlob;
  const url = URL.createObjectURL(blob);
  let revoked = false;
  const revoke = () => {
    if (revoked) return;
    revoked = true;
    try {
      URL.revokeObjectURL(url);
    } catch {}
  };
  return { url, revoke, contentType };
}

export async function downloadAuthorizedAsset(rawPath: string, filename: string): Promise<void> {
  const { url, revoke } = await fetchAuthorizedBlobUrl(rawPath);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "download";
    a.rel = "noopener noreferrer";
    a.referrerPolicy = "no-referrer";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(revoke, 10_000);
  }
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      throw new Error(`Invalid JSON response (HTTP ${res.status})`);
    }
  }
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  const callerSignal = signal ?? init?.signal ?? undefined;
  if (timeoutMs <= 0 || typeof AbortController === "undefined") {
    return fetch(url, callerSignal ? { ...init, signal: callerSignal } : init);
  }
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      ctrl.abort();
    } else {
      callerSignal.addEventListener("abort", onAbort, { once: true });
    }
  }
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onAbort);
    }
  }
}

async function localJsonFetch<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 0,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetchWithTimeout(
    url,
    {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    },
    timeoutMs,
    signal,
  );
  return parseJsonResponse<T>(res);
}

async function jsonFetch<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 0,
  signal?: AbortSignal,
): Promise<T> {
  const fullUrl =
    activeApiTarget && url.startsWith("/") ? `${activeApiTarget.url}${url}` : url;
  const authHeader = getActiveApiHeaders();
  const res = await fetchWithTimeout(
    fullUrl,
    {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...authHeader,
        ...(init?.headers ?? {}),
      },
    },
    timeoutMs,
    signal,
  );
  return parseJsonResponse<T>(res);
}

type DuetPreloadWindow = Window & {
  __duetBootstrapPromise?: Promise<BootstrapResponse | null>;
  __duetFocusedRunPreload?: { id: string; promise: Promise<RunDetailResponse | null> };
};

export const api = {
  health: () => jsonFetch<{ ok: boolean; service: string; boot_id?: number }>("/api/health"),
  bootstrap: async (): Promise<BootstrapResponse> => {
    if (!activeApiTarget && typeof window !== "undefined") {
      const w = window as DuetPreloadWindow;
      const pre = w.__duetBootstrapPromise;
      if (pre) {
        delete w.__duetBootstrapPromise;
        const hit = await pre;
        if (hit && Array.isArray(hit.runs)) return hit;
      }
    }
    return jsonFetch<BootstrapResponse>("/api/bootstrap");
  },
  providers: () => jsonFetch<ProviderStatus[]>("/api/providers"),
  providerUpsert: (payload: {
    id: string;
    label: string;
    kind: string;
    command?: string;
    endpoint?: string;
    model?: string;
    api_key_env?: string;
    extra_args?: string[];
  }) =>
    jsonFetch<ProviderMutationResponse>("/api/providers/upsert", {
      method: "POST",
      body: JSON.stringify({
        id: payload.id,
        label: payload.label,
        kind: payload.kind,
        command: payload.command ?? "",
        endpoint: payload.endpoint ?? "",
        model: payload.model ?? "",
        api_key_env: payload.api_key_env ?? "",
        extra_args: payload.extra_args ?? [],
      }),
    }),
  providerDelete: (id: string) =>
    jsonFetch<ProviderMutationResponse>(`/api/providers/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  providerSetDefault: (id: string) =>
    jsonFetch<ProviderMutationResponse>(`/api/providers/${encodeURIComponent(id)}/default`, {
      method: "POST",
      body: "{}",
    }),
  workflows: () => jsonFetch<WorkflowFileInfo[]>("/api/workflows"),
  workflowSave: (payload: { name: string; source: string; original_file?: string }) =>
    jsonFetch<SaveWorkflowResponse>("/api/workflows", {
      method: "POST",
      body: JSON.stringify({
        name: payload.name,
        source: payload.source,
        original_file: payload.original_file ?? "",
      }),
    }),
  workflowDelete: (name: string) =>
    jsonFetch<{ ok: boolean }>(`/api/workflows/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),
  validateWorkflow: (source: string) =>
    jsonFetch<ValidateWorkflowResponse>("/api/workflows/validate", {
      method: "POST",
      body: JSON.stringify({ source }),
    }),
  clearRunsEtagCache: () => {
    runsEtagCache = null;
  },
  runs: async (force = false): Promise<RunRecord[]> => {
    const targetKey = activeApiTarget ? activeApiTarget.url : "";
    const fullUrl = activeApiTarget ? `${activeApiTarget.url}/api/runs` : "/api/runs";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (activeApiTarget && activeApiTarget.token) {
      headers.Authorization = `Bearer ${activeApiTarget.token}`;
    }
    const cachedEntry =
      !force && runsEtagCache && runsEtagCache.targetKey === targetKey ? runsEtagCache : null;
    const cachedData = cachedEntry ? cachedEntry.data : null;
    if (cachedEntry && cachedEntry.etag) {
      headers["If-None-Match"] = cachedEntry.etag;
    }
    let res = await fetchWithTimeout(fullUrl, { headers }, 15_000);
    if (res.status === 304) {
      if (!force && cachedData !== null) {
        return cachedData;
      }
      const retryHeaders = { ...headers };
      delete retryHeaders["If-None-Match"];
      res = await fetchWithTimeout(fullUrl, { headers: retryHeaders }, 15_000);
    }
    const list = await parseJsonResponse<RunRecord[]>(res);
    const etag = res.headers.get("ETag") || "";
    const currentTargetKey = activeApiTarget ? activeApiTarget.url : "";
    if (etag && currentTargetKey === targetKey) {
      runsEtagCache = { targetKey, etag, data: list };
    }
    return list;
  },
  runDetail: async (
    id: string,
    opts?: { full?: boolean; tailSteps?: number; tailEvents?: number },
  ): Promise<RunDetailResponse> => {
    const wantFull = Boolean(opts?.full);
    if (!wantFull && !activeApiTarget && typeof window !== "undefined") {
      const w = window as DuetPreloadWindow;
      const pre = w.__duetFocusedRunPreload;
      if (pre && pre.id === id) {
        delete w.__duetFocusedRunPreload;
        const hit = await pre.promise;
        if (hit && hit.run && hit.run.id === id) return hit;
      }
    }
    const qs = wantFull
      ? ""
      : `?tail_steps=${opts?.tailSteps ?? 20}&tail_events=${opts?.tailEvents ?? 300}`;
    return jsonFetch<RunDetailResponse>(
      `/api/runs/${encodeURIComponent(id)}${qs}`,
      undefined,
      20_000,
    );
  },
  createRun: (payload: {
    workspace?: string;
    workflow: string;
    prompt: string;
    provider: string;
    model?: string;
    cwd?: string;
    parent_run_id?: string;
    thread_kind?: string;
    role?: string;
    use_worktree?: boolean;
    effort?: string;
    mode?: string;
    verify_loop_max?: number;
    verify_loop_cmd?: string;
  }) =>
    jsonFetch<RunDetailResponse>("/api/runs", {
      method: "POST",
      body: JSON.stringify({
        workspace: payload.workspace ?? "main",
        workflow: payload.workflow,
        prompt: payload.prompt,
        provider: payload.provider,
        model: payload.model ?? "",
        cwd: payload.cwd ?? ".",
        parent_run_id: payload.parent_run_id ?? "",
        thread_kind: payload.thread_kind ?? "main",
        role: payload.role ?? "",
        use_worktree: payload.use_worktree ?? false,
        effort: payload.effort ?? "",
        mode: payload.mode ?? "default",
        verify_loop_max: payload.verify_loop_max ?? 0,
        verify_loop_cmd: payload.verify_loop_cmd ?? "",
      }),
    }),
  delegateRun: (
    parentId: string,
    payload: {
      role: string;
      prompt: string;
      provider?: string;
      model?: string;
      use_worktree?: boolean;
      effort?: string;
    },
  ) =>
    jsonFetch<RunDetailResponse>(`/api/runs/${encodeURIComponent(parentId)}/delegate`, {
      method: "POST",
      body: JSON.stringify({
        role: payload.role,
        prompt: payload.prompt,
        provider: payload.provider ?? "",
        model: payload.model ?? "",
        use_worktree: payload.use_worktree ?? false,
        effort: payload.effort ?? "",
      }),
    }),
  rewindRun: (id: string, op_id = "") =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/rewind`, {
      method: "POST",
      body: JSON.stringify({ op_id }),
    }),
  resumeRun: (id: string, provider = "", model = "") =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/resume`, {
      method: "POST",
      body: JSON.stringify({ provider, model }),
    }),
  discovery: (refresh = false) =>
    jsonFetch<DiscoveryResponse>(refresh ? "/api/discovery?refresh=1" : "/api/discovery"),
  discoveryCheckUpdates: () =>
    jsonFetch<DiscoveryResponse>("/api/discovery/check-updates", {
      method: "POST",
      body: "{}",
    }),
  discoveryUpdate: (id: string) =>
    jsonFetch<{ ok: boolean; output: string; error: string }>("/api/discovery/update", {
      method: "POST",
      body: JSON.stringify({ id }),
    }),
  deleteRun: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  archiveRun: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: "{}",
    }),
  unarchiveRun: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/unarchive`, {
      method: "POST",
      body: "{}",
    }),
  settleInfo: (id: string) =>
    jsonFetch<SettleInfoResponse>(`/api/runs/${encodeURIComponent(id)}/settle-info`),
  settleRun: (
    id: string,
    payload: { note?: string; cleanup_worktree?: boolean; commit_message?: string },
  ) =>
    jsonFetch<SettleRunResponse>(`/api/runs/${encodeURIComponent(id)}/settle`, {
      method: "POST",
      body: JSON.stringify({
        note: payload.note ?? "",
        cleanup_worktree: payload.cleanup_worktree ?? false,
        commit_message: payload.commit_message ?? "",
      }),
    }),
  settleAll: (workspace = "", note = "") =>
    jsonFetch<SettleAllResponse>("/api/runs/settle-all", {
      method: "POST",
      body: JSON.stringify({ workspace, note }),
    }),
  updateRunMeta: (id: string, patch: { title?: string; pinned?: boolean }) =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/meta`, {
      method: "POST",
      body: JSON.stringify({
        title: patch.title ?? "",
        set_title: patch.title !== undefined,
        pinned: patch.pinned ?? false,
        set_pinned: patch.pinned !== undefined,
      }),
    }),
  forkRun: (id: string, stepId = "", workspace = "") =>
    jsonFetch<RunDetailResponse>(`/api/runs/${encodeURIComponent(id)}/fork`, {
      method: "POST",
      body: JSON.stringify({ step_id: stepId, workspace }),
    }),
  compactRun: (id: string, focus = "") =>
    jsonFetch<CompactRunResponse>(`/api/runs/${encodeURIComponent(id)}/compact`, {
      method: "POST",
      body: JSON.stringify({ focus, auto: false }),
    }),
  exportRun: (id: string) =>
    jsonFetch<RunExportResponse>(`/api/runs/${encodeURIComponent(id)}/export`),
  runHtmlRender: (
    id: string,
    payload: { title?: string; html?: string; path?: string; height?: number; step_id?: string },
  ) =>
    jsonFetch<HtmlRenderResponse>(`/api/runs/${encodeURIComponent(id)}/html-render`, {
      method: "POST",
      body: JSON.stringify({
        step_id: payload.step_id ?? "",
        title: payload.title ?? "Interactive HTML",
        html: payload.html ?? "",
        path: payload.path ?? "",
        height: payload.height ?? 480,
      }),
    }),
  runPromptsList: (id: string) =>
    jsonFetch<RunPromptRecord[]>(`/api/runs/${encodeURIComponent(id)}/prompts`),
  runPromptCreate: (
    id: string,
    payload: {
      title?: string;
      description?: string;
      spec_json: string;
      is_secret?: boolean;
      step_id?: string;
    },
  ) =>
    jsonFetch<RunPromptRecord>(`/api/runs/${encodeURIComponent(id)}/prompts`, {
      method: "POST",
      body: JSON.stringify({
        step_id: payload.step_id ?? "",
        title: payload.title ?? "",
        description: payload.description ?? "",
        spec_json: payload.spec_json,
        is_secret: Boolean(payload.is_secret),
      }),
    }),
  runPromptAnswer: (runId: string, promptId: string, responseJson: string) =>
    jsonFetch<RunPromptRecord>(
      `/api/runs/${encodeURIComponent(runId)}/prompts/${encodeURIComponent(promptId)}/answer`,
      {
        method: "POST",
        body: JSON.stringify({ response_json: responseJson }),
      },
    ),
  runPromptDismiss: (runId: string, promptId: string) =>
    jsonFetch<RunPromptRecord>(
      `/api/runs/${encodeURIComponent(runId)}/prompts/${encodeURIComponent(promptId)}/dismiss`,
      {
        method: "POST",
        body: "{}",
      },
    ),
  searchRuns: (q: string) =>
    jsonFetch<RunSearchHit[]>(`/api/runs/search?q=${encodeURIComponent(q)}`),
  usageSummary: () => jsonFetch<UsageSummaryResponse>("/api/usage"),
  vcsShipStatus: (dir = ".") =>
    jsonFetch<VcsShipStatusResponse>(`/api/vcs/ship-status?dir=${encodeURIComponent(dir)}`),
  vcsCommit: (cwd: string, message: string) =>
    jsonFetch<VcsCommitResponse>("/api/vcs/commit", {
      method: "POST",
      body: JSON.stringify({ cwd, message }),
    }),
  vcsPrCreate: (payload: {
    cwd: string;
    title: string;
    body?: string;
    draft?: boolean;
    base?: string;
    run_id?: string;
    step_id?: string;
  }) =>
    jsonFetch<VcsPrCreateResponse>("/api/vcs/pr-create", {
      method: "POST",
      body: JSON.stringify({
        cwd: payload.cwd,
        title: payload.title,
        body: payload.body ?? "",
        draft: payload.draft ?? false,
        base: payload.base ?? "",
        run_id: payload.run_id ?? "",
        step_id: payload.step_id ?? "",
      }),
    }),
  handoffRun: (id: string, connectionId: string) =>
    jsonFetch<HandoffRunResponse>(`/api/runs/${encodeURIComponent(id)}/handoff`, {
      method: "POST",
      body: JSON.stringify({ connection_id: connectionId }),
    }),
  moveWorkspace: (id: string, workspace: string, cwd = "") =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/workspace`, {
      method: "POST",
      body: JSON.stringify({ workspace, cwd }),
    }),
  cancelRun: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
      body: "{}",
    }),
  steerRun: (id: string, note: string, provider: string, model = "", effort = "", mode = "") =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/steer`, {
      method: "POST",
      body: JSON.stringify({ note, provider, model, effort, mode }),
    }),
  approveStep: (runId: string, stepId: string, note: string) =>
    jsonFetch<{ ok: boolean }>(
      `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}/approve`,
      {
        method: "POST",
        body: JSON.stringify({ note }),
      },
    ),
  rejectStep: (runId: string, stepId: string, note: string) =>
    jsonFetch<{ ok: boolean }>(
      `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}/reject`,
      {
        method: "POST",
        body: JSON.stringify({ note }),
      },
    ),
  retryStep: (runId: string, stepId: string, note: string) =>
    jsonFetch<{ ok: boolean }>(
      `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}/retry`,
      {
        method: "POST",
        body: JSON.stringify({ note }),
      },
    ),
  createTerminal: (payload?: { cwd?: string; cols?: number; rows?: number; ssh_target?: string }) =>
    jsonFetch<TerminalInfo>("/api/terminals", {
      method: "POST",
      body: JSON.stringify({
        cwd: payload?.cwd ?? ".",
        cols: payload?.cols ?? 90,
        rows: payload?.rows ?? 30,
        ssh_target: payload?.ssh_target ?? "",
      }),
    }),
  terminalInput: (id: string, data: string) =>
    jsonFetch<{ ok: boolean }>(`/api/terminals/${encodeURIComponent(id)}/input`, {
      method: "POST",
      body: JSON.stringify({ data }),
    }),
  terminalResize: (id: string, cols: number, rows: number) =>
    jsonFetch<{ ok: boolean }>(`/api/terminals/${encodeURIComponent(id)}/resize`, {
      method: "POST",
      body: JSON.stringify({ cols, rows }),
    }),
  closeTerminal: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/terminals/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  labLanguages: () => jsonFetch<LabLanguageInfo[]>("/api/lab/languages"),
  labRun: (language: string, source: string, mode: "run" | "check" = "run") =>
    jsonFetch<LabRunResponse>("/api/lab/run", {
      method: "POST",
      body: JSON.stringify({ language, source, mode }),
    }),
  filesTree: (dir = ".") =>
    jsonFetch<FileTreeEntry[]>(`/api/files/tree?dir=${encodeURIComponent(dir)}`),
  filesRead: (path: string, dir = ".") =>
    jsonFetch<FileReadResponse>(
      `/api/files/read?dir=${encodeURIComponent(dir)}&path=${encodeURIComponent(path)}`,
    ),
  gitOverview: (dir = ".") =>
    jsonFetch<GitOverviewResponse>(`/api/git/overview?dir=${encodeURIComponent(dir)}`),
  gitFileDiff: (path: string, dir = ".") =>
    jsonFetch<{ path: string; diff: string }>(
      `/api/git/diff?dir=${encodeURIComponent(dir)}&path=${encodeURIComponent(path)}`,
    ),
  prsList: (dir = ".") =>
    jsonFetch<PrListResponse>(`/api/prs?dir=${encodeURIComponent(dir)}`),
  prDetail: (number: string, dir = ".") =>
    jsonFetch<PrDetailResponse>(
      `/api/prs/${encodeURIComponent(number)}?dir=${encodeURIComponent(dir)}`,
    ),
  prViewedGet: (number: string, dir = ".") =>
    jsonFetch<PrViewedFilesResponse>(
      `/api/prs/${encodeURIComponent(number)}/viewed?dir=${encodeURIComponent(dir)}`,
    ),
  prViewedSet: (number: string, dir: string, path: string, viewed: boolean) =>
    jsonFetch<PrViewedFilesResponse>(
      `/api/prs/${encodeURIComponent(number)}/viewed`,
      {
        method: "POST",
        body: JSON.stringify({ dir, path, viewed }),
      },
    ),
  prChecks: (number: string, dir = ".") =>
    jsonFetch<PrChecksResponse>(
      `/api/prs/${encodeURIComponent(number)}/checks?dir=${encodeURIComponent(dir)}`,
    ),
  prRerunFailed: (number: string, dir = ".") =>
    jsonFetch<PrRerunResponse>(
      `/api/prs/${encodeURIComponent(number)}/rerun?dir=${encodeURIComponent(dir)}`,
      { method: "POST", body: "{}" },
    ),
  prInspect: (opts: { url?: string; number?: string; dir?: string; diff?: boolean; logs?: boolean }) => {
    const qs = new URLSearchParams();
    if (opts.url) qs.set("url", opts.url);
    if (opts.number) qs.set("number", opts.number);
    if (opts.dir) qs.set("dir", opts.dir);
    if (opts.diff) qs.set("diff", "1");
    if (opts.logs) qs.set("logs", "1");
    return jsonFetch<PrInspectResponse>(`/api/prs/inspect?${qs.toString()}`);
  },
  prMerge: (payload: { url?: string; number?: string; dir?: string; method?: "squash" | "merge" | "rebase"; delete_branch?: boolean }) =>
    jsonFetch<PrActionResponse>("/api/prs/merge", {
      method: "POST",
      body: JSON.stringify({
        url: payload.url ?? "",
        number: payload.number ?? "",
        dir: payload.dir ?? ".",
        method: payload.method ?? "squash",
        delete_branch: payload.delete_branch ?? false,
      }),
    }),
  prReady: (payload: { url?: string; number?: string; dir?: string }) =>
    jsonFetch<PrActionResponse>("/api/prs/ready", {
      method: "POST",
      body: JSON.stringify({
        url: payload.url ?? "",
        number: payload.number ?? "",
        dir: payload.dir ?? ".",
        method: "",
        delete_branch: false,
      }),
    }),
  prRerunByTarget: (payload: { url?: string; number?: string; dir?: string }) =>
    jsonFetch<PrActionResponse>("/api/prs/rerun", {
      method: "POST",
      body: JSON.stringify({
        url: payload.url ?? "",
        number: payload.number ?? "",
        dir: payload.dir ?? ".",
        method: "",
        delete_branch: false,
      }),
    }),
  openExternalUrl: (url: string) =>
    jsonFetch<OpenUrlResponse>("/api/open-url", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),
  htmlPreview: (payload: { path?: string; html?: string; width?: number; appearance?: "dark" | "light" }) =>
    jsonFetch<HtmlPreviewResponse>("/api/html/preview", {
      method: "POST",
      body: JSON.stringify({
        path: payload.path ?? "",
        html: payload.html ?? "",
        width: payload.width ?? 728,
        appearance: payload.appearance ?? "dark",
      }),
    }),
  browserStatus: () => jsonFetch<BrowserCommandResponse>("/api/browser/status"),
  browserCommand: (payload: {
    action: "status" | "open" | "snapshot" | "click" | "fill" | "press" | "evaluate" | "screenshot" | "inspect_at" | "errors" | "close";
    url?: string;
    target?: string;
    value?: string;
    expression?: string;
  }) =>
    jsonFetch<BrowserCommandResponse>("/api/browser/command", {
      method: "POST",
      body: JSON.stringify({
        action: payload.action,
        url: payload.url ?? "",
        target: payload.target ?? "",
        value: payload.value ?? "",
        expression: payload.expression ?? "",
      }),
    }),
  configGet: () => jsonFetch<ConfigResponse>("/api/config"),
  configSave: (source: string) =>
    jsonFetch<SaveConfigResponse>("/api/config", {
      method: "POST",
      body: JSON.stringify({ source }),
    }),
  configOpen: () =>
    jsonFetch<{ ok: boolean; editor: string; path: string; error: string }>("/api/config/open", {
      method: "POST",
      body: "{}",
    }),
  skillsList: (dir = ".") =>
    jsonFetch<SkillInfo[]>(`/api/skills?dir=${encodeURIComponent(dir)}`),
  skillRead: (name: string, dir = ".") =>
    jsonFetch<SkillReadResponse>(
      `/api/skills/read?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(name)}`,
    ),
  commandsList: (dir = ".") =>
    jsonFetch<CommandInfo[]>(`/api/commands?dir=${encodeURIComponent(dir)}`),
  commandRead: (name: string, dir = ".") =>
    jsonFetch<CommandReadResponse>(
      `/api/commands/read?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(name)}`,
    ),
  uploadImage: (name: string, data_base64: string) =>
    jsonFetch<UploadResponse>("/api/uploads", {
      method: "POST",
      body: JSON.stringify({ name, data_base64 }),
    }),
  uploadFile: (name: string, data_base64: string) =>
    jsonFetch<UploadResponse>("/api/uploads", {
      method: "POST",
      body: JSON.stringify({ name, data_base64 }),
    }),
  uploadOpen: (url: string) => {
    const name = url.replace(/^\/api\/uploads\//, "").split("?")[0];
    return jsonFetch<{ ok: boolean; editor: string; path: string; error: string }>(
      `/api/uploads/${encodeURIComponent(name)}/open`,
      { method: "POST", body: "{}" },
    );
  },
  transcribeVoice: (mime_type: string, data_base64: string) =>
    jsonFetch<VoiceTranscribeResponse>("/api/voice/transcribe", {
      method: "POST",
      body: JSON.stringify({ mime_type, data_base64 }),
    }),
  schedulesList: () => jsonFetch<ScheduleRecord[]>("/api/schedules"),
  scheduleCreate: (payload: {
    name: string;
    workspace: string;
    workflow?: string;
    provider?: string;
    model?: string;
    prompt: string;
    cwd?: string;
    interval_mins: number;
  }) =>
    jsonFetch<ScheduleRecord>("/api/schedules", {
      method: "POST",
      body: JSON.stringify({
        name: payload.name,
        workspace: payload.workspace,
        workflow: payload.workflow ?? "quick",
        provider: payload.provider ?? "",
        model: payload.model ?? "",
        prompt: payload.prompt,
        cwd: payload.cwd ?? ".",
        interval_mins: payload.interval_mins,
      }),
    }),
  scheduleToggle: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/schedules/${encodeURIComponent(id)}/toggle`, {
      method: "POST",
      body: "{}",
    }),
  permissionsAudit: () => jsonFetch<PermissionAuditResponse>("/api/permissions/audit"),
  permissionsRevoke: (run_id: string) =>
    jsonFetch<{ ok: boolean }>("/api/permissions/revoke", {
      method: "POST",
      body: JSON.stringify({ run_id }),
    }),
  gitFileAction: (dir: string, path: string, action: "stage" | "unstage" | "discard") =>
    jsonFetch<{ ok: boolean; error: string }>("/api/git/file-action", {
      method: "POST",
      body: JSON.stringify({ dir, path, action }),
    }),
  gitBranches: (dir = ".") =>
    jsonFetch<GitBranchesResponse>(`/api/git/branches?dir=${encodeURIComponent(dir)}`),
  gitBranchAction: (dir: string, action: "switch" | "create", branch: string) =>
    jsonFetch<{ ok: boolean; error: string }>("/api/git/branch", {
      method: "POST",
      body: JSON.stringify({ dir, action, branch }),
    }),
  gitStashAction: (dir: string, action: "push" | "pop", message = "", ref_name = "") =>
    jsonFetch<{ ok: boolean; error: string }>("/api/git/stash", {
      method: "POST",
      body: JSON.stringify({ dir, action, message, ref_name }),
    }),
  gitHunkAction: (dir: string, patch: string, action: "stage" | "discard") =>
    jsonFetch<{ ok: boolean; error: string }>("/api/git/hunk-action", {
      method: "POST",
      body: JSON.stringify({ dir, patch, action }),
    }),
  gitCommitMessage: (dir: string, provider = "") =>
    jsonFetch<GitCommitMsgResponse>("/api/git/commit-message", {
      method: "POST",
      body: JSON.stringify({ dir, provider }),
    }),
  projectConfig: (dir = ".") =>
    jsonFetch<RepoDuetConfig>(`/api/projects/config?dir=${encodeURIComponent(dir)}`),
  budgetStatus: () => jsonFetch<BudgetStatusResponse>("/api/budget/status"),
  scheduleDelete: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  jjStatus: (dir = ".", rev = "@") =>
    jsonFetch<JjStatusResponse>(
      `/api/jj/status?dir=${encodeURIComponent(dir)}&rev=${encodeURIComponent(rev)}`,
    ),
  jjAction: (payload: { cwd: string; action: string; rev?: string; message?: string }) =>
    jsonFetch<JjActionResponse>("/api/jj/action", {
      method: "POST",
      body: JSON.stringify({
        cwd: payload.cwd,
        action: payload.action,
        rev: payload.rev ?? "@",
        message: payload.message ?? "",
      }),
    }),
  connectionsList: () => jsonFetch<ConnectionsListResponse>("/api/connections"),
  connectionSave: (payload: {
    id?: string;
    kind: string;
    name: string;
    enabled?: boolean;
    endpoint?: string;
    command?: string;
    args?: string;
    model?: string;
    api_key_env?: string;
    target?: string;
    scope?: string;
  }) =>
    jsonFetch<ConnectionRecord>("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: payload.id ?? "",
        kind: payload.kind,
        name: payload.name,
        enabled: payload.enabled ?? true,
        endpoint: payload.endpoint ?? "",
        command: payload.command ?? "",
        args: payload.args ?? "",
        model: payload.model ?? "",
        api_key_env: payload.api_key_env ?? "",
        target: payload.target ?? "",
        scope: payload.scope ?? "global",
      }),
    }),
  connectionToggle: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/connections/${encodeURIComponent(id)}/toggle`, {
      method: "POST",
      body: "{}",
    }),
  connectionTest: (id: string) =>
    jsonFetch<ConnectionTestResponse>(`/api/connections/${encodeURIComponent(id)}/test`, {
      method: "POST",
      body: "{}",
    }),
  connectionDelete: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/connections/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  settingsGet: () => jsonFetch<AppSettings>("/api/settings"),
  settingsSave: (payload: AppSettings) =>
    jsonFetch<AppSettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  setRunLoop: (id: string, maxIters: number, command = "") =>
    jsonFetch<{ ok: boolean; run_id: string }>(`/api/runs/${encodeURIComponent(id)}/loop`, {
      method: "POST",
      body: JSON.stringify({ max_iters: maxIters, command }),
    }),
  projectsDiscover: (q = "") =>
    jsonFetch<ProjectDiscoverResponse>(
      `/api/projects/discover${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
    ),
  projectsCreate: (payload: { name: string; parent_dir: string; vcs: "none" | "git" | "jj" }) =>
    jsonFetch<CreateProjectResponse>("/api/projects/create", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  projectsContext: (dir = ".") =>
    jsonFetch<ProjectContextResponse>(`/api/projects/context?dir=${encodeURIComponent(dir)}`),
  projectsVerify: (cwd: string, command = "") =>
    jsonFetch<ProjectVerifyResponse>("/api/projects/verify", {
      method: "POST",
      body: JSON.stringify({ cwd, command }),
    }),
  importScan: () => jsonFetch<ImportScanResponse>("/api/import/scan"),
  importApply: (payload: {
    threads: Array<{
      source: string;
      external_id: string;
      workspace: string;
      source_path: string;
    }>;
    mcps: Array<{
      name: string;
      command: string;
      args: string;
      endpoint: string;
      scope: string;
    }>;
  }) =>
    jsonFetch<ImportApplyResponse>("/api/import/apply", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  importFile: (payload: {
    filename?: string;
    content: string;
    kind?: "auto" | "chat" | "mcp";
    title?: string;
    workspace?: string;
    cwd?: string;
    provider?: string;
  }) =>
    jsonFetch<ImportFileResponse>("/api/import/file", {
      method: "POST",
      body: JSON.stringify({
        filename: payload.filename ?? "",
        content: payload.content,
        kind: payload.kind ?? "auto",
        title: payload.title ?? "",
        workspace: payload.workspace ?? "home",
        cwd: payload.cwd ?? ".",
        provider: payload.provider ?? "",
      }),
    }),
  syncRun: (runId: string) =>
    jsonFetch<{
      ok: boolean;
      changed: boolean;
      run_id: string;
      source: string;
      step_count: number;
      detail: string;
    }>(`/api/runs/${encodeURIComponent(runId)}/sync`, {
      method: "POST",
      body: "{}",
    }),
  syncAllImported: () =>
    jsonFetch<{ ok: boolean; synced_count: number; checked_count: number }>("/api/import/sync", {
      method: "POST",
      body: "{}",
    }),
  computerStatus: () => jsonFetch<ComputerStatusResponse>("/api/computer/status"),
  computerScreenshot: (windowId = 0, showPointer = true) =>
    jsonFetch<ComputerScreenshotResponse>("/api/computer/screenshot", {
      method: "POST",
      body: JSON.stringify({ window_id: windowId, show_pointer: showPointer }),
    }),
  computerAction: (payload: {
    action: string;
    window_id?: number;
    x?: number;
    y?: number;
    delta_y?: number;
    text?: string;
    key?: string;
    capture_after?: boolean;
    confirmed?: boolean;
  }) =>
    jsonFetch<ComputerActionResponse>("/api/computer/action", {
      method: "POST",
      body: JSON.stringify({
        action: payload.action,
        window_id: payload.window_id ?? 0,
        x: payload.x ?? 0,
        y: payload.y ?? 0,
        delta_y: payload.delta_y ?? 0,
        text: payload.text ?? "",
        key: payload.key ?? "",
        capture_after: payload.capture_after ?? false,
        confirmed: payload.confirmed ?? false,
      }),
    }),
  computerSafety: (safetyMode: string, halted: boolean) =>
    jsonFetch<ComputerStatusResponse>("/api/computer/safety", {
      method: "POST",
      body: JSON.stringify({ safety_mode: safetyMode, halted }),
    }),
  connectStatus: () => localJsonFetch<ConnectStatusResponse>("/api/connect/status"),
  connectPair: () =>
    localJsonFetch<ActivePairingCode>("/api/connect/pair", {
      method: "POST",
      body: "{}",
    }),
  connectRevokeDevice: (id: string) =>
    localJsonFetch<{ ok: boolean }>(`/api/connect/devices/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  connectSetPublicUrl: (public_url: string) =>
    localJsonFetch<ConnectStatusResponse>("/api/connect/public-url", {
      method: "POST",
      body: JSON.stringify({ public_url }),
    }),
  connectTailscaleServe: (mode: "serve" | "funnel" | "off") =>
    localJsonFetch<TailscaleServeResponse>("/api/connect/tailscale-serve", {
      method: "POST",
      body: JSON.stringify({ mode }),
    }),
  connectRemotesList: () => localJsonFetch<LinkedRemoteHost[]>("/api/connect/remotes"),
  connectRemotesPair: (payload: { url: string; code: string; name?: string }) =>
    localJsonFetch<PairRemoteHostResponse>("/api/connect/remotes/pair", {
      method: "POST",
      body: JSON.stringify({ url: payload.url, code: payload.code, name: payload.name ?? "" }),
    }),
  connectRemotesDelete: (id: string) =>
    localJsonFetch<{ ok: boolean }>(`/api/connect/remotes/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  connectRemotesLaunch: (
    id: string,
    payload: { workspace?: string; prompt: string; provider?: string; model?: string },
  ) =>
    localJsonFetch<RemoteLaunchResponse>(`/api/connect/remotes/${encodeURIComponent(id)}/launch`, {
      method: "POST",
      body: JSON.stringify({
        workspace: payload.workspace ?? "home",
        prompt: payload.prompt,
        provider: payload.provider ?? "",
        model: payload.model ?? "",
      }),
    }),
  connectRemoteSession: (id: string) =>
    localJsonFetch<RemoteSessionResponse>(`/api/connect/remotes/${encodeURIComponent(id)}/session`),
  connectRelayGet: () => localJsonFetch<RelayStatusResponse>("/api/connect/relay"),
  connectRelaySave: (payload: {
    enabled: boolean;
    url: string;
    secret: string;
    machine_name: string;
  }) =>
    localJsonFetch<RelayStatusResponse>("/api/connect/relay", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  syncStateGet: () => jsonFetch<SyncStatePayload>("/api/sync/state"),
  syncStateSave: (payload: Omit<SyncStatePayload, "updated_at">) =>
    jsonFetch<SyncStatePayload>("/api/sync/state", {
      method: "PUT",
      body: JSON.stringify({ ...payload, updated_at: 0 }),
    }),
  filesWrite: (dir: string, path: string, content: string) =>
    jsonFetch<FileWriteResponse>("/api/files/write", {
      method: "POST",
      body: JSON.stringify({ dir, path, content }),
    }),
  filesSearch: (dir: string, q: string) =>
    jsonFetch<FileSearchResponse>(
      `/api/files/search?dir=${encodeURIComponent(dir)}&q=${encodeURIComponent(q)}`,
    ),
  gitDiffStat: (dir = ".") =>
    jsonFetch<GitDiffStatResponse>(`/api/git/diffstat?dir=${encodeURIComponent(dir)}`),
  terminalTail: (opts?: { id?: string; dir?: string }) =>
    jsonFetch<TerminalTailResponse>(
      `/api/terminals/tail?id=${encodeURIComponent(opts?.id ?? "")}&dir=${encodeURIComponent(opts?.dir ?? "")}`,
    ),
  desktopNotify: (
    title: string,
    body: string,
    urgency: "low" | "normal" | "critical" = "normal",
    runId = "",
  ) =>
    localJsonFetch<{ ok: boolean }>("/api/notify", {
      method: "POST",
      body: JSON.stringify({ title, body, urgency, run_id: runId }),
    }).catch(() => ({ ok: false })),
  runBoardList: (runId: string) =>
    jsonFetch<BoardNoteRecord[]>(`/api/runs/${encodeURIComponent(runId)}/board`),
  runBoardPost: (
    runId: string,
    payload: { author?: string; topic?: string; content: string; files?: string },
  ) =>
    jsonFetch<BoardNoteRecord>(`/api/runs/${encodeURIComponent(runId)}/board`, {
      method: "POST",
      body: JSON.stringify({
        author: payload.author ?? "user",
        topic: payload.topic ?? "note",
        content: payload.content,
        files: payload.files ?? "",
      }),
    }),
  memoryGet: (workspace: string) =>
    jsonFetch<ProjectMemoryRecord>(`/api/memory?workspace=${encodeURIComponent(workspace || "home")}`),
  memorySave: (payload: { workspace: string; cwd?: string; content: string }) =>
    jsonFetch<ProjectMemoryRecord>("/api/memory", {
      method: "PUT",
      body: JSON.stringify({
        workspace: payload.workspace || "home",
        cwd: payload.cwd ?? "",
        content: payload.content,
      }),
    }),
  workspacesList: () => jsonFetch<WorkspaceSummaryItem[]>("/api/workspaces"),
  promoteRun: (id: string, workspace = "", cwd = "") =>
    jsonFetch<RunDetailResponse>(`/api/runs/${encodeURIComponent(id)}/promote`, {
      method: "POST",
      body: JSON.stringify({ workspace, cwd }),
    }),
  diffAudit: (payload: { dir: string; diff?: string; author_provider?: string; provider?: string }) =>
    jsonFetch<DiffAuditResponse>("/api/diff/audit", {
      method: "POST",
      body: JSON.stringify({
        dir: payload.dir || ".",
        diff: payload.diff ?? "",
        author_provider: payload.author_provider ?? "",
        provider: payload.provider ?? "",
      }),
    }),
  rewindBranchRun: (
    id: string,
    payload: {
      step_id?: string;
      prev_step_id?: string;
      prompt: string;
      rewind_code: boolean;
      op_id?: string;
      provider?: string;
      model?: string;
      workspace?: string;
    },
  ) =>
    jsonFetch<RunDetailResponse>(`/api/runs/${encodeURIComponent(id)}/rewind-branch`, {
      method: "POST",
      body: JSON.stringify({
        step_id: payload.step_id ?? "",
        prev_step_id: payload.prev_step_id ?? "",
        prompt: payload.prompt,
        rewind_code: payload.rewind_code,
        op_id: payload.op_id ?? "",
        provider: payload.provider ?? "",
        model: payload.model ?? "",
        workspace: payload.workspace ?? "",
      }),
    }),
  issuesList: (dir = "", workspace = "") => {
    const qs = new URLSearchParams();
    if (dir) qs.set("dir", dir);
    if (workspace) qs.set("workspace", workspace);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return jsonFetch<IssuesListResponse>(`/api/issues${suffix}`);
  },
  bridgeTest: (message = "") =>
    jsonFetch<BridgeTestResponse>("/api/bridge/test", {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  raceScorecard: (runIds: string[], runVerify = false, command = "") =>
    jsonFetch<RaceScorecardResponse>("/api/race/scorecard", {
      method: "POST",
      body: JSON.stringify({ run_ids: runIds, run_verify: runVerify, command }),
    }),
  raceAdopt: (payload: {
    winner_run_id: string;
    loser_run_ids: string[];
    base_dir: string;
    apply_changes: boolean;
  }) =>
    jsonFetch<RaceAdoptResponse>("/api/race/adopt", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  vcsConflicts: (dir = ".", workspace = "") =>
    jsonFetch<ConflictRadarResponse>(
      `/api/vcs/conflicts?dir=${encodeURIComponent(dir || ".")}&workspace=${encodeURIComponent(workspace)}`,
    ),
  vcsMergeWorktree: (payload: {
    run_id: string;
    base_dir: string;
    run_verify?: boolean;
    cleanup?: boolean;
  }) =>
    jsonFetch<MergeWorktreeResponse>("/api/vcs/merge-worktree", {
      method: "POST",
      body: JSON.stringify({
        run_id: payload.run_id,
        base_dir: payload.base_dir || ".",
        run_verify: payload.run_verify ?? true,
        cleanup: payload.cleanup ?? true,
      }),
    }),
  knowledgeGet: (dir = ".", workspace = "home") =>
    jsonFetch<KnowledgeListResponse>(
      `/api/knowledge?dir=${encodeURIComponent(dir || ".")}&workspace=${encodeURIComponent(workspace || "home")}`,
    ),
  knowledgeSave: (payload: { workspace: string; dir: string; path: string; content: string }) =>
    jsonFetch<{ ok: boolean; path?: string; error?: string }>("/api/knowledge", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  analyticsGet: () => jsonFetch<AnalyticsResponse>("/api/analytics"),

  // Secrets Vault (0600 + 1Password op://)
  secretsList: () => jsonFetch<import("./types").SecretListResponse>("/api/secrets"),
  secretsUpsert: (key: string, value: string, source = "") =>
    jsonFetch<{ ok: boolean }>("/api/secrets", {
      method: "PUT",
      body: JSON.stringify({ key, value, source }),
    }),
  secretsDelete: (key: string) =>
    jsonFetch<{ ok: boolean }>(`/api/secrets/${encodeURIComponent(key)}`, { method: "DELETE" }),
  secretsTest: (key: string, value = "") =>
    jsonFetch<import("./types").SecretTestResponse>("/api/secrets/test", {
      method: "POST",
      body: JSON.stringify({ key, value }),
    }),

  // Diagnostics & Resource Monitor + Storage Maintenance
  diagnosticsResources: () =>
    jsonFetch<import("./types").DiagnosticsResourcesResponse>("/api/diagnostics/resources"),
  diagnosticsKill: (pid: number, signal: "SIGINT" | "SIGTERM" | "SIGKILL" = "SIGTERM") =>
    jsonFetch<{ ok: boolean }>("/api/diagnostics/kill", {
      method: "POST",
      body: JSON.stringify({ pid, signal }),
    }),
  maintenanceStorage: () =>
    jsonFetch<import("./types").StorageMaintenanceResponse>("/api/maintenance/storage"),
  maintenanceVacuum: () =>
    jsonFetch<{ ok: boolean }>("/api/maintenance/vacuum", { method: "POST", body: "{}" }),
  maintenanceCleanup: (target: "worktrees" | "logs" | "browser" | "all", inactive_days = 7) =>
    jsonFetch<{ ok: boolean; removed: string[]; freed_bytes: number }>("/api/maintenance/cleanup", {
      method: "POST",
      body: JSON.stringify({ target, inactive_days }),
    }),

  // External Editors, PortScanner, SSH Hosts, About/CLI
  editorsList: () => jsonFetch<{ editors: import("./types").ExternalEditorItem[] }>("/api/editors"),
  editorsOpen: (path: string, editor_id = "auto", line = 0, col = 0) =>
    jsonFetch<{ ok: boolean; editor?: string; error?: string }>("/api/editors/open", {
      method: "POST",
      body: JSON.stringify({ editor_id, path, line, col }),
    }),
  portsScan: () => jsonFetch<{ ports: import("./types").DiscoveredPortItem[] }>("/api/ports"),
  sshHostsList: () => jsonFetch<{ hosts: import("./types").SshHostItem[] }>("/api/ssh-hosts"),
  aboutGet: () => jsonFetch<import("./types").AboutInfoResponse>("/api/about"),
  cliInstallPath: () => jsonFetch<{ ok: boolean; run_id?: string }>("/api/cli/install-path", { method: "POST", body: "{}" }),

  // Guest Thread Sharing
  guestSharesList: (runId = "") =>
    jsonFetch<{ shares: import("./types").GuestShareItem[]; pending_messages: import("./types").GuestMessageItem[] }>(
      `/api/guest/shares${runId ? `?run_id=${encodeURIComponent(runId)}` : ""}`,
    ),
  guestShareCreate: (run_id: string, label = "", allow_messages = true) =>
    jsonFetch<{ ok: boolean; token: string; url_path: string }>("/api/guest/shares", {
      method: "POST",
      body: JSON.stringify({ run_id, label, allow_messages }),
    }),
  guestShareRevoke: (token: string) =>
    jsonFetch<{ ok: boolean }>(`/api/guest/shares/${encodeURIComponent(token)}`, { method: "DELETE" }),
  guestState: (token: string) =>
    jsonFetch<{ ok: boolean; revoked?: boolean; error?: string; allow_messages?: boolean; detail?: RunDetailResponse }>(
      "/api/guest/state",
      { headers: { "X-Guest-Token": token } },
    ),
  guestMessagePost: (token: string, guest_name: string, text: string) =>
    jsonFetch<{ ok: boolean }>("/api/guest/message", {
      method: "POST",
      headers: { "X-Guest-Token": token },
      body: JSON.stringify({ guest_name, text }),
    }),
  guestMessageDecide: (mid: number, approve: boolean) =>
    jsonFetch<{ ok: boolean }>(`/api/guest/messages/${mid}/${approve ? "approve" : "deny"}`, {
      method: "POST",
      body: "{}",
    }),

  // Git Sync, Clone, Commits, Checkout PR
  gitSyncStatus: (dir = ".") =>
    jsonFetch<import("./types").GitSyncStatusResponse>(`/api/git/sync-status?dir=${encodeURIComponent(dir || ".")}`),
  gitSyncAction: (
    action: "push" | "pull" | "fetch" | "rebase",
    payload: { dir?: string; new_branch?: string; remote?: string; onto?: string; approve_hooks?: boolean },
  ) =>
    jsonFetch<{ ok: boolean; output?: string; error?: string }>(`/api/git/${action}`, {
      method: "POST",
      body: JSON.stringify({
        dir: payload.dir || ".",
        branch: "",
        new_branch: payload.new_branch || "",
        remote: payload.remote || "origin",
        approve_hooks: payload.approve_hooks ?? true,
        strip_agent_credits: false,
        onto: payload.onto || "origin/main",
      }),
    }),
  gitClone: (url: string, dest_dir = "", workspace_name = "") =>
    jsonFetch<{ ok: boolean; path?: string; workspace?: string; output?: string; error?: string }>("/api/git/clone", {
      method: "POST",
      body: JSON.stringify({ url, dest_dir, workspace_name }),
    }),
  gitCommits: (dir = ".") =>
    jsonFetch<{ commits: import("./types").GitCommitItem[] }>(`/api/git/commits?dir=${encodeURIComponent(dir || ".")}`),
  gitCommitDiff: (opts: { dir?: string; sha?: string; base?: string; ignoreWs?: boolean }) => {
    const qs = new URLSearchParams({ dir: opts.dir || "." });
    if (opts.sha) qs.set("sha", opts.sha);
    if (opts.base) qs.set("base", opts.base);
    if (opts.ignoreWs) qs.set("ignore_ws", "1");
    return jsonFetch<{ ok: boolean; diff: string; error?: string }>(`/api/git/commit-diff?${qs.toString()}`);
  },
  gitCheckoutPr: (dir: string, pr_number: string, use_worktree = true) =>
    jsonFetch<{ ok: boolean; path?: string; branch?: string; error?: string }>("/api/git/checkout-pr", {
      method: "POST",
      body: JSON.stringify({ dir: dir || ".", pr_number, use_worktree }),
    }),

  // Full PR Code Review, Stacks, Guides & Issues
  prFull: (number: string, dir = ".") =>
    jsonFetch<import("./types").PrFullResponse>(
      `/api/prs/${encodeURIComponent(number)}/full?dir=${encodeURIComponent(dir || ".")}`,
    ),
  prReviewAction: (
    number: string,
    mode: "comment" | "review" | "reply" | "resolve" | "react",
    payload: { dir?: string; body?: string; event?: string; thread_id?: string; comment_id?: string; reaction?: string; resolved?: boolean },
  ) =>
    jsonFetch<{ ok: boolean; output?: string; error?: string }>(`/api/prs/${encodeURIComponent(number)}/${mode}`, {
      method: "POST",
      body: JSON.stringify({
        dir: payload.dir || ".",
        body: payload.body || "",
        event: payload.event || "COMMENT",
        thread_id: payload.thread_id || "",
        comment_id: payload.comment_id || "",
        reaction: payload.reaction || "THUMBS_UP",
        resolved: payload.resolved ?? true,
        path: "",
        line: 0,
      }),
    }),
  prMutate: (
    number: string,
    payload: {
      dir?: string;
      action: string;
      value?: string;
      comment?: string;
      method?: string;
      strip_agent_credits?: boolean;
      delete_branch?: boolean;
    },
  ) =>
    jsonFetch<{ ok: boolean; output?: string; error?: string }>(`/api/prs/${encodeURIComponent(number)}/mutate`, {
      method: "POST",
      body: JSON.stringify({
        dir: payload.dir || ".",
        action: payload.action,
        value: payload.value || "",
        comment: payload.comment || "",
        method: payload.method || "squash",
        strip_agent_credits: payload.strip_agent_credits ?? false,
        delete_branch: payload.delete_branch ?? false,
      }),
    }),
  prLinkThread: (run_id: string, pr_number: string, pr_url = "", repo_dir = ".", title = "") =>
    jsonFetch<{ ok: boolean }>("/api/prs/link", {
      method: "POST",
      body: JSON.stringify({ run_id, pr_number, pr_url, repo_dir, title }),
    }),
  prGuideSave: (number: string, repo_dir: string, guide_json: string) =>
    jsonFetch<{ ok: boolean }>(`/api/prs/${encodeURIComponent(number)}/guide`, {
      method: "POST",
      body: JSON.stringify({ repo_dir, guide_json }),
    }),
  issueDetail: (number: string, dir = ".") =>
    jsonFetch<{ ok: boolean; issue?: any; linked_threads?: { run_id: string; title: string }[]; error?: string }>(
      `/api/issues/detail?dir=${encodeURIComponent(dir || ".")}&number=${encodeURIComponent(number)}`,
    ),
  issueMutate: (payload: { dir?: string; number: string; action: string; body?: string; value?: string; run_id?: string; title?: string; url?: string }) =>
    jsonFetch<{ ok: boolean; output?: string; error?: string }>("/api/issues/mutate", {
      method: "POST",
      body: JSON.stringify({
        dir: payload.dir || ".",
        number: payload.number,
        action: payload.action,
        body: payload.body || "",
        value: payload.value || "",
        run_id: payload.run_id || "",
        title: payload.title || "",
        url: payload.url || "",
      }),
    }),

  // Lazy File Tree, File Ops, Raw/Inspect Previewers & Device Hub
  filesTreeDir: (dir = ".", sub = "") =>
    jsonFetch<{ entries: import("./types").LazyFileEntry[]; dir: string; total: number }>(
      `/api/files/tree-dir?dir=${encodeURIComponent(dir || ".")}&sub=${encodeURIComponent(sub)}`,
    ),
  filesOps: (dir: string, action: "create_file" | "create_dir" | "rename" | "delete", path: string, new_path = "") =>
    jsonFetch<{ ok: boolean; error?: string }>("/api/files/ops", {
      method: "POST",
      body: JSON.stringify({ dir: dir || ".", action, path, new_path }),
    }),
  fileRawUrl: (dir: string, path: string) =>
    resolveAssetUrl(`/api/files/raw?dir=${encodeURIComponent(dir || ".")}&path=${encodeURIComponent(path)}`),
  filesInspect: (opts: { dir?: string; path: string; kind?: string; entry?: string; table?: string; offset?: number }) => {
    const qs = new URLSearchParams({ dir: opts.dir || ".", path: opts.path });
    if (opts.kind) qs.set("kind", opts.kind);
    if (opts.entry) qs.set("entry", opts.entry);
    if (opts.table) qs.set("table", opts.table);
    if (opts.offset) qs.set("offset", String(opts.offset));
    return jsonFetch<any>(`/api/files/inspect?${qs.toString()}`);
  },
  devicesList: () =>
    jsonFetch<{ devices: import("./types").DeviceInfo[]; avds: string[]; adb_available: boolean; emulator_available: boolean }>("/api/devices"),
  deviceAction: (payload: { serial?: string; action: string; x?: number; y?: number; x2?: number; y2?: number; value?: string; package_id?: string }) =>
    jsonFetch<{ ok: boolean; image_b64?: string; output?: string; error?: string }>("/api/devices/action", {
      method: "POST",
      body: JSON.stringify({
        serial: payload.serial || "",
        action: payload.action,
        x: payload.x || 0,
        y: payload.y || 0,
        x2: payload.x2 || 0,
        y2: payload.y2 || 0,
        value: payload.value || "",
        package_id: payload.package_id || "",
      }),
    }),

  // Triage: Snooze, Wake, Vault Archive, Bulk, Title Regen, Prompt Suggest, Plans, Groups, Saved Views, Project Meta
  snoozeRun: (runId: string, opts: { until_ms?: number; duration_mins?: number; limit_auto_resume?: boolean }) =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/snooze`, {
      method: "POST",
      body: JSON.stringify({
        until_ms: opts.until_ms || 0,
        duration_mins: opts.duration_mins || 60,
        limit_auto_resume: opts.limit_auto_resume ?? false,
      }),
    }),
  wakeRun: (runId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/wake`, { method: "POST", body: "{}" }),
  vaultArchiveRun: (runId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/vault-archive`, { method: "POST", body: "{}" }),
  vaultUnarchiveRun: (runId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/vault-unarchive`, { method: "POST", body: "{}" }),
  vaultArchivedList: (q = "") =>
    jsonFetch<{ runs: any[] }>(`/api/vault/archived${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  bulkTriageRuns: (payload: { run_ids: string[]; action: string; group_id?: string; snooze_until_ms?: number; duration_mins?: number }) =>
    jsonFetch<{ ok: boolean; count: number }>("/api/runs/bulk", {
      method: "POST",
      body: JSON.stringify({
        run_ids: payload.run_ids,
        action: payload.action,
        group_id: payload.group_id || "",
        snooze_until_ms: payload.snooze_until_ms || 0,
        duration_mins: payload.duration_mins || 60,
      }),
    }),
  regenerateTitle: (runId: string) =>
    jsonFetch<{ ok: boolean; title?: string }>(`/api/runs/${encodeURIComponent(runId)}/regenerate-title`, {
      method: "POST",
      body: "{}",
    }),
  suggestPrompt: (runId: string) =>
    jsonFetch<{ suggestion: string }>(`/api/runs/${encodeURIComponent(runId)}/suggest-prompt`, {
      method: "POST",
      body: "{}",
    }),
  savePlanToFile: (runId: string, path: string, content: string) =>
    jsonFetch<{ ok: boolean; run_id?: string }>(`/api/runs/${encodeURIComponent(runId)}/plans/save-file`, {
      method: "POST",
      body: JSON.stringify({ path, content }),
    }),
  threadGroupsList: () => jsonFetch<{ groups: import("./types").ThreadGroupRecord[] }>("/api/thread-groups"),
  threadGroupsUpsert: (payload: { id?: string; name: string; icon?: string; color?: string; tint?: boolean }) =>
    jsonFetch<{ ok: boolean; run_id: string }>("/api/thread-groups", {
      method: "POST",
      body: JSON.stringify({
        id: payload.id || "",
        name: payload.name,
        icon: payload.icon || "📁",
        color: payload.color || "#6366f1",
        tint: payload.tint ?? false,
      }),
    }),
  threadGroupsDelete: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/thread-groups/${encodeURIComponent(id)}`, { method: "DELETE" }),
  savedViewsList: (kind = "") =>
    jsonFetch<{ views: import("./types").SavedViewRecord[] }>(
      `/api/saved-views${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`,
    ),
  savedViewsUpsert: (payload: { id?: string; kind: string; name: string; filters_json: string }) =>
    jsonFetch<{ ok: boolean; run_id: string }>("/api/saved-views", {
      method: "POST",
      body: JSON.stringify({ id: payload.id || "", kind: payload.kind, name: payload.name, filters_json: payload.filters_json }),
    }),
  savedViewsDelete: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/saved-views/${encodeURIComponent(id)}`, { method: "DELETE" }),
  projectMetaList: () => jsonFetch<{ projects: import("./types").ProjectMetaRecord[] }>("/api/projects/meta"),
  projectMetaUpsert: (payload: Partial<import("./types").ProjectMetaRecord> & { workspace: string }) =>
    jsonFetch<{ ok: boolean }>("/api/projects/meta", {
      method: "PUT",
      body: JSON.stringify({
        workspace: payload.workspace,
        icon: payload.icon || "",
        color: payload.color || "",
        favicon: payload.favicon || "",
        pinned: payload.pinned ?? false,
        archived: payload.archived ?? false,
        custom_title: payload.custom_title || "",
        scripts_json: payload.scripts_json || "[]",
        defaults_json: payload.defaults_json || "{}",
        worktree_root: payload.worktree_root || "",
      }),
    }),

  // Usage Dashboard, Pricing, Provider Instances, Discovered MCPs, Rich Schedules, Workflow Questions
  usageDashboard: (period: "24h" | "7d" | "30d" = "7d") =>
    jsonFetch<import("./types").UsageDashboardResponse>(`/api/usage/dashboard?period=${period}`),
  usagePricingSave: (payload: { model_id: string; map_to?: string; input_per_m: number; output_per_m: number; cache_read_per_m?: number; cache_write_per_m?: number }) =>
    jsonFetch<{ ok: boolean }>("/api/usage/pricing", {
      method: "PUT",
      body: JSON.stringify({
        model_id: payload.model_id,
        map_to: payload.map_to || "",
        input_per_m: payload.input_per_m,
        output_per_m: payload.output_per_m,
        cache_read_per_m: payload.cache_read_per_m ?? -1,
        cache_write_per_m: payload.cache_write_per_m ?? -1,
      }),
    }),
  providerInstancesList: () =>
    jsonFetch<{ instances: import("./types").ProviderInstanceRecord[] }>("/api/provider-instances"),
  providerInstancesUpsert: (payload: Partial<import("./types").ProviderInstanceRecord> & { driver: string; display_name: string }) =>
    jsonFetch<{ ok: boolean; run_id: string }>("/api/provider-instances", {
      method: "POST",
      body: JSON.stringify({
        id: payload.id || "",
        driver: payload.driver,
        display_name: payload.display_name,
        instance_label: payload.instance_label || "",
        accent_color: payload.accent_color || "",
        shadow_home: payload.shadow_home || "",
        cli_args: payload.cli_args || "",
        env_json: payload.env_json || "{}",
        model: payload.model || "",
      }),
    }),
  providerInstancesDelete: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/provider-instances/${encodeURIComponent(id)}`, { method: "DELETE" }),
  mcpDiscovered: () => jsonFetch<{ servers: import("./types").DiscoveredMcpServer[] }>("/api/mcp/discovered"),
  scheduleUpdate: (id: string, payload: Record<string, any>) =>
    jsonFetch<{ ok: boolean }>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify({
        name: payload.name || "Recurring Check",
        workspace: payload.workspace || "main",
        workflow: payload.workflow || "quick",
        provider: payload.provider || "",
        model: payload.model || "",
        prompt: payload.prompt || "",
        cwd: payload.cwd || ".",
        interval_mins: payload.interval_mins || 60,
        schedule_type: payload.schedule_type || "interval",
        weekdays: payload.weekdays || "",
        run_at: payload.run_at || "",
        gate_script: payload.gate_script || "",
        thread_mode: payload.thread_mode || "new",
        target_run_id: payload.target_run_id || "",
        workspace_mode: payload.workspace_mode || "checkout",
        webhook_secret: payload.webhook_secret || "",
        webhook_filter: payload.webhook_filter || "",
        coalesce_secs: payload.coalesce_secs || 0,
      }),
    }),
  scheduleDeliveries: (id: string) =>
    jsonFetch<{ deliveries: any[] }>(`/api/schedules/${encodeURIComponent(id)}/deliveries`),
  workflowQuestionsList: () =>
    jsonFetch<{ questions: import("./types").WorkflowQuestionRecord[] }>("/api/workflows/questions"),
  workflowQuestionAnswer: (id: string, choice: string, reason = "") =>
    jsonFetch<{ ok: boolean }>(`/api/workflows/questions/${encodeURIComponent(id)}/answer`, {
      method: "POST",
      body: JSON.stringify({ choice, reason }),
    }),
};
