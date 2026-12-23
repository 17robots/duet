import { Show, createEffect, createSignal, onCleanup } from "solid-js";
import type { JSX } from "@solidjs/web";
import { fetchAuthorizedBlobUrl, getApiTarget, needsAuthorizedFetch, resolveAssetUrl } from "./api";

export interface AuthorizedImageProps {
  src: string;
  alt?: string;
  class?: string;
  style?: string | JSX.CSSProperties;
  loading?: "eager" | "lazy";
  decoding?: "async" | "sync" | "auto";
  fallback?: JSX.Element;
}

function shouldBlobFetchImage(rawUrl: string): boolean {
  if (needsAuthorizedFetch(rawUrl)) return true;
  if (!/\.svg(?:[?#]|$)/i.test(rawUrl)) return false;
  const targetUrl = getApiTarget()?.url || "";
  return (
    rawUrl.startsWith("/api/") ||
    (targetUrl !== "" && rawUrl.startsWith(`${targetUrl}/api/`))
  );
}

/**
 * Renders an <img> that passes through resolveAssetUrl() directly on local hosts,
 * and fetches via fetchAuthorizedBlobUrl() (Authorization: Bearer) on remote token hosts
 * or sandboxed SVG API endpoints with zero 401 flash and clean blob URL lifecycle management.
 */
export function AuthorizedImage(props: AuthorizedImageProps) {
  const [displaySrc, setDisplaySrc] = createSignal("");
  const [loadFailed, setLoadFailed] = createSignal(false);
  let activeRevoke: (() => void) | null = null;

  const swapSrc = (nextUrl: string, nextRevoke: (() => void) | null) => {
    const prevRevoke = activeRevoke;
    activeRevoke = nextRevoke;
    setDisplaySrc(nextUrl);
    if (prevRevoke && prevRevoke !== nextRevoke) {
      queueMicrotask(prevRevoke);
    }
  };

  onCleanup(() => {
    if (activeRevoke) {
      activeRevoke();
      activeRevoke = null;
    }
  });

  createEffect(
    () => (props.src || "").trim(),
    (rawUrl) => {
      setLoadFailed(false);
      if (!rawUrl) {
        swapSrc("", null);
        return;
      }
      if (!shouldBlobFetchImage(rawUrl)) {
        swapSrc(resolveAssetUrl(rawUrl), null);
        return;
      }
      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      void fetchAuthorizedBlobUrl(rawUrl, { signal: ctrl?.signal })
        .then((res) => {
          if (cancelled) {
            res.revoke();
            return;
          }
          swapSrc(res.url, res.revoke);
        })
        .catch(() => {
          if (!cancelled) swapSrc("", null);
        });
      return () => {
        cancelled = true;
        ctrl?.abort();
      };
    },
  );

  const effectiveSrc = () => {
    if (loadFailed()) return "";
    const cur = displaySrc();
    if (cur) return cur;
    const raw = (props.src || "").trim();
    return raw && !shouldBlobFetchImage(raw) ? resolveAssetUrl(raw) : "";
  };

  return (
    <Show when={effectiveSrc()} fallback={props.fallback ?? null}>
      {(src) => (
        <img
          class={props.class}
          style={props.style}
          src={src()}
          alt={props.alt ?? ""}
          loading={props.loading}
          decoding={props.decoding}
          referrerpolicy="no-referrer"
          onError={() => {
            if (props.fallback) setLoadFailed(true);
          }}
        />
      )}
    </Show>
  );
}
