import { Linking } from "react-native";
import { createHostBoundCoreApi, type CoreRequestOptions } from "@duet/core/api";
import { createSseFrameParser, type SseFrame } from "./sseFraming";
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
      cache: "no-store",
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
    let res = await fetchWithTimeout(
      `${host.activeUrl}/api/runs`,
      { cache: "no-store", headers },
      12_000,
    );
    if (res.status === 304) {
      if (cached) {
        return { runs: null, notModified: true, etag: cached.etag };
      }
      // Guard against iOS NSURLCache injecting a hidden If-None-Match on forced fetches
      res = await fetchWithTimeout(
        `${host.activeUrl}/api/runs?_nc=${Date.now()}`,
        {
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${host.token}`,
          },
        },
        12_000,
      );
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

export interface RnEventStreamControl {
  resetRetry: () => void;
  close: () => void;
}

export interface RnEventStreamOptions {
  host: PairedHost;
  path: string;
  getLastEventId?: () => number;
  initialRetryMs?: number;
  maxRetryMs?: number;
  backoffFactor?: number;
  jitterFraction?: number;
  rotateThresholdBytes?: number;
  rotateReconnectMs?: number;
  relayReconnectMs?: number;
  relayResetRetryMs?: number;
  sendCatchReconnectMs?: number;
  heartbeatWatchdogMs?: number;
  onConnectStart?: () => void;
  /** Return `false` to halt processing further frames from this chunk. */
  onFrame: (frame: SseFrame, ctrl: RnEventStreamControl) => boolean | void;
  onRotate?: () => void;
  onAuthError?: (status: number) => void;
  /** Return `"stop"` to close the stream without scheduling a reconnect. */
  onHttpStatus?: (status: number) => "stop" | void;
  onDisconnect?: (status: number) => void;
  onError?: () => void;
  onWatchdogTimeout?: () => void;
}

/**
 * Shared React Native incremental XMLHttpRequest SSE transport.
 * Handles Bearer auth, Last-Event-ID resume, CRLF-safe frame parsing, 256 KB XHR rotation,
 * Relay `once=1` burst reconnects, optional heartbeat watchdog, 401/403 halt, and backoff.
 */
export function openRnEventStream(opts: RnEventStreamOptions): { close: () => void } {
  const isRelayTarget = opts.host.activeUrl.includes("/m/");
  const initialRetryMs = opts.initialRetryMs ?? 450;
  const maxRetryMs = opts.maxRetryMs ?? 8_000;
  const backoffFactor = opts.backoffFactor ?? 1.7;
  const jitterFraction = opts.jitterFraction ?? 0;
  const rotateThresholdBytes = opts.rotateThresholdBytes ?? 262_144;
  const rotateReconnectMs = opts.rotateReconnectMs ?? 40;
  const relayReconnectMs = opts.relayReconnectMs ?? 90;
  const relayResetRetryMs = opts.relayResetRetryMs ?? initialRetryMs;
  const sendCatchReconnectMs = opts.sendCatchReconnectMs ?? 2_000;
  const heartbeatWatchdogMs = opts.heartbeatWatchdogMs ?? 0;

  let closed = false;
  let retryDelay = initialRetryMs;
  let xhr: XMLHttpRequest | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let rotateTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;

  const clearWatchdog = () => {
    if (watchdogTimer) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const clearTimers = () => {
    clearWatchdog();
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (rotateTimer) {
      clearTimeout(rotateTimer);
      rotateTimer = null;
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    clearTimers();
    const cur = xhr;
    xhr = null;
    try {
      cur?.abort();
    } catch {}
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

  const ctrl: RnEventStreamControl = {
    resetRetry: () => {
      retryDelay = initialRetryMs;
    },
    close,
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
    const openedAt = Date.now();
    let offset = 0;
    let rotating = false;
    const parser = createSseFrameParser();

    const armWatchdog = () => {
      if (heartbeatWatchdogMs <= 0) return;
      clearWatchdog();
      if (closed) return;
      watchdogTimer = setTimeout(() => {
        if (closed || xhr !== req) return;
        xhr = null;
        try {
          req.abort();
        } catch {}
        console.warn(
          `[duet:sse] watchdog timeout after ${Date.now() - openedAt}ms (bytes=${offset}) ${opts.path}`,
        );
        opts.onWatchdogTimeout?.();
        retryDelay = 400;
        scheduleReconnect(150);
      }, heartbeatWatchdogMs);
    };

    const lastId = opts.getLastEventId?.() ?? 0;
    const qs: string[] = [];
    if (lastId > 0) qs.push(`after=${lastId}`);
    if (isRelayTarget) qs.push("once=1");
    const url = `${opts.host.activeUrl}${opts.path}${qs.length > 0 ? `?${qs.join("&")}` : ""}`;
    req.open("GET", url, true);
    req.setRequestHeader("Authorization", `Bearer ${opts.host.token}`);
    req.setRequestHeader("Accept", "text/event-stream");
    req.setRequestHeader("Cache-Control", "no-cache");
    if (lastId > 0) {
      req.setRequestHeader("Last-Event-ID", String(lastId));
    }

    armWatchdog();
    opts.onConnectStart?.();

    const flush = () => {
      const text = req.responseText || "";
      if (text.length <= offset) return;
      armWatchdog();
      const chunk = text.slice(offset);
      offset = text.length;

      const frames = parser.push(chunk);
      for (const frame of frames) {
        if (closed) return;
        if (opts.onFrame(frame, ctrl) === false) return;
      }

      // Rotate XHR cleanly once responseText exceeds threshold so React Native doesn't copy
      // multi-megabyte accumulated strings across the bridge on every streaming chunk.
      if (offset > rotateThresholdBytes && !closed && !rotating && req.readyState === 3) {
        rotating = true;
        opts.onRotate?.();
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
          scheduleReconnect(rotateReconnectMs);
        }, 0);
      }
    };

    req.onprogress = () => {
      if (xhr !== req || closed) return;
      flush();
    };

    req.onreadystatechange = () => {
      if (closed || xhr !== req) return;
      if (req.readyState === 3) {
        flush();
        return;
      }
      if (req.readyState !== 4) return;
      clearWatchdog();
      flush();
      if (closed || rotating) return;
      xhr = null;

      if (isRelayTarget && req.status === 200) {
        retryDelay = relayResetRetryMs;
        scheduleReconnect(relayReconnectMs);
        return;
      }
      if (req.status === 401 || req.status === 403) {
        close();
        opts.onAuthError?.(req.status);
        return;
      }
      if (opts.onHttpStatus?.(req.status) === "stop") {
        close();
        return;
      }

      console.warn(
        `[duet:sse] closed status=${req.status} after ${Date.now() - openedAt}ms (bytes=${offset}) ${opts.path}`,
      );
      opts.onDisconnect?.(req.status);
      if (closed) return;
      const jitter = jitterFraction > 0 ? Math.round(retryDelay * Math.random() * jitterFraction) : 0;
      const wait = retryDelay + jitter;
      retryDelay = Math.min(maxRetryMs, Math.round(retryDelay * backoffFactor));
      scheduleReconnect(wait);
    };

    req.onerror = () => {
      if (closed || xhr !== req || rotating) return;
      clearWatchdog();
      opts.onError?.();
    };

    try {
      req.send();
    } catch {
      clearWatchdog();
      xhr = null;
      opts.onError?.();
      if (!closed) {
        scheduleReconnect(sendCatchReconnectMs);
      }
    }
  };

  connect();
  return { close };
}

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
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let sseWatchdog: ReturnType<typeof setTimeout> | null = null;
  let nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  let streamHandle: { close: () => void } | null = null;

  const clearAuxTimers = () => {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (sseWatchdog) {
      clearTimeout(sseWatchdog);
      sseWatchdog = null;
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
    clearAuxTimers();
    streamHandle?.close();
    handlers.onExit(code);
  };

  const stripOverlapWithUnindexed = (incoming: string): string => {
    if (!unindexedTail || !incoming) return incoming;
    if (unindexedTail.endsWith(incoming)) return "";
    const idx = incoming.lastIndexOf(unindexedTail);
    if (idx >= 0) return incoming.slice(idx + unindexedTail.length);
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
        clearAuxTimers();
        streamHandle?.close();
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

  handlers.onStatus?.("connecting");
  const onStreamDrop = () => {
    sseLive = false;
    handlers.onStatus?.(readUnsupported || pollFailCount > 0 ? "reconnecting" : "polling");
    schedulePoll(pollFailCount > 0 ? nextPollDelay() : 0);
  };
  streamHandle = openRnEventStream({
    host,
    path: `/api/terminals/${encodeURIComponent(termId)}/stream`,
    initialRetryMs: 450,
    maxRetryMs: 6_000,
    rotateReconnectMs: 80,
    relayReconnectMs: 120,
    relayResetRetryMs: 300,
    sendCatchReconnectMs: 1_500,
    getLastEventId: () => cursor,
    onConnectStart: () => {
      if (sseWatchdog) clearTimeout(sseWatchdog);
      sseWatchdog = setTimeout(() => {
        if (!closed && !exited && !sseLive) schedulePoll(0);
      }, 350);
    },
    onFrame: (frame, ctrl) => {
      if (frame.event === "ready") {
        sseLive = true;
        pollFailCount = 0;
        ctrl.resetRetry();
        if (sseWatchdog) {
          clearTimeout(sseWatchdog);
          sseWatchdog = null;
        }
        handlers.onStatus?.("connected");
        return;
      }
      if (!frame.data) return;
      try {
        const parsed = JSON.parse(frame.data);
        if ((frame.event === "chunk" || frame.event === "data") && typeof parsed.data === "string") {
          sseLive = true;
          pollFailCount = 0;
          ctrl.resetRetry();
          const parsedId = frame.id ? Number(frame.id) : Number(parsed.cursor ?? 0);
          applyDelta(parsed.data, Number.isFinite(parsedId) && parsedId > 0 ? parsedId : 0);
        } else if (frame.event === "exit") {
          finishExit(Number(parsed.code ?? 0));
          return false;
        }
      } catch {}
    },
    onAuthError: (status) => {
      closed = true;
      sseLive = false;
      clearAuxTimers();
      handlers.onError?.(`Authentication failed (HTTP ${status}). Please re-pair this host.`);
      handlers.onAuthError?.(status);
    },
    onHttpStatus: (status) => {
      if (status === 404) {
        finishExit(0);
        return "stop";
      }
    },
    onDisconnect: (status) => {
      if (status >= 400) handlers.onError?.(`Terminal stream HTTP ${status}`);
      onStreamDrop();
    },
    onError: onStreamDrop,
  });

  return {
    close: () => {
      closed = true;
      clearAuxTimers();
      streamHandle?.close();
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
 * zombie mobile sockets via a heartbeat watchdog, and reconnects with Last-Event-ID.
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
  let lastId =
    typeof handlers.initialLastEventId === "number" && handlers.initialLastEventId > 0
      ? handlers.initialLastEventId
      : 0;
  let skipUpToId = lastId;
  let seenBootId = 0;
  let readyCount = 0;
  let wasDisconnected = false;
  let wasRotating = false;
  let consecutiveFailures = 0;
  let attemptFailed = false;
  const isRelayTarget = host.activeUrl.includes("/m/");

  const markOffline = (notifyDisconnect = false) => {
    wasDisconnected = true;
    wasRotating = false;
    handlers.onStatus(false);
    if (notifyDisconnect) handlers.onDisconnect?.();
  };

  const handleTransientFailure = (notifyDisconnect: boolean) => {
    // Only count once per XHR attempt (onerror + onreadystatechange readyState=4 fire together).
    if (!attemptFailed) {
      attemptFailed = true;
      consecutiveFailures += 1;
    }
    // Stay calm on the first transient socket blip when previously connected — let fast
    // auto-reconnect (450ms) recover silently before flipping UI to Offline or triggering URL failover.
    if (readyCount > 0 && consecutiveFailures < 2) {
      wasRotating = true;
      return;
    }
    if (notifyDisconnect) handlers.onDisconnect?.();
    wasDisconnected = true;
    wasRotating = false;
    handlers.onStatus(false);
  };

  const handle = openRnEventStream({
    host,
    path: "/api/stream",
    initialRetryMs: 450,
    maxRetryMs: 8_000,
    jitterFraction: 0.25,
    rotateReconnectMs: 40,
    relayReconnectMs: 90,
    relayResetRetryMs: 450,
    sendCatchReconnectMs: 2_000,
    // Server pings every 15s on direct LAN/Tailscale and holds once=1 relay bursts up to 12s.
    // Give >2x headroom so iOS/Android XHR chunk buffering never false-triggers Offline.
    heartbeatWatchdogMs: isRelayTarget ? 28_000 : 38_000,
    getLastEventId: () => lastId,
    onConnectStart: () => {
      attemptFailed = false;
    },
    onRotate: () => {
      wasRotating = true;
    },
    onFrame: (frame, ctrl) => {
      if (frame.id && frame.event !== "ready" && frame.event !== "duet") {
        const parsedId = Number(frame.id);
        if (!Number.isNaN(parsedId) && parsedId > lastId) lastId = parsedId;
      }
      if (frame.event === "ready") {
        consecutiveFailures = 0;
        attemptFailed = false;
        ctrl.resetRetry();
        handlers.onStatus(true);
        readyCount += 1;
        let info: DuetStreamReadyInfo = {};
        let gapDetected = false;
        let bootChanged = false;
        if (frame.data) {
          try {
            info = JSON.parse(frame.data) as DuetStreamReadyInfo;
            if (typeof info.boot_id === "number" && info.boot_id > 0) {
              if (seenBootId > 0 && info.boot_id !== seenBootId) {
                bootChanged = true;
                gapDetected = true;
              }
              seenBootId = info.boot_id;
            }
            if (info.resync) gapDetected = true;
            if (typeof info.last_event_id === "number") {
              if (bootChanged || (lastId > 0 && info.last_event_id < lastId)) {
                lastId = Math.max(0, info.last_event_id);
                skipUpToId = lastId;
                gapDetected = true;
              } else if (lastId === 0 && info.last_event_id > 0) {
                lastId = info.last_event_id;
                skipUpToId = lastId;
              } else if (info.resync && info.last_event_id > lastId) {
                lastId = info.last_event_id;
                skipUpToId = lastId;
                gapDetected = true;
              } else if (lastId > 0 && info.last_event_id > lastId + 500) {
                lastId = info.last_event_id;
                skipUpToId = lastId;
                gapDetected = true;
              }
            } else if (bootChanged) {
              lastId = 0;
              skipUpToId = 0;
            }
          } catch {}
        }
        const isReconnect =
          wasDisconnected ||
          gapDetected ||
          bootChanged ||
          (!isRelayTarget && !wasRotating && readyCount > 1);
        wasDisconnected = false;
        wasRotating = false;
        handlers.onReady?.(info, isReconnect);
      } else if (frame.event === "ping") {
        consecutiveFailures = 0;
        attemptFailed = false;
        ctrl.resetRetry();
        handlers.onStatus(true);
      } else if (frame.event === "duet" && frame.data) {
        consecutiveFailures = 0;
        attemptFailed = false;
        ctrl.resetRetry();
        handlers.onStatus(true);
        try {
          const parsed = JSON.parse(frame.data) as EventRecord;
          const eventId =
            typeof parsed.id === "number" && !Number.isNaN(parsed.id)
              ? parsed.id
              : frame.id
                ? Number(frame.id)
                : NaN;
          if (!Number.isNaN(eventId) && eventId > 0) {
            if (eventId <= skipUpToId || eventId <= lastId) {
              return;
            }
            lastId = eventId;
            skipUpToId = eventId;
          }
          handlers.onEvent(parsed);
        } catch {}
      }
    },
    onAuthError: (status) => {
      markOffline(false);
      handlers.onAuthError?.(status);
    },
    onDisconnect: () => handleTransientFailure(true),
    onError: () => handleTransientFailure(false),
    onWatchdogTimeout: () => {
      // On mobile XHR, idle sockets or buffered 23-byte SSE pings can trip the watchdog
      // even while the desktop is completely healthy. Silently recycle once before
      // declaring Offline so the banner never flashes on idle connections.
      handleTransientFailure(true);
    },
  });

  return handle.close;
}
