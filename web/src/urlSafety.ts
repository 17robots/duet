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

/**
 * Validates URLs safe to open in a top-level browser tab via window.open / <a target="_blank">.
 * Explicitly excludes data: (including SVG/HTML data URIs), javascript:, file:, etc.
 */
export function safeExternalOpenUrl(raw: string | undefined | null): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (/[\u0000-\u001f\u007f]/.test(s)) return null;
  if (s.startsWith("/") && !/^\/[\\/]/.test(s)) {
    try {
      const resolved = new URL(s, window.location.origin);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
      if (resolved.origin !== window.location.origin) return null;
      return resolved.toString();
    } catch {
      return null;
    }
  }
  return safeHttpUrl(s);
}

export function safeCssColor(raw: string | undefined | null): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return s;
  if (/^(?:rgb|hsl)a?\(\s*[0-9.%\s,/+-]+\)$/.test(s)) return s;
  if (/^var\(--[a-zA-Z0-9_-]+\)$/.test(s)) return s;
  return null;
}
