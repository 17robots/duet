import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { ClaimPairingResponse, PairedHost, QrPairPayload } from "./types";

const LEGACY_HOSTS_KEY = "duet.connect.hosts.v1";
const LEGACY_HOSTS_META_KEY = "duet.connect.hosts.meta.v2";
const HOST_IDS_KEY = "duet.connect.hostIds.v3";
const ACTIVE_HOST_KEY = "duet.connect.activeHost.v1";

const TOKEN_STORE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

interface StoredHostMeta {
  id: string;
  hostId?: string;
  name: string;
  deviceId: string;
  activeUrl: string;
  urls: string[];
  addedAt: number;
}

function safeStoreId(hostId: string): string {
  return hostId.replace(/[^A-Za-z0-9._-]/g, "_");
}

function hostTokenKey(hostId: string): string {
  return `duet.host.tok.${safeStoreId(hostId)}`;
}

function legacyHostTokenKey(hostId: string): string {
  return `duet.host.token.${safeStoreId(hostId)}`;
}

function hostMetaKey(hostId: string): string {
  return `duet.host.meta.${safeStoreId(hostId)}`;
}

const preservedUnreadableHostIds = new Set<string>();
const explicitlyDeletedHostIds = new Set<string>();
let hostIdsReadFailed = false;

async function safeGetItem(
  key: string,
  opts?: SecureStore.SecureStoreOptions,
): Promise<{ value: string | null; failed: boolean }> {
  try {
    const value = opts
      ? await SecureStore.getItemAsync(key, opts)
      : await SecureStore.getItemAsync(key);
    return { value, failed: false };
  } catch {
    return { value: null, failed: true };
  }
}

export async function deleteHostData(hostId: string): Promise<void> {
  if (!hostId) return;
  preservedUnreadableHostIds.delete(hostId);
  explicitlyDeletedHostIds.add(hostId);
  await Promise.all([
    SecureStore.deleteItemAsync(hostTokenKey(hostId), TOKEN_STORE_OPTS).catch(() => {}),
    SecureStore.deleteItemAsync(legacyHostTokenKey(hostId), TOKEN_STORE_OPTS).catch(() => {}),
    SecureStore.deleteItemAsync(hostMetaKey(hostId), TOKEN_STORE_OPTS).catch(() => {}),
  ]);
}

export async function deleteHostToken(hostId: string): Promise<void> {
  await deleteHostData(hostId);
}

async function readHostToken(hostId: string): Promise<{ token: string | null; failed: boolean }> {
  const cur = await safeGetItem(hostTokenKey(hostId), TOKEN_STORE_OPTS);
  if (cur.value) return { token: cur.value, failed: false };
  const leg = await safeGetItem(legacyHostTokenKey(hostId), TOKEN_STORE_OPTS);
  if (leg.value) return { token: leg.value, failed: false };
  return { token: null, failed: cur.failed || leg.failed };
}

export async function loadPairedHosts(): Promise<{ hosts: PairedHost[]; activeId: string | null }> {
  try {
    let idsRes = await safeGetItem(HOST_IDS_KEY, TOKEN_STORE_OPTS);
    if (idsRes.failed) {
      idsRes = await safeGetItem(HOST_IDS_KEY);
    }
    let activeRes = await safeGetItem(ACTIVE_HOST_KEY, TOKEN_STORE_OPTS);
    if (activeRes.failed) {
      activeRes = await safeGetItem(ACTIVE_HOST_KEY);
    }
    const idsRaw = idsRes.value;
    const activeId = activeRes.value;
    hostIdsReadFailed = idsRes.failed;

    if (idsRaw) {
      const ids = JSON.parse(idsRaw) as string[];
      if (Array.isArray(ids)) {
        const hydrated = await Promise.all(
          ids
            .filter((id): id is string => typeof id === "string" && id.length > 0)
            .map(async (id): Promise<PairedHost | null> => {
              const [metaRes, tokRes] = await Promise.all([
                safeGetItem(hostMetaKey(id), TOKEN_STORE_OPTS),
                readHostToken(id),
              ]);
              if (metaRes.failed || tokRes.failed) {
                preservedUnreadableHostIds.add(id);
                return null;
              }
              if (!metaRes.value || !tokRes.token) return null;
              try {
                const m = JSON.parse(metaRes.value) as StoredHostMeta;
                if (!m || typeof m.activeUrl !== "string") return null;
                preservedUnreadableHostIds.delete(id);
                return {
                  id: m.id || id,
                  hostId: typeof m.hostId === "string" && m.hostId ? m.hostId : undefined,
                  name: m.name || "duet host",
                  deviceId: m.deviceId || "",
                  token: tokRes.token,
                  activeUrl: m.activeUrl,
                  urls: Array.isArray(m.urls) ? m.urls : [m.activeUrl],
                  addedAt: typeof m.addedAt === "number" ? m.addedAt : Date.now(),
                };
              } catch {
                return null;
              }
            }),
        );
        const hosts = hydrated.filter((h): h is PairedHost => h !== null);
        return {
          hosts,
          activeId: activeId && hosts.some((h) => h.id === activeId) ? activeId : hosts[0]?.id || null,
        };
      }
    }

    // Seamless migration from v2 combined-meta key (duet.connect.hosts.meta.v2)
    const v2MetaRaw = await SecureStore.getItemAsync(LEGACY_HOSTS_META_KEY).catch(() => null);
    if (v2MetaRaw) {
      const parsed = JSON.parse(v2MetaRaw) as StoredHostMeta[];
      if (Array.isArray(parsed)) {
        const hydrated = await Promise.all(
          parsed
            .filter((m): m is StoredHostMeta => Boolean(m && typeof m.id === "string" && typeof m.activeUrl === "string"))
            .map(async (m): Promise<PairedHost | null> => {
              const tokRes = await readHostToken(m.id);
              if (tokRes.failed) {
                preservedUnreadableHostIds.add(m.id);
                return null;
              }
              if (!tokRes.token) return null;
              return {
                id: m.id,
                hostId: typeof m.hostId === "string" && m.hostId ? m.hostId : undefined,
                name: m.name || "duet host",
                deviceId: m.deviceId || "",
                token: tokRes.token,
                activeUrl: m.activeUrl,
                urls: Array.isArray(m.urls) ? m.urls : [m.activeUrl],
                addedAt: typeof m.addedAt === "number" ? m.addedAt : Date.now(),
              };
            }),
        );
        const hosts = hydrated.filter((h): h is PairedHost => h !== null);
        const resolvedActive =
          activeId && hosts.some((h) => h.id === activeId) ? activeId : hosts[0]?.id || null;
        if (hosts.length > 0 && preservedUnreadableHostIds.size === 0) {
          try {
            await savePairedHosts(hosts, resolvedActive);
            await SecureStore.deleteItemAsync(LEGACY_HOSTS_META_KEY).catch(() => {});
            await Promise.all(
              hosts.map((h) => SecureStore.deleteItemAsync(legacyHostTokenKey(h.id), TOKEN_STORE_OPTS).catch(() => {})),
            );
          } catch {
            // Keep v2 keys intact if migration write fails
          }
        }
        return { hosts, activeId: resolvedActive };
      }
    }

    // Seamless migration from legacy single-key storage (duet.connect.hosts.v1)
    const legacyRaw = await SecureStore.getItemAsync(LEGACY_HOSTS_KEY).catch(() => null);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw) as PairedHost[];
      const hosts = Array.isArray(legacyParsed)
        ? legacyParsed.filter((h): h is PairedHost => Boolean(h && h.id && h.token && h.activeUrl))
        : [];
      const resolvedActive =
        activeId && hosts.some((h) => h.id === activeId) ? activeId : hosts[0]?.id || null;
      if (hosts.length > 0) {
        try {
          await savePairedHosts(hosts, resolvedActive);
          await SecureStore.deleteItemAsync(LEGACY_HOSTS_KEY).catch(() => {});
        } catch {
          // Keep legacy key intact if migration write fails so tokens are never lost
        }
      }
      return { hosts, activeId: resolvedActive };
    }

    return { hosts: [], activeId: null };
  } catch {
    hostIdsReadFailed = true;
    return { hosts: [], activeId: null };
  }
}

export async function savePairedHosts(hosts: PairedHost[], activeId: string | null): Promise<void> {
  const mergedIds = new Set<string>(hosts.map((h) => h.id));
  for (const h of hosts) {
    preservedUnreadableHostIds.delete(h.id);
    explicitlyDeletedHostIds.delete(h.id);
  }
  for (const id of preservedUnreadableHostIds) {
    if (!explicitlyDeletedHostIds.has(id)) {
      mergedIds.add(id);
    }
  }
  if (hostIdsReadFailed) {
    const existingRes = await safeGetItem(HOST_IDS_KEY, TOKEN_STORE_OPTS);
    if (!existingRes.failed) {
      hostIdsReadFailed = false;
      if (existingRes.value) {
        try {
          const parsed = JSON.parse(existingRes.value) as unknown;
          if (Array.isArray(parsed)) {
            for (const id of parsed) {
              if (typeof id === "string" && id && !explicitlyDeletedHostIds.has(id)) {
                mergedIds.add(id);
              }
            }
          }
        } catch {}
      }
    }
  }
  const ids = Array.from(mergedIds);

  await Promise.all(
    hosts.map(async (h) => {
      const meta: StoredHostMeta = {
        id: h.id,
        hostId: h.hostId,
        name: h.name,
        deviceId: h.deviceId,
        activeUrl: h.activeUrl,
        urls: h.urls,
        addedAt: h.addedAt,
      };
      await SecureStore.setItemAsync(hostMetaKey(h.id), JSON.stringify(meta), TOKEN_STORE_OPTS);
      if (h.token) {
        await SecureStore.setItemAsync(hostTokenKey(h.id), h.token, TOKEN_STORE_OPTS);
      }
    }),
  );
  await SecureStore.setItemAsync(HOST_IDS_KEY, JSON.stringify(ids), TOKEN_STORE_OPTS);
  if (activeId) {
    await SecureStore.setItemAsync(ACTIVE_HOST_KEY, activeId, TOKEN_STORE_OPTS);
  } else {
    await SecureStore.deleteItemAsync(ACTIVE_HOST_KEY, TOKEN_STORE_OPTS).catch(() => {});
  }
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return null;
  return [a, b, c, d];
}

function isIpv4TailscaleOrLoopback(host: string): boolean {
  const ip = parseIpv4Octets(host);
  if (!ip) return false;
  const [a, b] = ip;
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale CGNAT 100.64.0.0/10
  return false;
}

function isIpv4Rfc1918(host: string): boolean {
  const ip = parseIpv4Octets(host);
  if (!ip) return false;
  const [a, b] = ip;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  return false;
}

function isIpv4PrivateOrTailscaleOrLoopback(host: string): boolean {
  const ip = parseIpv4Octets(host);
  if (!ip) return false;
  const [a, b] = ip;
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 10) return true; // RFC1918 10.0.0.0/8
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local
  return false;
}

export function isTailscaleOrLoopbackHostname(rawHostname: string): boolean {
  const h = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return false;
  if (h === "localhost" || h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
  if (isIpv4TailscaleOrLoopback(h)) return true;
  if (h.endsWith(".ts.net")) return true;
  return false;
}

export function isTailscaleOrLoopbackUrl(rawUrl: string): boolean {
  try {
    const p = new URL(rawUrl);
    return isTailscaleOrLoopbackHostname(p.hostname);
  } catch {
    return false;
  }
}

export function isRfc1918LanUrl(rawUrl: string): boolean {
  try {
    const p = new URL(rawUrl);
    const h = p.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
    return isIpv4Rfc1918(h);
  } catch {
    return false;
  }
}

export function isLocalOrPrivateHostname(rawHostname: string): boolean {
  const h = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return false;
  if (h === "localhost" || h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
  if (isIpv4PrivateOrTailscaleOrLoopback(h)) return true;
  if (h.endsWith(".local") || h.endsWith(".lan") || h.endsWith(".home.arpa") || h.endsWith(".ts.net")) {
    return true;
  }
  // IPv6 ULA (fc00::/7) and link-local (fe80::/10)
  if (/^(?:fc|fd)[0-9a-f]{2}:/i.test(h) || /^fe[89ab][0-9a-f]:/i.test(h)) {
    return true;
  }
  return false;
}

export function isPrivateOrTailscaleUrl(rawUrl: string): boolean {
  try {
    const p = new URL(rawUrl);
    return isLocalOrPrivateHostname(p.hostname);
  } catch {
    return false;
  }
}

export function isLoopbackHostname(rawHostname: string): boolean {
  const h = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return false;
  if (h === "localhost" || h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
  const ip = parseIpv4Octets(h);
  return Boolean(ip && ip[0] === 127);
}

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const p = new URL(rawUrl);
    return isLoopbackHostname(p.hostname);
  } catch {
    return false;
  }
}

function originOfUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin.toLowerCase();
  } catch {
    return "";
  }
}

/** True when sending secrets over cleartext http:// to any non-loopback host (including CGNAT/Tailscale HTTP). */
export function isInsecureSecretTransport(rawUrl: string): boolean {
  try {
    const p = new URL(rawUrl);
    return p.protocol !== "https:" && !isLoopbackHostname(p.hostname);
  } catch {
    return true;
  }
}

/** True only when transport is TLS (https://) or loopback (127.0.0.0/8, ::1, localhost). */
export function isEncryptedTransport(rawUrl: string): boolean {
  return !isInsecureSecretTransport(rawUrl);
}

export function normalizeBaseUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, "");
  if (!u) return "";

  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) {
    if (!/^https?:\/\//i.test(u)) return "";
  } else {
    // Reject embedded credentials before adding scheme
    const authority = u.split("/")[0] || "";
    if (authority.includes("@")) return "";
    // Extract hostname without port (preserving IPv6 brackets)
    const hostPart = authority.startsWith("[")
      ? authority.slice(0, authority.indexOf("]") + 1)
      : authority.split(":")[0];
    const scheme = isLocalOrPrivateHostname(hostPart) ? "http://" : "https://";
    u = `${scheme}${u}`;
  }

  try {
    const p = new URL(u);
    if (p.protocol !== "https:" && p.protocol !== "http:") return "";
    if (p.username || p.password) return "";
    if (!p.hostname) return "";
    const cleanPath = p.pathname.replace(/\/+$/, "");
    return `${p.origin}${cleanPath}`;
  } catch {
    return "";
  }
}

export function sanitizeUrls(arr: unknown[]): string[] {
  return Array.from(
    new Set(
      arr
        .filter((x): x is string => typeof x === "string")
        .map(normalizeBaseUrl)
        .filter(Boolean),
    ),
  ).slice(0, 8);
}

export function parseQrOrDeepLink(raw: string): QrPairPayload | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as QrPairPayload;
      if (obj && (obj.app === undefined || obj.app === "duet") && typeof obj.code === "string" && Array.isArray(obj.urls)) {
        const code = obj.code.trim();
        const urls = sanitizeUrls(obj.urls);
        if (!code || urls.length === 0) return null;
        return {
          v: obj.v ?? 1,
          app: "duet",
          name: (typeof obj.name === "string" ? obj.name.trim() : "") || "duet host",
          code,
          urls,
        };
      }
    } catch {
      return null;
    }
  }
  if (/^duet:\/\/pair(?:\?|$)/i.test(trimmed)) {
    try {
      const qIdx = trimmed.indexOf("?");
      if (qIdx < 0) return null;
      const params = new URLSearchParams(trimmed.slice(qIdx + 1));
      const code = (params.get("code") || "").trim();
      const rawUrls = (params.get("urls") || params.get("url") || "").trim();
      const urls = sanitizeUrls(rawUrls.split(","));
      const name = (params.get("name") || "duet host").trim();
      if (!code || urls.length === 0) return null;
      return { v: 1, app: "duet", name, code, urls };
    } catch {
      return null;
    }
  }
  return null;
}

interface ProbeResult {
  latencyMs: number;
  hostId?: string;
}

async function probeUrl(
  url: string,
  expectedHostId?: string,
  timeoutMs = 2400,
): Promise<ProbeResult | null> {
  const clean = normalizeBaseUrl(url);
  if (!clean) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();
  try {
    const res = await fetch(`${clean}/api/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct && !ct.includes("application/json") && !ct.includes("+json")) {
      return null;
    }
    const raw = await res.text();
    let data: { ok?: unknown; service?: unknown; host_id?: unknown } | null = null;
    try {
      data = JSON.parse(raw) as { ok?: unknown; service?: unknown; host_id?: unknown };
    } catch {
      return null;
    }
    if (!data || data.ok !== true || data.service !== "duet") {
      return null;
    }
    const respHostId =
      typeof data.host_id === "string" && data.host_id.trim() ? data.host_id.trim() : undefined;
    if (expectedHostId && respHostId !== expectedHostId) {
      return null;
    }
    return { latencyMs: Date.now() - start, hostId: respHostId };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface PickReachableUrlOptions {
  allowCleartextFallback?: boolean;
  allowCleartextDowngrade?: boolean;
  currentUrl?: string;
  expectedHostId?: string;
  /** Keep `currentUrl` when it is reachable at the same security rank instead of flapping to another URL that answered 1ms faster. */
  preferCurrentUrl?: boolean;
}

/**
 * Races candidate URLs and returns the fastest reachable, verified duet endpoint + latency in ms.
 * - Never silently downgrades a host with https:// endpoints to cleartext http:// (even over Tailscale CGNAT/.ts.net)
 *   without explicit consent (`allowCleartextFallback` / `allowCleartextDowngrade`).
 * - Never fails over across different origins when `currentUrl` is set without `expectedHostId` pinning.
 */
export async function pickReachableUrl(
  urls: string[],
  opts?: PickReachableUrlOptions,
): Promise<{ url: string; latencyMs: number; hostId?: string } | null> {
  const unique = sanitizeUrls(urls);
  if (unique.length === 0) return null;

  const hasHttps =
    unique.some((u) => /^https:\/\//i.test(u)) ||
    Boolean(opts?.currentUrl && /^https:\/\//i.test(opts.currentUrl.trim()));
  const allowCleartext = Boolean(opts?.allowCleartextFallback ?? opts?.allowCleartextDowngrade);
  let candidates =
    hasHttps && !allowCleartext
      ? unique.filter((u) => /^https:\/\//i.test(u) || isLoopbackUrl(u))
      : unique;

  // Do not fail over across different origins without host_id pinning
  if (opts?.currentUrl && !opts?.expectedHostId) {
    const curOrigin = originOfUrl(opts.currentUrl);
    if (curOrigin) {
      candidates = candidates.filter((u) => originOfUrl(u) === curOrigin);
    }
  }
  if (candidates.length === 0) return null;

  type ReachableCandidate = { url: string; latencyMs: number; hostId?: string };
  const checks = await Promise.all(
    candidates.map(async (url): Promise<ReachableCandidate | null> => {
      const probed = await probeUrl(url, opts?.expectedHostId);
      return probed !== null ? { url, latencyMs: probed.latencyMs, hostId: probed.hostId } : null;
    }),
  );
  const ok = checks.filter((x): x is ReachableCandidate => x !== null);
  if (ok.length === 0) return null;
  // Prefer TLS (https://) over loopback over other http://
  const rankOf = (u: string) => (u.startsWith("https://") ? 0 : isLoopbackUrl(u) ? 1 : 2);
  ok.sort((a, b) => {
    const aRank = rankOf(a.url);
    const bRank = rankOf(b.url);
    if (aRank !== bRank) return aRank - bRank;
    return a.latencyMs - b.latencyMs;
  });
  if (opts?.preferCurrentUrl && opts.currentUrl) {
    const cleanCur = opts.currentUrl.trim().replace(/\/+$/, "");
    const curMatch = ok.find((c) => c.url === cleanCur);
    if (curMatch && rankOf(curMatch.url) === rankOf(ok[0].url)) {
      return curMatch;
    }
  }
  return ok[0];
}

export async function claimPairingOnUrls(
  urls: string[],
  code: string,
  deviceName: string,
): Promise<PairedHost> {
  const cleanCandidateUrls = sanitizeUrls(urls);
  const hasHttpsCandidate = cleanCandidateUrls.some((u) => /^https:\/\//i.test(u));
  const reachable = await pickReachableUrl(cleanCandidateUrls, {
    allowCleartextFallback: !hasHttpsCandidate,
  });
  if (!reachable) {
    throw new Error(
      "Could not reach your desktop. Make sure Tailscale is on (or you're on the same Wi-Fi) and duet is running.",
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  let res: Response;
  try {
    res = await fetch(`${reachable.url}/api/connect/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        code: code.trim().toUpperCase(),
        device_name: deviceName.trim() || (Platform.OS === "ios" ? "iPhone" : "Android Phone"),
        platform: Platform.OS,
      }),
    });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error("Pairing request timed out after 12s.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  const rawText = await res.text();
  let data: Partial<ClaimPairingResponse> | null = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText) as Partial<ClaimPairingResponse>;
    } catch {
      data = null;
    }
  }
  if (!res.ok || !data?.ok || !data.token) {
    throw new Error(
      data?.error || rawText.trim().slice(0, 140) || `Pairing failed (HTTP ${res.status})`,
    );
  }

  const hostId =
    (typeof data.host_id === "string" && data.host_id.trim()) || reachable.hostId || undefined;
  const confirmedOrigins = new Set(cleanCandidateUrls.map(originOfUrl).filter(Boolean));
  const requireHttps = hasHttpsCandidate || /^https:\/\//i.test(reachable.url);
  const serverUrls = sanitizeUrls(Array.isArray(data.urls) ? data.urls : []).filter((u) => {
    // Never let server-returned failover URLs downgrade an HTTPS pairing to cleartext HTTP
    if (requireHttps && !/^https:\/\//i.test(u) && !isLoopbackUrl(u)) {
      return false;
    }
    const orig = originOfUrl(u);
    if (orig && confirmedOrigins.has(orig)) return true;
    // Only accept additional server-injected origins when host_id pinning is available
    // and the URL is a private/Tailscale/loopback address (not arbitrary public origins).
    return Boolean(hostId) && isPrivateOrTailscaleUrl(u);
  });
  const allUrls = sanitizeUrls([reachable.url, ...serverUrls, ...cleanCandidateUrls]);
  const clientId = `host-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id: clientId,
    hostId,
    name: data.host_name || "duet host",
    deviceId: data.device_id || "",
    token: data.token,
    activeUrl: reachable.url,
    urls: allUrls,
    addedAt: Date.now(),
  };
}
