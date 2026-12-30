import { createCoreApi, type CoreRequestOptions } from "@duet/core/api";
import type {
  ActivePairingCode,
  BootstrapResponse,
  ConnectStatusResponse,
  LinkedRemoteHost,
  PairRemoteHostResponse,
  RelayStatusResponse,
  RemoteLaunchResponse,
  RemoteSessionResponse,
  RunDetailResponse,
  RunRecord,
  TailscaleServeResponse,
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
        let offset = 0;
        let nlIdx = buf.indexOf("\n", offset);
        while (nlIdx !== -1) {
          let line = buf.slice(offset, nlIdx);
          offset = nlIdx + 1;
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
          nlIdx = buf.indexOf("\n", offset);
        }
        if (offset > 0) {
          buf = buf.slice(offset);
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
    const errMsg = data?.error || `HTTP ${res.status}`;
    if (
      res.status === 403 &&
      typeof window !== "undefined" &&
      /control-plane ui session required/i.test(errMsg)
    ) {
      window.dispatchEvent(new CustomEvent("duet:session-expired"));
    }
    throw new Error(errMsg);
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

const DEFAULT_API_TIMEOUT_MS = 30_000;
const LONG_API_TIMEOUT_MS = 120_000;

function defaultTimeoutForPath(path: string): number {
  if (
    path.startsWith("/api/lab/") ||
    path.startsWith("/api/html/preview") ||
    path.startsWith("/api/git/push") ||
    path.startsWith("/api/git/pull") ||
    path.startsWith("/api/git/merge") ||
    path.startsWith("/api/import") ||
    path.startsWith("/api/verify") ||
    path.startsWith("/api/pr/") ||
    path.startsWith("/api/providers/install") ||
    path.startsWith("/api/browser/")
  ) {
    return LONG_API_TIMEOUT_MS;
  }
  return DEFAULT_API_TIMEOUT_MS;
}

async function localJsonFetch<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = DEFAULT_API_TIMEOUT_MS,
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

const core = createCoreApi(
  <T>(path: string, opts?: CoreRequestOptions): Promise<T> => {
    const method = opts?.method ?? "GET";
    const init: RequestInit | undefined =
      method === "GET" && !opts?.headers && opts?.body === undefined
        ? undefined
        : {
            method,
            ...(opts?.headers ? { headers: opts.headers } : {}),
            ...(opts?.body !== undefined
              ? { body: JSON.stringify(opts.body) }
              : method === "POST" || method === "PUT" || method === "PATCH"
                ? { body: "{}" }
                : {}),
          };
    return jsonFetch<T>(
      path,
      init,
      opts?.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : defaultTimeoutForPath(path),
      opts?.signal,
    );
  },
  {
    defaultWorkspace: "main",
    defaultApproveGitHooks: true,
    defaultHtmlPreviewWidth: 728,
  },
);

export const api = {
  ...core,

  // Browser preload-aware bootstrap & runDetail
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
    return core.bootstrap();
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
    return core.runDetail(id, opts);
  },

  // Conditional ETag-cached runs list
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

  // Browser asset URL resolver
  fileRawUrl: (dir: string, path: string) =>
    resolveAssetUrl(
      `/api/files/raw?dir=${encodeURIComponent(dir || ".")}&path=${encodeURIComponent(path)}`,
    ),

  // Local-host-only Connect & Desktop Notify endpoints (never routed to remote target)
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
};
