import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { ClaimPairingResponse, PairedHost, QrPairPayload } from "./types";

const HOSTS_KEY = "duet.connect.hosts.v1";
const ACTIVE_HOST_KEY = "duet.connect.activeHost.v1";

export async function loadPairedHosts(): Promise<{ hosts: PairedHost[]; activeId: string | null }> {
  try {
    const raw = await SecureStore.getItemAsync(HOSTS_KEY);
    const activeId = await SecureStore.getItemAsync(ACTIVE_HOST_KEY);
    const hosts = raw ? (JSON.parse(raw) as PairedHost[]) : [];
    return {
      hosts: Array.isArray(hosts) ? hosts : [],
      activeId: activeId || hosts[0]?.id || null,
    };
  } catch {
    return { hosts: [], activeId: null };
  }
}

export async function savePairedHosts(hosts: PairedHost[], activeId: string | null): Promise<void> {
  await SecureStore.setItemAsync(HOSTS_KEY, JSON.stringify(hosts));
  if (activeId) {
    await SecureStore.setItemAsync(ACTIVE_HOST_KEY, activeId);
  } else {
    await SecureStore.deleteItemAsync(ACTIVE_HOST_KEY);
  }
}

export function normalizeBaseUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, "");
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) {
    u = `http://${u}`;
  }
  return u;
}

export function parseQrOrDeepLink(raw: string): QrPairPayload | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const sanitizeUrls = (arr: unknown[]): string[] =>
    Array.from(
      new Set(
        arr
          .filter((x): x is string => typeof x === "string")
          .slice(0, 8)
          .map(normalizeBaseUrl)
          .filter((u) => {
            try {
              const p = new URL(u);
              return (p.protocol === "https:" || p.protocol === "http:") && !p.username && !p.password;
            } catch {
              return false;
            }
          }),
      ),
    );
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
  if (trimmed.startsWith("duet://pair")) {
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

async function probeUrl(url: string, timeoutMs = 2400): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();
  try {
    const res = await fetch(`${normalizeBaseUrl(url)}/api/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return Date.now() - start;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Races all candidate URLs (Tailscale IP, MagicDNS, Wi-Fi LAN, Tunnel URL)
 * and returns the fastest reachable endpoint + latency in ms.
 */
export async function pickReachableUrl(
  urls: string[],
): Promise<{ url: string; latencyMs: number } | null> {
  const unique = Array.from(new Set(urls.map(normalizeBaseUrl).filter(Boolean)));
  if (unique.length === 0) return null;

  const checks = await Promise.all(
    unique.map(async (url) => {
      const ms = await probeUrl(url);
      return ms !== null ? { url, latencyMs: ms } : null;
    }),
  );
  const ok = checks.filter((x): x is { url: string; latencyMs: number } => x !== null);
  if (ok.length === 0) return null;
  // Prefer TLS (https://) over cleartext http:// to prevent LAN/MITM downgrade
  ok.sort((a, b) => {
    const aTls = a.url.startsWith("https://") ? 0 : 1;
    const bTls = b.url.startsWith("https://") ? 0 : 1;
    if (aTls !== bTls) return aTls - bTls;
    return a.latencyMs - b.latencyMs;
  });
  return ok[0];
}

export async function claimPairingOnUrls(
  urls: string[],
  code: string,
  deviceName: string,
): Promise<PairedHost> {
  const reachable = await pickReachableUrl(urls);
  if (!reachable) {
    throw new Error(
      "Could not reach your desktop. Make sure Tailscale is on (or you're on the same Wi-Fi) and duet is running.",
    );
  }

  const res = await fetch(`${reachable.url}/api/connect/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: code.trim().toUpperCase(),
      device_name: deviceName.trim() || (Platform.OS === "ios" ? "iPhone" : "Android Phone"),
      platform: Platform.OS,
    }),
  });
  const data = (await res.json()) as ClaimPairingResponse;
  if (!res.ok || !data.ok || !data.token) {
    throw new Error(data.error || `Pairing failed (HTTP ${res.status})`);
  }

  const allUrls = Array.from(
    new Set([reachable.url, ...(data.urls ?? []), ...urls].map(normalizeBaseUrl).filter(Boolean)),
  ).slice(0, 8);
  const clientId = `host-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id: clientId,
    name: data.host_name || "duet host",
    deviceId: data.device_id,
    token: data.token,
    activeUrl: reachable.url,
    urls: allUrls,
    addedAt: Date.now(),
  };
}
