import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { RichText } from "./markdown";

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
    ext === "ipynb"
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

function ImagePreview(props: { dir: string; path: string; size?: number }) {
  const [zoomMode, setZoomMode] = createSignal<"fit" | "custom">("fit");
  const [zoomPct, setZoomPct] = createSignal(100);
  const [dims, setDims] = createSignal<{ w: number; h: number } | null>(null);
  const [loadErr, setLoadErr] = createSignal(false);

  const rawUrl = createMemo(() => api.fileRawUrl(props.dir, props.path));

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
        <a
          class="mini-btn"
          href={rawUrl()}
          download={baseName(props.path)}
          style="text-decoration:none;"
        >
          Download
        </a>
        <a
          class="mini-btn"
          href={rawUrl()}
          target="_blank"
          rel="noreferrer"
          style="text-decoration:none;"
        >
          Open ↗
        </a>
      </div>
      <div
        style="flex:1;min-height:0;overflow:auto;display:flex;align-items:center;justify-content:center;padding:16px;background:repeating-conic-gradient(rgba(128,128,128,0.12) 0% 25%, transparent 0% 50%) 50% / 16px 16px;"
      >
        <Show
          when={!loadErr()}
          fallback={<div class="files-empty">Unable to load image preview.</div>}
        >
          <img
            src={rawUrl()}
            alt={baseName(props.path)}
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
      </div>
    </div>
  );
}

function MediaPreview(props: { dir: string; path: string; kind: "video" | "audio"; size?: number }) {
  const rawUrl = createMemo(() => api.fileRawUrl(props.dir, props.path));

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
        <a
          class="mini-btn"
          href={rawUrl()}
          download={baseName(props.path)}
          style="text-decoration:none;"
        >
          Download
        </a>
        <a
          class="mini-btn"
          href={rawUrl()}
          target="_blank"
          rel="noreferrer"
          style="text-decoration:none;"
        >
          Open ↗
        </a>
      </div>
      <div style="flex:1;min-height:0;overflow:auto;display:flex;align-items:center;justify-content:center;padding:20px;">
        <Show
          when={props.kind === "video"}
          fallback={
            <div style="display:flex;flex-direction:column;align-items:center;gap:14px;padding:24px 28px;border:1px solid var(--border);border-radius:10px;background:var(--surface-elevated);max-width:520px;width:100%;">
              <div style="font-size:28px;opacity:0.85;">♫</div>
              <div style="font-size:13px;font-weight:500;text-align:center;word-break:break-all;">
                {baseName(props.path)}
              </div>
              <audio controls src={rawUrl()} style="width:100%;" />
            </div>
          }
        >
          <video
            controls
            src={rawUrl()}
            style="max-width:100%;max-height:100%;border-radius:8px;background:#000;box-shadow:0 6px 24px rgba(0,0,0,0.35);"
          />
        </Show>
      </div>
    </div>
  );
}

function PdfPreview(props: { dir: string; path: string }) {
  const [zoom, setZoom] = createSignal(100);
  const rawUrl = createMemo(() => api.fileRawUrl(props.dir, props.path));
  const iframeSrc = createMemo(() => `${rawUrl()}#zoom=${zoom()}`);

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
        <a
          class="mini-btn"
          href={rawUrl()}
          download={baseName(props.path)}
          style="text-decoration:none;"
        >
          Download
        </a>
        <a
          class="mini-btn primary"
          href={rawUrl()}
          target="_blank"
          rel="noreferrer"
          style="text-decoration:none;"
        >
          Open in new tab ↗
        </a>
      </div>
      <div style="flex:1;min-height:0;overflow:hidden;background:var(--surface);">
        <iframe
          src={iframeSrc()}
          title={baseName(props.path)}
          style="width:100%;height:100%;border:0;background:#fff;"
        />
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

  createEffect(
    () => rawUrl(),
    (url) => {
      let cancelled = false;
      const uniqueName = `DuetPreviewFont_${Math.random().toString(36).slice(2, 10)}`;
      setStatus("loading");
      setErrorMsg("");

      let addedFace: FontFace | null = null;
      let styleEl: HTMLStyleElement | null = null;

      if (typeof FontFace !== "undefined" && document.fonts) {
        try {
          const face = new FontFace(uniqueName, `url("${url}")`);
          void face
            .load()
            .then((loaded) => {
              if (cancelled) return;
              document.fonts.add(loaded);
              addedFace = loaded;
              setFamilyName(uniqueName);
              setStatus("ready");
            })
            .catch((err) => {
              if (cancelled) return;
              setErrorMsg(err instanceof Error ? err.message : "Failed to load font");
              setStatus("error");
            });
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to register font");
          setStatus("error");
        }
      } else {
        styleEl = document.createElement("style");
        styleEl.textContent = `@font-face { font-family: "${uniqueName}"; src: url("${url}"); }`;
        document.head.appendChild(styleEl);
        setFamilyName(uniqueName);
        setStatus("ready");
      }

      return () => {
        cancelled = true;
        if (addedFace && document.fonts) {
          try {
            document.fonts.delete(addedFace);
          } catch {}
        }
        if (styleEl && styleEl.parentNode) {
          styleEl.parentNode.removeChild(styleEl);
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
        <a
          class="mini-btn"
          href={rawUrl()}
          download={baseName(props.path)}
          style="text-decoration:none;"
        >
          Download
        </a>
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

  const fetchPage = async (tbl: string, off: number) => {
    setLoading(true);
    setErr("");
    try {
      const res = (await api.filesInspect({
        dir: props.dir,
        path: props.path,
        kind: "sqlite",
        table: tbl,
        offset: off,
      })) as SqliteInspectData;
      if (!res.ok) {
        setErr(res.error || "Failed to inspect SQLite database");
        setData(null);
      } else {
        setData(res);
        if (res.table && res.table !== table()) setTable(res.table);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to inspect SQLite database");
    } finally {
      setLoading(false);
    }
  };

  createEffect(
    () => `${props.dir}::${props.path}`,
    () => {
      setTable("");
      setOffset(0);
      void fetchPage("", 0);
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

  const loadArchive = async () => {
    setLoading(true);
    setErr("");
    setActiveEntry(null);
    try {
      const res = (await api.filesInspect({
        dir: props.dir,
        path: props.path,
        kind: "archive",
      })) as ArchiveInspectData;
      if (!res.ok) {
        setErr(res.error || "Failed to read archive");
        setEntries([]);
      } else {
        setEntries(res.entries ?? []);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to read archive");
    } finally {
      setLoading(false);
    }
  };

  createEffect(
    () => `${props.dir}::${props.path}`,
    () => {
      setFilter("");
      void loadArchive();
    },
  );

  const inspectEntry = async (entryName: string) => {
    setEntryLoading(true);
    setErr("");
    try {
      const res = (await api.filesInspect({
        dir: props.dir,
        path: props.path,
        kind: "archive",
        entry: entryName,
      })) as { ok: boolean; text?: string; error?: string };
      if (!res.ok) {
        setErr(res.error || "Failed to inspect archive entry");
      } else {
        setActiveEntry({ name: entryName, text: res.text ?? "" });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to inspect entry");
    } finally {
      setEntryLoading(false);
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
        <a
          class="mini-btn"
          href={api.fileRawUrl(props.dir, props.path)}
          download={baseName(props.path)}
          style="text-decoration:none;"
        >
          Download
        </a>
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
                  <span style="opacity:0.7;">{item.is_dir ? "📁" : "📄"}</span>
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

  const loadSheet = async (sheetName = "") => {
    setLoading(true);
    setErr("");
    try {
      const res = (await api.filesInspect({
        dir: props.dir,
        path: props.path,
        table: sheetName,
      })) as SpreadsheetInspectData;
      if (!res.ok) {
        setErr(res.error || "Failed to load spreadsheet");
        setRows([]);
      } else {
        setSheets(res.sheets ?? []);
        setActiveSheet(res.sheet ?? "");
        setRows(res.rows ?? []);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load spreadsheet");
    } finally {
      setLoading(false);
    }
  };

  createEffect(
    () => `${props.dir}::${props.path}`,
    () => {
      void loadSheet("");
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
        <a
          class="mini-btn"
          href={api.fileRawUrl(props.dir, props.path)}
          download={baseName(props.path)}
          style="text-decoration:none;"
        >
          Download
        </a>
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

  createEffect(
    () => `${props.dir}::${props.path}`,
    () => {
      setLoading(true);
      setErr("");
      setSlideIdx(0);
      void api
        .filesInspect({ dir: props.dir, path: props.path })
        .then((res: DocumentInspectData & SlidesInspectData) => {
          if (!res.ok) {
            setErr(res.error || "Failed to inspect document");
            setParagraphs([]);
            setSlides([]);
          } else {
            setParagraphs(res.paragraphs ?? []);
            setSlides(res.slides ?? []);
          }
        })
        .catch((e) => setErr(e instanceof Error ? e.message : "Failed to inspect document"))
        .finally(() => setLoading(false));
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
        <a
          class="mini-btn"
          href={api.fileRawUrl(props.dir, props.path)}
          download={baseName(props.path)}
          style="text-decoration:none;"
        >
          Download
        </a>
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

  createEffect(
    () => `${props.dir}::${props.path}`,
    () => {
      setLoading(true);
      setErr("");
      void api
        .filesInspect({ dir: props.dir, path: props.path })
        .then((res: NotebookInspectData) => {
          if (!res.ok) {
            setErr(res.error || "Failed to parse notebook");
            setCells([]);
          } else {
            setCells(res.cells ?? []);
          }
        })
        .catch((e) => setErr(e instanceof Error ? e.message : "Failed to parse notebook"))
        .finally(() => setLoading(false));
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

  onCleanup(() => stopSpeech());

  createEffect(
    () => `${props.dir}::${props.path}`,
    () => {
      stopSpeech();
      setLoading(true);
      setErr("");
      setChapterIdx(0);
      void api
        .filesInspect({ dir: props.dir, path: props.path })
        .then((res: EpubInspectData) => {
          if (!res.ok) {
            setErr(res.error || "Failed to read EPUB");
            setChapters([]);
          } else {
            setChapters(res.chapters ?? []);
          }
        })
        .catch((e) => setErr(e instanceof Error ? e.message : "Failed to read EPUB"))
        .finally(() => setLoading(false));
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
          {speaking() ? "⏹ Stop reading" : "🔊 Read aloud"}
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

  const rawUrl = createMemo(() => api.fileRawUrl(props.dir, props.path));

  createEffect(
    () => ({ dir: props.dir, path: props.path, hasContent: props.content !== undefined, kind: props.kind }),
    ({ dir, path, hasContent, kind }) => {
      if (hasContent || kind === "html") return;
      setLoading(true);
      void api
        .filesRead(path, dir)
        .then((res) => setFetchedText(res.content || ""))
        .catch(() => setFetchedText(""))
        .finally(() => setLoading(false));
    },
  );

  const sourceText = createMemo(() =>
    props.content !== undefined ? props.content : fetchedText(),
  );

  const renderedMarkdown = createMemo(() => {
    const src = sourceText();
    if (props.kind === "mermaid") {
      return `\`\`\`mermaid\n${src}\n\`\`\``;
    }
    return src;
  });

  const openInBrowserPreview = () => {
    const url = rawUrl();
    if (props.onOpenInPreview) {
      props.onOpenInPreview(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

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
          <button type="button" class="mini-btn primary" onClick={openInBrowserPreview}>
            Open in preview browser ↗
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
          <iframe
            title={baseName(props.path)}
            sandbox="allow-scripts allow-forms"
            src={props.content !== undefined ? undefined : rawUrl()}
            srcdoc={props.content !== undefined ? props.content : undefined}
            style="width:100%;height:100%;border:0;"
          />
        </div>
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
      <Show when={!kind()}>
        <div class="files-empty">
          <div style="display:flex;flex-direction:column;align-items:center;gap:10px;">
            <div>Preview not available for {baseName(props.path)}</div>
            <a
              class="mini-btn primary"
              href={api.fileRawUrl(props.dir, props.path)}
              download={baseName(props.path)}
              style="text-decoration:none;"
            >
              Download raw file
            </a>
          </div>
        </div>
      </Show>
    </div>
  );
}
