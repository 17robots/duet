import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import {
  api,
  downloadAuthorizedAsset,
  fetchAuthenticatedText,
  fetchAuthorized,
  fetchAuthorizedBlobUrl,
  isRemoteApiTarget,
  stripAuthTokenFromUrl,
} from "./api";
import { RichText } from "./markdown";
import { openInExternalBrowser } from "./PrCard";
import { safeExternalOpenUrl } from "./urlSafety";
import {
  computeCanvasBounds,
  computeCanvasEdgeGeometry,
  computeFitViewport,
  parseJsonCanvas,
  resolveCanvasColor,
} from "./canvasUtils";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "ico", "avif", "bmp"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "mkv", "m4v"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "flac", "m4a", "opus"]);
const PDF_EXTS = new Set(["pdf"]);
const FONT_EXTS = new Set(["ttf", "otf", "woff", "woff2"]);
const SQLITE_EXTS = new Set(["sqlite", "sqlite3", "db"]);
const ARCHIVE_EXTS = new Set(["zip", "jar", "tar", "gz", "tgz"]);
const SPREADSHEET_EXTS = new Set(["csv", "tsv", "xlsx"]);
const OFFICE_DOC_EXTS = new Set(["docx", "odt"]);
const SLIDES_EXTS = new Set(["pptx"]);
const NOTEBOOK_EXTS = new Set(["ipynb"]);
const EPUB_EXTS = new Set(["epub"]);
const MARKDOWN_EXTS = new Set(["md", "markdown"]);
const MERMAID_EXTS = new Set(["mmd", "mermaid"]);
const HTML_EXTS = new Set(["html", "htm"]);
const CANVAS_EXTS = new Set(["canvas"]);

export type RichPreviewKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "font"
  | "sqlite"
  | "archive"
  | "spreadsheet"
  | "office"
  | "slides"
  | "notebook"
  | "epub"
  | "markdown"
  | "mermaid"
  | "html"
  | "canvas"
  | null;

function extOf(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".tar.gz")) return "tgz";
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return "";
  return lower.slice(dot + 1);
}

export function getRichPreviewKind(path: string): RichPreviewKind {
  const ext = extOf(path);
  if (!ext) return null;
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (PDF_EXTS.has(ext)) return "pdf";
  if (FONT_EXTS.has(ext)) return "font";
  if (SQLITE_EXTS.has(ext)) return "sqlite";
  if (ARCHIVE_EXTS.has(ext)) return "archive";
  if (SPREADSHEET_EXTS.has(ext)) return "spreadsheet";
  if (OFFICE_DOC_EXTS.has(ext)) return "office";
  if (SLIDES_EXTS.has(ext)) return "slides";
  if (NOTEBOOK_EXTS.has(ext)) return "notebook";
  if (EPUB_EXTS.has(ext)) return "epub";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (MERMAID_EXTS.has(ext)) return "mermaid";
  if (HTML_EXTS.has(ext)) return "html";
  if (CANVAS_EXTS.has(ext)) return "canvas";
  return null;
}

export function isRichPreviewable(path: string): boolean {
  return getRichPreviewKind(path) !== null;
}

/** Text-backed formats that support toggling between rich Preview and raw Code view. */
export function isDualModePreviewable(path: string): boolean {
  const ext = extOf(path);
  return (
    MARKDOWN_EXTS.has(ext) ||
    MERMAID_EXTS.has(ext) ||
    HTML_EXTS.has(ext) ||
    ext === "svg" ||
    ext === "csv" ||
    ext === "tsv" ||
    ext === "ipynb" ||
    CANVAS_EXTS.has(ext)
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function baseName(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export interface RichFilePreviewProps {
  dir: string;
  path: string;
  content?: string;
  size?: number;
  onOpenInPreview?: (url: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
}

interface SqliteInspectData {
  ok: boolean;
  error?: string;
  tables?: string[];
  table?: string;
  columns?: string[];
  rows?: string[][];
  total?: number;
  offset?: number;
}

interface ArchiveEntryItem {
  name: string;
  size: number;
  is_dir: boolean;
}

interface ArchiveInspectData {
  ok: boolean;
  error?: string;
  entries?: ArchiveEntryItem[];
}

interface SpreadsheetInspectData {
  ok: boolean;
  error?: string;
  sheets?: string[];
  sheet?: string;
  rows?: string[][];
}

interface DocumentInspectData {
  ok: boolean;
  error?: string;
  paragraphs?: string[];
}

interface SlidesInspectData {
  ok: boolean;
  error?: string;
  slides?: { slide: number; text: string }[];
}

interface NotebookCell {
  index: number;
  cell_type: string;
  source: string;
  outputs: string[];
}

interface NotebookInspectData {
  ok: boolean;
  error?: string;
  cells?: NotebookCell[];
}

interface EpubInspectData {
  ok: boolean;
  error?: string;
  chapters?: { name: string; text: string }[];
}

const TOOLBAR_STYLE =
  "display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid var(--border);background:var(--surface-2);font-size:12px;";

const HTML_PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";

function buildSandboxedHtmlPreview(rawHtml: string): string {
  const src = rawHtml || "";
  if (typeof DOMParser !== "undefined") {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(src, "text/html");
      doc
        .querySelectorAll('meta[http-equiv="content-security-policy" i], meta[http-equiv="refresh" i], base')
        .forEach((el) => el.remove());
      let head = doc.head;
      if (!head) {
        head = doc.createElement("head");
        if (doc.documentElement) {
          doc.documentElement.insertBefore(head, doc.documentElement.firstChild);
        }
      }
      const meta = doc.createElement("meta");
      meta.setAttribute("http-equiv", "Content-Security-Policy");
      meta.setAttribute("content", HTML_PREVIEW_CSP);
      head.insertBefore(meta, head.firstChild);
      if (doc.documentElement) {
        return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
      }
    } catch {
      // Fallback below
    }
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_CSP}"></head><body>${src}</body></html>`;
}

function useAuthorizedAssetUrl(
  rawUrl: () => string,
  opts?: { alwaysBlob?: boolean | (() => boolean); forceMimeType?: string },
): { url: () => string; loading: () => boolean; error: () => string } {
  const [url, setUrl] = createSignal("");
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal("");
  let reqSeq = 0;
  let activeRevoke: (() => void) | null = null;

  const revokeActive = () => {
    if (activeRevoke) {
      activeRevoke();
      activeRevoke = null;
    }
  };

  onCleanup(() => {
    reqSeq += 1;
    revokeActive();
  });

  createEffect(
    () => ({
      nextRaw: rawUrl(),
      forceBlob: typeof opts?.alwaysBlob === "function" ? opts.alwaysBlob() : Boolean(opts?.alwaysBlob),
    }),
    ({ nextRaw, forceBlob }) => {
      const seq = ++reqSeq;
      revokeActive();
      setError("");
      if (!nextRaw) {
        setUrl("");
        setLoading(false);
        return;
      }
      const needsBlob = Boolean(forceBlob || isRemoteApiTarget());
      if (!needsBlob) {
        setUrl(stripAuthTokenFromUrl(nextRaw));
        setLoading(false);
        return;
      }
      setUrl("");
      setLoading(true);
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      void fetchAuthorizedBlobUrl(nextRaw, {
        signal: ctrl?.signal,
        forceMimeType: opts?.forceMimeType,
      })
        .then((res) => {
          if (seq !== reqSeq) {
            res.revoke();
            return;
          }
          activeRevoke = res.revoke;
          setUrl(res.url);
          setLoading(false);
        })
        .catch((err) => {
          if (seq !== reqSeq) return;
          setError(err instanceof Error ? err.message : "Failed to load asset");
          setLoading(false);
        });

      return () => {
        if (seq === reqSeq) reqSeq += 1;
        ctrl?.abort();
        revokeActive();
      };
    },
  );

  return { url, loading, error };
}

function ImagePreview(props: { dir: string; path: string; size?: number }) {
  const [zoomMode, setZoomMode] = createSignal<"fit" | "custom">("fit");
  const [zoomPct, setZoomPct] = createSignal(100);
  const [dims, setDims] = createSignal<{ w: number; h: number } | null>(null);
  const [loadErr, setLoadErr] = createSignal(false);

  const rawUrl = createMemo(() => api.fileRawUrl(props.dir, props.path));
  const isSvg = createMemo(() => extOf(props.path) === "svg");
  const asset = useAuthorizedAssetUrl(rawUrl, { alwaysBlob: () => isSvg() });

  createEffect(
    () => `${props.dir}::${props.path}`,
    () => {
      setZoomMode("fit");
      setZoomPct(100);
      setDims(null);
      setLoadErr(false);
    },
  );

  const stepZoom = (delta: number) => {
    setZoomMode("custom");
    setZoomPct((z) => Math.max(10, Math.min(800, z + delta)));
  };

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <button
          type="button"
          class={`mini-btn ${zoomMode() === "fit" ? "primary" : ""}`}
          onClick={() => setZoomMode("fit")}
        >
          Fit
        </button>
        <button
          type="button"
          class={`mini-btn ${zoomMode() === "custom" && zoomPct() === 100 ? "primary" : ""}`}
          onClick={() => {
            setZoomMode("custom");
            setZoomPct(100);
          }}
        >
          100%
        </button>
        <button type="button" class="mini-btn" title="Zoom out" onClick={() => stepZoom(-25)}>
          −
        </button>
        <span class="tp-tag">{zoomMode() === "fit" ? "Fit" : `${zoomPct()}%`}</span>
        <button type="button" class="mini-btn" title="Zoom in" onClick={() => stepZoom(25)}>
          +
        </button>
        <Show when={dims()}>
          {(d) => (
            <span class="tp-tag">
              {d().w} × {d().h} px
            </span>
          )}
        </Show>
        <Show when={typeof props.size === "number" && props.size > 0}>
          <span class="tp-tag">{formatBytes(props.size!)}</span>
        </Show>
        <span class="spacer" />
        <button
          type="button"
          class="mini-btn"
          onClick={() => void downloadAuthorizedAsset(rawUrl(), baseName(props.path))}
        >
          Download
        </button>
        <Show when={!isSvg() && asset.url()}>
          <a
            class="mini-btn"
            href={asset.url()}
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
            style="text-decoration:none;"
          >
            Open ↗
          </a>
        </Show>
      </div>
      <div
        style="flex:1;min-height:0;overflow:auto;display:flex;align-items:center;justify-content:center;padding:16px;background:repeating-conic-gradient(rgba(128,128,128,0.12) 0% 25%, transparent 0% 50%) 50% / 16px 16px;"
      >
        <Show
          when={!asset.loading()}
          fallback={
            <div class="files-empty">
              <span class="mini-spinner" /> Loading image…
            </div>
          }
        >
          <Show
            when={!loadErr() && !asset.error() && asset.url()}
            fallback={<div class="files-empty">Unable to load image preview.</div>}
          >
            <img
              src={asset.url()}
              alt={baseName(props.path)}
              referrerpolicy="no-referrer"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setDims({ w: img.naturalWidth, h: img.naturalHeight });
                }
              }}
              onError={() => setLoadErr(true)}
              style={
                zoomMode() === "fit"
                  ? "max-width:100%;max-height:100%;object-fit:contain;border-radius:4px;box-shadow:0 4px 20px rgba(0,0,0,0.28);"
                  : `width:${dims() ? Math.round((dims()!.w * zoomPct()) / 100) : zoomPct() * 4}px;max-width:none;height:auto;border-radius:4px;box-shadow:0 4px 20px rgba(0,0,0,0.28);`
              }
            />
          </Show>
        </Show>
      </div>
    </div>
  );
}

function MediaPreview(props: { dir: string; path: string; kind: "video" | "audio"; size?: number }) {
  const rawUrl = createMemo(() => api.fileRawUrl(props.dir, props.path));
  const asset = useAuthorizedAssetUrl(rawUrl);

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">{props.kind === "video" ? "Video" : "Audio"}</span>
        <span style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          {baseName(props.path)}
        </span>
        <Show when={typeof props.size === "number" && props.size > 0}>
          <span class="tp-tag">{formatBytes(props.size!)}</span>
        </Show>
        <span class="spacer" />
        <button
          type="button"
          class="mini-btn"
          onClick={() => void downloadAuthorizedAsset(rawUrl(), baseName(props.path))}
        >
          Download
        </button>
        <Show when={asset.url()}>
          <a
            class="mini-btn"
            href={asset.url()}
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
            style="text-decoration:none;"
          >
            Open ↗
          </a>
        </Show>
      </div>
      <div style="flex:1;min-height:0;overflow:auto;display:flex;align-items:center;justify-content:center;padding:20px;">
        <Show
          when={!asset.loading()}
          fallback={
            <div class="files-empty">
              <span class="mini-spinner" /> Loading media…
            </div>
          }
        >
          <Show
            when={!asset.error() && asset.url()}
            fallback={<div class="files-empty">{asset.error() || "Unable to load media preview."}</div>}
          >
            <Show
              when={props.kind === "video"}
              fallback={
                <div style="display:flex;flex-direction:column;align-items:center;gap:14px;padding:24px 28px;border:1px solid var(--border);border-radius:10px;background:var(--surface-elevated);max-width:520px;width:100%;">
                  <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:var(--text-muted);padding:4px 10px;border:1px solid var(--border);border-radius:999px;">Audio</div>
                  <div style="font-size:13px;font-weight:500;text-align:center;word-break:break-all;">
                    {baseName(props.path)}
                  </div>
                  <audio controls src={asset.url()} style="width:100%;" />
                </div>
              }
            >
              <video
                controls
                src={asset.url()}
                style="max-width:100%;max-height:100%;border-radius:8px;background:#000;box-shadow:0 6px 24px rgba(0,0,0,0.35);"
              />
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  );
}

function PdfPreview(props: { dir: string; path: string }) {
  const [zoom, setZoom] = createSignal(100);
  const rawUrl = createMemo(() => api.fileRawUrl(props.dir, props.path));
  const asset = useAuthorizedAssetUrl(rawUrl, { alwaysBlob: true, forceMimeType: "application/pdf" });
  const iframeSrc = createMemo(() => (asset.url() ? `${asset.url()}#zoom=${zoom()}` : ""));

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">PDF</span>
        <button
          type="button"
          class="mini-btn"
          onClick={() => setZoom((z) => Math.max(50, z - 25))}
        >
          −
        </button>
        <span class="tp-tag">{zoom()}%</span>
        <button
          type="button"
          class="mini-btn"
          onClick={() => setZoom((z) => Math.min(250, z + 25))}
        >
          +
        </button>
        <button type="button" class="mini-btn" onClick={() => setZoom(100)}>
          Reset
        </button>
        <span class="spacer" />
        <button
          type="button"
          class="mini-btn"
          onClick={() => void downloadAuthorizedAsset(rawUrl(), baseName(props.path))}
        >
          Download
        </button>
        <Show when={asset.url()}>
          <a
            class="mini-btn primary"
            href={asset.url()}
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
            style="text-decoration:none;"
          >
            Open in new tab ↗
          </a>
        </Show>
      </div>
      <div style="flex:1;min-height:0;overflow:hidden;background:var(--surface);">
        <Show
          when={!asset.loading()}
          fallback={
            <div class="files-empty">
              <span class="mini-spinner" /> Loading PDF…
            </div>
          }
        >
          <Show
            when={!asset.error() && iframeSrc()}
            fallback={<div class="files-empty">{asset.error() || "Unable to load PDF preview."}</div>}
          >
            <iframe
              src={iframeSrc()}
              title={baseName(props.path)}
              referrerpolicy="no-referrer"
              style="width:100%;height:100%;border:0;background:#fff;"
            />
          </Show>
        </Show>
      </div>
    </div>
  );
}

const FONT_SIZES = [12, 16, 24, 40, 64];
const DEFAULT_PANGRAM = "The quick brown fox jumps over the lazy dog 0123456789";

function FontPreview(props: { dir: string; path: string }) {
  const [familyName, setFamilyName] = createSignal("");
  const [status, setStatus] = createSignal<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = createSignal("");
  const [sampleText, setSampleText] = createSignal(DEFAULT_PANGRAM);

  const rawUrl = createMemo(() => api.fileRawUrl(props.dir, props.path));
  let fontSeq = 0;
  onCleanup(() => {
    fontSeq += 1;
  });

  createEffect(
    () => rawUrl(),
    (url) => {
      const seq = ++fontSeq;
      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const uniqueName = `DuetPreviewFont_${Math.random().toString(36).slice(2, 10)}`;
      setStatus("loading");
      setErrorMsg("");

      let addedFace: FontFace | null = null;
      let styleEl: HTMLStyleElement | null = null;
      let blobRevoke: (() => void) | null = null;

      if (typeof FontFace !== "undefined" && document.fonts) {
        void fetchAuthorized(url, { signal: ctrl?.signal })
          .then(async (res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const buf = await res.arrayBuffer();
            if (cancelled || seq !== fontSeq) return;
            const face = new FontFace(uniqueName, buf);
            const loaded = await face.load();
            if (cancelled || seq !== fontSeq) return;
            document.fonts.add(loaded);
            addedFace = loaded;
            setFamilyName(uniqueName);
            setStatus("ready");
          })
          .catch((err) => {
            if (cancelled || seq !== fontSeq) return;
            setErrorMsg(err instanceof Error ? err.message : "Failed to load font");
            setStatus("error");
          });
      } else {
        void fetchAuthorizedBlobUrl(url, { signal: ctrl?.signal })
          .then(({ url: blobUrl, revoke }) => {
            if (cancelled || seq !== fontSeq) {
              revoke();
              return;
            }
            blobRevoke = revoke;
            styleEl = document.createElement("style");
            styleEl.textContent = `@font-face { font-family: "${uniqueName}"; src: url("${blobUrl}"); }`;
            document.head.appendChild(styleEl);
            setFamilyName(uniqueName);
            setStatus("ready");
          })
          .catch((err) => {
            if (cancelled || seq !== fontSeq) return;
            setErrorMsg(err instanceof Error ? err.message : "Failed to register font");
            setStatus("error");
          });
      }

      return () => {
        cancelled = true;
        if (seq === fontSeq) fontSeq += 1;
        ctrl?.abort();
        if (addedFace && document.fonts) {
          try {
            document.fonts.delete(addedFace);
          } catch {}
        }
        if (styleEl && styleEl.parentNode) {
          styleEl.parentNode.removeChild(styleEl);
        }
        if (blobRevoke) {
          blobRevoke();
          blobRevoke = null;
        }
      };
    },
  );

  const specimenFont = () => (familyName() ? `"${familyName()}", sans-serif` : "inherit");

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">Font</span>
        <span style="font-weight:500;">{baseName(props.path)}</span>
        <input
          type="text"
          class="files-filter"
          style="flex:1;min-width:160px;max-width:360px;height:26px;margin:0;"
          placeholder="Custom specimen text…"
          value={sampleText()}
          onInput={(e) => setSampleText(e.currentTarget.value)}
        />
        <button
          type="button"
          class="mini-btn"
          onClick={() => setSampleText(DEFAULT_PANGRAM)}
        >
          Reset
        </button>
        <button
          type="button"
          class="mini-btn"
          onClick={() => void downloadAuthorizedAsset(rawUrl(), baseName(props.path))}
        >
          Download
        </button>
      </div>
      <div style="flex:1;min-height:0;overflow:auto;padding:18px 20px;display:flex;flex-direction:column;gap:18px;">
        <Show when={status() === "loading"}>
          <div class="files-empty">
            <span class="mini-spinner" /> Loading font specimen…
          </div>
        </Show>
        <Show when={status() === "error"}>
          <div class="turn-error">{errorMsg() || "Could not render font."}</div>
        </Show>
        <Show when={status() === "ready"}>
          <div style="padding:14px 16px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2);">
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.06em;margin-bottom:8px;">
              Character Set
            </div>
            <div style={`font-family:${specimenFont()};font-size:22px;line-height:1.55;word-break:break-word;`}>
              <div>ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
              <div>abcdefghijklmnopqrstuvwxyz</div>
              <div>0123456789</div>
              <div>!@#$%^&amp;*()_+-=[]{"{}"}|;':&quot;,./&lt;&gt;?~`</div>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:14px;">
            <For each={FONT_SIZES}>
              {(sz) => (
                <div style="padding-bottom:12px;border-bottom:1px solid var(--border);">
                  <div style="font-size:11px;color:var(--text-muted);font-family:var(--mono);margin-bottom:4px;">
                    {sz}px
                  </div>
                  <div
                    style={`font-family:${specimenFont()};font-size:${sz}px;line-height:1.25;word-break:break-word;`}
                  >
                    {sampleText() || DEFAULT_PANGRAM}
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}

function SqlitePreview(props: { dir: string; path: string }) {
  const [table, setTable] = createSignal("");
  const [offset, setOffset] = createSignal(0);
  const [loading, setLoading] = createSignal(false);
  const [data, setData] = createSignal<SqliteInspectData | null>(null);
  const [err, setErr] = createSignal("");

  let reqSeq = 0;
  onCleanup(() => {
    reqSeq += 1;
  });

  const fetchPage = async (tbl: string, off: number, dir = props.dir, path = props.path) => {
    const seq = ++reqSeq;
    setLoading(true);
    setErr("");
    try {
      const res = (await api.filesInspect({
        dir,
        path,
        kind: "sqlite",
        table: tbl,
        offset: off,
      })) as SqliteInspectData;
      if (seq !== reqSeq) return;
      if (!res.ok) {
        setErr(res.error || "Failed to inspect SQLite database");
        setData(null);
      } else {
        setData(res);
        if (res.table && res.table !== table()) setTable(res.table);
      }
    } catch (e) {
      if (seq !== reqSeq) return;
      setErr(e instanceof Error ? e.message : "Failed to inspect SQLite database");
    } finally {
      if (seq === reqSeq) setLoading(false);
    }
  };

  createEffect(
    () => ({ dir: props.dir, path: props.path }),
    ({ dir, path }) => {
      setTable("");
      setOffset(0);
      setData(null);
      void fetchPage("", 0, dir, path);
      return () => {
        reqSeq += 1;
      };
    },
  );

  const total = () => data()?.total ?? 0;
  const rows = () => data()?.rows ?? [];
  const cols = () => data()?.columns ?? [];
  const tables = () => data()?.tables ?? [];
  const rangeStart = () => (total() === 0 ? 0 : offset() + 1);
  const rangeEnd = () => Math.min(total(), offset() + rows().length);

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">SQLite</span>
        <select
          class="files-filter"
          style="width:auto;min-width:140px;height:26px;margin:0;padding:0 8px;"
          value={table()}
          onChange={(e) => {
            const next = e.currentTarget.value;
            setTable(next);
            setOffset(0);
            void fetchPage(next, 0);
          }}
        >
          <Show when={tables().length === 0}>
            <option value="">No tables</option>
          </Show>
          <For each={tables()}>{(t) => <option value={t}>{t}</option>}</For>
        </select>
        <span class="tp-tag">
          {rangeStart()}–{rangeEnd()} of {total()} rows
        </span>
        <span class="spacer" />
        <button
          type="button"
          class="mini-btn"
          disabled={loading() || offset() <= 0}
          onClick={() => {
            const next = Math.max(0, offset() - 100);
            setOffset(next);
            void fetchPage(table(), next);
          }}
        >
          ← Prev
        </button>
        <button
          type="button"
          class="mini-btn"
          disabled={loading() || offset() + 100 >= total()}
          onClick={() => {
            const next = offset() + 100;
            setOffset(next);
            void fetchPage(table(), next);
          }}
        >
          Next →
        </button>
      </div>
      <div style="flex:1;min-height:0;overflow:auto;">
        <Show when={loading()}>
          <div class="files-empty">
            <span class="mini-spinner" /> Reading table…
          </div>
        </Show>
        <Show when={!loading() && err()}>
          <div class="turn-error" style="margin:12px;">
            {err()}
          </div>
        </Show>
        <Show when={!loading() && !err() && cols().length > 0}>
          <table style="width:100%;border-collapse:collapse;font-family:var(--mono);font-size:12px;">
            <thead>
              <tr>
                <th style="position:sticky;top:0;z-index:1;background:var(--surface-elevated);border-bottom:1px solid var(--border-strong);border-right:1px solid var(--border);padding:6px 8px;text-align:right;color:var(--text-dim);font-weight:500;">
                  #
                </th>
                <For each={cols()}>
                  {(col) => (
                    <th style="position:sticky;top:0;z-index:1;background:var(--surface-elevated);border-bottom:1px solid var(--border-strong);border-right:1px solid var(--border);padding:6px 10px;text-align:left;white-space:nowrap;font-weight:600;">
                      {col}
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody>
              <For each={rows()}>
                {(row, rIdx) => (
                  <tr style="border-bottom:1px solid var(--border);">
                    <td style="padding:5px 8px;text-align:right;color:var(--text-dim);border-right:1px solid var(--border);user-select:none;">
                      {offset() + rIdx() + 1}
                    </td>
                    <For each={row}>
                      {(cell) => (
                        <td
                          style={`padding:5px 10px;border-right:1px solid var(--border);max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${cell === "NULL" ? "color:var(--text-dim);font-style:italic;" : ""}`}
                          title={cell}
                        >
                          {cell}
                        </td>
                      )}
                    </For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
        <Show when={!loading() && !err() && cols().length === 0}>
          <div class="files-empty">No tables or rows in database.</div>
        </Show>
      </div>
    </div>
  );
}

function ArchivePreview(props: { dir: string; path: string }) {
  const [loading, setLoading] = createSignal(false);
  const [entries, setEntries] = createSignal<ArchiveEntryItem[]>([]);
  const [filter, setFilter] = createSignal("");
  const [err, setErr] = createSignal("");
  const [activeEntry, setActiveEntry] = createSignal<{ name: string; text: string } | null>(null);
  const [entryLoading, setEntryLoading] = createSignal(false);

  let archiveSeq = 0;
  let entrySeq = 0;
  onCleanup(() => {
    archiveSeq += 1;
    entrySeq += 1;
  });

  const loadArchive = async (dir = props.dir, path = props.path) => {
    const seq = ++archiveSeq;
    entrySeq += 1;
    setLoading(true);
    setEntryLoading(false);
    setErr("");
    setActiveEntry(null);
    try {
      const res = (await api.filesInspect({
        dir,
        path,
        kind: "archive",
      })) as ArchiveInspectData;
      if (seq !== archiveSeq) return;
      if (!res.ok) {
        setErr(res.error || "Failed to read archive");
        setEntries([]);
      } else {
        setEntries(res.entries ?? []);
      }
    } catch (e) {
      if (seq !== archiveSeq) return;
      setErr(e instanceof Error ? e.message : "Failed to read archive");
    } finally {
      if (seq === archiveSeq) setLoading(false);
    }
  };

  createEffect(
    () => ({ dir: props.dir, path: props.path }),
    ({ dir, path }) => {
      setFilter("");
      void loadArchive(dir, path);
      return () => {
        archiveSeq += 1;
        entrySeq += 1;
      };
    },
  );

  const inspectEntry = async (entryName: string) => {
    const seq = ++entrySeq;
    const expectedArchiveSeq = archiveSeq;
    setEntryLoading(true);
    setErr("");
    try {
      const res = (await api.filesInspect({
        dir: props.dir,
        path: props.path,
        kind: "archive",
        entry: entryName,
      })) as { ok: boolean; text?: string; error?: string };
      if (seq !== entrySeq || expectedArchiveSeq !== archiveSeq) return;
      if (!res.ok) {
        setErr(res.error || "Failed to inspect archive entry");
      } else {
        setActiveEntry({ name: entryName, text: res.text ?? "" });
      }
    } catch (e) {
      if (seq !== entrySeq || expectedArchiveSeq !== archiveSeq) return;
      setErr(e instanceof Error ? e.message : "Failed to inspect entry");
    } finally {
      if (seq === entrySeq && expectedArchiveSeq === archiveSeq) setEntryLoading(false);
    }
  };

  const filteredEntries = createMemo(() => {
    const q = filter().trim().toLowerCase();
    if (!q) return entries();
    return entries().filter((item) => item.name.toLowerCase().includes(q));
  });

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">Archive</span>
        <span class="tp-tag">{entries().length} entries</span>
        <Show when={!activeEntry()}>
          <input
            type="text"
            class="files-filter"
            style="flex:1;max-width:260px;height:26px;margin:0;"
            placeholder="Filter archive entries…"
            value={filter()}
            onInput={(e) => setFilter(e.currentTarget.value)}
          />
        </Show>
        <Show when={activeEntry()}>
          {(ae) => (
            <>
              <button type="button" class="mini-btn" onClick={() => setActiveEntry(null)}>
                ← All entries
              </button>
              <span style="font-family:var(--mono);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                {ae().name}
              </span>
            </>
          )}
        </Show>
        <span class="spacer" />
        <button
          type="button"
          class="mini-btn"
          onClick={() => void downloadAuthorizedAsset(api.fileRawUrl(props.dir, props.path), baseName(props.path))}
        >
          Download
        </button>
      </div>

      <div style="flex:1;min-height:0;overflow:auto;">
        <Show when={err()}>
          <div class="turn-error" style="margin:12px;">
            {err()}
          </div>
        </Show>
        <Show when={loading() || entryLoading()}>
          <div class="files-empty">
            <span class="mini-spinner" /> Inspecting archive…
          </div>
        </Show>
        <Show when={!loading() && !entryLoading() && activeEntry()}>
          {(ae) => (
            <pre style="margin:0;padding:14px 16px;font-family:var(--mono);font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word;">
              {ae().text || "(Empty entry)"}
            </pre>
          )}
        </Show>
        <Show when={!loading() && !entryLoading() && !activeEntry()}>
          <div style="display:flex;flex-direction:column;">
            <For each={filteredEntries()}>
              {(item) => (
                <button
                  type="button"
                  disabled={item.is_dir}
                  onClick={() => {
                    if (!item.is_dir) void inspectEntry(item.name);
                  }}
                  style={`display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:6px 12px;border:0;border-bottom:1px solid var(--border);background:transparent;cursor:${item.is_dir ? "default" : "pointer"};font-size:12.5px;`}
                >
                  <span style="opacity:0.7;font-family:var(--mono);font-size:10px;text-transform:uppercase;min-width:26px;">{item.is_dir ? "dir" : "file"}</span>
                  <span style="font-family:var(--mono);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                    {item.name}
                  </span>
                  <Show when={!item.is_dir}>
                    <span class="tp-tag">{formatBytes(item.size)}</span>
                  </Show>
                </button>
              )}
            </For>
            <Show when={filteredEntries().length === 0 && !err()}>
              <div class="files-empty">No entries found.</div>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
}

function SpreadsheetPreview(props: { dir: string; path: string }) {
  const [loading, setLoading] = createSignal(false);
  const [err, setErr] = createSignal("");
  const [sheets, setSheets] = createSignal<string[]>([]);
  const [activeSheet, setActiveSheet] = createSignal("");
  const [rows, setRows] = createSignal<string[][]>([]);

  let reqSeq = 0;
  onCleanup(() => {
    reqSeq += 1;
  });

  const loadSheet = async (sheetName = "", dir = props.dir, path = props.path) => {
    const seq = ++reqSeq;
    setLoading(true);
    setErr("");
    try {
      const res = (await api.filesInspect({
        dir,
        path,
        table: sheetName,
      })) as SpreadsheetInspectData;
      if (seq !== reqSeq) return;
      if (!res.ok) {
        setErr(res.error || "Failed to load spreadsheet");
        setRows([]);
      } else {
        setSheets(res.sheets ?? []);
        setActiveSheet(res.sheet ?? "");
        setRows(res.rows ?? []);
      }
    } catch (e) {
      if (seq !== reqSeq) return;
      setErr(e instanceof Error ? e.message : "Failed to load spreadsheet");
    } finally {
      if (seq === reqSeq) setLoading(false);
    }
  };

  createEffect(
    () => ({ dir: props.dir, path: props.path }),
    ({ dir, path }) => {
      void loadSheet("", dir, path);
      return () => {
        reqSeq += 1;
      };
    },
  );

  const colCount = createMemo(() => {
    let max = 0;
    for (const r of rows()) {
      if (r.length > max) max = r.length;
    }
    return max;
  });

  const headerRow = createMemo(() => rows()[0] ?? []);
  const bodyRows = createMemo(() => rows().slice(1));

  const sheetLabel = (raw: string, idx: number) => {
    const clean = baseName(raw).replace(/\.xml$/i, "");
    if (/^sheet\d+$/i.test(clean)) return `Sheet ${idx + 1}`;
    return clean || `Sheet ${idx + 1}`;
  };

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">Table</span>
        <Show when={sheets().length > 1}>
          <div style="display:flex;gap:4px;flex-wrap:wrap;">
            <For each={sheets()}>
              {(sh, idx) => (
                <button
                  type="button"
                  class={`mini-btn ${activeSheet() === sh ? "primary" : ""}`}
                  onClick={() => void loadSheet(sh)}
                >
                  {sheetLabel(sh, idx())}
                </button>
              )}
            </For>
          </div>
        </Show>
        <span class="tp-tag">
          {rows().length} rows × {colCount()} cols
        </span>
        <span class="spacer" />
        <button
          type="button"
          class="mini-btn"
          onClick={() => void downloadAuthorizedAsset(api.fileRawUrl(props.dir, props.path), baseName(props.path))}
        >
          Download
        </button>
      </div>

      <div style="flex:1;min-height:0;overflow:auto;">
        <Show when={loading()}>
          <div class="files-empty">
            <span class="mini-spinner" /> Parsing spreadsheet…
          </div>
        </Show>
        <Show when={!loading() && err()}>
          <div class="turn-error" style="margin:12px;">
            {err()}
          </div>
        </Show>
        <Show when={!loading() && !err() && rows().length > 0}>
          <table style="width:100%;border-collapse:collapse;font-family:var(--mono);font-size:12px;">
            <thead>
              <tr>
                <th style="position:sticky;top:0;z-index:1;background:var(--surface-elevated);border-bottom:1px solid var(--border-strong);border-right:1px solid var(--border);padding:6px 8px;color:var(--text-dim);text-align:right;">
                  #
                </th>
                <For each={headerRow()}>
                  {(cell) => (
                    <th style="position:sticky;top:0;z-index:1;background:var(--surface-elevated);border-bottom:1px solid var(--border-strong);border-right:1px solid var(--border);padding:6px 10px;text-align:left;white-space:nowrap;font-weight:600;">
                      {cell}
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody>
              <For each={bodyRows()}>
                {(r, idx) => (
                  <tr style="border-bottom:1px solid var(--border);">
                    <td style="padding:5px 8px;text-align:right;color:var(--text-dim);border-right:1px solid var(--border);user-select:none;">
                      {idx() + 1}
                    </td>
                    <For each={r}>
                      {(cell) => (
                        <td
                          style="padding:5px 10px;border-right:1px solid var(--border);max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                          title={cell}
                        >
                          {cell}
                        </td>
                      )}
                    </For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
        <Show when={!loading() && !err() && rows().length === 0}>
          <div class="files-empty">Empty spreadsheet.</div>
        </Show>
      </div>
    </div>
  );
}

function OfficePreview(props: { dir: string; path: string; kind: "office" | "slides" }) {
  const [loading, setLoading] = createSignal(false);
  const [err, setErr] = createSignal("");
  const [paragraphs, setParagraphs] = createSignal<string[]>([]);
  const [slides, setSlides] = createSignal<{ slide: number; text: string }[]>([]);
  const [slideIdx, setSlideIdx] = createSignal(0);

  let officeSeq = 0;
  onCleanup(() => {
    officeSeq += 1;
  });

  createEffect(
    () => ({ dir: props.dir, path: props.path }),
    ({ dir, path }) => {
      const seq = ++officeSeq;
      let cancelled = false;
      setLoading(true);
      setErr("");
      setSlideIdx(0);
      void api
        .filesInspect({ dir, path })
        .then((res: DocumentInspectData & SlidesInspectData) => {
          if (cancelled || seq !== officeSeq) return;
          if (!res.ok) {
            setErr(res.error || "Failed to inspect document");
            setParagraphs([]);
            setSlides([]);
          } else {
            setParagraphs(res.paragraphs ?? []);
            setSlides(res.slides ?? []);
          }
        })
        .catch((e) => {
          if (cancelled || seq !== officeSeq) return;
          setErr(e instanceof Error ? e.message : "Failed to inspect document");
        })
        .finally(() => {
          if (!cancelled && seq === officeSeq) setLoading(false);
        });
      return () => {
        cancelled = true;
        if (seq === officeSeq) officeSeq += 1;
      };
    },
  );

  const activeSlide = createMemo(() => slides()[slideIdx()] ?? null);

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">{props.kind === "slides" ? "Slides" : "Document"}</span>
        <Show
          when={props.kind === "slides"}
          fallback={<span class="tp-tag">{paragraphs().length} paragraphs</span>}
        >
          <button
            type="button"
            class="mini-btn"
            disabled={slideIdx() <= 0}
            onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
          >
            ← Previous slide
          </button>
          <span class="tp-tag">
            Slide {slides().length > 0 ? slideIdx() + 1 : 0} / {slides().length}
          </span>
          <button
            type="button"
            class="mini-btn"
            disabled={slideIdx() >= slides().length - 1}
            onClick={() => setSlideIdx((i) => Math.min(slides().length - 1, i + 1))}
          >
            Next slide →
          </button>
        </Show>
        <span class="spacer" />
        <button
          type="button"
          class="mini-btn"
          onClick={() => void downloadAuthorizedAsset(api.fileRawUrl(props.dir, props.path), baseName(props.path))}
        >
          Download
        </button>
      </div>
      <div style="flex:1;min-height:0;overflow:auto;padding:20px 24px;">
        <Show when={loading()}>
          <div class="files-empty">
            <span class="mini-spinner" /> Extracting content…
          </div>
        </Show>
        <Show when={!loading() && err()}>
          <div class="turn-error">{err()}</div>
        </Show>
        <Show when={!loading() && !err() && props.kind === "office"}>
          <div style="max-width:740px;margin:0 auto;display:flex;flex-direction:column;gap:12px;line-height:1.65;font-size:14px;">
            <For each={paragraphs()}>{(p) => <p style="margin:0;">{p}</p>}</For>
            <Show when={paragraphs().length === 0}>
              <div class="files-empty">No readable text found in document.</div>
            </Show>
          </div>
        </Show>
        <Show when={!loading() && !err() && props.kind === "slides"}>
          <Show
            when={activeSlide()}
            fallback={<div class="files-empty">No slides found.</div>}
          >
            {(sl) => (
              <div style="max-width:820px;margin:0 auto;display:flex;flex-direction:column;gap:14px;">
                <div style="aspect-ratio:16/9;padding:28px 34px;border:1px solid var(--border-strong);border-radius:12px;background:var(--surface-elevated);box-shadow:0 8px 28px rgba(0,0,0,0.28);overflow:auto;display:flex;flex-direction:column;gap:10px;">
                  <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.08em;">
                    Slide {sl().slide}
                  </div>
                  <div style="white-space:pre-wrap;font-size:15px;line-height:1.6;">
                    {sl().text || "(Empty slide)"}
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;">
                  <For each={slides()}>
                    {(s, idx) => (
                      <button
                        type="button"
                        class={`mini-btn ${slideIdx() === idx() ? "primary" : ""}`}
                        onClick={() => setSlideIdx(idx())}
                      >
                        {s.slide}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            )}
          </Show>
        </Show>
      </div>
    </div>
  );
}

function NotebookPreview(props: { dir: string; path: string }) {
  const [loading, setLoading] = createSignal(false);
  const [err, setErr] = createSignal("");
  const [cells, setCells] = createSignal<NotebookCell[]>([]);

  let notebookSeq = 0;
  onCleanup(() => {
    notebookSeq += 1;
  });

  createEffect(
    () => ({ dir: props.dir, path: props.path }),
    ({ dir, path }) => {
      const seq = ++notebookSeq;
      let cancelled = false;
      setLoading(true);
      setErr("");
      void api
        .filesInspect({ dir, path })
        .then((res: NotebookInspectData) => {
          if (cancelled || seq !== notebookSeq) return;
          if (!res.ok) {
            setErr(res.error || "Failed to parse notebook");
            setCells([]);
          } else {
            setCells(res.cells ?? []);
          }
        })
        .catch((e) => {
          if (cancelled || seq !== notebookSeq) return;
          setErr(e instanceof Error ? e.message : "Failed to parse notebook");
        })
        .finally(() => {
          if (!cancelled && seq === notebookSeq) setLoading(false);
        });
      return () => {
        cancelled = true;
        if (seq === notebookSeq) notebookSeq += 1;
      };
    },
  );

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">Notebook</span>
        <span class="tp-tag">{cells().length} cells</span>
        <span
          style="padding:2px 8px;border-radius:999px;background:var(--warn-soft);border:1px solid var(--warn-border);color:var(--warn);font-size:11px;"
        >
          Saved outputs only · Code is never executed
        </span>
      </div>
      <div style="flex:1;min-height:0;overflow:auto;padding:16px 20px;display:flex;flex-direction:column;gap:14px;">
        <Show when={loading()}>
          <div class="files-empty">
            <span class="mini-spinner" /> Loading notebook…
          </div>
        </Show>
        <Show when={!loading() && err()}>
          <div class="turn-error">{err()}</div>
        </Show>
        <For each={cells()}>
          {(cell) => (
            <div style="border:1px solid var(--border);border-radius:8px;background:var(--surface-2);overflow:hidden;">
              <div style="display:flex;align-items:center;gap:8px;padding:5px 10px;border-bottom:1px solid var(--border);background:var(--surface-elevated);font-size:11px;color:var(--text-muted);font-family:var(--mono);">
                <span>Cell {cell.index}</span>
                <span class="tp-tag">{cell.cell_type}</span>
              </div>
              <div style="padding:10px 14px;">
                <Show
                  when={cell.cell_type === "markdown"}
                  fallback={
                    <pre style="margin:0;font-family:var(--mono);font-size:12.5px;line-height:1.5;overflow-x:auto;white-space:pre-wrap;">
                      <code>{cell.source}</code>
                    </pre>
                  }
                >
                  <RichText text={cell.source} />
                </Show>
              </div>
              <Show when={cell.outputs && cell.outputs.length > 0}>
                <div style="border-top:1px dashed var(--border-strong);padding:8px 14px;background:var(--surface);">
                  <div style="font-size:10.5px;color:var(--text-dim);margin-bottom:4px;text-transform:uppercase;">
                    Saved Output
                  </div>
                  <For each={cell.outputs}>
                    {(out) => (
                      <pre style="margin:0 0 6px;font-family:var(--mono);font-size:12px;color:var(--text-soft);white-space:pre-wrap;word-break:break-word;">
                        {out}
                      </pre>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

function EpubPreview(props: { dir: string; path: string }) {
  const [loading, setLoading] = createSignal(false);
  const [err, setErr] = createSignal("");
  const [chapters, setChapters] = createSignal<{ name: string; text: string }[]>([]);
  const [chapterIdx, setChapterIdx] = createSignal(0);
  const [fontSize, setFontSize] = createSignal(16);
  const [speaking, setSpeaking] = createSignal(false);

  const stopSpeech = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    setSpeaking(false);
  };

  let epubSeq = 0;
  onCleanup(() => {
    epubSeq += 1;
    stopSpeech();
  });

  createEffect(
    () => ({ dir: props.dir, path: props.path }),
    ({ dir, path }) => {
      const seq = ++epubSeq;
      let cancelled = false;
      stopSpeech();
      setLoading(true);
      setErr("");
      setChapterIdx(0);
      void api
        .filesInspect({ dir, path })
        .then((res: EpubInspectData) => {
          if (cancelled || seq !== epubSeq) return;
          if (!res.ok) {
            setErr(res.error || "Failed to read EPUB");
            setChapters([]);
          } else {
            setChapters(res.chapters ?? []);
          }
        })
        .catch((e) => {
          if (cancelled || seq !== epubSeq) return;
          setErr(e instanceof Error ? e.message : "Failed to read EPUB");
        })
        .finally(() => {
          if (!cancelled && seq === epubSeq) setLoading(false);
        });
      return () => {
        cancelled = true;
        if (seq === epubSeq) epubSeq += 1;
      };
    },
  );

  const currentChapter = createMemo(() => chapters()[chapterIdx()] ?? null);

  const toggleReadAloud = () => {
    if (speaking()) {
      stopSpeech();
      return;
    }
    const ch = currentChapter();
    if (!ch || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    stopSpeech();
    const utter = new SpeechSynthesisUtterance(ch.text);
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">EPUB</span>
        <button
          type="button"
          class="mini-btn"
          disabled={chapterIdx() <= 0}
          onClick={() => {
            stopSpeech();
            setChapterIdx((i) => Math.max(0, i - 1));
          }}
        >
          ← Prev
        </button>
        <select
          class="files-filter"
          style="width:auto;max-width:200px;height:26px;margin:0;padding:0 6px;"
          value={String(chapterIdx())}
          onChange={(e) => {
            stopSpeech();
            setChapterIdx(Number(e.currentTarget.value) || 0);
          }}
        >
          <For each={chapters()}>
            {(ch, idx) => (
              <option value={String(idx())}>
                {idx() + 1}. {ch.name}
              </option>
            )}
          </For>
        </select>
        <button
          type="button"
          class="mini-btn"
          disabled={chapterIdx() >= chapters().length - 1}
          onClick={() => {
            stopSpeech();
            setChapterIdx((i) => Math.min(chapters().length - 1, i + 1));
          }}
        >
          Next →
        </button>
        <span class="spacer" />
        <button
          type="button"
          class="mini-btn"
          title="Smaller font"
          onClick={() => setFontSize((s) => Math.max(12, s - 2))}
        >
          A−
        </button>
        <span class="tp-tag">{fontSize()}px</span>
        <button
          type="button"
          class="mini-btn"
          title="Larger font"
          onClick={() => setFontSize((s) => Math.min(28, s + 2))}
        >
          A+
        </button>
        <button
          type="button"
          class={`mini-btn ${speaking() ? "primary" : ""}`}
          disabled={!currentChapter()}
          onClick={toggleReadAloud}
        >
          {speaking() ? "Stop reading" : "Read aloud"}
        </button>
      </div>
      <div style="flex:1;min-height:0;overflow:auto;padding:22px 26px;">
        <Show when={loading()}>
          <div class="files-empty">
            <span class="mini-spinner" /> Opening EPUB…
          </div>
        </Show>
        <Show when={!loading() && err()}>
          <div class="turn-error">{err()}</div>
        </Show>
        <Show when={!loading() && !err() && currentChapter()}>
          {(ch) => (
            <div
              style={`max-width:680px;margin:0 auto;font-size:${fontSize()}px;line-height:1.75;color:var(--text);white-space:pre-wrap;`}
            >
              <div style="font-size:12px;color:var(--text-muted);margin-bottom:14px;font-family:var(--mono);">
                {ch().name} ({chapterIdx() + 1}/{chapters().length})
              </div>
              {ch().text}
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}

function MarkdownMermaidHtmlPreview(props: {
  dir: string;
  path: string;
  kind: "markdown" | "mermaid" | "html";
  content?: string;
  onOpenInPreview?: (url: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const [fetchedText, setFetchedText] = createSignal("");
  const [loading, setLoading] = createSignal(false);
  const [htmlErr, setHtmlErr] = createSignal("");

  const rawUrl = createMemo(() => api.fileRawUrl(props.dir, props.path));
  let textSeq = 0;
  onCleanup(() => {
    textSeq += 1;
  });

  createEffect(
    () => ({ dir: props.dir, path: props.path, hasContent: props.content !== undefined, kind: props.kind }),
    ({ dir, path, hasContent, kind }) => {
      const seq = ++textSeq;
      setHtmlErr("");
      if (hasContent) {
        setLoading(false);
        return;
      }
      let cancelled = false;
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      setLoading(true);
      if (kind === "html") {
        void fetchAuthenticatedText(api.fileRawUrl(dir, path), ctrl?.signal)
          .then((text) => {
            if (cancelled || seq !== textSeq) return;
            setFetchedText(text);
          })
          .catch((err) => {
            if (cancelled || seq !== textSeq) return;
            setFetchedText("");
            setHtmlErr(err instanceof Error ? err.message : "Failed to load HTML preview");
          })
          .finally(() => {
            if (!cancelled && seq === textSeq) setLoading(false);
          });
      } else {
        void api
          .filesRead(path, dir)
          .then((res) => {
            if (cancelled || seq !== textSeq) return;
            setFetchedText(res.content || "");
          })
          .catch(() => {
            if (cancelled || seq !== textSeq) return;
            setFetchedText("");
          })
          .finally(() => {
            if (!cancelled && seq === textSeq) setLoading(false);
          });
      }
      return () => {
        cancelled = true;
        if (seq === textSeq) textSeq += 1;
        ctrl?.abort();
      };
    },
  );

  const sourceText = createMemo(() =>
    props.content !== undefined ? props.content : fetchedText(),
  );

  const sandboxedHtmlDoc = createMemo(() => {
    if (props.kind !== "html") return "";
    return buildSandboxedHtmlPreview(sourceText());
  });

  const renderedMarkdown = createMemo(() => {
    const src = sourceText();
    if (props.kind === "mermaid") {
      return `\`\`\`mermaid\n${src}\n\`\`\``;
    }
    return src;
  });

  return (
    <div style="display:flex;flex-direction:column;height:100%;min-height:0;">
      <div style={TOOLBAR_STYLE}>
        <span class="status-pill st-muted">
          {props.kind === "html" ? "HTML Preview" : props.kind === "mermaid" ? "Mermaid" : "Markdown"}
        </span>
        <span style="font-family:var(--mono);font-size:11.5px;color:var(--text-muted);">
          {baseName(props.path)}
        </span>
        <span class="spacer" />
        <Show when={props.kind === "html"}>
          <button
            type="button"
            class="mini-btn"
            onClick={() => void downloadAuthorizedAsset(rawUrl(), baseName(props.path))}
          >
            Download
          </button>
        </Show>
      </div>
      <Show
        when={props.kind === "html"}
        fallback={
          <div style="flex:1;min-height:0;overflow:auto;padding:18px 24px;">
            <Show
              when={!loading()}
              fallback={
                <div class="files-empty">
                  <span class="mini-spinner" /> Rendering…
                </div>
              }
            >
              <div style="max-width:860px;margin:0 auto;">
                <RichText text={renderedMarkdown()} onOpenFile={props.onOpenFile} />
              </div>
            </Show>
          </div>
        }
      >
        <div style="flex:1;min-height:0;overflow:hidden;background:#fff;">
          <Show
            when={!loading()}
            fallback={
              <div class="files-empty">
                <span class="mini-spinner" /> Loading sandboxed HTML…
              </div>
            }
          >
            <Show
              when={!htmlErr()}
              fallback={<div class="turn-error" style="margin:12px;">{htmlErr()}</div>}
            >
              <iframe
                title={baseName(props.path)}
                sandbox="allow-scripts"
                referrerpolicy="no-referrer"
                srcdoc={sandboxedHtmlDoc()}
                style="width:100%;height:100%;border:0;"
              />
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function JsonCanvasPreview(props: {
  dir: string;
  path: string;
  content?: string;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const [rawText, setRawText] = createSignal<string>(props.content ?? "");
  const [loading, setLoading] = createSignal(props.content === undefined);
  const [fetchErr, setFetchErr] = createSignal("");
  const [scale, setScale] = createSignal(1);
  const [tx, setTx] = createSignal(0);
  const [ty, setTy] = createSignal(0);
  const [dragging, setDragging] = createSignal(false);
  let stageRef: HTMLDivElement | undefined;
  let dragOrigin = { x: 0, y: 0, tx: 0, ty: 0 };

  createEffect(
    () => [props.dir, props.path, props.content] as const,
    ([dir, path, content]) => {
      if (content !== undefined) {
        setRawText(content);
        setLoading(false);
        setFetchErr("");
        return;
      }
      let cancelled = false;
      setLoading(true);
      setFetchErr("");
      void fetchAuthenticatedText(api.fileRawUrl(dir, path))
        .then((txt) => {
          if (cancelled) return;
          setRawText(txt);
        })
        .catch((err) => {
          if (cancelled) return;
          setFetchErr(err instanceof Error ? err.message : "Failed loading canvas");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    },
  );

  const parsed = createMemo(() => parseJsonCanvas(rawText()));
  const bounds = createMemo(() => computeCanvasBounds(parsed().nodes));
  const nodeById = createMemo(() => {
    const map = new Map<string, (typeof parsed extends () => infer R ? R extends { nodes: (infer N)[] } ? N : never : never)>();
    for (const n of parsed().nodes) map.set(n.id, n);
    return map;
  });
  const groupNodes = createMemo(() => parsed().nodes.filter((n) => n.type === "group"));
  const cardNodes = createMemo(() => parsed().nodes.filter((n) => n.type !== "group"));

  const fitView = () => {
    const rect = stageRef?.getBoundingClientRect();
    const w = rect && rect.width > 40 ? rect.width : 820;
    const h = rect && rect.height > 40 ? rect.height : 560;
    const fit = computeFitViewport(bounds(), w, h, 48);
    setScale(fit.scale);
    setTx(fit.tx);
    setTy(fit.ty);
  };

  createEffect(
    () => [bounds(), loading()] as const,
    ([b, isLoading]) => {
      if (isLoading || !b) return;
      requestAnimationFrame(() => fitView());
    },
  );

  const clampZoom = (s: number) => Math.max(0.15, Math.min(3, Math.round(s * 1000) / 1000));

  const zoomAtCenter = (factor: number) => {
    const rect = stageRef?.getBoundingClientRect();
    const cx = (rect?.width ?? 800) / 2;
    const cy = (rect?.height ?? 560) / 2;
    const prevS = scale();
    const nextS = clampZoom(prevS * factor);
    const ratio = nextS / prevS;
    setTx((x) => Math.round(cx - (cx - x) * ratio));
    setTy((y) => Math.round(cy - (cy - y) * ratio));
    setScale(nextS);
  };

  const resolveCanvasFilePath = (fileRef: string): string => {
    const clean = fileRef.replace(/^\/+/, "");
    const slash = props.path.lastIndexOf("/");
    if (slash < 0 || clean.includes("/")) return clean;
    return `${props.path.slice(0, slash)}/${clean}`;
  };

  return (
    <div style="height:100%;min-height:0;display:flex;flex-direction:column;background:var(--canvas);">
      <div
        style="display:flex;align-items:center;gap:8px;padding:6px 12px;border-bottom:1px solid var(--border);background:var(--surface-2);font-size:11.5px;color:var(--text-muted);flex-shrink:0;"
      >
        <span style="font-family:var(--mono);font-weight:600;color:var(--text-soft);">
          Canvas · {parsed().nodes.length} nodes · {parsed().edges.length} edges
        </span>
        <span class="spacer" />
        <button type="button" class="mini-btn" onClick={() => zoomAtCenter(1 / 1.2)} title="Zoom out">
          −
        </button>
        <button
          type="button"
          class="mini-btn"
          style="min-width:46px;text-align:center;"
          onClick={() => {
            setScale(1);
            fitView();
          }}
          title="Fit all nodes"
        >
          {Math.round(scale() * 100)}%
        </button>
        <button type="button" class="mini-btn" onClick={() => zoomAtCenter(1.2)} title="Zoom in">
          +
        </button>
        <button type="button" class="mini-btn" onClick={fitView} title="Fit canvas to viewport">
          Fit
        </button>
      </div>

      <Show
        when={!loading()}
        fallback={<div class="files-empty">Loading canvas…</div>}
      >
        <Show
          when={!fetchErr() && !parsed().error}
          fallback={
            <div class="turn-error" style="margin:14px;">
              {fetchErr() || parsed().error}
            </div>
          }
        >
          <Show
            when={parsed().nodes.length > 0}
            fallback={<div class="files-empty">Empty JSON Canvas</div>}
          >
            <div
              ref={stageRef}
              style={`flex:1;min-height:0;position:relative;overflow:hidden;cursor:${dragging() ? "grabbing" : "grab"};user-select:none;background-color:var(--canvas);background-image:radial-gradient(circle, var(--border-strong) 1px, transparent 1px);background-size:${Math.max(12, Math.round(24 * scale()))}px ${Math.max(12, Math.round(24 * scale()))}px;background-position:${tx()}px ${ty()}px;`}
              onWheel={(e) => {
                e.preventDefault();
                const rect = stageRef?.getBoundingClientRect();
                const mx = rect ? e.clientX - rect.left : 0;
                const my = rect ? e.clientY - rect.top : 0;
                const prevS = scale();
                const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
                const nextS = clampZoom(prevS * factor);
                const ratio = nextS / prevS;
                setTx((x) => Math.round(mx - (mx - x) * ratio));
                setTy((y) => Math.round(my - (my - y) * ratio));
                setScale(nextS);
              }}
              onPointerDown={(e) => {
                if ((e.target as HTMLElement | null)?.closest("a, button, .jc-interactive")) return;
                setDragging(true);
                dragOrigin = { x: e.clientX, y: e.clientY, tx: tx(), ty: ty() };
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!dragging()) return;
                setTx(Math.round(dragOrigin.tx + (e.clientX - dragOrigin.x)));
                setTy(Math.round(dragOrigin.ty + (e.clientY - dragOrigin.y)));
              }}
              onPointerUp={(e) => {
                setDragging(false);
                try {
                  (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
                } catch {}
              }}
            >
              <div
                style={`position:absolute;left:0;top:0;transform-origin:0 0;transform:translate(${tx()}px, ${ty()}px) scale(${scale()});`}
              >
                {/* Group Containers (behind edges & cards) */}
                <For each={groupNodes()}>
                  {(g) => {
                    const col = resolveCanvasColor(g.color);
                    return (
                      <div
                        style={`position:absolute;left:${g.x}px;top:${g.y}px;width:${g.width}px;height:${g.height}px;border-radius:12px;border:1.5px dashed ${col || "var(--border-strong)"};background:${col ? `${col}14` : "rgba(255,255,255,0.025)"};box-sizing:border-box;`}
                      >
                        <Show when={g.label}>
                          <div
                            style={`position:absolute;top:-24px;left:6px;padding:2px 8px;border-radius:6px;font-size:12px;font-weight:600;color:${col || "var(--text-soft)"};background:var(--surface-elevated);border:1px solid ${col || "var(--border)"};white-space:nowrap;`}
                          >
                            {g.label}
                          </div>
                        </Show>
                      </div>
                    );
                  }}
                </For>

                {/* Cubic Bezier Edges + Arrowheads + Labels */}
                <svg
                  style="position:absolute;left:0;top:0;overflow:visible;pointer-events:none;width:1px;height:1px;"
                >
                  <defs>
                    <marker
                      id="jc-arrow-default"
                      viewBox="0 0 10 10"
                      refX="8.5"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--text-muted)" />
                    </marker>
                  </defs>
                  <For each={parsed().edges}>
                    {(edge) => {
                      const from = () => nodeById().get(edge.fromNode);
                      const to = () => nodeById().get(edge.toNode);
                      const geom = () => {
                        const a = from();
                        const b = to();
                        return a && b ? computeCanvasEdgeGeometry(edge, a, b) : null;
                      };
                      const stroke = resolveCanvasColor(edge.color) || "var(--text-muted)";
                      return (
                        <Show when={geom()}>
                          {(g) => (
                            <g>
                              <path
                                d={g().path}
                                fill="none"
                                stroke={stroke}
                                stroke-width="2"
                                stroke-opacity="0.78"
                                marker-start={edge.fromEnd === "arrow" ? "url(#jc-arrow-default)" : undefined}
                                marker-end={edge.toEnd === "arrow" ? "url(#jc-arrow-default)" : undefined}
                              />
                            </g>
                          )}
                        </Show>
                      );
                    }}
                  </For>
                </svg>

                {/* Edge Labels */}
                <For each={parsed().edges}>
                  {(edge) => {
                    const geom = () => {
                      const a = nodeById().get(edge.fromNode);
                      const b = nodeById().get(edge.toNode);
                      return a && b && edge.label ? computeCanvasEdgeGeometry(edge, a, b) : null;
                    };
                    return (
                      <Show when={geom()}>
                        {(g) => (
                          <div
                            style={`position:absolute;left:${g().midX}px;top:${g().midY}px;transform:translate(-50%,-50%);padding:2px 7px;border-radius:999px;background:var(--surface-elevated);border:1px solid var(--border);font-size:11px;color:var(--text-soft);white-space:nowrap;pointer-events:none;`}
                          >
                            {edge.label}
                          </div>
                        )}
                      </Show>
                    );
                  }}
                </For>

                {/* Text, File, and Link Cards */}
                <For each={cardNodes()}>
                  {(node) => {
                    const accent = resolveCanvasColor(node.color);
                    const borderColor = accent || "var(--border-strong)";
                    return (
                      <div
                        class="jc-interactive"
                        style={`position:absolute;left:${node.x}px;top:${node.y}px;width:${node.width}px;height:${node.height}px;border-radius:10px;border:1.5px solid ${borderColor};background:var(--surface);box-shadow:0 4px 16px rgba(0,0,0,0.22);display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;user-select:text;`}
                      >
                        <Show when={accent}>
                          <div style={`height:3px;width:100%;background:${accent};flex-shrink:0;`} />
                        </Show>
                        <Show when={node.type === "text"}>
                          <div style="flex:1;overflow:auto;padding:10px 12px;font-size:13px;line-height:1.48;color:var(--text);">
                            <RichText
                              text={node.text || ""}
                              showSourceToggle={false}
                              onOpenFile={props.onOpenFile}
                            />
                          </div>
                        </Show>
                        <Show when={node.type === "file"}>
                          <button
                            type="button"
                            style="flex:1;border:none;background:transparent;text-align:left;padding:12px;cursor:pointer;display:flex;flex-direction:column;justify-content:center;gap:4px;color:var(--text);"
                            onClick={() => {
                              if (node.file) props.onOpenFile?.(resolveCanvasFilePath(node.file), 1);
                            }}
                          >
                            <span style="font-size:10.5px;font-family:var(--mono);color:var(--text-muted);text-transform:uppercase;">
                              File
                            </span>
                            <span style="font-size:13px;font-weight:600;color:var(--accent);word-break:break-word;">
                              {node.file || "(file)"}
                              {node.subpath || ""}
                            </span>
                          </button>
                        </Show>
                        <Show when={node.type === "link"}>
                          <button
                            type="button"
                            style="flex:1;border:none;background:transparent;text-align:left;padding:12px;cursor:pointer;display:flex;flex-direction:column;justify-content:center;gap:4px;color:var(--text);"
                            onClick={() => {
                              const safe = safeExternalOpenUrl(node.url || "");
                              if (safe) openInExternalBrowser(safe);
                            }}
                          >
                            <span style="font-size:10.5px;font-family:var(--mono);color:var(--text-muted);text-transform:uppercase;">
                              Link ↗
                            </span>
                            <span style="font-size:12.5px;color:var(--accent);word-break:break-all;">
                              {node.url || ""}
                            </span>
                          </button>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}

export function RichFilePreview(props: RichFilePreviewProps) {
  const kind = createMemo(() => getRichPreviewKind(props.path));

  return (
    <div style="height:100%;min-height:0;display:flex;flex-direction:column;">
      <Show when={kind() === "image"}>
        <ImagePreview dir={props.dir} path={props.path} size={props.size} />
      </Show>
      <Show when={kind() === "video" || kind() === "audio"}>
        <MediaPreview
          dir={props.dir}
          path={props.path}
          kind={kind() as "video" | "audio"}
          size={props.size}
        />
      </Show>
      <Show when={kind() === "pdf"}>
        <PdfPreview dir={props.dir} path={props.path} />
      </Show>
      <Show when={kind() === "font"}>
        <FontPreview dir={props.dir} path={props.path} />
      </Show>
      <Show when={kind() === "sqlite"}>
        <SqlitePreview dir={props.dir} path={props.path} />
      </Show>
      <Show when={kind() === "archive"}>
        <ArchivePreview dir={props.dir} path={props.path} />
      </Show>
      <Show when={kind() === "spreadsheet"}>
        <SpreadsheetPreview dir={props.dir} path={props.path} />
      </Show>
      <Show when={kind() === "office" || kind() === "slides"}>
        <OfficePreview
          dir={props.dir}
          path={props.path}
          kind={kind() as "office" | "slides"}
        />
      </Show>
      <Show when={kind() === "notebook"}>
        <NotebookPreview dir={props.dir} path={props.path} />
      </Show>
      <Show when={kind() === "epub"}>
        <EpubPreview dir={props.dir} path={props.path} />
      </Show>
      <Show when={kind() === "markdown" || kind() === "mermaid" || kind() === "html"}>
        <MarkdownMermaidHtmlPreview
          dir={props.dir}
          path={props.path}
          kind={kind() as "markdown" | "mermaid" | "html"}
          content={props.content}
          onOpenInPreview={props.onOpenInPreview}
          onOpenFile={props.onOpenFile}
        />
      </Show>
      <Show when={kind() === "canvas"}>
        <JsonCanvasPreview
          dir={props.dir}
          path={props.path}
          content={props.content}
          onOpenFile={props.onOpenFile}
        />
      </Show>
      <Show when={!kind()}>
        <div class="files-empty">
          <div style="display:flex;flex-direction:column;align-items:center;gap:10px;">
            <div>Preview not available for {baseName(props.path)}</div>
            <button
              type="button"
              class="mini-btn primary"
              onClick={() => void downloadAuthorizedAsset(api.fileRawUrl(props.dir, props.path), baseName(props.path))}
            >
              Download raw file
            </button>
          </div>
        </div>
      </Show>
    </div>
  );
}
