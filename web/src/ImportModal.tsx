import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { attachModalFocusTrap } from "./modalFocus";
import {
  IconDownload,
  IconFileCode,
  IconFolder,
  IconRefresh,
  IconSparkles,
  IconTerminal,
  ProviderIcon,
} from "./icons";
import type {
  ImportMcpItem,
  ImportProjectItem,
  ImportScanResponse,
  ImportSourceSummary,
  ImportThreadItem,
  ImportedRunInfo,
} from "./types";

export type ImportInitialSource = "t3code" | "claude" | "codex" | "opencode" | "cursor" | "file";
export type ImportCategory = "projects" | "threads" | "mcps";

export interface ImportModalProps {
  open: boolean;
  initialSource?: ImportInitialSource;
  initialCategory?: ImportCategory;
  workspaces: string[];
  workspaceDirs: Record<string, string>;
  activeWorkspace: string;
  defaultProvider: string;
  onClose: () => void;
  onImportProjects: (projects: Array<{ name: string; path: string }>) => void;
  onThreadsImported: (runs: ImportedRunInfo[], openInStrip: boolean) => void;
  onOpenByExternalRef?: (externalRef: string) => void;
  onQuickOpenThread?: (run: ImportedRunInfo) => void;
  onMcpsImported?: (count: number) => void;
}

function formatRelTime(ms: number): string {
  if (!ms || ms <= 0) return "";
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

const MAX_JSON_PARSE_BYTES = 512 * 1024;
const THREAD_PAGE_SIZE = 60;

function detectPastedKind(raw: string): "mcp" | "chat-json" | "markdown" | "empty" {
  const t = raw.trim();
  if (!t) return "empty";
  if (t.startsWith("{") || t.startsWith("[")) {
    // Skip expensive JSON.parse above 512 KB — prefix-sniff instead
    if (t.length > MAX_JSON_PARSE_BYTES) {
      const head = t.slice(0, 4096);
      if (/["']mcpServers["']\s*:|["']mcp["']\s*:/.test(head)) return "mcp";
      if (t.startsWith("[") || /["'](?:steps|messages|chat_messages)["']\s*:/.test(head)) {
        return "chat-json";
      }
      return "markdown";
    }
    try {
      const cleaned = t.replace(/^\s*\/\/.*$/gm, "");
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (parsed.mcpServers || parsed.mcp) return "mcp";
        if (Array.isArray(parsed.steps) || Array.isArray(parsed.messages) || Array.isArray(parsed.chat_messages)) {
          return "chat-json";
        }
      }
      if (Array.isArray(parsed)) return "chat-json";
    } catch {
      // fall through to markdown
    }
  }
  return "markdown";
}

function sourceIconBrand(sourceId: string): string {
  if (sourceId === "claude") return "claude";
  if (sourceId === "codex") return "codex";
  if (sourceId === "cursor") return "cursor";
  return "";
}

export function ImportModal(props: ImportModalProps) {
  const [scan, setScan] = createSignal<ImportScanResponse | null>(null);
  let dialogRef: HTMLDivElement | undefined;
  const [loading, setLoading] = createSignal(false);
  const [applying, setApplying] = createSignal(false);
  const [quickOpeningRef, setQuickOpeningRef] = createSignal("");
  const [importProgress, setImportProgress] = createSignal<{ done: number; total: number } | null>(null);
  const [errorMsg, setErrorMsg] = createSignal("");
  const [statusMsg, setStatusMsg] = createSignal("");

  const [sourceTab, setSourceTab] = createSignal<string>("t3code");
  const [category, setCategory] = createSignal<ImportCategory>("projects");
  const [query, setQuery] = createSignal("");
  const [openAfterImport, setOpenAfterImport] = createSignal(true);
  const [includeProjectChats, setIncludeProjectChats] = createSignal(true);

  // Selected keys across all sources so users can batch-pick from multiple apps in one apply!
  const [selectedProjectPaths, setSelectedProjectPaths] = createSignal<Record<string, boolean>>({});
  const [selectedThreadRefs, setSelectedThreadRefs] = createSignal<Record<string, boolean>>({});
  const [selectedMcpKeys, setSelectedMcpKeys] = createSignal<Record<string, boolean>>({});

  // File / Paste import state
  const [fileText, setFileText] = createSignal("");
  const [fileName, setFileName] = createSignal("");
  const [fileTitle, setFileTitle] = createSignal("");
  const [fileKind, setFileKind] = createSignal<"auto" | "chat" | "mcp">("auto");
  const [fileWorkspace, setFileWorkspace] = createSignal("home");
  const [dragOver, setDragOver] = createSignal(false);
  const [threadLimit, setThreadLimit] = createSignal(THREAD_PAGE_SIZE);
  const [detectedFileKind, setDetectedFileKind] = createSignal<"mcp" | "chat-json" | "markdown" | "empty">("empty");

  let fileInputRef: HTMLInputElement | undefined;
  let scanSeq = 0;

  const existingWsByPath = createMemo(() => {
    const map = new Map<string, string>();
    for (const ws of props.workspaces) {
      const dir = (props.workspaceDirs[ws] || "").replace(/\/+$/, "");
      if (dir && dir !== ".") map.set(dir, ws);
    }
    return map;
  });

  const runScan = async (pickBestTab = false) => {
    const seq = ++scanSeq;
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await api.importScan();
      if (seq !== scanSeq) return;
      setScan(res);
      if (pickBestTab) {
        if (props.initialSource) {
          setSourceTab(props.initialSource);
        } else {
          const firstDetected = (res.sources ?? []).find(
            (s) => s.detected && s.project_count + s.thread_count + s.mcp_count > 0,
          );
          if (firstDetected) setSourceTab(firstDetected.id);
        }
        if (props.initialCategory) {
          setCategory(props.initialCategory);
        } else {
          // Auto-choose the first populated category for the active source
          const activeSrc = props.initialSource || sourceTab();
          const sInfo = (res.sources ?? []).find((s) => s.id === activeSrc);
          if (sInfo) {
            if (sInfo.project_count > 0) setCategory("projects");
            else if (sInfo.thread_count > 0) setCategory("threads");
            else if (sInfo.mcp_count > 0) setCategory("mcps");
          }
        }
      }
    } catch (err) {
      if (seq !== scanSeq) return;
      setErrorMsg(err instanceof Error ? err.message : "Failed scanning local apps");
    } finally {
      if (seq === scanSeq) setLoading(false);
    }
  };

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setStatusMsg("");
      setErrorMsg("");
      setQuery("");
      setThreadLimit(THREAD_PAGE_SIZE);
      setSelectedProjectPaths({});
      setSelectedThreadRefs({});
      setSelectedMcpKeys({});
      setFileWorkspace(props.activeWorkspace || "home");
      void runScan(true);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }
      };
      window.addEventListener("keydown", onKey, true);
      const cleanupTrap = attachModalFocusTrap(dialogRef);
      return () => {
        window.removeEventListener("keydown", onKey, true);
        cleanupTrap();
      };
    },
  );

  // Reset pagination when switching source or search query
  createEffect(
    () => [sourceTab(), query()] as const,
    () => {
      setThreadLimit(THREAD_PAGE_SIZE);
    },
  );

  // Debounce pasted file kind detection so large pastes don't JSON.parse on every keystroke
  createEffect(
    () => fileText(),
    (txt) => {
      if (!txt.trim()) {
        setDetectedFileKind("empty");
        return;
      }
      const timer = window.setTimeout(() => {
        setDetectedFileKind(detectPastedKind(txt));
      }, 180);
      return () => window.clearTimeout(timer);
    },
  );

  // Pre-index unimported threads once per scan by "source::cleanCwd" for O(1) project lookup
  const unimportedThreadsByProject = createMemo(() => {
    const map = new Map<string, ImportThreadItem[]>();
    for (const t of scan()?.threads ?? []) {
      if (t.already_imported) continue;
      const clean = (t.cwd || "").replace(/\/+$/, "");
      const key = `${t.source}::${clean}`;
      let list = map.get(key);
      if (!list) {
        list = [];
        map.set(key, list);
      }
      list.push(t);
    }
    return map;
  });

  const sources = createMemo<ImportSourceSummary[]>(() => scan()?.sources ?? []);

  const currentSource = createMemo<ImportSourceSummary | null>(
    () => sources().find((s) => s.id === sourceTab()) ?? null,
  );

  const sourceProjects = createMemo<ImportProjectItem[]>(() => {
    const src = sourceTab();
    const q = query().trim().toLowerCase();
    return (scan()?.projects ?? []).filter((p) => {
      if (p.source !== src) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q);
    });
  });

  const sourceThreads = createMemo<ImportThreadItem[]>(() => {
    const src = sourceTab();
    const q = query().trim().toLowerCase();
    return (scan()?.threads ?? []).filter((t) => {
      if (t.source !== src) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.project_name.toLowerCase().includes(q) ||
        t.cwd.toLowerCase().includes(q) ||
        t.provider.toLowerCase().includes(q)
      );
    });
  });

  const sourceMcps = createMemo<ImportMcpItem[]>(() => {
    const src = sourceTab();
    const q = query().trim().toLowerCase();
    return (scan()?.mcps ?? []).filter((m) => {
      if (m.source !== src) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.command.toLowerCase().includes(q) ||
        m.endpoint.toLowerCase().includes(q)
      );
    });
  });

  const mcpKey = (m: ImportMcpItem) => `${m.source}:${m.name}`;

  const switchSource = (id: string) => {
    setSourceTab(id);
    setQuery("");
    if (id === "file") return;
    const s = sources().find((x) => x.id === id);
    if (!s) return;
    const cur = category();
    if (cur === "projects" && s.project_count === 0) {
      if (s.thread_count > 0) setCategory("threads");
      else if (s.mcp_count > 0) setCategory("mcps");
    } else if (cur === "threads" && s.thread_count === 0) {
      if (s.project_count > 0) setCategory("projects");
      else if (s.mcp_count > 0) setCategory("mcps");
    } else if (cur === "mcps" && s.mcp_count === 0) {
      if (s.project_count > 0) setCategory("projects");
      else if (s.thread_count > 0) setCategory("threads");
    }
  };

  const toggleProject = (path: string) => {
    setSelectedProjectPaths((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const toggleThread = (extRef: string) => {
    setSelectedThreadRefs((prev) => ({ ...prev, [extRef]: !prev[extRef] }));
  };

  const toggleMcp = (m: ImportMcpItem) => {
    const k = mcpKey(m);
    setSelectedMcpKeys((prev) => ({ ...prev, [k]: !prev[k] }));
  };

  const unimportedThreadsForProject = (source: string, path: string): ImportThreadItem[] => {
    const clean = path.replace(/\/+$/, "");
    return unimportedThreadsByProject().get(`${source}::${clean}`) ?? [];
  };

  const selectAllNewInView = () => {
    const cat = category();
    if (cat === "projects") {
      const next = { ...selectedProjectPaths() };
      for (const p of sourceProjects()) {
        const clean = p.path.replace(/\/+$/, "");
        const hasNewChats = includeProjectChats() && unimportedThreadsForProject(p.source, clean).length > 0;
        if (p.exists && (!existingWsByPath().has(clean) || hasNewChats)) {
          next[p.path] = true;
        }
      }
      setSelectedProjectPaths(next);
    } else if (cat === "threads") {
      const next = { ...selectedThreadRefs() };
      for (const t of sourceThreads()) {
        if (!t.already_imported) next[t.external_ref] = true;
      }
      setSelectedThreadRefs(next);
    } else if (cat === "mcps") {
      const next = { ...selectedMcpKeys() };
      for (const m of sourceMcps()) {
        if (!m.already_imported) next[mcpKey(m)] = true;
      }
      setSelectedMcpKeys(next);
    }
  };

  const clearSelectionInView = () => {
    const cat = category();
    if (cat === "projects") {
      const next = { ...selectedProjectPaths() };
      for (const p of sourceProjects()) delete next[p.path];
      setSelectedProjectPaths(next);
    } else if (cat === "threads") {
      const next = { ...selectedThreadRefs() };
      for (const t of sourceThreads()) delete next[t.external_ref];
      setSelectedThreadRefs(next);
    } else if (cat === "mcps") {
      const next = { ...selectedMcpKeys() };
      for (const m of sourceMcps()) delete next[mcpKey(m)];
      setSelectedMcpKeys(next);
    }
  };

  const effectiveSelectedThreads = createMemo<ImportThreadItem[]>(() => {
    const allProjs = scan()?.projects ?? [];
    const allThreads = scan()?.threads ?? [];
    const pMap = selectedProjectPaths();
    const tMap = selectedThreadRefs();
    const picked = new Map<string, ImportThreadItem>();

    // Explicitly selected threads
    for (const t of allThreads) {
      if (tMap[t.external_ref] && !t.already_imported) {
        picked.set(t.external_ref, t);
      }
    }
    // Automatically include recent unimported chats belonging to checked projects
    if (includeProjectChats()) {
      for (const p of allProjs) {
        if (!pMap[p.path]) continue;
        for (const t of unimportedThreadsForProject(p.source, p.path)) {
          picked.set(t.external_ref, t);
        }
      }
    }
    return Array.from(picked.values());
  });

  const selectedCounts = createMemo(() => {
    const allProjs = scan()?.projects ?? [];
    const allMcps = scan()?.mcps ?? [];
    const pMap = selectedProjectPaths();
    const mMap = selectedMcpKeys();
    const seenPaths = new Set<string>();
    let pCnt = 0;
    for (const p of allProjs) {
      const clean = p.path.replace(/\/+$/, "");
      if (pMap[p.path] && !existingWsByPath().has(clean) && !seenPaths.has(clean)) {
        seenPaths.add(clean);
        pCnt += 1;
      }
    }
    const tCnt = effectiveSelectedThreads().length;
    let mCnt = 0;
    for (const m of allMcps) {
      if (mMap[mcpKey(m)]) mCnt += 1;
    }
    return { projects: pCnt, threads: tCnt, mcps: mCnt, total: pCnt + tCnt + mCnt };
  });

  const resolveWorkspaceForCwd = (cwd: string, fallbackName: string): string => {
    const clean = (cwd || "").replace(/\/+$/, "");
    const existing = existingWsByPath().get(clean);
    if (existing) return existing;
    const base = (fallbackName || clean.split("/").filter(Boolean).pop() || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (base && props.workspaces.includes(base)) return base;
    return base || props.activeWorkspace || "home";
  };

  const selectedSummary = createMemo(() => {
    const c = selectedCounts();
    const parts: string[] = [];
    if (c.projects > 0) parts.push(`${c.projects} project${c.projects === 1 ? "" : "s"}`);
    if (c.threads > 0) parts.push(`${c.threads} thread${c.threads === 1 ? "" : "s"}`);
    if (c.mcps > 0) parts.push(`${c.mcps} MCP${c.mcps === 1 ? "" : "s"}`);
    return parts.join(", ");
  });

  const handleQuickOpenThread = async (t: ImportThreadItem) => {
    if (applying() || quickOpeningRef()) return;
    setQuickOpeningRef(t.external_ref);
    setErrorMsg("");
    try {
      const clean = (t.cwd || "").replace(/\/+$/, "");
      const ws = resolveWorkspaceForCwd(t.cwd, t.project_name);
      if (clean && clean !== "." && !existingWsByPath().has(clean)) {
        props.onImportProjects([{ name: t.project_name || ws, path: clean }]);
      }
      const res = await api.importApply({
        threads: [
          {
            source: t.source,
            external_id: t.external_id,
            workspace: ws,
            source_path: t.source_path,
          },
        ],
        mcps: [],
      });
      const created = res.imported_runs?.[0];
      if (created) {
        props.onClose();
        if (props.onQuickOpenThread) props.onQuickOpenThread(created);
        else props.onThreadsImported([created], true);
      } else if (props.onOpenByExternalRef) {
        props.onClose();
        props.onOpenByExternalRef(t.external_ref);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to open thread");
    } finally {
      setQuickOpeningRef("");
    }
  };

  const handleApplySelected = async () => {
    const data = scan();
    if (!data) return;
    const pMap = selectedProjectPaths();
    const mMap = selectedMcpKeys();

    // 1. Collect selected projects (deduplicated by path) + auto-include projects for selected threads
    const projToImport: Array<{ name: string; path: string }> = [];
    const seenPath = new Set<string>();
    for (const p of data.projects) {
      if (!pMap[p.path]) continue;
      const clean = p.path.replace(/\/+$/, "");
      if (seenPath.has(clean)) continue;
      seenPath.add(clean);
      projToImport.push({ name: p.name, path: clean });
    }

    const chosenThreads = effectiveSelectedThreads();
    // Ensure any project directory referenced by an imported thread exists as a workspace row
    for (const t of chosenThreads) {
      const clean = (t.cwd || "").replace(/\/+$/, "");
      if (clean && clean !== "." && !existingWsByPath().has(clean) && !seenPath.has(clean)) {
        seenPath.add(clean);
        projToImport.push({
          name: t.project_name || clean.split("/").filter(Boolean).pop() || "project",
          path: clean,
        });
      }
    }

    const chosenMcps = data.mcps.filter((m) => mMap[mcpKey(m)]);

    if (projToImport.length === 0 && chosenThreads.length === 0 && chosenMcps.length === 0) {
      return;
    }

    setApplying(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      if (projToImport.length > 0) {
        props.onImportProjects(projToImport);
      }

      let importedRuns: ImportedRunInfo[] = [];
      let importedMcps = 0;
      let skippedThreads = 0;

      if (chosenThreads.length > 0 || chosenMcps.length > 0) {
        const BATCH_SIZE = 6;
        const totalThreads = chosenThreads.length;
        const batches = Math.max(1, Math.ceil(totalThreads / BATCH_SIZE));
        let firstErr = "";

        if (totalThreads > 0) {
          setImportProgress({ done: 0, total: totalThreads });
        }

        for (let b = 0; b < batches; b++) {
          const slice = chosenThreads.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
          const mcpSlice = b === 0 ? chosenMcps : [];
          const res = await api.importApply({
            threads: slice.map((t) => ({
              source: t.source,
              external_id: t.external_id,
              workspace: resolveWorkspaceForCwd(t.cwd, t.project_name),
              source_path: t.source_path,
            })),
            mcps: mcpSlice.map((m) => ({
              name: m.name,
              command: m.command,
              args: m.args,
              endpoint: m.endpoint,
              scope: m.scope,
            })),
          });
          if (res.imported_runs?.length) {
            importedRuns = importedRuns.concat(res.imported_runs);
          }
          importedMcps += res.imported_mcps ?? 0;
          skippedThreads += res.skipped_threads ?? 0;
          if (!firstErr && res.errors?.length) {
            firstErr = res.errors[0];
          }
          if (totalThreads > 0) {
            setImportProgress({ done: Math.min((b + 1) * BATCH_SIZE, totalThreads), total: totalThreads });
          }
        }

        if (firstErr) {
          setErrorMsg(firstErr);
        }
        if (importedRuns.length > 0) {
          props.onThreadsImported(importedRuns, openAfterImport());
        }
        if (importedMcps > 0) {
          props.onMcpsImported?.(importedMcps);
        }
      }

      const parts: string[] = [];
      if (projToImport.length > 0) {
        parts.push(`${projToImport.length} project${projToImport.length === 1 ? "" : "s"}`);
      }
      if (importedRuns.length > 0) {
        parts.push(`${importedRuns.length} thread${importedRuns.length === 1 ? "" : "s"}`);
      }
      if (importedMcps > 0) {
        parts.push(`${importedMcps} MCP server${importedMcps === 1 ? "" : "s"}`);
      }
      if (skippedThreads > 0 && parts.length === 0) {
        parts.push(`${skippedThreads} already imported`);
      }
      setStatusMsg(parts.length > 0 ? `Imported ${parts.join(", ")}.` : "Nothing new to import.");
      setSelectedProjectPaths({});
      setSelectedThreadRefs({});
      setSelectedMcpKeys({});
      void runScan(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Import failed");
    } finally {
      setApplying(false);
      setImportProgress(null);
    }
  };

  const loadDroppedOrPickedFile = async (file: File) => {
    try {
      const text = await file.text();
      setFileName(file.name);
      setFileText(text);
      if (!fileTitle().trim()) {
        setFileTitle(file.name.replace(/\.(md|markdown|txt|json|jsonc)$/i, ""));
      }
      setErrorMsg("");
    } catch {
      setErrorMsg("Could not read that file.");
    }
  };

  const visibleSourceThreads = createMemo(() => sourceThreads().slice(0, threadLimit()));

  const handleImportFile = async () => {
    const raw = fileText().trim();
    if (!raw) {
      setErrorMsg("Paste text or choose a .md / .json file first.");
      return;
    }
    setApplying(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const ws = fileWorkspace() || "home";
      const cwd = props.workspaceDirs[ws] || ".";
      const res = await api.importFile({
        filename: fileName(),
        content: raw,
        kind: fileKind(),
        title: fileTitle().trim(),
        workspace: ws,
        cwd,
        provider: props.defaultProvider,
      });
      if (!res.ok) {
        setErrorMsg(res.error || "Import failed");
        return;
      }
      if (res.kind === "mcp") {
        setStatusMsg(
          `Imported ${res.imported_mcps} MCP server${res.imported_mcps === 1 ? "" : "s"}${
            res.skipped_mcps > 0 ? ` (${res.skipped_mcps} skipped as duplicates)` : ""
          }.`,
        );
        if (res.imported_mcps > 0) props.onMcpsImported?.(res.imported_mcps);
      } else {
        setStatusMsg(`Imported "${res.title}" (${res.turn_count} turn${res.turn_count === 1 ? "" : "s"}).`);
        if (res.run_id) {
          props.onThreadsImported(
            [
              {
                run_id: res.run_id,
                workspace: res.workspace,
                title: res.title,
                source: "File",
                resumable: false,
              },
            ],
            true,
          );
        }
      }
      setFileText("");
      setFileName("");
      setFileTitle("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "File import failed");
    } finally {
      setApplying(false);
      setImportProgress(null);
    }
  };

  const handleBackdropKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
    }
  };

  return (
    <Show when={props.open}>
      <div
        class="modal-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
        onKeyDown={handleBackdropKeyDown}
      >
        <div ref={(el) => (dialogRef = el)} class="import-modal" role="dialog" aria-modal="true" aria-label="Import from Other Apps">
          {/* Header */}
          <div class="import-head">
            <div class="import-head-title">
              <IconDownload size={15} class="import-head-ico" />
              <span>Import from Other Apps</span>
              <Show when={(scan()?.shared_skills_count ?? 0) > 0}>
                <span
                  class="import-skills-pill"
                  title="duet automatically loads skills from ~/.claude/skills and ~/.agents/skills"
                >
                  <IconSparkles size={11} />
                  {scan()?.shared_skills_count} shared skills live
                </span>
              </Show>
            </div>
            <div class="import-head-actions">
              <button
                type="button"
                class="icon-btn"
                title="Rescan local apps"
                disabled={loading()}
                onClick={() => void runScan(false)}
              >
                <IconRefresh size={13} />
              </button>
              <button type="button" class="icon-btn" title="Close (Esc)" onClick={() => props.onClose()}>
                ×
              </button>
            </div>
          </div>

          {/* Source tabs */}
          <div class="import-sources" role="tablist" aria-label="Import sources">
            <For each={sources()} keyed={(s) => s.id}>
              {(src) => {
                const total = () => src().project_count + src().thread_count + src().mcp_count;
                const brand = () => sourceIconBrand(src().id);
                return (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sourceTab() === src().id ? "true" : "false"}
                    class={`import-src-pill ${sourceTab() === src().id ? "active" : ""} ${
                      src().detected ? "detected" : "missing"
                    }`}
                    onClick={() => switchSource(src().id)}
                  >
                    <Show
                      when={brand()}
                      fallback={<span class={`import-src-dot ${src().detected ? "on" : ""}`} />}
                    >
                      <ProviderIcon provider={brand()} size={13} />
                    </Show>
                    <span>{src().label}</span>
                    <Show when={src().detected && total() > 0}>
                      <span class="import-src-count">{total()}</span>
                    </Show>
                  </button>
                );
              }}
            </For>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab() === "file" ? "true" : "false"}
              class={`import-src-pill ${sourceTab() === "file" ? "active" : ""} detected`}
              onClick={() => switchSource("file")}
            >
              <IconFileCode size={13} />
              <span>File / JSON</span>
            </button>
          </div>

          {/* Alerts */}
          <Show when={errorMsg()}>
            <div class="import-banner error">{errorMsg()}</div>
          </Show>
          <Show when={statusMsg()}>
            <div class="import-banner ok" style="display:flex;align-items:center;gap:10px;">
              <span style="flex:1">{statusMsg()}</span>
              <Show when={sourceTab() !== "file" && category() === "projects" && (currentSource()?.thread_count ?? 0) > 0}>
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => setCategory("threads")}
                >
                  Import Threads ({currentSource()?.thread_count}) →
                </button>
              </Show>
              <button
                type="button"
                class="mini-btn"
                onClick={() => props.onClose()}
              >
                Done
              </button>
            </div>
          </Show>

          {/* Local app source body */}
          <Show when={sourceTab() !== "file"}>
            <div class="import-body">
              <Show
                when={!loading() || scan() !== null}
                fallback={<div class="import-empty">Scanning local apps (read-only)…</div>}
              >
                <Show
                  when={currentSource()?.detected}
                  fallback={
                    <div class="import-empty">
                      <strong>{currentSource()?.label || "Source"}</strong> was not found at{" "}
                      <code>{currentSource()?.location || "default path"}</code>.
                      <div class="import-empty-sub">
                        You can still import exported Markdown, JSON chats, or <code>mcpServers</code> configs in
                        the <strong>File / JSON</strong> tab.
                      </div>
                    </div>
                  }
                >
                  {/* Sub-tabs + search + select controls */}
                  <div class="import-toolbar">
                    <div class="import-cat-tabs">
                      <button
                        type="button"
                        class={`import-cat-btn ${category() === "projects" ? "active" : ""}`}
                        onClick={() => setCategory("projects")}
                      >
                        Projects <span>{currentSource()?.project_count ?? 0}</span>
                      </button>
                      <button
                        type="button"
                        class={`import-cat-btn ${category() === "threads" ? "active" : ""}`}
                        onClick={() => setCategory("threads")}
                      >
                        Threads <span>{currentSource()?.thread_count ?? 0}</span>
                      </button>
                      <button
                        type="button"
                        class={`import-cat-btn ${category() === "mcps" ? "active" : ""}`}
                        onClick={() => setCategory("mcps")}
                      >
                        MCP Servers <span>{currentSource()?.mcp_count ?? 0}</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      class="import-search"
                      placeholder="Filter…"
                      value={query()}
                      onInput={(e) => setQuery(e.currentTarget.value)}
                    />
                    <button type="button" class="import-link-btn" onClick={selectAllNewInView}>
                      Select new
                    </button>
                    <button type="button" class="import-link-btn muted" onClick={clearSelectionInView}>
                      Clear
                    </button>
                  </div>

                  {/* Projects list */}
                  <Show when={category() === "projects"}>
                    <div class="import-list">
                      <Show
                        when={sourceProjects().length > 0}
                        fallback={<div class="import-empty">No projects found in {currentSource()?.label}.</div>}
                      >
                        <For each={sourceProjects()} keyed={(p) => `${p.source}:${p.path}`}>
                          {(proj) => {
                            const cleanPath = () => proj().path.replace(/\/+$/, "");
                            const alreadyWs = () => existingWsByPath().get(cleanPath());
                            const newChatsCount = () =>
                              unimportedThreadsForProject(proj().source, cleanPath()).length;
                            const canPick = () =>
                              proj().exists && (!alreadyWs() || (includeProjectChats() && newChatsCount() > 0));
                            const checked = () => !!selectedProjectPaths()[proj().path];
                            return (
                              <label
                                class={`import-row ${checked() ? "selected" : ""} ${
                                  !canPick() ? "disabled" : ""
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked()}
                                  disabled={!canPick()}
                                  onChange={() => toggleProject(proj().path)}
                                />
                                <IconFolder size={14} class="import-row-ico" />
                                <span class="import-row-main">
                                  <span class="import-row-title">{proj().name}</span>
                                  <span class="import-row-sub">{proj().path}</span>
                                </span>
                                <Show when={newChatsCount() > 0}>
                                  <span
                                    class="import-pill resume"
                                    title={`${newChatsCount()} unimported chat${newChatsCount() === 1 ? "" : "s"} in this project`}
                                  >
                                    {newChatsCount()} {newChatsCount() === 1 ? "chat" : "chats"}
                                  </span>
                                </Show>
                                <Show when={proj().vcs}>
                                  <span class={`proj-vcs-pill ${proj().vcs}`}>{proj().vcs}</span>
                                </Show>
                                <Show when={alreadyWs()}>
                                  <span class="import-pill done">/{alreadyWs()}</span>
                                </Show>
                                <Show when={!proj().exists}>
                                  <span class="import-pill warn">Missing</span>
                                </Show>
                              </label>
                            );
                          }}
                        </For>
                        <Show when={sourceThreads().length > visibleSourceThreads().length}>
                          <div style="display:flex;justify-content:center;padding:8px;">
                            <button
                              type="button"
                              class="mini-btn"
                              onClick={() => setThreadLimit((n) => n + THREAD_PAGE_SIZE)}
                            >
                              Show more ({sourceThreads().length - visibleSourceThreads().length} remaining)
                            </button>
                          </div>
                        </Show>
                      </Show>
                    </div>
                  </Show>

                  {/* Threads list */}
                  <Show when={category() === "threads"}>
                    <div class="import-list">
                      <Show
                        when={sourceThreads().length > 0}
                        fallback={<div class="import-empty">No recent threads found in {currentSource()?.label}.</div>}
                      >
                        <For each={visibleSourceThreads()} keyed={(t) => t.external_ref}>
                          {(thread) => {
                            const checked = () => !!selectedThreadRefs()[thread().external_ref];
                            return (
                              <label
                                class={`import-row ${checked() ? "selected" : ""} ${
                                  thread().already_imported ? "already" : ""
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked()}
                                  disabled={thread().already_imported}
                                  onChange={() => toggleThread(thread().external_ref)}
                                />
                                <ProviderIcon provider={thread().provider} size={14} class="import-row-ico" />
                                <span class="import-row-main">
                                  <span class="import-row-title">{thread().title}</span>
                                  <span class="import-row-sub">
                                    <Show when={thread().project_name}>
                                      <span class="import-sub-proj">{thread().project_name}</span>
                                      <span class="import-sub-sep">·</span>
                                    </Show>
                                    <span>{thread().provider}</span>
                                    <Show when={thread().model}>
                                      <span class="import-sub-sep">·</span>
                                      <span>{thread().model}</span>
                                    </Show>
                                    <Show when={thread().message_count > 1}>
                                      <span class="import-sub-sep">·</span>
                                      <span>{thread().message_count} msgs</span>
                                    </Show>
                                    <Show when={thread().updated_at > 0}>
                                      <span class="import-sub-sep">·</span>
                                      <span>{formatRelTime(thread().updated_at)}</span>
                                    </Show>
                                  </span>
                                </span>
                                <Show when={thread().settled}>
                                  <span
                                    class="import-pill scope"
                                    title="Settled in source app — will import into Settled"
                                  >
                                    Settled
                                  </span>
                                </Show>
                                <Show when={thread().resumable && !thread().already_imported}>
                                  <span
                                    class="import-pill resume"
                                    title="Preserves native CLI session ID — replying continues the live session"
                                  >
                                    ↻ Resumable
                                  </span>
                                </Show>
                                <Show
                                  when={thread().already_imported}
                                  fallback={
                                    <button
                                      type="button"
                                      class="import-open-btn"
                                      disabled={applying() || quickOpeningRef() === thread().external_ref}
                                      title="Import this thread and open it right away"
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        void handleQuickOpenThread(thread());
                                      }}
                                    >
                                      {quickOpeningRef() === thread().external_ref ? "Opening…" : "Open"}
                                    </button>
                                  }
                                >
                                  <button
                                    type="button"
                                    class="import-open-btn imported"
                                    title="Open this imported thread in Duet"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      props.onClose();
                                      props.onOpenByExternalRef?.(thread().external_ref);
                                    }}
                                  >
                                    Open →
                                  </button>
                                </Show>
                              </label>
                            );
                          }}
                        </For>
                        <Show when={sourceThreads().length > visibleSourceThreads().length}>
                          <div style="display:flex;justify-content:center;padding:8px;">
                            <button
                              type="button"
                              class="mini-btn"
                              onClick={() => setThreadLimit((n) => n + THREAD_PAGE_SIZE)}
                            >
                              Show more ({sourceThreads().length - visibleSourceThreads().length} remaining)
                            </button>
                          </div>
                        </Show>
                      </Show>
                    </div>
                  </Show>

                  {/* MCP Servers list */}
                  <Show when={category() === "mcps"}>
                    <div class="import-list">
                      <Show
                        when={sourceMcps().length > 0}
                        fallback={
                          <div class="import-empty">
                            No MCP servers configured in {currentSource()?.label}.
                            <div class="import-empty-sub">
                              Tip: paste any <code>mcpServers</code> JSON config in the <strong>File / JSON</strong> tab.
                            </div>
                          </div>
                        }
                      >
                        <For each={sourceMcps()} keyed={(m) => mcpKey(m)}>
                          {(mcp) => {
                            const checked = () => !!selectedMcpKeys()[mcpKey(mcp())];
                            const targetDesc = () =>
                              mcp().endpoint || [mcp().command, mcp().args].filter(Boolean).join(" ");
                            return (
                              <label
                                class={`import-row ${checked() ? "selected" : ""} ${
                                  mcp().already_imported ? "already" : ""
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked()}
                                  disabled={mcp().already_imported}
                                  onChange={() => toggleMcp(mcp())}
                                />
                                <IconTerminal size={14} class="import-row-ico" />
                                <span class="import-row-main">
                                  <span class="import-row-title">{mcp().name}</span>
                                  <span class="import-row-sub">{targetDesc()}</span>
                                </span>
                                <span class="import-pill scope">{mcp().scope}</span>
                                <Show when={mcp().already_imported}>
                                  <span class="import-pill done">Imported</span>
                                </Show>
                              </label>
                            );
                          }}
                        </For>
                        <Show when={sourceThreads().length > visibleSourceThreads().length}>
                          <div style="display:flex;justify-content:center;padding:8px;">
                            <button
                              type="button"
                              class="mini-btn"
                              onClick={() => setThreadLimit((n) => n + THREAD_PAGE_SIZE)}
                            >
                              Show more ({sourceThreads().length - visibleSourceThreads().length} remaining)
                            </button>
                          </div>
                        </Show>
                      </Show>
                    </div>
                  </Show>
                </Show>
              </Show>
            </div>

            {/* Footer for local apps */}
            <div class="import-foot">
              <label class="import-foot-check">
                <input
                  type="checkbox"
                  checked={includeProjectChats()}
                  onChange={(e) => setIncludeProjectChats(e.currentTarget.checked)}
                />
                <span>Include project chats</span>
              </label>
              <label class="import-foot-check">
                <input
                  type="checkbox"
                  checked={openAfterImport()}
                  onChange={(e) => setOpenAfterImport(e.currentTarget.checked)}
                />
                <span>Open in strip</span>
              </label>
              <span class="spacer" />
              <button
                type="button"
                class="primary-btn import-apply-btn"
                disabled={applying() || selectedCounts().total === 0}
                onClick={() => void handleApplySelected()}
              >
                {applying()
                  ? importProgress()
                    ? `Importing ${importProgress()!.done} / ${importProgress()!.total}…`
                    : "Importing…"
                  : selectedCounts().total > 0
                    ? `Import ${selectedSummary()}`
                    : "Select items to import"}
              </button>
            </div>
          </Show>

          {/* File / JSON import body */}
          <Show when={sourceTab() === "file"}>
            <div class="import-body import-file-body">
              <div
                class={`import-dropzone ${dragOver() ? "dragover" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer?.files?.[0];
                  if (f) void loadDroppedOrPickedFile(f);
                }}
                onClick={() => fileInputRef?.click()}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,.markdown,.txt,.json,.jsonc"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    if (f) void loadDroppedOrPickedFile(f);
                    e.currentTarget.value = "";
                  }}
                />
                <IconDownload size={16} />
                <span>
                  {fileName()
                    ? `Loaded ${fileName()} — click to replace`
                    : "Drop a .md / .json file here, or click to browse"}
                </span>
                <span class="import-drop-sub">
                  Supports Cursor / Claude Desktop <code>mcp.json</code>, JSON chat exports, and Markdown transcripts
                </span>
              </div>

              <textarea
                class="import-textarea"
                rows={8}
                placeholder={`Paste a Markdown transcript (## User / ## Assistant), a JSON messages export, or an MCP config:\n{\n  "mcpServers": {\n    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] }\n  }\n}`}
                value={fileText()}
                onInput={(e) => setFileText(e.currentTarget.value)}
              />

              <div class="import-file-opts">
                <Show when={detectedFileKind() !== "empty"}>
                  <span class={`import-pill ${detectedFileKind() === "mcp" ? "resume" : "scope"}`}>
                    {detectedFileKind() === "mcp"
                      ? "Detected: MCP Servers JSON"
                      : detectedFileKind() === "chat-json"
                        ? "Detected: JSON Chat Export"
                        : "Detected: Markdown Transcript"}
                  </span>
                </Show>
                <select
                  class="import-select"
                  value={fileKind()}
                  onChange={(e) => setFileKind(e.currentTarget.value as "auto" | "chat" | "mcp")}
                >
                  <option value="auto">Auto-detect</option>
                  <option value="chat">Chat thread</option>
                  <option value="mcp">MCP servers JSON</option>
                </select>
                <Show when={fileKind() !== "mcp" && detectedFileKind() !== "mcp"}>
                  <input
                    type="text"
                    class="import-input"
                    placeholder="Thread title (optional)"
                    value={fileTitle()}
                    onInput={(e) => setFileTitle(e.currentTarget.value)}
                  />
                  <select
                    class="import-select"
                    value={fileWorkspace()}
                    onChange={(e) => setFileWorkspace(e.currentTarget.value)}
                  >
                    <option value="home">Home</option>
                    <For each={props.workspaces.filter((w) => w !== "home")}>
                      {(ws) => <option value={ws}>/{ws}</option>}
                    </For>
                  </select>
                </Show>
              </div>
            </div>

            <div class="import-foot">
              <span class="import-foot-note">Imported threads are saved locally in duet&apos;s SQLite database</span>
              <span class="spacer" />
              <button
                type="button"
                class="primary-btn import-apply-btn"
                disabled={applying() || !fileText().trim()}
                onClick={() => void handleImportFile()}
              >
                {applying() ? "Importing…" : "Import"}
              </button>
            </div>
          </Show>
        </div>
      </div>
    </Show>
  );
}
