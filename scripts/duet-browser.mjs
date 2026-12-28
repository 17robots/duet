#!/usr/bin/env node
// Zero-dependency Chrome DevTools Protocol (CDP) bridge for Duet:
// - html-preview: headless PNG render + exact contentHeight + console capture
// - Shared browser automation: status, open, snapshot (@e1.. refs), click, fill, press, evaluate, screenshot, close

import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const CDP_PORT = Number(process.env.DUET_BROWSER_PORT || 9229);
const PROFILE_DIR = process.env.DUET_BROWSER_PROFILE || path.resolve(".duet/browser-profile");
const PID_FILE = path.resolve(".duet/browser.pid");
const LOCK_FILE = path.resolve(".duet/browser.lock");
const PROXY_FILE = path.resolve(".duet/browser-proxy.json");
const LAST_USED_FILE = path.resolve(".duet/browser-last-used.txt");
const ERRORS_FILE = path.resolve(".duet/browser-errors.json");
const LOCK_STALE_MS = 30_000;
const PROXY_IDLE_LIMIT_MS = 5 * 60 * 1000;

function loadStoredErrors() {
  try {
    if (!fs.existsSync(ERRORS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(ERRORS_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStoredErrors(list) {
  try {
    fs.mkdirSync(path.dirname(ERRORS_FILE), { recursive: true });
    fs.writeFileSync(ERRORS_FILE, JSON.stringify(list.slice(-30)));
  } catch {}
}

function appendErrors(existing, incoming) {
  const out = [...existing];
  const seen = new Set(out.map((e) => `${e.source}|${e.message}`));
  for (const item of incoming) {
    if (!item || !item.message) continue;
    const key = `${item.source || "console"}|${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      source: item.source || "console",
      message: String(item.message).slice(0, 400),
      url: item.url || "",
      ts: item.ts || Date.now(),
    });
  }
  return out.slice(-30);
}

const ERROR_HOOK_SCRIPT = `(() => {
  if (window.__duetErrHooked) return;
  window.__duetErrHooked = true;
  window.__duetErrors = window.__duetErrors || [];
  const pushErr = (source, msg) => {
    const text = String(msg || "").trim().slice(0, 400);
    if (!text) return;
    window.__duetErrors.push({ source, message: text, url: location.href, ts: Date.now() });
    if (window.__duetErrors.length > 30) window.__duetErrors.shift();
  };
  window.addEventListener("error", (ev) => {
    const loc = ev.filename ? " (" + ev.filename + ":" + ev.lineno + ")" : "";
    pushErr("exception", (ev.message || "Uncaught error") + loc);
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason;
    pushErr("promise", (r && (r.stack || r.message)) ? String(r.stack || r.message) : String(r || "Unhandled rejection"));
  });
  const origErr = console.error;
  console.error = function(...args) {
    try {
      pushErr("console", args.map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a))).join(" "));
    } catch {}
    return origErr.apply(this, args);
  };
})();`;

function touchLastUsed() {
  try {
    fs.mkdirSync(path.dirname(LAST_USED_FILE), { recursive: true });
    fs.writeFileSync(LAST_USED_FILE, String(Date.now()));
  } catch {}
}

function findChrome() {
  const candidates = [
    process.env.DUET_CHROME_BIN,
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return "";
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
  return await res.json();
}

async function getPages() {
  try {
    const list = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
    return Array.isArray(list) ? list.filter((t) => t.type === "page") : [];
  } catch {
    return null;
  }
}

function getBlockedLocalPorts() {
  const duetPort = Number(process.env.DUET_PORT || 4321);
  const ports = new Set([4321, CDP_PORT]);
  if (Number.isFinite(duetPort) && duetPort > 0) ports.add(duetPort);
  return ports;
}

function parseIpv4Octets(ip) {
  const parts = String(ip || "").split(".");
  if (parts.length !== 4) return null;
  const out = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out.push(n);
  }
  return out;
}

function parseIpv6Groups(rawIp) {
  let s = String(rawIp || "").toLowerCase().trim().replace(/^\[|\]$/g, "");
  const zoneIdx = s.indexOf("%");
  if (zoneIdx >= 0) s = s.slice(0, zoneIdx);
  if (!s.includes(":")) return null;
  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1) into two hex groups
  const lastColon = s.lastIndexOf(":");
  if (lastColon >= 0 && s.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4Octets(s.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    s = `${s.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && left.length + right.length >= 8) return null;
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  const rawGroups = [...left, ...Array(missing).fill("0"), ...right];
  if (rawGroups.length !== 8) return null;
  const groups = [];
  for (const g of rawGroups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  return groups;
}

function isBlockedIpv4Octets(octets, effPort) {
  if (!octets) return true;
  const [a, b, c, d] = octets;
  // Unspecified 0.0.0.0/8
  if (a === 0) return true;
  // Link-local / cloud metadata 169.254.0.0/16
  if (a === 169 && b === 254) return true;
  // Alibaba Cloud metadata 100.100.100.200
  if (a === 100 && b === 100 && c === 100 && d === 200) return true;
  // Loopback 127.0.0.0/8 on Duet / CDP ports
  if (a === 127 && getBlockedLocalPorts().has(effPort)) return true;
  return false;
}

function isBlockedResolvedAddress(rawIp, effPort) {
  const ip = String(rawIp || "").toLowerCase().trim().replace(/^\[|\]$/g, "");
  const zoneIdx = ip.indexOf("%");
  const cleanIp = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;
  const ipVer = net.isIP(cleanIp);
  if (ipVer === 4) {
    return isBlockedIpv4Octets(parseIpv4Octets(cleanIp), effPort);
  }
  if (ipVer === 6) {
    const g = parseIpv6Groups(cleanIp);
    if (!g) return true;
    const allZero = g.every((x) => x === 0);
    // Unspecified ::
    if (allZero) return true;
    // Loopback ::1 on Duet / CDP ports
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 1) {
      return getBlockedLocalPorts().has(effPort);
    }
    // Link-local fe80::/10
    if ((g[0] & 0xffc0) === 0xfe80) return true;
    // AWS IPv6 IMDS fd00:ec2::254
    if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 0x0254) {
      return true;
    }
    // IPv4-mapped IPv6 ::ffff:a.b.c.d
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
      return isBlockedIpv4Octets([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff], effPort);
    }
    // IPv4-compatible IPv6 ::a.b.c.d
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && (g[6] !== 0 || g[7] > 1)) {
      return isBlockedIpv4Octets([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff], effPort);
    }
    // NAT64 well-known prefix 64:ff9b::/96
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isBlockedIpv4Octets([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff], effPort);
    }
    return false;
  }
  return true;
}

const DNS_CACHE_TTL_MS = 10_000;
const dnsLookupCache = new Map();

async function lookupHostAddresses(host) {
  const now = Date.now();
  const cached = dnsLookupCache.get(host);
  if (cached && now - cached.ts < DNS_CACHE_TTL_MS) {
    return cached.addresses;
  }
  const records = await Promise.race([
    dns.promises.lookup(host, { all: true }),
    new Promise((_, reject) => setTimeout(() => reject(new Error("DNS timeout")), 4000)),
  ]);
  const addresses = Array.isArray(records) ? records.map((r) => String(r?.address || "")).filter(Boolean) : [];
  dnsLookupCache.set(host, { ts: now, addresses });
  return addresses;
}

function isObfuscatedIpHost(rawHost) {
  const h = String(rawHost || "").toLowerCase().replace(/\.+$/, "");
  if (!h) return false;
  if (/^\d+$/.test(h)) return true;
  if (h.startsWith("0x") || h.startsWith("0.") || h.startsWith("0177.") || h.startsWith("0251.")) return true;
  const parts = h.split(".");
  const allNumOrHex = parts.length > 0 && parts.every((p) => /^(0x[0-9a-f]+|\d+)$/.test(p));
  if (allNumOrHex) {
    if (parts.length < 4) return true;
    if (parts.some((p) => p.startsWith("0x") || (p.length > 1 && p.startsWith("0")))) return true;
  }
  return false;
}

function isIpv6MappedOrSpecial(host) {
  if (!host.includes(":")) return false;
  if (host === "::") return true;
  const g = parseIpv6Groups(host);
  if (!g) return true;
  // Block unspecified :: and non-canonical loopback
  if (g.every((x) => x === 0)) return true;
  const isLoopback = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 1;
  if (isLoopback) return host !== "::1";
  // Block link-local fe80::/10, deprecated site-local fec0::/10, and AWS IPv6 IMDS fd00:ec2::254
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
  if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 0x0254) {
    return true;
  }
  // Block all IPv4-mapped (::ffff:0:0/96), IPv4-translated (::ffff:0:0:0/96), and IPv4-compatible (::/96)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0) {
    if ((g[4] === 0 && g[5] === 0xffff) || (g[4] === 0xffff && g[5] === 0) || (g[4] === 0 && g[5] === 0)) {
      return true;
    }
  }
  if (host.includes(".")) return true;
  return false;
}

function isSafeNavigationUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  const rawMatch = trimmed.match(/^https?:\/\/([^/?#]+)/i);
  if (!rawMatch) return false;
  const rawAuth = rawMatch[1].toLowerCase();
  if (!rawAuth || rawAuth.includes("@")) return false;
  let rawHost = rawAuth;
  if (rawAuth.startsWith("[")) {
    const rb = rawAuth.indexOf("]");
    if (rb < 0) return false;
    rawHost = rawAuth.slice(1, rb);
  } else {
    const ci = rawAuth.indexOf(":");
    if (ci >= 0) rawHost = rawAuth.slice(0, ci);
  }
  rawHost = rawHost.replace(/\.+$/, "");
  if (!rawHost || isObfuscatedIpHost(rawHost) || isIpv6MappedOrSpecial(rawHost)) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (
    !host ||
    host === "0.0.0.0" ||
    host === "0" ||
    host === "::" ||
    host.endsWith(".localhost") ||
    host.startsWith("169.254.") ||
    host.includes("169.254.") ||
    host === "100.100.100.200" ||
    host === "metadata.google.internal" ||
    host.endsWith(".metadata.google.internal") ||
    host === "metadata.goog" ||
    host.endsWith(".metadata.goog") ||
    isObfuscatedIpHost(host) ||
    isIpv6MappedOrSpecial(host)
  ) {
    return false;
  }
  const effPort = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
  const isLoop = host === "localhost" || host === "127.0.0.1" || host.startsWith("127.") || host === "::1";
  if (isLoop && getBlockedLocalPorts().has(effPort)) {
    return false;
  }
  return true;
}

async function isSafeNavigationUrlAsync(rawUrl) {
  const res = await resolveSafeTargetForProxy(rawUrl);
  return res.ok;
}

async function resolveSafeTargetForProxy(rawUrl) {
  if (!isSafeNavigationUrl(rawUrl)) return { ok: false };
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    return { ok: false };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  const effPort = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
  if (!Number.isInteger(effPort) || effPort <= 0 || effPort > 65535) return { ok: false };
  if (net.isIP(host)) {
    if (isBlockedResolvedAddress(host, effPort)) return { ok: false };
    return { ok: true, ip: host, port: effPort, parsed };
  }
  if (host === "localhost") {
    if (isBlockedResolvedAddress("127.0.0.1", effPort)) return { ok: false };
    return { ok: true, ip: "127.0.0.1", port: effPort, parsed };
  }
  try {
    const addresses = await lookupHostAddresses(host);
    if (addresses.length === 0) return { ok: false };
    for (const addr of addresses) {
      if (isBlockedResolvedAddress(addr, effPort)) return { ok: false };
    }
    return { ok: true, ip: addresses[0], port: effPort, parsed };
  } catch {
    return { ok: false };
  }
}

function parseConnectAuthority(rawAuthority) {
  const s = String(rawAuthority || "").trim();
  if (!s) return null;
  let host = "";
  let portStr = "";
  if (s.startsWith("[")) {
    const rb = s.indexOf("]");
    if (rb < 0) return null;
    host = s.slice(1, rb);
    if (rb + 1 < s.length) {
      if (s[rb + 1] !== ":") return null;
      portStr = s.slice(rb + 2);
    }
  } else {
    const ci = s.lastIndexOf(":");
    if (ci >= 0) {
      host = s.slice(0, ci);
      portStr = s.slice(ci + 1);
    } else {
      host = s;
    }
  }
  const port = portStr ? Number(portStr) : 443;
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  const hostForUrl = host.includes(":") ? `[${host}]` : host;
  return { host, port, url: `https://${hostForUrl}:${port}/` };
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function isProxyPid(pid) {
  if (!isProcessAlive(pid)) return false;
  try {
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").toLowerCase();
    return cmdline.includes("duet-browser.mjs") && cmdline.includes("__egress_proxy");
  } catch {
    // Non-Linux fallback: trust liveness check when /proc is unavailable
    return process.platform !== "linux";
  }
}

function canConnectTcp(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    const done = (ok) => {
      try {
        sock.destroy();
      } catch {}
      resolve(ok);
    };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

function readProxyInfo() {
  try {
    if (!fs.existsSync(PROXY_FILE)) return null;
    const info = JSON.parse(fs.readFileSync(PROXY_FILE, "utf8"));
    if (!info || !Number.isInteger(info.pid) || !Number.isInteger(info.port) || info.port <= 0) {
      return null;
    }
    return info;
  } catch {
    return null;
  }
}

function stopEgressProxy() {
  try {
    const info = readProxyInfo();
    if (info && isProxyPid(info.pid)) {
      try {
        process.kill(info.pid, "SIGTERM");
      } catch {}
    }
  } catch {}
  try {
    fs.rmSync(PROXY_FILE, { force: true });
  } catch {}
}

async function isEgressProxyHealthy() {
  const info = readProxyInfo();
  if (!info || !isProxyPid(info.pid)) return false;
  return await canConnectTcp("127.0.0.1", info.port);
}

async function stopChromeProcess() {
  try {
    const ver = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/version`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (ver?.webSocketDebuggerUrl) {
      const cdp = new CdpSession(ver.webSocketDebuggerUrl);
      await Promise.race([
        (async () => {
          await cdp.connect();
          await cdp.send("Browser.close").catch(() => {});
        })(),
        new Promise((r) => setTimeout(r, 2_000)),
      ]);
      cdp.close();
    }
  } catch {}
  try {
    if (fs.existsSync(PID_FILE)) {
      const pid = Number(fs.readFileSync(PID_FILE, "utf8").trim());
      if (pid > 1) {
        let isChrome = false;
        try {
          const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").toLowerCase();
          isChrome = cmdline.includes("chrom") || cmdline.includes("brave") || cmdline.includes("edge");
        } catch {
          isChrome = process.platform !== "linux" && isProcessAlive(pid);
        }
        if (isChrome) {
          try {
            process.kill(-pid, "SIGTERM");
          } catch {
            try {
              process.kill(pid, "SIGTERM");
            } catch {}
          }
        }
      }
      fs.rmSync(PID_FILE, { force: true });
    }
  } catch {}
}

async function ensureEgressProxy() {
  const existing = readProxyInfo();
  if (existing && isProxyPid(existing.pid)) {
    if (await canConnectTcp("127.0.0.1", existing.port)) {
      return existing.port;
    }
  }
  stopEgressProxy();
  fs.mkdirSync(path.dirname(PROXY_FILE), { recursive: true });
  const scriptPath = fileURLToPath(import.meta.url);
  const child = spawn(process.execPath, [scriptPath, "__egress_proxy"], {
    detached: true,
    stdio: "ignore",
    env: process.env,
  });
  child.unref();

  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 75));
    const info = readProxyInfo();
    if (info && info.pid === child.pid && info.port > 0) {
      if (await canConnectTcp("127.0.0.1", info.port)) {
        return info.port;
      }
    }
  }
  try {
    if (child.pid) process.kill(child.pid, "SIGTERM");
  } catch {}
  throw new Error("Timed out starting Duet browser egress validation proxy");
}

function runEgressProxy() {
  const startedAt = Date.now();
  const server = http.createServer(async (req, res) => {
    let targetUrl = String(req.url || "");
    if (!/^https?:\/\//i.test(targetUrl)) {
      const hostHdr = String(req.headers.host || "").trim();
      if (!hostHdr) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Bad proxy request");
        return;
      }
      targetUrl = `http://${hostHdr}${targetUrl.startsWith("/") ? "" : "/"}${targetUrl}`;
    }
    const check = await resolveSafeTargetForProxy(targetUrl);
    if (!check.ok) {
      res.writeHead(403, { "Content-Type": "text/plain", Connection: "close" });
      res.end("Blocked by Duet browser egress guard");
      return;
    }
    const headers = { ...req.headers };
    delete headers["proxy-connection"];
    delete headers["proxy-authorization"];
    headers.host = check.parsed.host;
    const upReq = http.request(
      {
        host: check.ip,
        port: check.port,
        method: req.method,
        path: `${check.parsed.pathname || "/"}${check.parsed.search || ""}`,
        headers,
        timeout: 30_000,
      },
      (upRes) => {
        res.writeHead(upRes.statusCode || 502, upRes.headers);
        upRes.pipe(res);
      }
    );
    upReq.on("timeout", () => {
      upReq.destroy(new Error("Upstream timeout"));
    });
    upReq.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain", Connection: "close" });
      }
      res.end("Upstream connection failed");
    });
    req.on("error", () => upReq.destroy());
    req.pipe(upReq);
  });

  server.on("connect", async (req, clientSocket, head) => {
    const auth = parseConnectAuthority(req.url);
    if (!auth) {
      clientSocket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }
    const check = await resolveSafeTargetForProxy(auth.url);
    if (!check.ok) {
      clientSocket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = net.connect({ host: check.ip, port: check.port });
    const cleanup = () => {
      try {
        clientSocket.destroy();
      } catch {}
      try {
        upstream.destroy();
      } catch {}
    };
    upstream.once("connect", () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head && head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on("error", () => {
      try {
        clientSocket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
      } catch {}
      cleanup();
    });
    clientSocket.on("error", cleanup);
    clientSocket.on("close", () => {
      try {
        upstream.destroy();
      } catch {}
    });
    upstream.on("close", () => {
      try {
        clientSocket.destroy();
      } catch {}
    });
  });

  let shuttingDown = false;
  let watchdog = null;
  const shutdown = async (stopChrome = false) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (watchdog) clearInterval(watchdog);
    if (stopChrome) {
      try {
        await stopChromeProcess();
      } catch {}
    }
    try {
      const info = readProxyInfo();
      if (info && info.pid === process.pid) {
        fs.rmSync(PROXY_FILE, { force: true });
      }
    } catch {}
    try {
      server.close();
    } catch {}
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown(false));
  process.on("SIGINT", () => void shutdown(false));

  server.listen(0, "127.0.0.1", () => {
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    if (!port) {
      void shutdown(false);
      return;
    }
    try {
      fs.mkdirSync(path.dirname(PROXY_FILE), { recursive: true });
      const tmp = `${PROXY_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ pid: process.pid, port, ts: Date.now() }), { mode: 0o600 });
      fs.renameSync(tmp, PROXY_FILE);
    } catch {
      void shutdown(false);
    }
  });

  // Self-reap when Chrome exits or after 5 minutes of inactivity (closing Chrome too so it is not left pointing at a dead proxy).
  watchdog = setInterval(() => {
    if (shuttingDown) return;
    const now = Date.now();
    try {
      if (fs.existsSync(LAST_USED_FILE)) {
        const lastUsed = Number(fs.readFileSync(LAST_USED_FILE, "utf8").trim());
        if (Number.isFinite(lastUsed) && lastUsed > 0 && now - lastUsed > PROXY_IDLE_LIMIT_MS) {
          void shutdown(true);
          return;
        }
      }
    } catch {}
    if (now - startedAt > 15_000) {
      try {
        if (!fs.existsSync(PID_FILE)) {
          void shutdown(false);
          return;
        }
        const chromePid = Number(fs.readFileSync(PID_FILE, "utf8").trim());
        if (!isProcessAlive(chromePid)) {
          void shutdown(false);
          return;
        }
      } catch {
        void shutdown(false);
      }
    }
  }, 20_000);
  watchdog.unref();
}

async function acquireBrowserLock(timeoutMs = 15_000) {
  fs.mkdirSync(path.dirname(LOCK_FILE), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(LOCK_FILE, "wx", 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }));
      } finally {
        fs.closeSync(fd);
      }
      return;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      let stale = false;
      try {
        const stat = fs.statSync(LOCK_FILE);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          stale = true;
        } else {
          const parsed = JSON.parse(fs.readFileSync(LOCK_FILE, "utf8"));
          if (!parsed || !Number.isInteger(parsed.pid) || !isProcessAlive(parsed.pid)) {
            stale = true;
          }
        }
      } catch {
        stale = true;
      }
      if (stale) {
        try {
          fs.unlinkSync(LOCK_FILE);
        } catch {}
        continue;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("Timed out acquiring headless Chrome launch lock");
}

function releaseBrowserLock() {
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCK_FILE, "utf8"));
    if (parsed && parsed.pid === process.pid) {
      fs.unlinkSync(LOCK_FILE);
    }
  } catch {}
}

function isBlockedEvaluateExpression(expr) {
  const s = String(expr || "");
  if (!s) return false;
  const low = s.toLowerCase();
  // Block dangerous non-http schemes
  if (/\b(?:file|chrome|devtools|view-source):\/\//i.test(low)) return true;
  // Block cloud metadata endpoints and obfuscated IP literals
  if (
    low.includes("169.254.") ||
    low.includes("100.100.100.200") ||
    low.includes("metadata.google.internal") ||
    low.includes("metadata.goog") ||
    low.includes("fd00:ec2::254") ||
    low.includes("2130706433") ||
    low.includes("2852039166") ||
    low.includes("0x7f000001") ||
    low.includes("0xa9fea9fe") ||
    low.includes("0177.0.0.1")
  ) {
    return true;
  }
  // Block direct references to CDP inspection paths
  if (/\/(?:json\/(?:list|version|new|activate|close)|devtools\/(?:browser|page))\b/i.test(low)) {
    return true;
  }
  // Block explicit references to Duet or CDP ports
  for (const port of getBlockedLocalPorts()) {
    const portRe = new RegExp(`:${port}(?![0-9])`);
    if (portRe.test(low)) return true;
  }
  return false;
}

async function attachNavigationGuard(cdp) {
  await cdp
    .send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    })
    .catch(() => {});
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }).catch(() => {});
  cdp.on("Fetch.requestPaused", (p) => {
    const reqUrl = String(p?.request?.url || "");
    if (
      reqUrl.startsWith("data:") ||
      reqUrl.startsWith("blob:") ||
      reqUrl === "about:blank"
    ) {
      cdp.send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {});
      return;
    }
    isSafeNavigationUrlAsync(reqUrl)
      .then((ok) => {
        if (ok) {
          return cdp.send("Fetch.continueRequest", { requestId: p.requestId });
        }
        return cdp.send("Fetch.failRequest", {
          requestId: p.requestId,
          errorReason: "BlockedByClient",
        });
      })
      .catch(() => {
        cdp
          .send("Fetch.failRequest", {
            requestId: p.requestId,
            errorReason: "BlockedByClient",
          })
          .catch(() => {});
      });
  });
}

async function enforceCurrentPageSafe(cdp) {
  const res = await cdp.send("Runtime.evaluate", {
    expression: `location.href`,
    returnByValue: true,
  });
  const href = String(res?.result?.value || "").trim();
  if (!href || href === "about:blank") return href;
  const safe = await isSafeNavigationUrlAsync(href);
  if (!safe) {
    await cdp.send("Page.navigate", { url: "about:blank" }).catch(() => {});
    throw new Error(
      `Blocked page URL: current page navigated to disallowed target (${href.slice(0, 120)}); reset to about:blank`
    );
  }
  return href;
}

async function launchChromeProcess(chrome, noSandbox, proxyPort) {
  const args = [
    "--headless=new",
    ...(noSandbox ? ["--no-sandbox"] : []),
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-default-apps",
    "--mute-audio",
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    "--proxy-bypass-list=<-loopback>",
    "--host-resolver-rules=MAP metadata.google.internal ~NOTFOUND, MAP *.metadata.google.internal ~NOTFOUND, MAP metadata.goog ~NOTFOUND, MAP *.metadata.goog ~NOTFOUND",
    "--js-flags=--max-old-space-size=256",
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    "--window-size=1280,820",
    "about:blank",
  ];
  const child = spawn(chrome, args, { detached: true, stdio: "ignore" });
  if (child.pid) {
    try {
      fs.writeFileSync(PID_FILE, String(child.pid));
    } catch {}
  }
  child.unref();

  const waitSteps = 40;
  for (let i = 0; i < waitSteps; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const pages = await getPages();
    if (pages !== null && pages.length > 0) return pages;
  }
  return null;
}

function shouldDefaultNoSandbox() {
  if (process.env.DUET_BROWSER_NO_SANDBOX === "1" || process.env.DUET_CHROME_NO_SANDBOX === "1") {
    return true;
  }
  if (typeof process.getuid === "function" && process.getuid() === 0) return true;
  try {
    const val = fs.readFileSync("/proc/sys/kernel/unprivileged_userns_clone", "utf8").trim();
    if (val === "0") return true;
  } catch {}
  return false;
}

async function ensureChrome() {
  touchLastUsed();
  let pages = await getPages();
  if (pages !== null && (await isEgressProxyHealthy())) {
    return pages;
  }

  await acquireBrowserLock();
  try {
    pages = await getPages();
    if (pages !== null) {
      if (await isEgressProxyHealthy()) {
        return pages;
      }
      // Headless Chrome is still running against a dead/missing egress proxy; recycle both cleanly.
      await stopChromeProcess();
      stopEgressProxy();
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 100));
        if ((await getPages()) === null) break;
      }
    }

    const chrome = findChrome();
    if (!chrome) {
      throw new Error("No Chrome/Chromium binary found (install google-chrome or chromium)");
    }
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
    const proxyPort = await ensureEgressProxy();
    const useNoSandbox = shouldDefaultNoSandbox();
    pages = await launchChromeProcess(chrome, useNoSandbox, proxyPort);
    if (pages !== null) return pages;
    throw new Error(
      useNoSandbox
        ? "Timed out starting headless Chrome CDP server"
        : "Timed out starting sandboxed headless Chrome CDP server (set DUET_BROWSER_NO_SANDBOX=1 only if kernel user namespaces are disabled)"
    );
  } finally {
    releaseBrowserLock();
  }
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }
  rejectAllPending(reason) {
    const err = new Error(reason);
    for (const { reject } of this.pending.values()) {
      try {
        reject(err);
      } catch {}
    }
    this.pending.clear();
  }
  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      let settled = false;
      ws.addEventListener("open", () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });
      ws.addEventListener("error", (err) => {
        const msg = err?.message || "CDP WebSocket error";
        if (!settled) {
          settled = true;
          reject(new Error(msg));
        } else {
          this.closed = true;
          this.rejectAllPending(msg);
        }
      });
      ws.addEventListener("close", (ev) => {
        this.closed = true;
        const msg = `CDP WebSocket closed (code ${ev?.code ?? "unknown"})`;
        if (!settled) {
          settled = true;
          reject(new Error(msg));
        }
        this.rejectAllPending(msg);
      });
      ws.addEventListener("message", (ev) => {
        let msg;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        } else if (msg.method) {
          const arr = this.listeners.get(msg.method);
          if (arr) for (const fn of arr) fn(msg.params);
        }
      });
    });
  }
  on(method, fn) {
    const arr = this.listeners.get(method) || [];
    arr.push(fn);
    this.listeners.set(method, arr);
  }
  send(method, params = {}) {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP WebSocket is closed: ${method}`));
    }
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 20000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }
  close() {
    this.closed = true;
    this.rejectAllPending("CDP session closed");
    try {
      this.ws?.close();
    } catch {}
  }
}

function buildThemeCss(appearance) {
  const light = appearance === "light";
  return `<style id="__duet_preview_vars">
  :root {
    --background: ${light ? "#f5f5f7" : "#0c0c0d"};
    --foreground: ${light ? "#111318" : "#f2f2f3"};
    --card: ${light ? "#ffffff" : "#141417"};
    --card-foreground: ${light ? "#111318" : "#f2f2f3"};
    --popover: ${light ? "#ffffff" : "#141417"};
    --secondary: ${light ? "#eef0f4" : "#1d1d22"};
    --muted: ${light ? "#eef0f4" : "#1d1d22"};
    --muted-foreground: ${light ? "#64748b" : "#8e8e98"};
    --border: ${light ? "rgba(15,23,42,0.1)" : "rgba(255,255,255,0.09)"};
    --ring: ${light ? "#0284c7" : "#7dd3fc"};
    --primary: ${light ? "#111318" : "#f4f4f5"};
    --primary-foreground: ${light ? "#ffffff" : "#0c0c0d"};
    --accent: ${light ? "#0284c7" : "#7dd3fc"};
    --accent-foreground: ${light ? "#ffffff" : "#0b1220"};
    --destructive: ${light ? "#dc2626" : "#f87171"};
    --warning: ${light ? "#d97706" : "#fbbf24"};
    --success: ${light ? "#059669" : "#34d399"};
    --info: ${light ? "#0284c7" : "#7dd3fc"};
    --code-background: ${light ? "#f1f3f7" : "#111216"};
    --chart-1: ${light ? "#0284c7" : "#7dd3fc"};
    --chart-2: ${light ? "#059669" : "#34d399"};
    --chart-3: ${light ? "#d97706" : "#fbbf24"};
    --chart-4: ${light ? "#7c3aed" : "#c4b5fd"};
    --chart-5: ${light ? "#dc2626" : "#f87171"};
    --chart-6: ${light ? "#0e7490" : "#67e8f9"};
    --radius: 10px;
    --font-sans: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
    --font-mono: ui-monospace, "SFMono-Regular", Menlo, monospace;
    color-scheme: ${light ? "light" : "dark"};
  }
  html, body {
    background: var(--background);
    color: var(--foreground);
    font-family: var(--font-sans);
    margin: 0;
    padding: 8px;
    overflow-x: hidden;
  }
</style>`;
}

function parseFlags(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--") && i + 1 < argv.length) {
      out[a.slice(2)] = argv[i + 1];
      i++;
    } else {
      out._.push(a);
    }
  }
  return out;
}

async function openTargetPage(pages) {
  let target = pages.find((p) => p.url && !p.url.startsWith("devtools://")) || pages[0];
  if (!target) {
    target = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: "PUT" });
  }
  const cdp = new CdpSession(target.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Network.enable").catch(() => {});
  return { cdp, target };
}

function attachErrorListeners(cdp, bucket) {
  cdp.on("Runtime.consoleAPICalled", (p) => {
    if (p.type !== "error") return;
    const txt = (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ").trim();
    if (txt) bucket.push({ source: "console", message: txt, ts: Date.now() });
  });
  cdp.on("Runtime.exceptionThrown", (p) => {
    const txt = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "JS exception";
    bucket.push({ source: "exception", message: txt, ts: Date.now() });
  });
  cdp.on("Network.responseReceived", (p) => {
    const st = p.response?.status || 0;
    if (st >= 400) {
      bucket.push({
        source: "network",
        message: `HTTP ${st} ${p.response?.statusText || ""} — ${p.response?.url || ""}`.trim(),
        url: p.response?.url || "",
        ts: Date.now(),
      });
    }
  });
}

async function readPageErrors(cdp) {
  try {
    const r = await cdp.send("Runtime.evaluate", {
      expression: `Array.isArray(window.__duetErrors) ? window.__duetErrors.slice(-30) : []`,
      returnByValue: true,
    });
    return Array.isArray(r?.result?.value) ? r.result.value : [];
  } catch {
    return [];
  }
}

async function cmdHtmlPreview(flags) {
  const htmlPath = flags["html-file"] || flags.file || "";
  const outPng = flags.out || "";
  const width = Math.max(240, Math.min(1600, Number(flags.width || 728)));
  const appearance = flags.appearance === "light" ? "light" : "dark";
  if (!htmlPath || !fs.existsSync(htmlPath)) {
    throw new Error("html-preview requires --html-file <existing path>");
  }
  const rawHtml = fs.readFileSync(htmlPath, "utf8");
  const injected = buildThemeCss(appearance);
  let doc = rawHtml;
  if (/<head[^>]*>/i.test(doc)) {
    doc = doc.replace(/<head([^>]*)>/i, `<head$1>\n${injected}`);
  } else {
    doc = `<!doctype html><html><head><meta charset="utf-8" />${injected}</head><body>${doc}</body></html>`;
  }

  await ensureChrome();
  const created = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: "PUT" });
  const cdp = new CdpSession(created.webSocketDebuggerUrl);
  const consoleMessages = [];
  try {
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    // Block all outbound/internal/file network requests while rendering untrusted HTML previews,
    // without blocking data: / blob: schemes needed for inline images and canvas snapshots.
    await cdp.send("Network.enable").catch(() => {});
    await cdp
      .send("Network.setBlockedURLs", {
        urls: ["http://*", "https://*", "ws://*", "wss://*", "file://*", "ftp://*"],
      })
      .catch(() => {});
    await cdp
      .send("Network.emulateNetworkConditions", {
        offline: true,
        latency: 0,
        downloadThroughput: 0,
        uploadThroughput: 0,
      })
      .catch(() => {});
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }).catch(() => {});
    cdp.on("Fetch.requestPaused", (p) => {
      const reqUrl = String(p?.request?.url || "");
      if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:") || reqUrl === "about:blank") {
        cdp.send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {});
      } else {
        cdp.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }).catch(() => {});
      }
    });
    cdp.on("Runtime.consoleAPICalled", (p) => {
      const txt = (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
      if (txt) consoleMessages.push(`[${p.type || "log"}] ${txt}`);
    });
    cdp.on("Runtime.exceptionThrown", (p) => {
      const txt = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "JS exception";
      consoleMessages.push(`[error] ${txt}`);
    });

    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 100,
      deviceScaleFactor: 2,
      mobile: width <= 430,
    });
    const frameTree = await cdp.send("Page.getFrameTree");
    await cdp.send("Page.setDocumentContent", {
      frameId: frameTree.frameTree.frame.id,
      html: doc,
    });
    await new Promise((r) => setTimeout(r, 220));

    const evalRes = await cdp.send("Runtime.evaluate", {
      expression: `Math.max(document.body ? document.body.scrollHeight : 0, document.body ? Math.ceil(document.body.getBoundingClientRect().height) + 16 : 0, 80)`,
      returnByValue: true,
    });
    const contentHeight = Math.max(80, Math.min(2400, Math.ceil(Number(evalRes?.result?.value || 420))));
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: contentHeight,
      deviceScaleFactor: 2,
      mobile: width <= 430,
    });
    await new Promise((r) => setTimeout(r, 80));

    if (outPng) {
      const shot = await cdp.send("Page.captureScreenshot", {
        format: "png",
        clip: { x: 0, y: 0, width, height: contentHeight, scale: 1 },
      });
      fs.mkdirSync(path.dirname(outPng), { recursive: true });
      fs.writeFileSync(outPng, Buffer.from(shot.data, "base64"));
    }

    return {
      ok: true,
      width,
      contentHeight,
      screenshotPath: outPng,
      consoleMessages,
    };
  } finally {
    cdp.close();
    try {
      await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${created.id}`);
    } catch {}
  }
}

async function cmdStatus() {
  const pages = await getPages();
  if (pages === null) {
    return { ok: true, running: false, url: "", title: "", tabCount: 0 };
  }
  const active = pages[0];
  let safeUrl = active?.url || "";
  if (active?.webSocketDebuggerUrl) {
    const cdp = new CdpSession(active.webSocketDebuggerUrl);
    try {
      await cdp.connect();
      const checked = await enforceCurrentPageSafe(cdp);
      if (checked) safeUrl = checked;
    } finally {
      cdp.close();
    }
  } else if (safeUrl && safeUrl !== "about:blank") {
    const safe = await isSafeNavigationUrlAsync(safeUrl);
    if (!safe) {
      throw new Error(`Blocked page URL: current page navigated to disallowed target (${safeUrl.slice(0, 120)})`);
    }
  }
  return {
    ok: true,
    running: true,
    url: safeUrl,
    title: active?.title || "",
    tabCount: pages.length,
  };
}

async function cmdOpen(flags) {
  const url = flags.url || flags._[0] || "";
  if (!url) throw new Error("open requires --url <url>");
  if (!(await isSafeNavigationUrlAsync(url))) {
    throw new Error("Blocked URL: only http(s) URLs outside metadata and Duet loopback ports are allowed");
  }
  const pages = await ensureChrome();
  const { cdp } = await openTargetPage(pages);
  const liveErrs = [];
  attachErrorListeners(cdp, liveErrs);
  try {
    await attachNavigationGuard(cdp);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: ERROR_HOOK_SCRIPT }).catch(() => {});
    const loaded = new Promise((resolve) => {
      cdp.on("Page.loadEventFired", () => resolve());
      setTimeout(resolve, 6000);
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 820,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await cdp.send("Page.navigate", { url });
    await loaded;
    await new Promise((r) => setTimeout(r, 300));
    await enforceCurrentPageSafe(cdp);
    const pageErrs = await readPageErrors(cdp);
    const mergedErrs = appendErrors([], [...liveErrs, ...pageErrs]);
    saveStoredErrors(mergedErrs);
    const meta = await cdp.send("Runtime.evaluate", {
      expression: `({ url: location.href, title: document.title || "" })`,
      returnByValue: true,
    });
    let shotPath = flags.out || "";
    if (shotPath) {
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.mkdirSync(path.dirname(shotPath), { recursive: true });
      fs.writeFileSync(shotPath, Buffer.from(shot.data, "base64"));
    }
    return {
      ok: true,
      url: meta?.result?.value?.url || url,
      title: meta?.result?.value?.title || "",
      screenshotPath: shotPath,
      value: { errors: mergedErrs },
    };
  } finally {
    cdp.close();
  }
}

async function cmdErrors() {
  const pages = await getPages();
  const stored = loadStoredErrors();
  if (!pages || pages.length === 0) {
    return { ok: true, running: false, url: "", title: "", value: { errors: stored } };
  }
  const { cdp } = await openTargetPage(pages);
  try {
    await attachNavigationGuard(cdp);
    await enforceCurrentPageSafe(cdp);
    const pageErrs = await readPageErrors(cdp);
    const merged = appendErrors(stored, pageErrs);
    saveStoredErrors(merged);
    const meta = await cdp.send("Runtime.evaluate", {
      expression: `({ url: location.href, title: document.title || "" })`,
      returnByValue: true,
    });
    return {
      ok: true,
      running: true,
      url: meta?.result?.value?.url || "",
      title: meta?.result?.value?.title || "",
      value: { errors: merged },
    };
  } finally {
    cdp.close();
  }
}

async function cmdInspectAt(flags) {
  const rawTarget = String(flags.target || "0.5,0.5");
  const parts = rawTarget.split(",").map((s) => Number(s.trim()));
  const xPct = Math.max(0, Math.min(1, Number.isFinite(parts[0]) ? parts[0] : 0.5));
  const yPct = Math.max(0, Math.min(1, Number.isFinite(parts[1]) ? parts[1] : 0.5));
  const pages = await ensureChrome();
  const { cdp } = await openTargetPage(pages);
  try {
    await attachNavigationGuard(cdp);
    await enforceCurrentPageSafe(cdp);
    const evalRes = await cdp.send("Runtime.evaluate", {
      expression: `((xp, yp) => {
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 820;
        const px = Math.round(xp * vw);
        const py = Math.round(yp * vh);
        let el = document.elementFromPoint(px, py);
        if (!el) return { ok: false, error: "No element at point" };
        if (el.nodeType !== 1 && el.parentElement) el = el.parentElement;
        const cssPath = (node) => {
          const segs = [];
          let cur = node;
          for (let d = 0; cur && cur.nodeType === 1 && d < 4; d++) {
            let s = cur.tagName.toLowerCase();
            if (cur.id) { segs.unshift("#" + cur.id); break; }
            const cls = Array.from(cur.classList || []).filter((c) => !c.startsWith("duet-")).slice(0, 2);
            if (cls.length) s += "." + cls.join(".");
            segs.unshift(s);
            cur = cur.parentElement;
          }
          return segs.join(" > ");
        };
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return {
          ok: true,
          url: location.href,
          title: document.title || "",
          element: {
            tag: el.tagName.toLowerCase(),
            id: el.id || "",
            selector: cssPath(el),
            text: (el.innerText || el.getAttribute("aria-label") || el.value || "").trim().replace(/\\s+/g, " ").slice(0, 180),
            html: (el.outerHTML || "").slice(0, 360),
            rect: {
              xPct: Math.max(0, Math.min(1, r.left / vw)),
              yPct: Math.max(0, Math.min(1, r.top / vh)),
              wPct: Math.max(0.01, Math.min(1, r.width / vw)),
              hPct: Math.max(0.01, Math.min(1, r.height / vh)),
              width: Math.round(r.width),
              height: Math.round(r.height),
            },
            styles: {
              display: st.display,
              position: st.position,
              fontSize: st.fontSize,
              color: st.color,
              backgroundColor: st.backgroundColor,
              padding: st.padding,
              margin: st.margin,
              borderRadius: st.borderRadius,
            },
          },
        };
      })(${xPct}, ${yPct})`,
      returnByValue: true,
    });
    const info = evalRes?.result?.value;
    if (!info?.ok) {
      return { ok: false, error: info?.error || "Inspect failed" };
    }
    let shotPath = flags.out || "";
    if (shotPath) {
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.mkdirSync(path.dirname(shotPath), { recursive: true });
      fs.writeFileSync(shotPath, Buffer.from(shot.data, "base64"));
    }
    const pageErrs = await readPageErrors(cdp);
    const mergedErrs = appendErrors(loadStoredErrors(), pageErrs);
    saveStoredErrors(mergedErrs);
    return {
      ok: true,
      url: info.url || "",
      title: info.title || "",
      screenshotPath: shotPath,
      value: { element: info.element, errors: mergedErrs },
    };
  } finally {
    cdp.close();
  }
}

async function cmdSnapshot() {
  const pages = await ensureChrome();
  const { cdp } = await openTargetPage(pages);
  try {
    await attachNavigationGuard(cdp);
    await enforceCurrentPageSafe(cdp);
    const res = await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const els = Array.from(document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="tab"],[role="link"],[contenteditable="true"]'));
        const items = [];
        let n = 0;
        for (const el of els) {
          const r = el.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) continue;
          const st = getComputedStyle(el);
          if (st.visibility === 'hidden' || st.display === 'none') continue;
          n += 1;
          const ref = 'e' + n;
          el.setAttribute('data-duet-ref', ref);
          const tag = el.tagName.toLowerCase();
          const role = el.getAttribute('role') || (tag === 'input' ? 'input:' + (el.type || 'text') : tag);
          const label = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
          items.push('@' + ref + ' [' + role + '] ' + (label ? JSON.stringify(label) : ''));
          if (n >= 120) break;
        }
        const text = (document.body?.innerText || '').trim().replace(/\\n{3,}/g, '\\n\\n').slice(0, 4000);
        return { url: location.href, title: document.title || '', elements: items.join('\\n'), text };
      })()`,
      returnByValue: true,
    });
    return { ok: true, ...(res?.result?.value || {}) };
  } finally {
    cdp.close();
  }
}

async function cmdAction(cmd, flags) {
  const pages = await ensureChrome();
  const { cdp } = await openTargetPage(pages);
  try {
    await attachNavigationGuard(cdp);
    await enforceCurrentPageSafe(cdp);
    const target = flags.target || flags.selector || "";
    const value = flags.value || flags.text || "";
    const key = flags.key || "Enter";
    if (cmd === "press") {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key });
    } else if (cmd === "click" || cmd === "fill") {
      const res = await cdp.send("Runtime.evaluate", {
        expression: `((target, mode, val) => {
          let el = null;
          if (target.startsWith('@e')) {
            el = document.querySelector('[data-duet-ref="' + target.slice(1) + '"]');
          }
          if (!el) {
            try { el = document.querySelector(target); } catch {}
          }
          if (!el) {
            const low = target.toLowerCase();
            el = Array.from(document.querySelectorAll('a,button,input,textarea,[role="button"]')).find(e => (e.innerText || e.getAttribute('aria-label') || e.placeholder || '').toLowerCase().includes(low)) || null;
          }
          if (!el) return { ok: false, error: 'Element not found: ' + target };
          el.scrollIntoView({ block: 'center', inline: 'center' });
          if (mode === 'click') {
            el.click();
            return { ok: true, tag: el.tagName.toLowerCase(), text: (el.innerText || '').trim().slice(0, 60) };
          }
          el.focus();
          if ('value' in el) {
            el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          } else if (el.isContentEditable) {
            el.textContent = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }
          return { ok: true, tag: el.tagName.toLowerCase(), filled: val.length };
        })(${JSON.stringify(target)}, ${JSON.stringify(cmd)}, ${JSON.stringify(value)})`,
        returnByValue: true,
      });
      if (!res?.result?.value?.ok) {
        return { ok: false, error: res?.result?.value?.error || "Action failed" };
      }
    }
    await new Promise((r) => setTimeout(r, 250));
    await enforceCurrentPageSafe(cdp);
    const meta = await cdp.send("Runtime.evaluate", {
      expression: `({ url: location.href, title: document.title || "" })`,
      returnByValue: true,
    });
    let shotPath = flags.out || "";
    if (shotPath) {
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.mkdirSync(path.dirname(shotPath), { recursive: true });
      fs.writeFileSync(shotPath, Buffer.from(shot.data, "base64"));
    }
    return {
      ok: true,
      url: meta?.result?.value?.url || "",
      title: meta?.result?.value?.title || "",
      screenshotPath: shotPath,
    };
  } finally {
    cdp.close();
  }
}

async function cmdEvaluate(flags) {
  const expr = flags.expr || flags.expression || flags._[0] || "";
  if (!expr) throw new Error("evaluate requires --expr <javascript>");
  if (isBlockedEvaluateExpression(expr)) {
    throw new Error("Blocked expression: references to metadata endpoints, blocked schemes, or Duet/CDP ports are not allowed");
  }
  const pages = await ensureChrome();
  const { cdp } = await openTargetPage(pages);
  try {
    await attachNavigationGuard(cdp);
    await enforceCurrentPageSafe(cdp);
    const res = await cdp.send("Runtime.evaluate", {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    await enforceCurrentPageSafe(cdp);
    if (res?.exceptionDetails) {
      return {
        ok: false,
        error: res.exceptionDetails.exception?.description || res.exceptionDetails.text || "JS error",
      };
    }
    return { ok: true, value: res?.result?.value ?? null };
  } finally {
    cdp.close();
  }
}

async function cmdScreenshot(flags) {
  const outPng = flags.out || "";
  if (!outPng) throw new Error("screenshot requires --out <path.png>");
  const pages = await ensureChrome();
  const { cdp } = await openTargetPage(pages);
  try {
    await attachNavigationGuard(cdp);
    await enforceCurrentPageSafe(cdp);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(path.dirname(outPng), { recursive: true });
    fs.writeFileSync(outPng, Buffer.from(shot.data, "base64"));
    const meta = await cdp.send("Runtime.evaluate", {
      expression: `({ url: location.href, title: document.title || "" })`,
      returnByValue: true,
    });
    const pageErrs = await readPageErrors(cdp);
    const mergedErrs = appendErrors(loadStoredErrors(), pageErrs);
    saveStoredErrors(mergedErrs);
    return {
      ok: true,
      url: meta?.result?.value?.url || "",
      title: meta?.result?.value?.title || "",
      screenshotPath: outPng,
      value: { errors: mergedErrs },
    };
  } finally {
    cdp.close();
  }
}

async function cmdClose() {
  const pages = await getPages();
  const count = pages ? pages.length : 0;
  await stopChromeProcess();
  stopEgressProxy();
  try {
    fs.rmSync(LAST_USED_FILE, { force: true });
  } catch {}
  return { ok: true, closed: count, shutdown: true };
}

async function main() {
  const cmd = process.argv[2] || "status";
  if (cmd === "__egress_proxy") {
    runEgressProxy();
    return;
  }
  const flags = parseFlags(process.argv.slice(3));
  let res;
  if (cmd === "html-preview") res = await cmdHtmlPreview(flags);
  else if (cmd === "status") res = await cmdStatus();
  else if (cmd === "open") res = await cmdOpen(flags);
  else if (cmd === "snapshot") res = await cmdSnapshot();
  else if (cmd === "click" || cmd === "fill" || cmd === "press") res = await cmdAction(cmd, flags);
  else if (cmd === "evaluate") res = await cmdEvaluate(flags);
  else if (cmd === "screenshot") res = await cmdScreenshot(flags);
  else if (cmd === "inspect_at") res = await cmdInspectAt(flags);
  else if (cmd === "errors") res = await cmdErrors();
  else if (cmd === "close" || cmd === "stop") res = await cmdClose();
  else throw new Error(`Unknown command: ${cmd}`);
  process.stdout.write(JSON.stringify(res) + "\n");
  process.exit(0);
}

main().catch((err) => {
  process.stdout.write(JSON.stringify({ ok: false, error: err?.message || String(err) }) + "\n");
  process.exit(1);
});
