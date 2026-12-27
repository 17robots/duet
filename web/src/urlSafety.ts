/**
 * Shared URL validation helpers for safe external navigation, image loading,
 * and preview embedding.
 */

export function safeHttpUrl(raw: string | undefined | null): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  // Reject protocol-relative URLs (// and /\) and control characters
  if (/^\/[\\/]/.test(s) || /[\u0000-\u001f\u007f]/.test(s)) return null;
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isSafeHttpUrl(url: string | undefined | null): boolean {
  return safeHttpUrl(url) !== null;
}

/**
 * Validates URLs intended for <img> display or lightbox viewing:
 * allows http(s), blob:, same-origin relative /api/ paths, and raster data:image/*
 * (explicitly rejecting data:image/svg+xml and javascript:/data:text/html).
 */
export function safeImageUrl(raw: string | undefined | null): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (/[\u0000-\u001f\u007f]/.test(s)) return null;
  if (s.startsWith("/") && !/^\/[\\/]/.test(s)) return s;
  if (/^blob:/i.test(s)) return s;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon);/i.test(s)) {
    return s;
  }
  return safeHttpUrl(s);
}

export const SAFE_RASTER_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

export function isSafeRasterContentType(contentType: string | undefined | null): boolean {
  const normalized = (contentType || "").split(";")[0].trim().toLowerCase();
  return SAFE_RASTER_MIME_TYPES.has(normalized);
}

const SVG_OR_HTML_EXT_RE = /\.(?:svgz?|html?|xhtml)(?:$|[?#])/i;

export function isSvgOrHtmlPath(raw: string | undefined | null): boolean {
  const s = (raw || "").trim();
  if (!s) return false;
  if (SVG_OR_HTML_EXT_RE.test(s)) return true;
  try {
    const base = typeof window !== "undefined" ? window.location.origin : "http://localhost";
    const parsed = new URL(s, base);
    if (SVG_OR_HTML_EXT_RE.test(parsed.pathname)) return true;
    const qpPath = parsed.searchParams.get("path") || parsed.searchParams.get("file") || "";
    if (qpPath && SVG_OR_HTML_EXT_RE.test(qpPath)) return true;
  } catch {
    // Fallback to raw string regex already checked above
  }
  return false;
}

/**
 * Validates URLs safe to open in a top-level browser tab via window.open / <a target="_blank">.
 * Explicitly excludes data: (including SVG/HTML data URIs), javascript:, file:, etc.,
 * and blocks same-origin /api/files/raw URLs targeting SVG/HTML files to prevent same-origin XSS.
 */
export function safeExternalOpenUrl(raw: string | undefined | null): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (/[\u0000-\u001f\u007f]/.test(s)) return null;
  const checkSameOriginActiveContent = (resolved: URL): boolean => {
    if (typeof window !== "undefined" && resolved.origin === window.location.origin) {
      if (resolved.pathname.startsWith("/api/files/raw") && isSvgOrHtmlPath(resolved.toString())) {
        return false;
      }
      if (resolved.pathname.startsWith("/api/uploads/") && isSvgOrHtmlPath(resolved.pathname)) {
        return false;
      }
    }
    return true;
  };
  if (s.startsWith("/") && !/^\/[\\/]/.test(s)) {
    try {
      const resolved = new URL(s, window.location.origin);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
      if (resolved.origin !== window.location.origin) return null;
      if (!checkSameOriginActiveContent(resolved)) return null;
      return resolved.toString();
    } catch {
      return null;
    }
  }
  const httpUrl = safeHttpUrl(s);
  if (!httpUrl) return null;
  try {
    const parsed = new URL(httpUrl);
    if (!checkSameOriginActiveContent(parsed)) return null;
  } catch {
    return null;
  }
  return httpUrl;
}

export function safeCssColor(raw: string | undefined | null): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return s;
  if (/^(?:rgb|hsl)a?\(\s*[0-9.%\s,/+-]+\)$/.test(s)) return s;
  if (/^var\(--[a-zA-Z0-9_-]+\)$/.test(s)) return s;
  return null;
}

function normalizedOriginPort(u: URL): string {
  if (u.port) return u.port;
  return u.protocol === "https:" ? "443" : u.protocol === "http:" ? "80" : "";
}

export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h.endsWith(".localhost");
}

function sameOriginOrLoopbackPort(a: URL, b: URL): boolean {
  if (a.protocol !== b.protocol) return false;
  if (normalizedOriginPort(a) !== normalizedOriginPort(b)) return false;
  if (a.hostname.toLowerCase() === b.hostname.toLowerCase()) return true;
  return isLoopbackHost(a.hostname) && isLoopbackHost(b.hostname);
}

/**
 * Returns true if `parsed` points to Duet's own origin (matching either `windowHref` or
 * `targetUrl`), normalizing default ports (80/443) and treating all loopback hostnames
 * (`127.0.0.1`, `localhost`, `[::1]`, `*.localhost`) on the same port as equivalent.
 */
export function isDuetOriginUrl(
  parsed: URL,
  windowHref: string | null = typeof window !== "undefined" ? window.location.href : null,
  targetUrl: string | null = null,
): boolean {
  if (windowHref) {
    try {
      if (sameOriginOrLoopbackPort(parsed, new URL(windowHref))) {
        return true;
      }
    } catch {
      // ignore invalid windowHref
    }
  }
  if (targetUrl) {
    try {
      if (sameOriginOrLoopbackPort(parsed, new URL(targetUrl))) {
        return true;
      }
    } catch {
      // ignore invalid targetUrl
    }
  }
  return false;
}
