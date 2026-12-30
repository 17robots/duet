import { For, Show, createEffect, createMemo, createProjection, createSignal, onCleanup } from "solid-js";
import { api, downloadAuthorizedAsset } from "./api";
import { WIDTH_LABELS } from "./paneWidths";
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from "./ContextMenu";
import {
  RichFilePreview,
  getRichPreviewKind,
  isDualModePreviewable,
  isRichPreviewable,
} from "./FilePreviewers";
import type {
  ColumnWidthPreset,
  FileReadResponse,
  FileSearchHit,
  LabRunResponse,
  LazyFileEntry,
} from "./types";

let filesHlMod: (typeof import("./highlighter")) | null = null;
let filesHlPromise: Promise<typeof import("./highlighter")> | null = null;
function ensureFilesHighlighter() {
  if (!filesHlPromise) {
    filesHlPromise = import("./highlighter")
      .then((m) => {
        filesHlMod = m;
        return m;
      })
      .catch((err) => {
        filesHlPromise = null;
        throw err;
      });
  }
  return filesHlPromise;
}

const EXT_TO_LAB: Record<string, string> = {
  dyn: "dyn",
  dcf: "dcf",
  ts: "ts",
  tsx: "ts",
  js: "ts",
  py: "python",
  rs: "rust",
  go: "go",
  c: "c",
  zig: "zig",
  lua: "lua",
  sh: "bash",
};

function extOf(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".tar.gz")) return "tgz";
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return "";
  return lower.slice(dot + 1);
}

function parentDirOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash >= 0 ? path.slice(0, slash) : "";
}

function joinRelPath(dir: string, name: string): string {
  const cleanDir = dir.replace(/^\/+|\/+$/g, "");
  const cleanName = name.replace(/^\/+/, "");
  return cleanDir ? `${cleanDir}/${cleanName}` : cleanName;
}

function resolveEditorPath(rootDir: string, relPath: string): string {
  if (!rootDir || rootDir === ".") return relPath;
  return `${rootDir.replace(/\/+$/, "")}/${relPath.replace(/^\/+/, "")}`;
}

function isSensitiveFilePath(path: string): boolean {
  const clean = (path || "").replace(/\\/g, "/").toLowerCase();
  const base = clean.split("/").pop() || "";
  if (!base) return false;
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base.endsWith(".p12") ||
    base.endsWith(".pfx") ||
    base.endsWith(".jks")
  ) {
    return true;
  }
  if (
    base.startsWith("id_rsa") ||
    base.startsWith("id_ed25519") ||
    base.startsWith("id_ecdsa") ||
    base.startsWith("id_dsa")
  ) {
    return true;
  }
  if (clean.includes("secret") || clean.includes("credentials")) return true;
  return false;
}

function draftStorageKey(dir: string, path: string): string {
  return `duet.files.draft:${dir || "."}:${path}`;
}

function readDraft(dir: string, path: string): string | null {
  if (isSensitiveFilePath(path)) return null;
  try {
    return localStorage.getItem(draftStorageKey(dir, path));
  } catch {
    return null;
  }
}

function writeDraft(dir: string, path: string, content: string): void {
  if (isSensitiveFilePath(path)) return;
  try {
    localStorage.setItem(draftStorageKey(dir, path), content);
  } catch {}
}

function normalizeGitBadge(raw: string): { code: string; color: string } | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (s === "??" || s === "U") return { code: "U", color: "var(--ok)" };
  if (s.includes("D")) return { code: "D", color: "var(--err)" };
  if (s.includes("A")) return { code: "A", color: "var(--ok)" };
  if (s.includes("R")) return { code: "R", color: "var(--accent)" };
  if (s.includes("M")) return { code: "M", color: "var(--warn)" };
  return { code: s.slice(0, 2), color: "var(--text-muted)" };
}

function fileTypeGlyph(entry: LazyFileEntry, expanded: boolean): { icon: string; color: string } {
  if (entry.is_dir) {
    return { icon: expanded ? "▾" : "▸", color: "var(--text-soft)" };
  }
  const kind = getRichPreviewKind(entry.path);
  if (kind === "image") return { icon: "▣", color: "#c084fc" };
  if (kind === "video") return { icon: "▶", color: "#f472b6" };
  if (kind === "audio") return { icon: "AUD", color: "#38bdf8" };
  if (kind === "pdf") return { icon: "▤", color: "#fb7185" };
  if (kind === "font") return { icon: "Aa", color: "#f59e0b" };
  if (kind === "sqlite") return { icon: "DB", color: "#34d399" };
  if (kind === "archive") return { icon: "◫", color: "#fbbf24" };
  if (kind === "spreadsheet") return { icon: "⊞", color: "#4ade80" };
  if (kind === "office" || kind === "slides") return { icon: "◧", color: "#60a5fa" };
  if (kind === "notebook") return { icon: "◈", color: "#fb923c" };
  if (kind === "epub") return { icon: "▤", color: "#a78bfa" };
  if (kind === "markdown") return { icon: "M↓", color: "#7dd3fc" };
  if (kind === "mermaid") return { icon: "◇", color: "#34d399" };
  if (kind === "html") return { icon: "<>", color: "#fb923c" };
  const ext = extOf(entry.path);
  if (ext === "ts" || ext === "tsx") return { icon: "TS", color: "#60a5fa" };
  if (ext === "js" || ext === "jsx" || ext === "mjs") return { icon: "JS", color: "#fbbf24" };
  if (ext === "py") return { icon: "PY", color: "#34d399" };
  if (ext === "rs") return { icon: "RS", color: "#fb923c" };
  if (ext === "go") return { icon: "GO", color: "#38bdf8" };
  if (ext === "dyn" || ext === "dcf") return { icon: "◆", color: "#a5b4fc" };
  if (ext === "json" || ext === "toml" || ext === "yaml" || ext === "yml")
    return { icon: "{}", color: "#facc15" };
  if (ext === "css" || ext === "scss") return { icon: "#", color: "#c084fc" };
  if (ext === "sh" || ext === "bash" || ext === "zsh") return { icon: "$", color: "#4ade80" };
  return { icon: "·", color: "var(--text-dim)" };
}

interface VisibleTreeNode {
  entry: LazyFileEntry;
  depth: number;
}

interface InlineOpState {
  kind: "create_file" | "create_dir" | "rename" | "delete";
  targetPath: string;
  baseDir: string;
  value: string;
}

export interface FilesPaneProps {
  paneId?: string;
  dir: string;
  initialPath?: string;
  initialLine?: number;
  focused: boolean;
  zenFocused: boolean;
  overviewMode: boolean;
  columnWidth: ColumnWidthPreset;
  isStacked: boolean;
  canConsumeRight: boolean;
  onFocus: () => void;
  onToggleZenFocus: () => void;
  onCycleWidth: () => void;
  onConsumeRight: () => void;
  onExpel: () => void;
  onSpawnChatWithPrompt: (prompt: string) => void;
  onClosePane: () => void;
  onOpenInPreview?: (url: string) => void;
  onAddToChat?: (mention: string) => void;
}

export function FilesPane(props: FilesPaneProps) {
  const [dirEntries, setDirEntries] = createSignal<Record<string, LazyFileEntry[]>>({});
  const [expandedDirs, setExpandedDirs] = createSignal<Record<string, boolean>>({});
  const [loadingDirs, setLoadingDirs] = createSignal<Record<string, boolean>>({});
  const [filter, setFilter] = createSignal("");
  const [selectedPath, setSelectedPath] = createSignal("");
  const [selectedEntrySize, setSelectedEntrySize] = createSignal<number | undefined>(undefined);
  const [fileData, setFileData] = createSignal<FileReadResponse | null>(null);
  const [highlightLine, setHighlightLine] = createSignal<number>(0);
  const [loading, setLoading] = createSignal(false);
  const [fileError, setFileError] = createSignal("");
  const [copied, setCopied] = createSignal(false);
  const [running, setRunning] = createSignal(false);
  const [runResult, setRunResult] = createSignal<LabRunResponse | null>(null);
  const [railMode, setRailMode] = createSignal<"tree" | "search">("tree");
  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchHits, setSearchHits] = createSignal<FileSearchHit[]>([]);
  const [searchTruncated, setSearchTruncated] = createSignal(false);
  const [searching, setSearching] = createSignal(false);
  const [editing, setEditing] = createSignal(false);
  const [editDraft, setEditDraft] = createSignal("");
  const [restoredDraft, setRestoredDraft] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [saveNote, setSaveNote] = createSignal("");
  const [wordWrap, setWordWrap] = createSignal(false);
  const [viewMode, setViewMode] = createSignal<"preview" | "code">("preview");
  const [selectedSnippet, setSelectedSnippet] = createSignal<{
    text: string;
    startLine: number;
    endLine: number;
  } | null>(null);
  const [quoteComment, setQuoteComment] = createSignal("");
  const [anchorLine, setAnchorLine] = createSignal<number>(0);
  const [ctxMenu, setCtxMenu] = createSignal<ContextMenuState | null>(null);
  const [inlineOp, setInlineOp] = createSignal<InlineOpState | null>(null);
  const [opBusy, setOpBusy] = createSignal(false);
  const [opError, setOpError] = createSignal("");
  const [hlReady, setHlReady] = createSignal(Boolean(filesHlMod));

  let codeScrollRef: HTMLDivElement | undefined;
  let searchTimer: number | undefined;
  let saveNoteTimer: number | undefined;
  let dirSeq = 0;
  let openSeq = 0;
  let searchSeq = 0;
  let codeScrollRaf: number | null = null;
  const draftWriteTimers = new Map<string, number>();
  const pendingDraftPayloads = new Map<string, { dir: string; path: string; content: string }>();

  const flushPendingDrafts = () => {
    for (const [key, timer] of draftWriteTimers.entries()) {
      window.clearTimeout(timer);
      draftWriteTimers.delete(key);
    }
    for (const [key, payload] of pendingDraftPayloads.entries()) {
      pendingDraftPayloads.delete(key);
      writeDraft(payload.dir, payload.path, payload.content);
    }
  };

  const flashSaveNote = (msg: string, ms = 1800) => {
    if (saveNoteTimer !== undefined) {
      window.clearTimeout(saveNoteTimer);
      saveNoteTimer = undefined;
    }
    setSaveNote(msg);
    if (ms > 0) {
      saveNoteTimer = window.setTimeout(() => {
        saveNoteTimer = undefined;
        setSaveNote("");
      }, ms);
    }
  };

  const scheduleWriteDraft = (dir: string, path: string, content: string): void => {
    if (isSensitiveFilePath(path)) return;
    const key = draftStorageKey(dir, path);
    const prev = draftWriteTimers.get(key);
    if (prev !== undefined) window.clearTimeout(prev);
    pendingDraftPayloads.set(key, { dir, path, content });
    const timer = window.setTimeout(() => {
      draftWriteTimers.delete(key);
      const pending = pendingDraftPayloads.get(key);
      pendingDraftPayloads.delete(key);
      writeDraft(dir, path, pending ? pending.content : content);
    }, 350);
    draftWriteTimers.set(key, timer);
  };

  const clearDraft = (dir: string, path: string): void => {
    const key = draftStorageKey(dir, path);
    const prev = draftWriteTimers.get(key);
    if (prev !== undefined) {
      window.clearTimeout(prev);
      draftWriteTimers.delete(key);
    }
    pendingDraftPayloads.delete(key);
    if (isSensitiveFilePath(path)) return;
    try {
      localStorage.removeItem(key);
    } catch {}
  };

  if (typeof window !== "undefined") {
    const onPageHide = () => flushPendingDrafts();
    window.addEventListener("pagehide", onPageHide);
    onCleanup(() => window.removeEventListener("pagehide", onPageHide));
  }

  onCleanup(() => {
    dirSeq += 1;
    openSeq += 1;
    searchSeq += 1;
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer);
      searchTimer = undefined;
    }
    if (saveNoteTimer !== undefined) {
      window.clearTimeout(saveNoteTimer);
      saveNoteTimer = undefined;
    }
    if (codeScrollRaf !== null) {
      cancelAnimationFrame(codeScrollRaf);
      codeScrollRaf = null;
    }
    flushPendingDrafts();
  });

  const [codeScrollTop, setCodeScrollTop] = createSignal(0);
  const [codeViewportH, setCodeViewportH] = createSignal(800);
  const CODE_ROW_PX = 20;
  const CODE_WINDOW_THRESHOLD = 200;
  const CODE_WINDOW_OVERSCAN = 50;

  // O(1) per-line highlight selector via Solid 2.0 projection store
  const highlightLineMap = createProjection<Record<number, boolean>>(
    (draft) => {
      const cur = highlightLine();
      for (const k of Object.keys(draft)) {
        const n = Number(k);
        if (n !== cur) delete draft[n];
      }
      if (cur > 0) draft[cur] = true;
    },
    {},
  );
  const isHighlightedLine = (ln: number) => Boolean(highlightLineMap[ln]);
  let searchInputRef: HTMLInputElement | undefined;
  let inlineOpInputRef: HTMLInputElement | undefined;
  let editorAreaRef: HTMLTextAreaElement | undefined;
  let editorGutterRef: HTMLElement | undefined;
  let editorBackdropRef: HTMLPreElement | undefined;

  const isDirty = createMemo(() => {
    const fd = fileData();
    if (!fd || fd.binary) return false;
    return editDraft() !== (fd.content ?? "");
  });

  const activeContent = createMemo(() => {
    const fd = fileData();
    if (!fd || fd.binary) return "";
    return isDirty() ? editDraft() : fd.content;
  });

  const requestClosePane = () => {
    if (
      isDirty() &&
      !window.confirm("You have unsaved edits in this file. Close without saving?")
    ) {
      return;
    }
    flushPendingDrafts();
    props.onClosePane();
  };

  // Listen for Alt+W / sidebar close requests targeting this files pane
  if (typeof window !== "undefined") {
    const onRequestCloseFiles = (ev: Event) => {
      const ce = ev as CustomEvent<{ paneId?: string }>;
      if (props.paneId && ce.detail?.paneId === props.paneId) {
        ev.preventDefault();
        requestClosePane();
      }
    };
    window.addEventListener("duet:request-close-files", onRequestCloseFiles);
    onCleanup(() => window.removeEventListener("duet:request-close-files", onRequestCloseFiles));
  }
  const labLang = createMemo(() => EXT_TO_LAB[extOf(selectedPath())] ?? "");
  const pathIsRich = createMemo(() => isRichPreviewable(selectedPath()));
  const pathIsDual = createMemo(() => isDualModePreviewable(selectedPath()));

  const showRichPreview = createMemo(() => {
    const p = selectedPath();
    if (!p || editing()) return false;
    if (!pathIsRich()) return false;
    if (pathIsDual()) return viewMode() === "preview";
    return true;
  });

  const breadcrumbs = createMemo(() => {
    const p = selectedPath();
    if (!p) return [];
    const parts = p.split("/").filter(Boolean);
    return parts.map((name, i) => ({
      name,
      path: parts.slice(0, i + 1).join("/"),
      isLast: i === parts.length - 1,
    }));
  });

  const splitBalancedHtmlLines = (html: string): string[] => {
    const rawLines = html.split("\n");
    const openTags: string[] = [];
    const tagRe = /<\/?span\b[^>]*>/gi;
    return rawLines.map((line) => {
      const prefix = openTags.join("");
      tagRe.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = tagRe.exec(line)) !== null) {
        if (m[0].startsWith("</")) {
          if (openTags.length > 0) openTags.pop();
        } else {
          openTags.push(m[0]);
        }
      }
      const suffix = openTags.length > 0 ? "</span>".repeat(openTags.length) : "";
      return prefix + line + suffix;
    });
  };

  const highlightedLines = createMemo(() => {
    const fd = fileData();
    const content = activeContent();
    if (!fd || fd.binary || !content) return [];
    const ext = extOf(fd.path);
    const rawLines = content.split("\n");
    const canHighlight =
      hlReady() &&
      filesHlMod &&
      content.length <= 50_000 &&
      rawLines.length <= 2_000;
    if (canHighlight) void filesHlMod!.highlighterGrammarVersion();
    const html = canHighlight ? filesHlMod!.highlightCode(content, ext) : "";
    if (!html) {
      return rawLines.map((line, i) => ({ ln: i + 1, raw: line, html: "" }));
    }
    return splitBalancedHtmlLines(html).map((line, i) => ({ ln: i + 1, raw: "", html: line }));
  });

  const windowedLines = createMemo(() => {
    const all = highlightedLines();
    if (wordWrap() || all.length <= CODE_WINDOW_THRESHOLD) {
      return { items: all, topPad: 0, bottomPad: 0 };
    }
    const top = Math.max(0, codeScrollTop());
    const vh = Math.max(300, codeViewportH());
    const startIdx = Math.max(0, Math.floor(top / CODE_ROW_PX) - CODE_WINDOW_OVERSCAN);
    const endIdx = Math.min(all.length, Math.ceil((top + vh) / CODE_ROW_PX) + CODE_WINDOW_OVERSCAN);
    return {
      items: all.slice(startIdx, endIdx),
      topPad: startIdx * CODE_ROW_PX,
      bottomPad: Math.max(0, (all.length - endIdx) * CODE_ROW_PX),
    };
  });

  const editLineCount = createMemo(() => {
    const s = editDraft();
    let count = 1;
    let idx = s.indexOf("\n");
    while (idx !== -1) {
      count += 1;
      idx = s.indexOf("\n", idx + 1);
    }
    return count;
  });

  const [editHighlightedHtml, setEditHighlightedHtml] = createSignal("");
  createEffect(
    () =>
      editing() && hlReady()
        ? { text: editDraft(), ext: extOf(selectedPath()) }
        : null,
    (cur) => {
      if (!cur || !filesHlMod || cur.text.length > 50_000) {
        setEditHighlightedHtml("");
        return;
      }
      const timer = window.setTimeout(() => {
        if (!editing() || !filesHlMod) return;
        const h = filesHlMod.highlightCode(cur.text, cur.ext);
        setEditHighlightedHtml(h ? h + (cur.text.endsWith("\n") ? " " : "") : "");
      }, 120);
      return () => window.clearTimeout(timer);
    },
  );

  const visibleTree = createMemo<VisibleTreeNode[]>(() => {
    const map = dirEntries();
    const expanded = expandedDirs();
    const q = filter().trim().toLowerCase();

    if (q) {
      const seen = new Set<string>();
      const matches: VisibleTreeNode[] = [];
      const walkAll = (sub: string, depth: number) => {
        const list = map[sub];
        if (!list) return;
        for (const entry of list) {
          if (seen.has(entry.path)) continue;
          seen.add(entry.path);
          if (entry.path.toLowerCase().includes(q) || entry.name.toLowerCase().includes(q)) {
            matches.push({ entry, depth: 0 });
          }
          if (entry.is_dir && map[entry.path]) {
            walkAll(entry.path, depth + 1);
          }
        }
      };
      walkAll("", 0);
      return matches;
    }

    const out: VisibleTreeNode[] = [];
    const walk = (sub: string, depth: number) => {
      const list = map[sub];
      if (!list) return;
      for (const entry of list) {
        out.push({ entry, depth });
        if (entry.is_dir && expanded[entry.path]) {
          walk(entry.path, depth + 1);
        }
      }
    };
    walk("", 0);
    return out;
  });

  const loadDir = async (sub = "") => {
    const seq = dirSeq;
    const reqDir = props.dir;
    setLoadingDirs((prev) => ({ ...prev, [sub]: true }));
    try {
      const res = await api.filesTreeDir(reqDir, sub);
      if (seq !== dirSeq || props.dir !== reqDir) return [];
      const entries = res.entries ?? [];
      setDirEntries((prev) => ({ ...prev, [sub]: entries }));
      return entries;
    } catch {
      return [];
    } finally {
      if (seq === dirSeq && props.dir === reqDir) {
        setLoadingDirs((prev) => ({ ...prev, [sub]: false }));
      }
    }
  };

  const refreshTree = async () => {
    const expandedList = Object.entries(expandedDirs())
      .filter(([, isOpen]) => isOpen)
      .map(([p]) => p);
    await loadDir("");
    await Promise.all(expandedList.map((p) => loadDir(p)));
  };

  const collapseAllDirs = () => {
    setExpandedDirs({});
  };

  const toggleDir = async (dirPath: string) => {
    const isOpen = Boolean(expandedDirs()[dirPath]);
    if (isOpen) {
      setExpandedDirs((prev) => ({ ...prev, [dirPath]: false }));
      return;
    }
    setExpandedDirs((prev) => ({ ...prev, [dirPath]: true }));
    if (!dirEntries()[dirPath]) {
      await loadDir(dirPath);
    }
  };

  const revealPathInTree = async (relPath: string) => {
    const parts = relPath.split("/").filter(Boolean);
    let cur = "";
    for (let i = 0; i < parts.length; i++) {
      cur = cur ? `${cur}/${parts[i]}` : parts[i];
      if (i < parts.length - 1 || dirEntries()[parentDirOf(cur)]?.find((e) => e.path === cur)?.is_dir) {
        setExpandedDirs((prev) => ({ ...prev, [cur]: true }));
        if (!dirEntries()[cur]) {
          await loadDir(cur);
        }
      }
    }
  };

  const openFile = async (path: string, line = 0, knownSize?: number) => {
    const currentPath = selectedPath();
    if (currentPath === path && isDirty()) {
      if (line > 0) {
        setHighlightLine(line);
        if (!editing()) {
          const approxTop = Math.max(
            0,
            (line - 1) * CODE_ROW_PX - Math.floor((codeScrollRef?.clientHeight || codeViewportH()) / 2),
          );
          setCodeScrollTop(approxTop);
          requestAnimationFrame(() => {
            if (codeScrollRef) codeScrollRef.scrollTop = approxTop;
            codeScrollRef?.querySelector(`[data-ln="${line}"]`)?.scrollIntoView({ behavior: "auto", block: "center" });
          });
        }
      }
      return;
    }
    if (currentPath && isDirty()) {
      if (isSensitiveFilePath(currentPath)) {
        if (
          !window.confirm(
            "You have unsaved edits in this sensitive file that cannot be auto-saved as a draft. Switch files without saving?",
          )
        ) {
          return;
        }
      } else {
        flushPendingDrafts();
      }
    }
    const seq = ++openSeq;
    const reqDir = props.dir;
    setSelectedPath(path);
    setSelectedEntrySize(knownSize);
    setHighlightLine(line);
    setEditing(false);
    setRestoredDraft(false);
    setFileError("");
    if (saveNoteTimer !== undefined) {
      window.clearTimeout(saveNoteTimer);
      saveNoteTimer = undefined;
    }
    setSaveNote("");
    setSelectedSnippet(null);
    setQuoteComment("");
    setAnchorLine(0);
    setRunResult(null);
    if (line <= 0) {
      setCodeScrollTop(0);
      if (codeScrollRef) codeScrollRef.scrollTop = 0;
    }

    const isPureBinaryRich = isRichPreviewable(path) && !isDualModePreviewable(path);
    if (isDualModePreviewable(path)) {
      setViewMode(line > 0 ? "code" : "preview");
    }

    if (isPureBinaryRich) {
      setFileData(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const data = await api.filesRead(path, reqDir);
      if (seq !== openSeq || props.dir !== reqDir) return;
      setFileData(data);
      setSelectedEntrySize(data.size);
      const savedDraft = readDraft(reqDir, path);
      if (savedDraft !== null && !data.binary && savedDraft !== data.content) {
        setEditDraft(savedDraft);
        setRestoredDraft(true);
      } else {
        setEditDraft(data.content || "");
        setRestoredDraft(false);
      }
      if (line > 0) {
        const approxTop = Math.max(
          0,
          (line - 1) * CODE_ROW_PX - Math.floor((codeScrollRef?.clientHeight || codeViewportH()) / 2),
        );
        setCodeScrollTop(approxTop);
        requestAnimationFrame(() => {
          if (seq !== openSeq) return;
          if (codeScrollRef) codeScrollRef.scrollTop = approxTop;
          requestAnimationFrame(() => {
            if (seq !== openSeq) return;
            const row = codeScrollRef?.querySelector(`[data-ln="${line}"]`);
            row?.scrollIntoView({ behavior: "auto", block: "center" });
          });
        });
      }
    } catch (err) {
      if (seq !== openSeq || props.dir !== reqDir) return;
      setFileData(null);
      setFileError(err instanceof Error ? err.message : "Unable to read file");
    } finally {
      if (seq === openSeq) setLoading(false);
    }
  };

  const runSearch = (q: string) => {
    setSearchQuery(q);
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer);
      searchTimer = undefined;
    }
    const seq = ++searchSeq;
    const reqDir = props.dir;
    const trimmed = q.trim();
    if (!trimmed) {
      setSearchHits([]);
      setSearchTruncated(false);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimer = window.setTimeout(() => {
      searchTimer = undefined;
      if (seq !== searchSeq || props.dir !== reqDir) return;
      void api
        .filesSearch(reqDir, trimmed)
        .then((res) => {
          if (seq !== searchSeq || props.dir !== reqDir) return;
          setSearchHits(res.hits ?? []);
          setSearchTruncated(Boolean(res.truncated));
        })
        .catch(() => {
          if (seq !== searchSeq || props.dir !== reqDir) return;
          setSearchHits([]);
        })
        .finally(() => {
          if (seq === searchSeq) setSearching(false);
        });
    }, 180);
  };

  const saveEdit = async () => {
    const fd = fileData();
    if (!fd || saving()) return;
    const reqDir = props.dir;
    const savedContent = editDraft();
    setSaving(true);
    if (saveNoteTimer !== undefined) {
      window.clearTimeout(saveNoteTimer);
      saveNoteTimer = undefined;
    }
    setSaveNote("");
    try {
      const res = await api.filesWrite(reqDir, fd.path, savedContent);
      const stillSameFile = props.dir === reqDir && fileData()?.path === fd.path;
      if (!res.ok) {
        if (stillSameFile) setSaveNote(res.error || "Save failed");
      } else {
        if (stillSameFile) {
          setFileData({ ...fd, content: savedContent, size: res.size });
          if (editDraft() === savedContent) {
            clearDraft(reqDir, fd.path);
            setRestoredDraft(false);
          }
          flashSaveNote("Saved", 1800);
        } else {
          clearDraft(reqDir, fd.path);
        }
        if (props.dir === reqDir) {
          void loadDir(parentDirOf(fd.path));
        }
      }
    } catch (err) {
      setSaveNote(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const startEditMode = () => {
    const fd = fileData();
    if (!fd || fd.binary) return;
    // Preserve any existing in-memory unsaved draft (critical for sensitive files like .env
    // which are never written to localStorage, and for unflushed edits after toggling View).
    if (editDraft() !== fd.content) {
      setEditing(true);
      requestAnimationFrame(() => editorAreaRef?.focus());
      return;
    }
    const saved = readDraft(props.dir, fd.path);
    if (saved !== null && saved !== fd.content) {
      setEditDraft(saved);
      setRestoredDraft(true);
    } else {
      setEditDraft(fd.content);
      setRestoredDraft(false);
    }
    setEditing(true);
    requestAnimationFrame(() => editorAreaRef?.focus());
  };

  const discardDraft = () => {
    const fd = fileData();
    if (!fd) return;
    clearDraft(props.dir, fd.path);
    setEditDraft(fd.content);
    setRestoredDraft(false);
  };

  const syncEditorScroll = () => {
    if (!editorAreaRef) return;
    if (editorGutterRef) editorGutterRef.scrollTop = editorAreaRef.scrollTop;
    if (editorBackdropRef) {
      editorBackdropRef.scrollTop = editorAreaRef.scrollTop;
      editorBackdropRef.scrollLeft = editorAreaRef.scrollLeft;
    }
  };

  const selectLineRange = (startLn: number, endLn: number) => {
    const fd = fileData();
    if (!fd || fd.binary) return;
    const lines = activeContent().split("\n");
    const lo = Math.max(1, Math.min(startLn, endLn));
    const hi = Math.min(lines.length, Math.max(startLn, endLn));
    const text = lines.slice(lo - 1, hi).join("\n").slice(0, 4500);
    setSelectedSnippet({ text, startLine: lo, endLine: hi });
  };

  const handleLineNumberClick = (ln: number, shiftKey: boolean) => {
    if (shiftKey && anchorLine() > 0) {
      selectLineRange(anchorLine(), ln);
    } else {
      setAnchorLine(ln);
      selectLineRange(ln, ln);
    }
  };

  const captureCodeSelection = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    if (!text || text.length < 2 || !codeScrollRef || !sel?.anchorNode || !codeScrollRef.contains(sel.anchorNode)) {
      return;
    }
    const anchorTr = (
      sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode.parentElement
    )?.closest("tr[data-ln]");
    const focusTr = (
      sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement
    )?.closest("tr[data-ln]");
    const lnA = Number(anchorTr?.getAttribute("data-ln") || 0);
    const lnB = Number(focusTr?.getAttribute("data-ln") || 0);
    if (lnA > 0 && lnB > 0) {
      setSelectedSnippet({
        text: text.slice(0, 4500),
        startLine: Math.min(lnA, lnB),
        endLine: Math.max(lnA, lnB),
      });
    } else if (lnA > 0) {
      setSelectedSnippet({ text: text.slice(0, 4500), startLine: lnA, endLine: lnA });
    }
  };

  const snippetRangeTag = (sel: { startLine: number; endLine: number }) =>
    sel.startLine === sel.endLine ? `L${sel.startLine}` : `L${sel.startLine}-L${sel.endLine}`;

  const sendSnippetQuote = () => {
    const fd = fileData();
    const sel = selectedSnippet();
    if (!fd || !sel) return;
    const ext = extOf(fd.path);
    const rangeTag = snippetRangeTag(sel);
    const note = quoteComment().trim();
    const header = `[${fd.path} ${rangeTag}]`;
    const body = `${header}\n\`\`\`${ext}\n${sel.text}\n\`\`\`${note ? `\n\n${note}` : ""}`;
    props.onSpawnChatWithPrompt(body);
    setSelectedSnippet(null);
    setQuoteComment("");
  };

  const runCurrentFile = async () => {
    const fd = fileData();
    const lang = labLang();
    if (!fd || !lang || running()) return;
    setRunning(true);
    try {
      const res = await api.labRun(lang, activeContent(), "run");
      setRunResult(res);
    } catch (err) {
      setRunResult({
        ok: false,
        exit_code: 1,
        timed_out: false,
        duration_ms: 0,
        stdout: "",
        stderr: err instanceof Error ? err.message : "Run failed",
      });
    } finally {
      setRunning(false);
    }
  };

  const askAboutFile = () => {
    const p = selectedPath();
    if (!p) return;
    const sel = selectedSnippet();
    if (sel) {
      sendSnippetQuote();
      return;
    }
    const fd = fileData();
    if (!fd || fd.binary) {
      props.onSpawnChatWithPrompt(`Inspect @${p}`);
      return;
    }
    const ext = extOf(fd.path);
    const snippet = activeContent().slice(0, 6000);
    props.onSpawnChatWithPrompt(`Inspect \`${fd.path}\`:\n\n\`\`\`${ext}\n${snippet}\n\`\`\``);
  };

  const beginInlineOp = (op: InlineOpState) => {
    setOpError("");
    setInlineOp(op);
    requestAnimationFrame(() => {
      inlineOpInputRef?.focus();
      inlineOpInputRef?.select();
    });
  };

  const submitInlineOp = async () => {
    const op = inlineOp();
    if (!op || opBusy()) return;
    setOpBusy(true);
    setOpError("");
    try {
      if (op.kind === "create_file" || op.kind === "create_dir") {
        const clean = op.value.trim();
        if (!clean) {
          setOpError("Name is required");
          return;
        }
        const rel = joinRelPath(op.baseDir, clean);
        const res = await api.filesOps(props.dir, op.kind, rel);
        if (!res.ok) {
          setOpError(res.error || "Operation failed");
          return;
        }
        setInlineOp(null);
        await loadDir(op.baseDir);
        if (op.baseDir) setExpandedDirs((prev) => ({ ...prev, [op.baseDir]: true }));
        if (op.kind === "create_file") {
          void openFile(rel);
        }
      } else if (op.kind === "rename") {
        const clean = op.value.trim();
        if (!clean || clean === op.targetPath) {
          setInlineOp(null);
          return;
        }
        const res = await api.filesOps(props.dir, "rename", op.targetPath, clean);
        if (!res.ok) {
          setOpError(res.error || "Rename failed");
          return;
        }
        setInlineOp(null);
        if (selectedPath() === op.targetPath) {
          setSelectedPath(clean);
          void openFile(clean);
        }
        await refreshTree();
      } else if (op.kind === "delete") {
        const res = await api.filesOps(props.dir, "delete", op.targetPath);
        if (!res.ok) {
          setOpError(res.error || "Delete failed");
          return;
        }
        setInlineOp(null);
        if (selectedPath() === op.targetPath || selectedPath().startsWith(`${op.targetPath}/`)) {
          setSelectedPath("");
          setFileData(null);
          setEditing(false);
        }
        await refreshTree();
      }
    } catch (err) {
      setOpError(err instanceof Error ? err.message : "File operation failed");
    } finally {
      setOpBusy(false);
    }
  };

  const triggerDownload = (relPath: string, name: string) => {
    void downloadAuthorizedAsset(api.fileRawUrl(props.dir, relPath), name);
  };

  const openEntryMenu = (entry: LazyFileEntry, x: number, y: number) => {
    const clampedX = Math.min(x, Math.max(12, window.innerWidth - 220));
    const clampedY = Math.min(y, Math.max(12, window.innerHeight - 280));
    const items: ContextMenuItem[] = [];

    if (entry.is_dir) {
      items.push({
        label: "New File here",
        onSelect: () =>
          beginInlineOp({
            kind: "create_file",
            targetPath: "",
            baseDir: entry.path,
            value: "",
          }),
      });
      items.push({
        label: "New Folder here",
        onSelect: () =>
          beginInlineOp({
            kind: "create_dir",
            targetPath: "",
            baseDir: entry.path,
            value: "",
          }),
      });
    }

    items.push({
      label: "Add to chat",
      sep: entry.is_dir,
      onSelect: () => {
        if (props.onAddToChat) {
          props.onAddToChat(`@${entry.path}`);
        } else {
          props.onSpawnChatWithPrompt(`@${entry.path} `);
        }
      },
    });
    items.push({
      label: "Open in Editor",
      onSelect: () => {
        void api.editorsOpen(resolveEditorPath(props.dir, entry.path)).catch(() => {});
      },
    });
    items.push({
      label: "Copy path",
      onSelect: () => {
        void navigator.clipboard?.writeText(entry.path);
      },
    });
    items.push({
      label: "Copy @mention",
      onSelect: () => {
        void navigator.clipboard?.writeText(`@${entry.path}`);
      },
    });
    if (!entry.is_dir) {
      items.push({
        label: "Download",
        onSelect: () => triggerDownload(entry.path, entry.name),
      });
    }
    items.push({
      label: "Rename",
      sep: true,
      onSelect: () =>
        beginInlineOp({
          kind: "rename",
          targetPath: entry.path,
          baseDir: parentDirOf(entry.path),
          value: entry.path,
        }),
    });
    items.push({
      label: "Delete",
      danger: true,
      onSelect: () =>
        beginInlineOp({
          kind: "delete",
          targetPath: entry.path,
          baseDir: parentDirOf(entry.path),
          value: entry.path,
        }),
    });

    setCtxMenu({
      x: clampedX,
      y: clampedY,
      title: entry.name,
      items,
    });
  };

  createEffect(
    () => hlReady(),
    (ready) => {
      if (!ready) {
        void ensureFilesHighlighter()
          .then(() => setHlReady(true))
          .catch(() => {});
      }
    },
  );

  createEffect(
    () => props.dir,
    () => {
      dirSeq += 1;
      openSeq += 1;
      searchSeq += 1;
      if (searchTimer !== undefined) {
        window.clearTimeout(searchTimer);
        searchTimer = undefined;
      }
      flushPendingDrafts();
      const reqSeq = dirSeq;
      setDirEntries({});
      setExpandedDirs({});
      setLoadingDirs({});
      setSelectedPath("");
      setSelectedEntrySize(undefined);
      setFileData(null);
      setHighlightLine(0);
      setLoading(false);
      setFileError("");
      setEditing(false);
      setEditDraft("");
      setRestoredDraft(false);
      setSaveNote("");
      setSearchHits([]);
      setSearchTruncated(false);
      setSearching(false);
      setSelectedSnippet(null);
      setQuoteComment("");
      setAnchorLine(0);
      void loadDir("").then((items) => {
        if (reqSeq !== dirSeq) return;
        if (!selectedPath() && !props.initialPath) {
          const firstFile =
            items.find((i) => !i.is_dir && i.name === "README.md") ??
            items.find((i) => !i.is_dir && i.name.endsWith(".dyn")) ??
            items.find((i) => !i.is_dir);
          if (firstFile) {
            void openFile(firstFile.path, 0, firstFile.size);
          }
        }
      });
    },
  );

  createEffect(
    () => ({ dir: props.dir, path: props.initialPath ?? "", line: props.initialLine ?? 0 }),
    ({ path, line }) => {
      if (path) {
        void revealPathInTree(path);
        void openFile(path, line);
      }
    },
  );

  const handleGlobalCloseMenu = () => {
    if (ctxMenu()) setCtxMenu(null);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("mousedown", handleGlobalCloseMenu);
    onCleanup(() => window.removeEventListener("mousedown", handleGlobalCloseMenu));
  }

  const activeNewBaseDir = () => {
    const p = selectedPath();
    return p ? parentDirOf(p) : "";
  };

  return (
    <article
      class={`thread-pane files-pane ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""}`}
      onMouseDown={() => props.onFocus()}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
          e.preventDefault();
          setRailMode("search");
          requestAnimationFrame(() => searchInputRef?.focus());
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && (editing() || isDirty())) {
          e.preventDefault();
          void saveEdit();
        } else if (e.key === "Escape") {
          if (ctxMenu()) setCtxMenu(null);
          else if (inlineOp()) setInlineOp(null);
        }
      }}
    >
      <header class="tp-header">
        <div class="tp-header-left">
          <span class="status-pill st-muted">Files</span>
          <span class="tp-title">
            {selectedPath() || props.dir}
            <Show when={isDirty()}> •</Show>
          </span>
          <Show when={saveNote()}>
            <span class="tp-tag">{saveNote()}</span>
          </Show>
          <Show when={!saveNote() && (fileData() || selectedEntrySize() !== undefined)}>
            <span class="tp-tag">
              {(((fileData()?.size ?? selectedEntrySize() ?? 0)) / 1024).toFixed(1)} KB
            </span>
          </Show>
        </div>

        <Show when={!props.overviewMode}>
          <div class="tp-actions">
            <Show when={pathIsDual() && !editing()}>
              <div class="vp-group" title="Toggle preview vs source code">
                <button
                  type="button"
                  class={`icon-btn ${viewMode() === "preview" ? "active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setViewMode("preview");
                  }}
                >
                  Preview
                </button>
                <button
                  type="button"
                  class={`icon-btn ${viewMode() === "code" ? "active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setViewMode("code");
                  }}
                >
                  Code
                </button>
              </div>
            </Show>
            <Show when={labLang() && fileData() && !fileData()!.binary}>
              <button
                type="button"
                class="icon-btn run"
                disabled={running()}
                title={`Run ${selectedPath()} via Code Lab`}
                aria-label={`Run ${selectedPath()} via Code Lab`}
                onClick={(e) => {
                  e.stopPropagation();
                  void runCurrentFile();
                }}
              >
                {running() ? "…" : "▶"}
              </button>
            </Show>
            <Show when={fileData() && !fileData()!.binary}>
              <button
                type="button"
                class={`icon-btn ${wordWrap() ? "active" : ""}`}
                title="Toggle word wrap"
                onClick={(e) => {
                  e.stopPropagation();
                  setWordWrap((w) => !w);
                }}
              >
                Wrap
              </button>
              <Show when={editing() || isDirty()}>
                <button
                  type="button"
                  class="icon-btn run"
                  disabled={saving() || !isDirty()}
                  title="Save file (Ctrl+S)"
                  onClick={(e) => {
                    e.stopPropagation();
                    void saveEdit();
                  }}
                >
                  {saving() ? "…" : "Save"}
                </button>
              </Show>
              <button
                type="button"
                class={`icon-btn ${editing() ? "active" : ""}`}
                title={editing() ? "Return to read view" : "Edit this file (Ctrl+S to save)"}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!editing()) startEditMode();
                  else {
                    flushPendingDrafts();
                    setEditing(false);
                  }
                }}
              >
                {editing() ? "View" : "Edit"}
              </button>
              <button
                type="button"
                class={`icon-btn ${selectedSnippet() ? "active" : ""}`}
                title={
                  selectedSnippet()
                    ? `Send selected lines (${selectedPath()} ${snippetRangeTag(selectedSnippet()!)}) to agent`
                    : "Ask a chat agent about this file"
                }
                onClick={(e) => {
                  e.stopPropagation();
                  askAboutFile();
                }}
              >
                {selectedSnippet() ? "Send sel" : "Ask"}
              </button>
              <button
                type="button"
                class="icon-btn"
                title={isDirty() ? "Copy unsaved draft contents" : "Copy file contents"}
                onClick={(e) => {
                  e.stopPropagation();
                  void navigator.clipboard?.writeText(activeContent()).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1200);
                  });
                }}
              >
                {copied() ? "✓" : "Copy"}
              </button>
            </Show>
            <Show when={selectedPath()}>
              <button
                type="button"
                class="icon-btn"
                title="Open in external editor"
                onClick={(e) => {
                  e.stopPropagation();
                  void api
                    .editorsOpen(resolveEditorPath(props.dir, selectedPath()), "auto", highlightLine())
                    .catch(() => {});
                }}
              >
                ↗ Ed
              </button>
            </Show>
            <button
              type="button"
              class={`icon-btn ${props.zenFocused ? "active" : ""}`}
              title="Focus files (Alt+F)"
              aria-label={props.zenFocused ? "Unfocus files pane" : "Focus files pane"}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleZenFocus();
              }}
            >
              {props.zenFocused ? "⤡" : "⤢"}
            </button>
            <Show when={!props.zenFocused}>
              <button
                type="button"
                class="icon-btn"
                title="Cycle column width (Alt+R)"
                aria-label="Cycle column width"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCycleWidth();
                }}
              >
                {WIDTH_LABELS[props.columnWidth]}
              </button>
              <Show when={props.isStacked}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Expel pane (Alt+E)"
                  aria-label="Expel pane"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onExpel();
                  }}
                >
                  ↗
                </button>
              </Show>
              <Show when={!props.isStacked && props.canConsumeRight}>
                <button
                  type="button"
                  class="icon-btn"
                  title="Stack right column (Alt+C)"
                  aria-label="Stack right column"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onConsumeRight();
                  }}
                >
                  ⇳
                </button>
              </Show>
              <button
                type="button"
                class="icon-btn"
                title="Close files (Alt+W)"
                aria-label="Close files pane"
                onClick={(e) => {
                  e.stopPropagation();
                  requestClosePane();
                }}
              >
                ×
              </button>
            </Show>
          </div>
        </Show>
      </header>

      <div class="files-split">
        <aside class="files-tree-rail">
          <div class="files-rail-tabs">
            <button
              type="button"
              class={`files-rail-tab ${railMode() === "tree" ? "active" : ""}`}
              onClick={() => setRailMode("tree")}
            >
              Tree
            </button>
            <button
              type="button"
              class={`files-rail-tab ${railMode() === "search" ? "active" : ""}`}
              title="Project-wide ripgrep search (Ctrl+Shift+F)"
              onClick={() => {
                setRailMode("search");
                requestAnimationFrame(() => searchInputRef?.focus());
              }}
            >
              Search
            </button>
          </div>

          <Show
            when={railMode() === "search"}
            fallback={
              <>
                <div style="display:flex;align-items:center;gap:4px;padding:4px 6px;border-bottom:1px solid var(--border);">
                  <button
                    type="button"
                    class="mini-btn"
                    title="New File"
                    style="padding:2px 6px;font-size:11px;"
                    onClick={() =>
                      beginInlineOp({
                        kind: "create_file",
                        targetPath: "",
                        baseDir: activeNewBaseDir(),
                        value: "",
                      })
                    }
                  >
                    + File
                  </button>
                  <button
                    type="button"
                    class="mini-btn"
                    title="New Folder"
                    style="padding:2px 6px;font-size:11px;"
                    onClick={() =>
                      beginInlineOp({
                        kind: "create_dir",
                        targetPath: "",
                        baseDir: activeNewBaseDir(),
                        value: "",
                      })
                    }
                  >
                    + Dir
                  </button>
                  <span class="spacer" />
                  <button
                    type="button"
                    class="mini-btn"
                    title="Refresh tree"
                    style="padding:2px 5px;font-size:11px;"
                    onClick={() => void refreshTree()}
                  >
                    ↻
                  </button>
                  <button
                    type="button"
                    class="mini-btn"
                    title="Collapse all folders"
                    style="padding:2px 5px;font-size:11px;"
                    onClick={collapseAllDirs}
                  >
                    ⊟
                  </button>
                </div>

                <Show when={inlineOp()}>
                  {(op) => (
                    <form
                      style="padding:6px 8px;border-bottom:1px solid var(--border);background:var(--surface-elevated);display:flex;flex-direction:column;gap:5px;font-size:11.5px;"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitInlineOp();
                      }}
                    >
                      <div style="color:var(--text-soft);font-weight:500;">
                        {op().kind === "create_file"
                          ? `New file${op().baseDir ? ` in ${op().baseDir}/` : ""}`
                          : op().kind === "create_dir"
                            ? `New folder${op().baseDir ? ` in ${op().baseDir}/` : ""}`
                            : op().kind === "rename"
                              ? `Rename ${op().targetPath}`
                              : `Delete ${op().targetPath}?`}
                      </div>
                      <Show when={op().kind !== "delete"}>
                        <input
                          ref={inlineOpInputRef}
                          type="text"
                          class="files-filter"
                          style="margin:0;height:25px;"
                          placeholder={op().kind === "create_dir" ? "folder-name" : "filename.ts"}
                          value={op().value}
                          onInput={(e) =>
                            setInlineOp((prev) =>
                              prev ? { ...prev, value: e.currentTarget.value } : null,
                            )
                          }
                        />
                      </Show>
                      <Show when={opError()}>
                        <div style="color:var(--err);font-size:11px;">{opError()}</div>
                      </Show>
                      <div style="display:flex;gap:5px;justify-content:flex-end;">
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() => setInlineOp(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          class={`mini-btn ${op().kind === "delete" ? "danger-text" : "primary"}`}
                          disabled={opBusy()}
                        >
                          {opBusy() ? "…" : op().kind === "delete" ? "Delete" : "Confirm"}
                        </button>
                      </div>
                    </form>
                  )}
                </Show>

                <input
                  class="files-filter"
                  type="text"
                  placeholder="Filter loaded files…"
                  value={filter()}
                  onInput={(e) => setFilter(e.currentTarget.value)}
                />
                <div class="files-tree-list">
                  <Show when={loadingDirs()[""] && visibleTree().length === 0}>
                    <div class="files-search-hint">Loading…</div>
                  </Show>
                  <For each={visibleTree()} keyed={(n) => n.entry.path}>
                    {(node) => {
                      const entry = () => node().entry;
                      const expanded = () => Boolean(expandedDirs()[entry().path]);
                      const isDirLoading = () => Boolean(loadingDirs()[entry().path]);
                      const glyph = () => fileTypeGlyph(entry(), expanded());
                      const gitBadge = () => normalizeGitBadge(entry().git_status);
                      return (
                        <div
                          class={`tree-row ${entry().is_dir ? "dir" : "file"} ${selectedPath() === entry().path ? "active" : ""}`}
                          style={`padding-left:${10 + node().depth * 12}px;display:flex;align-items:center;gap:5px;cursor:pointer;`}
                          draggable={entry().is_dir ? undefined : "true"}
                          title={
                            entry().is_dir
                              ? `${entry().path} (right-click for actions)`
                              : `${entry().path} (drag into chat to attach @file, right-click for actions)`
                          }
                          onDragStart={(e) => {
                            if (entry().is_dir) return;
                            e.dataTransfer?.setData(
                              "text/x-duet-file",
                              JSON.stringify({ path: entry().path, label: entry().name }),
                            );
                            e.dataTransfer?.setData("text/plain", `@${entry().path}`);
                            if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
                          }}
                          onClick={() => {
                            if (entry().is_dir) void toggleDir(entry().path);
                            else void openFile(entry().path, 0, entry().size);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            openEntryMenu(entry(), e.clientX, e.clientY);
                          }}
                        >
                          <span
                            class="tree-icon"
                            style={`color:${glyph().color};font-size:${glyph().icon.length > 1 ? "9.5px" : "11px"};min-width:14px;text-align:center;font-family:var(--mono);font-weight:600;`}
                          >
                            {isDirLoading() ? "…" : glyph().icon}
                          </span>
                          <span class="tree-name" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                            {entry().name}
                          </span>
                          <Show when={gitBadge()}>
                            {(b) => (
                              <span
                                style={`font-family:var(--mono);font-size:10px;font-weight:700;color:${b().color};padding:0 3px;`}
                                title={`Git status: ${entry().git_status}`}
                              >
                                {b().code}
                              </span>
                            )}
                          </Show>
                          <button
                            type="button"
                            class="mini-btn"
                            title="File actions"
                            style="padding:0 4px;height:18px;font-size:11px;opacity:0.55;border:0;background:transparent;"
                            onClick={(e) => {
                              e.stopPropagation();
                              const r = e.currentTarget.getBoundingClientRect();
                              openEntryMenu(entry(), r.left, r.bottom + 2);
                            }}
                          >
                            ⋯
                          </button>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </>
            }
          >
            <input
              ref={searchInputRef}
              class="files-filter"
              type="text"
              placeholder="Search in project (rg)…"
              value={searchQuery()}
              onInput={(e) => runSearch(e.currentTarget.value)}
            />
            <div class="files-search-list">
              <Show when={searching()}>
                <div class="files-search-hint">Searching…</div>
              </Show>
              <Show when={!searching() && searchQuery().trim() && searchHits().length === 0}>
                <div class="files-search-hint">No matches</div>
              </Show>
              <For each={searchHits()}>
                {(hit) => (
                  <button
                    type="button"
                    class={`files-search-hit ${selectedPath() === hit.path && highlightLine() === hit.line ? "active" : ""}`}
                    onClick={() => {
                      void revealPathInTree(hit.path);
                      void openFile(hit.path, hit.line);
                    }}
                  >
                    <div class="files-search-loc">
                      <span class="files-search-path">{hit.path}</span>
                      <span class="files-search-ln">:{hit.line}</span>
                    </div>
                    <div class="files-search-line">{hit.text}</div>
                  </button>
                )}
              </For>
              <Show when={searchTruncated()}>
                <div class="files-search-hint">Showing first 80 matches</div>
              </Show>
            </div>
          </Show>
        </aside>

        <section class="files-code-pane" style="display:flex;flex-direction:column;min-height:0;">
          {/* Breadcrumb path bar */}
          <Show when={breadcrumbs().length > 0}>
            <div style="display:flex;align-items:center;gap:4px;padding:4px 10px;border-bottom:1px solid var(--border);background:var(--surface-2);font-family:var(--mono);font-size:11.5px;overflow-x:auto;white-space:nowrap;">
              <button
                type="button"
                style="border:0;background:transparent;color:var(--text-muted);cursor:pointer;padding:1px 3px;font-size:inherit;"
                onClick={() => void loadDir("")}
              >
                {props.dir === "." ? "root" : props.dir.split("/").pop() || "root"}
              </button>
              <For each={breadcrumbs()}>
                {(seg) => (
                  <>
                    <span style="color:var(--text-dim);">/</span>
                    <button
                      type="button"
                      style={`border:0;background:transparent;cursor:pointer;padding:1px 3px;font-size:inherit;color:${seg.isLast ? "var(--text)" : "var(--text-muted)"};font-weight:${seg.isLast ? "600" : "400"};`}
                      onClick={() => {
                        if (!seg.isLast) {
                          setExpandedDirs((prev) => ({ ...prev, [seg.path]: true }));
                          void loadDir(seg.path);
                        }
                      }}
                    >
                      {seg.name}
                    </button>
                  </>
                )}
              </For>
              <span class="spacer" />
              <Show when={restoredDraft() || (!editing() && isDirty())}>
                <span style="padding:1px 6px;border-radius:4px;background:var(--warn-soft);color:var(--warn);font-size:10.5px;">
                  {!editing() && isDirty() ? "Unsaved edits" : "Restored draft"}
                </span>
                <Show when={!editing()}>
                  <button
                    type="button"
                    class="mini-btn"
                    style="height:20px;padding:0 6px;font-size:10.5px;"
                    onClick={startEditMode}
                  >
                    Resume edit
                  </button>
                </Show>
                <button
                  type="button"
                  class="mini-btn"
                  style="height:20px;padding:0 6px;font-size:10.5px;"
                  onClick={discardDraft}
                >
                  Discard
                </button>
              </Show>
            </div>
          </Show>

          {/* Inline line-range quote bar */}
          <Show when={!editing() && !showRichPreview() ? selectedSnippet() : null}>
            {(sel) => (
              <form
                style="display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--focus-border);background:var(--accent-soft);font-size:12px;"
                onSubmit={(e) => {
                  e.preventDefault();
                  sendSnippetQuote();
                }}
              >
                <span style="font-family:var(--mono);font-weight:600;color:var(--accent);white-space:nowrap;">
                  Quote {snippetRangeTag(sel())}
                </span>
                <input
                  type="text"
                  class="files-filter"
                  style="flex:1;height:25px;margin:0;"
                  placeholder="Optional comment about these lines…"
                  value={quoteComment()}
                  onInput={(e) => setQuoteComment(e.currentTarget.value)}
                />
                <button type="submit" class="mini-btn primary">
                  Send to chat
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  aria-label="Dismiss selection quote"
                  onClick={() => {
                    setSelectedSnippet(null);
                    setQuoteComment("");
                  }}
                >
                  ×
                </button>
              </form>
            )}
          </Show>

          <div style="flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;">
            <Show
              when={!loading()}
              fallback={
                <div class="files-empty">
                  <span class="mini-spinner" />
                </div>
              }
            >
              <Show
                when={selectedPath()}
                fallback={<div class="files-empty">Select a file to view.</div>}
              >
                <Show
                  when={!showRichPreview()}
                  fallback={
                    <RichFilePreview
                      dir={props.dir}
                      path={selectedPath()}
                      content={fileData() && !fileData()!.binary ? activeContent() : undefined}
                      size={fileData()?.size ?? selectedEntrySize()}
                      onOpenInPreview={props.onOpenInPreview}
                      onOpenFile={(p, ln) => {
                        void revealPathInTree(p);
                        void openFile(p, ln ?? 0);
                      }}
                    />
                  }
                >
                  <Show
                    when={fileData()}
                    fallback={
                      <div class="files-empty">
                        {fileError() ? `Unable to read file: ${fileError()}` : "Unable to read file."}
                      </div>
                    }
                  >
                    {(fd) => (
                      <Show
                        when={!fd().binary}
                        fallback={
                          <RichFilePreview
                            dir={props.dir}
                            path={fd().path}
                            size={fd().size}
                            onOpenInPreview={props.onOpenInPreview}
                          />
                        }
                      >
                        <Show
                          when={!editing()}
                          fallback={
                            <div style="position:relative;flex:1;min-height:0;display:flex;overflow:hidden;background:var(--surface);">
                              {/* Synced line numbers gutter (single text node for O(1) DOM performance) */}
                              <pre
                                ref={(el) => (editorGutterRef = el)}
                                aria-hidden="true"
                                style="width:48px;flex-shrink:0;overflow:hidden;margin:0;padding:12px 8px 12px 4px;text-align:right;font-family:var(--mono);font-size:12.5px;line-height:1.55;color:var(--text-dim);border-right:1px solid var(--border);background:var(--surface-2);user-select:none;"
                              >
                                {(() => {
                                  const n = editLineCount();
                                  const nums = new Array<string>(n);
                                  for (let i = 0; i < n; i++) nums[i] = String(i + 1);
                                  return nums.join("\n");
                                })()}
                              </pre>
                              {/* Syntax-highlighted backdrop + transparent caret textarea */}
                              <div style="position:relative;flex:1;min-width:0;min-height:0;overflow:hidden;">
                                <Show when={editHighlightedHtml()}>
                                  <pre
                                    ref={editorBackdropRef}
                                    aria-hidden="true"
                                    class="hljs"
                                    style={`position:absolute;inset:0;margin:0;padding:12px 14px;font-family:var(--mono);font-size:12.5px;line-height:1.55;tab-size:2;overflow:hidden;pointer-events:none;background:transparent;white-space:${wordWrap() ? "pre-wrap" : "pre"};word-break:${wordWrap() ? "break-word" : "normal"};`}
                                    innerHTML={editHighlightedHtml()}
                                  />
                                </Show>
                                <textarea
                                  ref={editorAreaRef}
                                  class="files-editor-area"
                                  spellcheck={false}
                                  value={editDraft()}
                                  style={`position:relative;z-index:1;width:100%;height:100%;margin:0;padding:12px 14px;border:0;outline:0;resize:none;font-family:var(--mono);font-size:12.5px;line-height:1.55;tab-size:2;background:transparent;color:${editHighlightedHtml() ? "transparent" : "var(--text)"};caret-color:var(--text);white-space:${wordWrap() ? "pre-wrap" : "pre"};overflow-wrap:${wordWrap() ? "break-word" : "normal"};overflow:auto;`}
                                  onScroll={syncEditorScroll}
                                  onInput={(e) => {
                                    const next = e.currentTarget.value;
                                    setEditDraft(next);
                                    if (next === (fileData()?.content ?? "")) {
                                      clearDraft(props.dir, selectedPath());
                                      setRestoredDraft(false);
                                    } else {
                                      scheduleWriteDraft(props.dir, selectedPath(), next);
                                      setRestoredDraft(true);
                                    }
                                    syncEditorScroll();
                                  }}
                                  onKeyDown={(e) => {
                                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                                      e.preventDefault();
                                      void saveEdit();
                                    } else if (e.key === "Tab") {
                                      e.preventDefault();
                                      const el = e.currentTarget;
                                      const s = el.selectionStart;
                                      const end = el.selectionEnd;
                                      const next =
                                        editDraft().slice(0, s) + "  " + editDraft().slice(end);
                                      setEditDraft(next);
                                      scheduleWriteDraft(props.dir, selectedPath(), next);
                                      requestAnimationFrame(() => {
                                        el.selectionStart = el.selectionEnd = s + 2;
                                      });
                                    }
                                  }}
                                />
                              </div>
                            </div>
                          }
                        >
                          <div
                            ref={(el) => {
                              codeScrollRef = el;
                              if (el.clientHeight > 0) setCodeViewportH(el.clientHeight);
                            }}
                            class="code-lines-scroll"
                            onScroll={(e) => {
                              const el = e.currentTarget;
                              if (codeScrollRaf !== null) return;
                              codeScrollRaf = requestAnimationFrame(() => {
                                codeScrollRaf = null;
                                setCodeScrollTop(el.scrollTop);
                                if (el.clientHeight > 0 && Math.abs(el.clientHeight - codeViewportH()) > 40) {
                                  setCodeViewportH(el.clientHeight);
                                }
                              });
                            }}
                            onMouseUp={captureCodeSelection}
                            onKeyUp={captureCodeSelection}
                          >
                            <table
                              class="code-table"
                              style={wordWrap() ? "table-layout:fixed;width:100%;" : undefined}
                            >
                              <tbody>
                                <Show when={windowedLines().topPad > 0}>
                                  <tr aria-hidden="true">
                                    <td
                                      colspan={2}
                                      style={`height:${windowedLines().topPad}px;padding:0;border:0;`}
                                    />
                                  </tr>
                                </Show>
                                <For each={windowedLines().items}>
                                  {(line) => {
                                    const ln = () => line.ln;
                                    const inQuotedRange = () => {
                                      const sel = selectedSnippet();
                                      return Boolean(sel && ln() >= sel.startLine && ln() <= sel.endLine);
                                    };
                                    return (
                                        <tr
                                          data-ln={ln()}
                                          class={
                                            isHighlightedLine(ln()) || inQuotedRange()
                                              ? "hl-target"
                                              : ""
                                          }
                                        >
                                        <td
                                          class="code-ln"
                                          title="Click to quote line (Shift+click for range)"
                                          style="cursor:pointer;"
                                          onClick={(e) => handleLineNumberClick(ln(), e.shiftKey)}
                                        >
                                          {ln()}
                                        </td>
                                        <td
                                          class="code-cell"
                                          style={
                                            wordWrap()
                                              ? "white-space:pre-wrap;word-break:break-word;"
                                              : undefined
                                          }
                                        >
                                          <Show
                                            when={line.html}
                                            fallback={<code>{line.raw || " "}</code>}
                                          >
                                            <code class="hljs" innerHTML={line.html || " "} />
                                          </Show>
                                        </td>
                                      </tr>
                                    );
                                  }}
                                </For>
                                <Show when={windowedLines().bottomPad > 0}>
                                  <tr aria-hidden="true">
                                    <td
                                      colspan={2}
                                      style={`height:${windowedLines().bottomPad}px;padding:0;border:0;`}
                                    />
                                  </tr>
                                </Show>
                              </tbody>
                            </table>
                          </div>
                        </Show>
                      </Show>
                    )}
                  </Show>
                </Show>
              </Show>
            </Show>
          </div>

          <Show when={runResult()}>
            {(res) => (
              <div class="md-run-tray file-run-tray">
                <div class="md-run-tray-head">
                  <span class={`status-pill ${res().ok ? "st-ok" : "st-err"}`}>
                    {res().ok ? "✓ Passed" : `✕ Exit ${res().exit_code}`}
                  </span>
                  <span class="tp-tag">{res().duration_ms}ms</span>
                  <span class="spacer" />
                  <button
                    type="button"
                    class="md-copy-btn"
                    onClick={() => setRunResult(null)}
                  >
                    Hide
                  </button>
                </div>
                <Show when={res().stdout}>
                  <pre class="lab-pre ok">{res().stdout}</pre>
                </Show>
                <Show when={res().stderr}>
                  <pre class="lab-pre err">{res().stderr}</pre>
                </Show>
              </div>
            )}
          </Show>
        </section>
      </div>

      <ContextMenu menu={ctxMenu()} onClose={() => setCtxMenu(null)} />
    </article>
  );
}
