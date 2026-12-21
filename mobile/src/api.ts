import { Linking } from "react-native";
import { createHostBoundCoreApi, type CoreRequestOptions } from "@duet/core/api";
import type { EventRecord, MobileAppSettings, PairedHost, RunRecord } from "./types";

export async function fetchWithTimeout(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  if (typeof AbortController === "undefined" || timeoutMs <= 0) {
    return fetch(url, init);
  }
  const ctrl = new AbortController();
  let timedOut = false;
  const callerSignal = init?.signal;
  const onCallerAbort = () => ctrl.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      ctrl.abort();
    } else {
      callerSignal.addEventListener("abort", onCallerAbort);
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (err) {
    if (timedOut) {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

async function hostFetch<T>(
  host: PairedHost,
  path: string,
  init?: RequestInit,
  timeoutMs = 15_000,
): Promise<T> {
  const res = await fetchWithTimeout(
    `${host.activeUrl}${path}`,
    {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${host.token}`,
        ...(init?.headers ?? {}),
      },
    },
    timeoutMs,
  );
  const raw = await res.text();
  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const errMsg =
      (data && typeof data === "object" && "error" in data && typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : "") ||
      raw.trim().slice(0, 140) ||
      `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  if (data === null) {
    throw new Error(`Invalid response from server (HTTP ${res.status})`);
  }
  return data as T;
}

/** Safely opens external URLs (allows only https://, or http:// matching an explicitly allowed origin). */
export async function openSafeExternalUrl(rawUrl: string, allowHttpOrigin?: string): Promise<boolean> {
  const u = (rawUrl || "").trim();
  if (!u) return false;
  try {
    const parsed = new URL(u);
    const isHttps = parsed.protocol === "https:";
    const isAllowedHttp =
      parsed.protocol === "http:" &&
      Boolean(allowHttpOrigin) &&
      parsed.origin === new URL(allowHttpOrigin!).origin;
    if (!isHttps && !isAllowedHttp) return false;
    await Linking.openURL(parsed.toString());
    return true;
  } catch {
    return false;
  }
}

export interface AuthImageSource {
  uri: string;
  headers: {
    Authorization: string;
  };
}

/**
 * Builds an authenticated React Native `<Image source={...} />` object using an
 * Authorization header (never putting Bearer tokens into URL query parameters).
 * Strictly restricts auth headers to validated `/api/uploads/` and `/api/computer/`
 * paths on `host.activeUrl`; returns `null` for external or non-allowlisted URLs.
 */
export function authImageSource(
  host: PairedHost | undefined,
  rawUrl: string,
  thumbWidth?: number,
): AuthImageSource | null {
  if (!host?.activeUrl || !host.token) return null;
  const u = (rawUrl || "").trim();
  if (!u || u.includes("\\")) return null;

  const base = host.activeUrl.replace(/\/+$/, "");
  let pathWithQuery = "";

  if (/^https?:\/\//i.test(u)) {
    try {
      const parsed = new URL(u);
      const baseParsed = new URL(base);
      if (parsed.origin !== baseParsed.origin) return null;
      const basePath = baseParsed.pathname.replace(/\/+$/, "");
      if (basePath && !parsed.pathname.startsWith(`${basePath}/`)) return null;
      const relPathname = basePath ? parsed.pathname.slice(basePath.length) : parsed.pathname;
      pathWithQuery = `${relPathname}${parsed.search}`;
    } catch {
      return null;
    }
  } else {
    if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith("//")) return null;
    pathWithQuery = u.startsWith("/") ? u : `/${u}`;
  }

  const qIdx = pathWithQuery.indexOf("?");
  const pathname = qIdx >= 0 ? pathWithQuery.slice(0, qIdx) : pathWithQuery;
  const search = qIdx >= 0 ? pathWithQuery.slice(qIdx) : "";

  const isAllowedAsset =
    pathname.startsWith("/api/uploads/") ||
    pathname.startsWith("/api/computer/") ||
    pathname.startsWith("/api/browser/") ||
    pathname === "/api/files/raw";
  if (!isAllowedAsset) return null;
  const segments = pathname.split("/");
  if (segments.some((s) => s === ".." || s === "." || /%2e%2e|%2f|%5c/i.test(s))) {
    return null;
  }

  let finalPath = `${pathname}${search}`;
  if (
    thumbWidth &&
    thumbWidth > 0 &&
    (pathname.startsWith("/api/computer/") || /\.(png|jpe?g|webp)$/i.test(pathname)) &&
    !/[?&]w=/i.test(search)
  ) {
    const sep = finalPath.includes("?") ? "&" : "?";
    finalPath = `${finalPath}${sep}w=${Math.round(thumbWidth)}`;
  }

  return {
    uri: `${base}${finalPath}`,
    headers: { Authorization: `Bearer ${host.token}` },
  };
}

const mobileRunsEtagCache = new Map<string, { etag: string; runs: RunRecord[] }>();

export interface RunsConditionalResult {
  runs: RunRecord[] | null;
  notModified: boolean;
  etag: string;
}

const coreBound = createHostBoundCoreApi<PairedHost>(
  (host) =>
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
      return hostFetch<T>(host, path, init, opts?.timeoutMs ?? 15_000);
    },
  {
    defaultWorkspace: "home",
    defaultApproveGitHooks: false,
    defaultHtmlPreviewWidth: 640,
  },
);

export const duetApi = {
  ...coreBound,

  // Conditional ETag-cached runs list keyed per paired host
  clearRunsCache: (host?: PairedHost) => {
    if (!host) {
      mobileRunsEtagCache.clear();
      return;
    }
    mobileRunsEtagCache.delete(`${host.id}:${host.activeUrl}`);
  },
  primeRunsCache: (host: PairedHost, etag: string, runs: RunRecord[]) => {
    if (!etag) return;
    mobileRunsEtagCache.set(`${host.id}:${host.activeUrl}`, { etag, runs });
  },
  runsConditional: async (host: PairedHost, force = false): Promise<RunsConditionalResult> => {
    const cacheKey = `${host.id}:${host.activeUrl}`;
    const cached = !force ? mobileRunsEtagCache.get(cacheKey) : undefined;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${host.token}`,
    };
    if (cached?.etag) {
      headers["If-None-Match"] = cached.etag;
    }
    const res = await fetchWithTimeout(`${host.activeUrl}/api/runs`, { headers }, 12_000);
    if (res.status === 304 && cached) {
      return { runs: null, notModified: true, etag: cached.etag };
    }
    const raw = await res.text();
    let data: unknown = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const errMsg =
        (data && typeof data === "object" && "error" in data && typeof (data as { error?: unknown }).error === "string"
          ? (data as { error: string }).error
          : "") ||
        raw.trim().slice(0, 140) ||
        `HTTP ${res.status}`;
      throw new Error(errMsg);
    }
    if (!Array.isArray(data)) {
      throw new Error(`Invalid response from server (HTTP ${res.status})`);
    }
    const runs = data as RunRecord[];
    const etag = res.headers.get("etag") || res.headers.get("ETag") || "";
    if (etag) {
      mobileRunsEtagCache.set(cacheKey, { etag, runs });
    }
    return { runs, notModified: false, etag };
  },
  runs: async (host: PairedHost, force = false): Promise<RunRecord[]> => {
    const res = await duetApi.runsConditional(host, force);
    if (res.notModified) {
      const cached = mobileRunsEtagCache.get(`${host.id}:${host.activeUrl}`);
      return cached?.runs ?? [];
    }
    return res.runs ?? [];
  },

  // Mobile-specific signature adapters & aliases over @duet/core/api
  syncState: coreBound.syncStateGet,
  steerRun: (
    host: PairedHost,
    runId: string,
    payload: { note: string; provider?: string; model?: string; effort?: string; mode?: string },
  ) =>
    coreBound.steerRun(
      host,
      runId,
      payload.note,
      payload.provider ?? "",
      payload.model ?? "",
      payload.effort ?? "",
      payload.mode ?? "default",
    ),
  gitFileDiff: (host: PairedHost, dir: string, path: string) =>
    coreBound.gitFileDiff(host, path, dir),
  prRerun: coreBound.prRerunByTarget,
  createTerminal: (host: PairedHost, cwd = ".", cols = 80, rows = 24, sshTarget = "") =>
    coreBound.createTerminal(host, { cwd, cols, rows, ssh_target: sshTarget }),
  deleteTerminal: coreBound.closeTerminal,
  answerPrompt: coreBound.runPromptAnswer,
  dismissPrompt: coreBound.runPromptDismiss,
  getSettings: (host: PairedHost) => hostFetch<MobileAppSettings>(host, "/api/settings"),
  saveSettings: (host: PairedHost, settings: MobileAppSettings) =>
    hostFetch<MobileAppSettings>(host, "/api/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  listSchedules: coreBound.schedulesList,
  toggleSchedule: (host: PairedHost, id: string, enabled: boolean) =>
    coreBound.scheduleToggle(host, id, enabled),
};

export interface TerminalStreamHandle {
  close: () => void;
  nudge: () => void;
}

export function subscribeTerminalStream(
  host: PairedHost,
  termId: string,
  handlers: {
    onChunk: (data: string) => void;
    onExit: (code: number) => void;
    onStatus?: (state: "connecting" | "connected" | "polling" | "reconnecting") => void;
    onError?: (msg: string) => void;
    onAuthError?: (status: number) => void;
    initialCursor?: number;
    onCursor?: (cursor: number) => void;
  },
): TerminalStreamHandle {
  let closed = false;
  let exited = false;
  let cursor =
    typeof handlers.initialCursor === "number" &&
    Number.isFinite(handlers.initialCursor) &&
    handlers.initialCursor > 0
      ? handlers.initialCursor
      : 0;
  let rxSeq = 0;
  let unindexedTail = "";
  let sseLive = false;
  let readUnsupported = false;
  let pollRunning = false;
  const POLL_BACKOFF_STEPS = [180, 500, 1500, 3000, 6000];
  let pollFailCount = 0;
  let retryDelay = 450;
  let xhr: XMLHttpRequest | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let sseWatchdog: ReturnType<typeof setTimeout> | null = null;
  let rotateTimer: ReturnType<typeof setTimeout> | null = null;
  let nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  const isRelayTarget = host.activeUrl.includes("/m/");

  const clearAllTimers = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (sseWatchdog) {
      clearTimeout(sseWatchdog);
      sseWatchdog = null;
    }
    if (rotateTimer) {
      clearTimeout(rotateTimer);
      rotateTimer = null;
    }
    if (nudgeTimer) {
      clearTimeout(nudgeTimer);
      nudgeTimer = null;
    }
  };

  const finishExit = (code: number) => {
    if (exited || closed) return;
    exited = true;
    closed = true;
    clearAllTimers();
    try {
      xhr?.abort();
    } catch {}
    handlers.onExit(code);
  };

  const stripOverlapWithUnindexed = (incoming: string): string => {
    if (!unindexedTail || !incoming) return incoming;
    if (unindexedTail.endsWith(incoming)) return "";
    const idx = incoming.lastIndexOf(unindexedTail);
    if (idx >= 0) {
      return incoming.slice(idx + unindexedTail.length);
    }
    const maxLen = Math.min(unindexedTail.length, incoming.length);
    for (let len = maxLen; len > 0; len -= 1) {
      if (unindexedTail.endsWith(incoming.slice(0, len))) {
        return incoming.slice(len);
      }
    }
    return incoming;
  };

  const applyDelta = (data: string, nextCursor: number, fromPoll = false) => {
    if (nextCursor > 0) {
      if (nextCursor <= cursor) return;
      cursor = nextCursor;
      handlers.onCursor?.(cursor);
      const toEmit = fromPoll ? stripOverlapWithUnindexed(data) : data;
      unindexedTail = "";
      if (toEmit) {
        rxSeq += 1;
        handlers.onChunk(toEmit);
      }
      return;
    }
    if (data) {
      rxSeq += 1;
      unindexedTail = (unindexedTail + data).slice(-4096);
      handlers.onChunk(data);
    }
  };

  const readOnce = async (waitMs: number): Promise<boolean> => {
    if (closed || exited || readUnsupported) return false;
    try {
      const res = await duetApi.terminalRead(host, termId, cursor, waitMs);
      if (closed || exited) return false;
      if (res.cursor > cursor && res.data) {
        applyDelta(res.data, res.cursor, true);
      } else if (res.cursor > cursor) {
        cursor = res.cursor;
        handlers.onCursor?.(cursor);
        unindexedTail = "";
      }
      if (res.exited) {
        finishExit(Number(res.exit_code ?? 0));
        return false;
      }
      if (!sseLive) handlers.onStatus?.("polling");
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (/HTTP 401|HTTP 403|unauthorized|forbidden/i.test(msg)) {
        closed = true;
        readUnsupported = true;
        clearAllTimers();
        handlers.onError?.("Authentication rejected (401/403). Please re-pair this host.");
        handlers.onAuthError?.(msg.includes("403") ? 403 : 401);
        return false;
      }
      if (/API route not found/i.test(msg)) {
        readUnsupported = true;
        return false;
      }
      if (/terminal not found/i.test(msg)) {
        finishExit(0);
        return false;
      }
      return false;
    }
  };

  const nextPollDelay = (): number =>
    POLL_BACKOFF_STEPS[Math.min(pollFailCount, POLL_BACKOFF_STEPS.length - 1)];

  const schedulePoll = (delayMs: number) => {
    if (closed || exited || readUnsupported || sseLive || pollTimer) return;
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      if (closed || exited || readUnsupported || sseLive) return;
      if (pollRunning) {
        schedulePoll(350);
        return;
      }
      pollRunning = true;
      let ok = false;
      try {
        ok = await readOnce(1200);
      } finally {
        pollRunning = false;
      }
      if (!closed && !exited && !sseLive && !readUnsupported) {
        if (ok) {
          pollFailCount = 0;
        } else {
          pollFailCount = Math.min(pollFailCount + 1, POLL_BACKOFF_STEPS.length - 1);
          handlers.onStatus?.("reconnecting");
        }
        schedulePoll(nextPollDelay());
      }
    }, delayMs);
  };

  const connect = () => {
    if (closed || exited) return;
    if (sseWatchdog) clearTimeout(sseWatchdog);
    const req = new XMLHttpRequest();
    xhr = req;
    let offset = 0;
    let buffer = "";
    let rotating = false;

    const qsParts: string[] = [];
    if (cursor > 0) qsParts.push(`after=${cursor}`);
    if (isRelayTarget) qsParts.push("once=1");
    const url = `${host.activeUrl}/api/terminals/${encodeURIComponent(termId)}/stream${
      qsParts.length > 0 ? `?${qsParts.join("&")}` : ""
    }`;
    req.open("GET", url, true);
    req.setRequestHeader("Authorization", `Bearer ${host.token}`);
    req.setRequestHeader("Accept", "text/event-stream");
    if (cursor > 0) {
      req.setRequestHeader("Last-Event-ID", String(cursor));
    }

    // If SSE takes >350ms to yield a ready frame (e.g. buffered HTTPS proxy / iOS HTTP/2 / Relay),
    // activate incremental JSON delta polling immediately on the same byte cursor so prompts never stall.
    sseWatchdog = setTimeout(() => {
      if (!closed && !exited && !sseLive) {
        schedulePoll(0);
      }
    }, 350);

    const flush = () => {
      const text = req.responseText || "";
      if (text.length <= offset) return;
      const chunk = text.slice(offset);
      offset = text.length;
      buffer = (buffer + chunk).replace(/\r\n/g, "\n").replace(/\r(?!$)/g, "\n");

      if (offset > 262_144 && !rotating && !closed && !exited && req.readyState === 3) {
        rotating = true;
        const curReq = req;
        if (rotateTimer) clearTimeout(rotateTimer);
        rotateTimer = setTimeout(() => {
          rotateTimer = null;
          if (closed || exited || xhr !== curReq) return;
          xhr = null;
          try {
            curReq.abort();
          } catch {}
          retryDelay = 200;
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(connect, 80);
        }, 0);
      }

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
        if (evName === "ready") {
          sseLive = true;
          pollFailCount = 0;
          retryDelay = 450;
          if (sseWatchdog) {
            clearTimeout(sseWatchdog);
            sseWatchdog = null;
          }
          handlers.onStatus?.("connected");
          continue;
        }
        if (dataLines.length === 0) continue;
        try {
          const parsed = JSON.parse(dataLines.join("\n"));
          if ((evName === "chunk" || evName === "data") && typeof parsed.data === "string") {
            sseLive = true;
            pollFailCount = 0;
            retryDelay = 450;
            const parsedId = evId ? Number(evId) : Number(parsed.cursor ?? 0);
            applyDelta(parsed.data, Number.isFinite(parsedId) && parsedId > 0 ? parsedId : 0);
          } else if (evName === "exit") {
            finishExit(Number(parsed.code ?? 0));
            return;
          }
        } catch {
          // ignore malformed frame
        }
      }
    };

    req.onprogress = () => {
      if (xhr !== req) return;
      if (!closed && !exited) flush();
    };
    req.onreadystatechange = () => {
      if (closed || exited || xhr !== req) return;
      if (req.readyState === 4) {
        flush();
        if (closed || exited || rotating) return;
        if (isRelayTarget && req.status === 200) {
          retryDelay = 300;
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(connect, 120);
          return;
        }
        if (req.status === 401 || req.status === 403) {
          closed = true;
          sseLive = false;
          clearAllTimers();
          handlers.onError?.(`Authentication failed (HTTP ${req.status}). Please re-pair this host.`);
          handlers.onAuthError?.(req.status);
          return;
        }
        if (req.status === 404) {
          finishExit(0);
          return;
        }
        sseLive = false;
        if (req.status >= 400) {
          handlers.onError?.(`Terminal stream HTTP ${req.status}`);
        }
        handlers.onStatus?.(readUnsupported || pollFailCount > 0 ? "reconnecting" : "polling");
        schedulePoll(pollFailCount > 0 ? nextPollDelay() : 0);
        const wait = retryDelay;
        retryDelay = Math.min(6000, Math.round(retryDelay * 1.7));
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(connect, wait);
      }
    };
    req.onerror = () => {
      if (closed || exited || xhr !== req || rotating) return;
      sseLive = false;
      handlers.onStatus?.(readUnsupported || pollFailCount > 0 ? "reconnecting" : "polling");
      schedulePoll(pollFailCount > 0 ? nextPollDelay() : 0);
    };

    try {
      req.send();
    } catch {
      sseLive = false;
      schedulePoll(0);
      if (!closed && !exited) {
        retryTimer = setTimeout(connect, 1500);
      }
    }
  };

  handlers.onStatus?.("connecting");
  connect();

  return {
    close: () => {
      closed = true;
      clearAllTimers();
      try {
        xhr?.abort();
      } catch {}
    },
    nudge: () => {
      if (closed || exited || readUnsupported) return;
      const beforeCursor = cursor;
      const beforeRxSeq = rxSeq;
      if (nudgeTimer) clearTimeout(nudgeTimer);
      nudgeTimer = setTimeout(() => {
        nudgeTimer = null;
        if (closed || exited || readUnsupported || pollRunning) return;
        if (cursor === beforeCursor && rxSeq === beforeRxSeq) {
          pollRunning = true;
          void readOnce(450).finally(() => {
            pollRunning = false;
          });
        }
      }, 180);
    },
  };
}

export interface DuetStreamReadyInfo {
  boot_id?: number;
  last_event_id?: number;
  resync?: boolean;
  sync_version?: number;
}

/**
 * Native React Native SSE subscriber using incremental XMLHttpRequest progress.
 * Authenticates via Bearer token, supports Relay once=1 bursts, auto-recovers
 * zombie mobile sockets via a 35s heartbeat watchdog, and reconnects with Last-Event-ID.
 */
export function subscribeDuetStream(
  host: PairedHost,
  handlers: {
    onStatus: (connected: boolean) => void;
    onEvent: (ev: EventRecord) => void;
    onReady?: (info: DuetStreamReadyInfo, isReconnect: boolean) => void;
    onDisconnect?: () => void;
    onAuthError?: (status: number) => void;
    initialLastEventId?: number;
  },
): () => void {
  let closed = false;
  let lastId =
    typeof handlers.initialLastEventId === "number" && handlers.initialLastEventId > 0
      ? handlers.initialLastEventId
      : 0;
  let seenBootId = 0;
  let retryDelay = 450;
  let xhr: XMLHttpRequest | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let rotateTimer: ReturnType<typeof setTimeout> | null = null;
  let readyCount = 0;
  let wasDisconnected = false;
  let wasRotating = false;
  const isRelayTarget = host.activeUrl.includes("/m/");
  const WATCHDOG_MS = isRelayTarget ? 18_000 : 25_000;

  const clearWatchdog = () => {
    if (watchdogTimer) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const scheduleReconnect = (delayMs: number) => {
    if (closed) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect();
    }, delayMs);
  };

  const connect = () => {
    if (closed) return;
    clearWatchdog();
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    const req = new XMLHttpRequest();
    xhr = req;
    let offset = 0;
    let buffer = "";
    let rotating = false;

    const armWatchdog = () => {
      clearWatchdog();
      if (closed) return;
      watchdogTimer = setTimeout(() => {
        if (closed || xhr !== req) return;
        wasDisconnected = true;
        wasRotating = false;
        xhr = null;
        try {
          req.abort();
        } catch {}
        handlers.onStatus(false);
        handlers.onDisconnect?.();
        retryDelay = 400;
        scheduleReconnect(150);
      }, WATCHDOG_MS);
    };

    const qsParts: string[] = [];
    if (lastId > 0) qsParts.push(`after=${lastId}`);
    if (isRelayTarget) qsParts.push("once=1");
    const url = `${host.activeUrl}/api/stream${qsParts.length > 0 ? `?${qsParts.join("&")}` : ""}`;

    req.open("GET", url, true);
    req.setRequestHeader("Authorization", `Bearer ${host.token}`);
    req.setRequestHeader("Accept", "text/event-stream");
    if (lastId > 0) {
      req.setRequestHeader("Last-Event-ID", String(lastId));
    }

    armWatchdog();

    const flushFrames = () => {
      const text = req.responseText || "";
      if (text.length <= offset) return;
      armWatchdog();
      const chunk = text.slice(offset);
      offset = text.length;
      buffer = (buffer + chunk).replace(/\r\n/g, "\n").replace(/\r(?!$)/g, "\n");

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
          retryDelay = 450;
          handlers.onStatus(true);
          readyCount += 1;
          let info: DuetStreamReadyInfo = {};
          let gapDetected = false;
          let bootChanged = false;
          if (dataLines.length > 0) {
            try {
              info = JSON.parse(dataLines.join("\n")) as DuetStreamReadyInfo;
              if (typeof info.boot_id === "number" && info.boot_id > 0) {
                if (seenBootId > 0 && info.boot_id !== seenBootId) {
                  bootChanged = true;
                  gapDetected = true;
                }
                seenBootId = info.boot_id;
              }
              if (info.resync) {
                gapDetected = true;
              }
              if (typeof info.last_event_id === "number") {
                if (bootChanged || (lastId > 0 && info.last_event_id < lastId)) {
                  // Server restarted or cursor is ahead of server head — reset cursor cleanly
                  lastId = Math.max(0, info.last_event_id);
                  gapDetected = true;
                } else if (lastId === 0 && info.last_event_id > 0) {
                  lastId = info.last_event_id;
                } else if (lastId > 0 && info.last_event_id > lastId + 500) {
                  // Far behind (e.g. long sleep/relay gap) — jump cursor to head and trigger one clean snapshot sync
                  lastId = info.last_event_id;
                  gapDetected = true;
                }
              }
            } catch {}
          }
          // Normal 256 KB XHR rotation preserves `after=lastId` with zero missed events — don't treat it as a disconnect.
          const isReconnect =
            wasDisconnected ||
            gapDetected ||
            bootChanged ||
            (!isRelayTarget && !wasRotating && readyCount > 1);
          wasDisconnected = false;
          wasRotating = false;
          handlers.onReady?.(info, isReconnect);
        } else if (evName === "ping") {
          retryDelay = 450;
          handlers.onStatus(true);
        } else if (evName === "duet" && dataLines.length > 0) {
          retryDelay = 450;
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

      // Rotate XHR cleanly once responseText grows past 256 KB so React Native doesn't copy
      // multi-megabyte accumulated strings over the bridge on every streaming chunk.
      if (offset > 262_144 && !closed && !rotating && req.readyState === 3) {
        rotating = true;
        wasRotating = true;
        const curReq = req;
        if (rotateTimer) clearTimeout(rotateTimer);
        rotateTimer = setTimeout(() => {
          rotateTimer = null;
          if (closed || xhr !== curReq) return;
          clearWatchdog();
          xhr = null;
          try {
            curReq.abort();
          } catch {}
          retryDelay = 200;
          scheduleReconnect(40);
        }, 0);
      }
    };

    req.onprogress = () => {
      if (xhr !== req) return;
      if (!closed) flushFrames();
    };
    req.onreadystatechange = () => {
      if (closed || xhr !== req) return;
      if (req.readyState === 4) {
        clearWatchdog();
        flushFrames();
        if (rotating) return;
        xhr = null;
        // Clean relay once=1 burst completion: reconnect immediately without flashing offline
        if (isRelayTarget && req.status === 200) {
          retryDelay = 450;
          scheduleReconnect(90);
          return;
        }
        // Stop infinite retry loop on rejected credentials (401/403)
        if (req.status === 401 || req.status === 403) {
          closed = true;
          wasDisconnected = true;
          wasRotating = false;
          handlers.onStatus(false);
          handlers.onAuthError?.(req.status);
          return;
        }
        wasDisconnected = true;
        wasRotating = false;
        handlers.onStatus(false);
        handlers.onDisconnect?.();
        const jitter = Math.round(retryDelay * (Math.random() * 0.25));
        const wait = retryDelay + jitter;
        retryDelay = Math.min(8_000, Math.round(retryDelay * 1.7));
        scheduleReconnect(wait);
      }
    };
    req.onerror = () => {
      if (closed || xhr !== req || rotating) return;
      clearWatchdog();
      wasDisconnected = true;
      wasRotating = false;
      handlers.onStatus(false);
    };

    try {
      req.send();
    } catch {
      clearWatchdog();
      xhr = null;
      wasDisconnected = true;
      wasRotating = false;
      handlers.onStatus(false);
      scheduleReconnect(2000);
    }
  };

  connect();

  return () => {
    closed = true;
    clearWatchdog();
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (rotateTimer) {
      clearTimeout(rotateTimer);
      rotateTimer = null;
    }
    if (xhr) {
      try {
        xhr.abort();
      } catch {
        // ignore
      }
    }
  };
}
