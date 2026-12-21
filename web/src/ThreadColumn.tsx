import { For, Loading, Show, createEffect, createMemo, createSignal, lazy, onCleanup } from "solid-js";
import { ActivityWindow } from "./ActivityWindow";
import { api } from "./api";
import { IconAlertTriangle, IconBell, IconBellOff, IconBranch, IconCheck, IconChevronDown, IconClock, IconCopy, IconEdit, IconFolder, IconGitPr, IconHome, IconLink, IconPaperclip, IconSearch, IconSparkles, IconStar, ProviderIcon } from "./icons";
import { type KeybindMap, formatChord, matchChord } from "./keybinds";
import { RichText } from "./markdown";
import {
  InlinePrCard,
  type PrReference,
  extractPrReferences,
  openInExternalBrowser,
  parsePrUrl,
  prCacheKey,
} from "./PrCard";
const HtmlRenderCard = lazy(() => import("./HtmlRenderCard"), { export: "HtmlRenderCard" });
const PrPeekDrawer = lazy(() => import("./PrPeekDrawer"), { export: "PrPeekDrawer" });
const PromptInputCard = lazy(() => import("./PromptInputCard"), { export: "PromptInputCard" });
const ThreadInfoDrawer = lazy(() => import("./ThreadInfoDrawer"), { export: "ThreadInfoDrawer" });
import type { ThreadInfoPrItem } from "./ThreadInfoDrawer";
import {
  type BuiltinSlashCommand,
  type ContextTag,
  type ParsedAttachment,
  MentionComposer,
  buildTaggedPrompt,
  cleanPromptText,
  recordPromptHistory,
  tagsToParsedAttachments,
} from "./MentionMenu";
import { EffortModePicker, ModelPicker } from "./ModelPicker";
import { ProposedPlanCard, extractProposedPlan } from "./ProposedPlanCard";
import { savePromptSnippet } from "./snippets";
import { cancelSpringScroll, springScrollTo } from "./spring";
import { SubagentCard } from "./SubagentCard";
import { TaskProgressCard, type TaskStepItem, parseTaskStepsJson } from "./TaskProgressCard";
import { loadAppearance } from "./themes";
import { UserMessageBubble, buildTurnLink, copyTextToClipboard } from "./UserMessageBubble";
import { VoiceInputButton, speakAssistantReply, speakTextRich } from "./VoiceInput";
import {
  importSourceLabel,
  type BoardNoteRecord,
  type ColumnWidthPreset,
  ConnectionRecord,
  EventRecord,
  type GitDiffStatResponse,
  type HtmlRenderEventPayload,
  type SubagentSummary,
  ProjectContextResponse,
  ProjectVerifyResponse,
  ProviderStatus,
  RunDetailResponse,
  type RunRecord,
  type RunPromptRecord,
  SettleInfoResponse,
  UsageSummaryResponse,
  VcsShipStatusResponse,
  WorkflowFileInfo,
} from "./types";

const EMPTY_ARR: never[] = [];

export const MODEL_PRESETS: Record<string, string[]> = {
  claude: ["", "sonnet", "opus", "haiku"],
  codex: ["", "gpt-5.4", "o3"],
  gemini: ["", "gemini-2.5-pro", "gemini-2.5-flash"],
  antigravity: ["", "gemini-4-neon", "gemini-4-argon", "gemini-2.5-pro", "claude-sonnet-4-6", "claude-opus-4-6"],
};

const COMPOSER_STASH_KEY = "duet.composerStash.v1";

// Short-lived module caches to eliminate redundant HTTP storms during rapid workspace/thread switching
const DIFFSTAT_TTL_MS = 8000;
const diffStatCache = new Map<string, { ts: number; data: GitDiffStatResponse | null }>();
const BOARD_TTL_MS = 10000;
const boardListCache = new Map<string, { ts: number; notes: BoardNoteRecord[] }>();
const boardListInFlight = new Map<string, Promise<BoardNoteRecord[]>>();
const suggestPromptCache = new Map<string, string>();

function setBoundedMap<K, V>(map: Map<K, V>, key: K, val: V, maxSize: number) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function clearThreadColumnCaches() {
  diffStatCache.clear();
  boardListCache.clear();
  boardListInFlight.clear();
  suggestPromptCache.clear();
}

interface ComposerStashItem {
  id: string;
  text: string;
  savedAt: number;
}

function loadComposerStash(): ComposerStashItem[] {
  try {
    const raw = localStorage.getItem(COMPOSER_STASH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, i) => {
        if (typeof item === "string" && item.trim()) {
          return { id: `st-${i}-${item.length}`, text: item, savedAt: 0 };
        }
        if (item && typeof item.text === "string" && item.text.trim()) {
          return {
            id: typeof item.id === "string" && item.id ? item.id : `st-${i}-${item.text.length}`,
            text: item.text,
            savedAt: typeof item.savedAt === "number" ? item.savedAt : 0,
          };
        }
        return null;
      })
      .filter((x): x is ComposerStashItem => x !== null);
  } catch {
    return [];
  }
}

function saveComposerStash(items: ComposerStashItem[]): void {
  try {
    localStorage.setItem(COMPOSER_STASH_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {}
}

// Shared 30s cache for project context checks so multiple columns in the same workspace
// do not fire duplicate /api/projects/context requests on mount or workspace switch.
const MAX_PROJECT_CTX_CACHE = 24;
const projectCtxCache = new Map<string, { ts: number; promise: Promise<ProjectContextResponse | null> }>();

function getCachedProjectContext(dir: string): Promise<ProjectContextResponse | null> {
  const now = Date.now();
  const hit = projectCtxCache.get(dir);
  if (hit && now - hit.ts < 30_000) return hit.promise;
  const promise = api.projectsContext(dir).catch(() => null);
  if (projectCtxCache.size >= MAX_PROJECT_CTX_CACHE) {
    const oldest = projectCtxCache.keys().next().value;
    if (oldest !== undefined) projectCtxCache.delete(oldest);
  }
  projectCtxCache.set(dir, { ts: now, promise });
  return promise;
}

const WIDTH_LABELS: Record<ColumnWidthPreset, string> = {
  narrow: "⅓",
  half: "½",
  wide: "⅔",
  full: "1",
};

export function statusMeta(status: string): { label: string; cls: string; icon: string } {
  if (status === "running") return { label: "Running", cls: "running", icon: "" };
  if (status === "waiting_approval") return { label: "Approval", cls: "warn", icon: "" };
  if (status === "waiting_input") return { label: "Input", cls: "warn", icon: "?" };
  if (status === "rate_limited") return { label: "Rate Limited", cls: "warn", icon: "" };
  if (status === "completed") return { label: "Done", cls: "ok", icon: "✓" };
  if (status === "failed") return { label: "Failed", cls: "err", icon: "✕" };
  if (status === "rejected") return { label: "Rejected", cls: "err", icon: "✕" };
  if (status === "cancelled") return { label: "Stopped", cls: "muted", icon: "■" };
  if (status === "files") return { label: "Files", cls: "muted", icon: "" };
  if (status === "diff") return { label: "Git / PR", cls: "ok", icon: "" };
  if (status === "preview") return { label: "Preview", cls: "ok", icon: "" };
  if (status === "shell") return { label: "Shell", cls: "ok", icon: "" };
  return { label: "Draft", cls: "muted", icon: "" };
}

function statusDotClass(status: string): string {
  if (status === "running") return "t-dot running";
  if (status === "completed") return "t-dot ok";
  if (status === "waiting_approval" || status === "waiting_input" || status === "rate_limited") return "t-dot warn";
  if (status === "failed" || status === "rejected" || status === "cancelled") return "t-dot err";
  return "t-dot";
}

function formatDuration(startMs: number, endMs: number, nowMs: number): string {
  if (!startMs) return "";
  const end = endMs > 0 ? endMs : nowMs;
  const sec = Math.max(0, (end - startMs) / 1000);
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}m ${s}s`;
}

function formatCountdown(targetMs: number, nowMs: number): string {
  if (!targetMs) return "";
  const rem = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  if (rem <= 0) return "resuming…";
  if (rem < 60) return `${rem}s`;
  const m = Math.floor(rem / 60);
  const s = rem % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function formatUsageLabel(inTok: number, outTok: number, costMicros: number): string {
  const total = inTok + outTok;
  if (total <= 0) return "";
  const tokStr = total >= 1000 ? `${(total / 1000).toFixed(1)}k tok` : `${total} tok`;
  if (costMicros > 0) {
    const usd = costMicros / 1_000_000;
    return `${tokStr} · $${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}`;
  }
  return tokStr;
}

interface ParsedDiffFile {
  path: string;
  adds: number;
  dels: number;
  lines: string[];
}

function parseUnifiedDiffFiles(diff: string): ParsedDiffFile[] {
  const lines = diff.split("\n");
  const files: ParsedDiffFile[] = [];
  let current: ParsedDiffFile | null = null;

  const ensureCurrent = (path: string): ParsedDiffFile => {
    const clean = path.replace(/^[ab]\//, "").trim() || "changes";
    if (!current || current.path !== clean) {
      current = { path: clean, adds: 0, dels: 0, lines: [] };
      files.push(current);
    }
    return current;
  };

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/diff --git a\/.+ b\/(.+)$/);
      const cur = ensureCurrent(m ? m[1] : "changes");
      cur.lines.push(line);
      continue;
    }
    if (line.startsWith("Modified regular file ") || line.startsWith("Added regular file ") || line.startsWith("Removed regular file ")) {
      const m = line.match(/(?:Modified|Added|Removed) regular file ([^:]+):/);
      const cur = ensureCurrent(m ? m[1] : "changes");
      cur.lines.push(line);
      continue;
    }
    if (line.startsWith("+++ ")) {
      const p = line.slice(4).trim();
      const cur = current ?? ensureCurrent(p !== "/dev/null" ? p : "changes");
      if (p !== "/dev/null" && cur.path === "changes") {
        cur.path = p.replace(/^[ab]\//, "");
      }
      cur.lines.push(line);
      continue;
    }
    const cur = current ?? ensureCurrent("changes");
    cur.lines.push(line);
    if (line.startsWith("+") && !line.startsWith("+++")) cur.adds += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) cur.dels += 1;
  }
  return files;
}

function TurnDiffDisclosure(props: {
  diff: string;
  opId?: string;
  projectFree?: boolean;
  onRewind: (opId?: string) => void;
  onCommit?: () => void;
  onOpenFile?: (path: string) => void;
  onOpenDiff?: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [expandedFile, setExpandedFile] = createSignal<string | null>(null);
  const parsedFiles = createMemo(() => parseUnifiedDiffFiles(props.diff));
  const stats = createMemo(() => {
    let adds = 0;
    let dels = 0;
    for (const f of parsedFiles()) {
      adds += f.adds;
      dels += f.dels;
    }
    return { adds, dels, count: parsedFiles().length };
  });

  const basenameOf = (p: string) => {
    const clean = p.replace(/^\/+/, "");
    const seg = clean.split("/").filter(Boolean).pop();
    return seg || p;
  };

  return (
    <Show when={props.diff.trim().length > 0}>
      <div class="turn-diff-wrap">
        <div class="turn-diff-bar">
          <button
            type="button"
            class="activity-toggle"
            onClick={() => setOpen((v) => !v)}
          >
            <span class={`caret ${open() ? "open" : ""}`}>▸</span>
            <span>
              {stats().count === 1 ? "1 file" : `${stats().count} files`}
            </span>
            <span class="diff-plus">+{stats().adds}</span>
            <span class="diff-minus">−{stats().dels}</span>
          </button>
          <Show when={!open() && parsedFiles().length > 0 && parsedFiles()[0].path !== "changes"}>
            <div class="turn-diff-chips">
              <For each={parsedFiles().slice(0, 4)}>
                {(f) => (
                  <button
                    type="button"
                    class="turn-diff-chip"
                    title={`${f.path} (+${f.adds} −${f.dels}) — click to open`}
                    onClick={() => {
                      if (props.onOpenFile) props.onOpenFile(f.path);
                      else {
                        setExpandedFile(f.path);
                        setOpen(true);
                      }
                    }}
                  >
                    {basenameOf(f.path)}
                  </button>
                )}
              </For>
              <Show when={parsedFiles().length > 4}>
                <span class="turn-diff-more">+{parsedFiles().length - 4}</span>
              </Show>
            </div>
          </Show>
          <div class="turn-diff-acts">
            <Show when={!props.projectFree && props.onOpenDiff}>
              <button
                type="button"
                class="turn-diff-ghost-btn"
                title="Open Git Diff pane beside this thread"
                onClick={() => props.onOpenDiff?.()}
              >
                Diff ↗
              </button>
            </Show>
            <Show when={!props.projectFree && props.onCommit}>
              <button
                type="button"
                class="turn-diff-ghost-btn"
                title="Review & commit these changes"
                onClick={() => props.onCommit?.()}
              >
                Commit
              </button>
            </Show>
            <button
              type="button"
              class="turn-diff-ghost-btn"
              title={
                props.opId
                  ? `Restore jj operation ${props.opId}`
                  : "Discard working-tree edits back to HEAD"
              }
              onClick={() => props.onRewind(props.opId)}
            >
              {props.opId ? `↺ ${props.opId.slice(0, 6)}` : "↺ Rewind"}
            </button>
          </div>
        </div>
        <Show when={open()}>
          <div class="turn-diff-files">
            <For each={parsedFiles()}>
              {(f) => {
                const isOpen = () => expandedFile() === f.path || parsedFiles().length === 1;
                return (
                  <div class="turn-diff-file-item">
                    <div class="turn-diff-file-row">
                      <button
                        type="button"
                        class="turn-diff-file-hit"
                        onClick={() =>
                          setExpandedFile((cur) => (cur === f.path ? null : f.path))
                        }
                      >
                        <span class={`caret ${isOpen() ? "open" : ""}`}>▸</span>
                        <span class="turn-diff-file-path">{f.path}</span>
                        <span class="diff-plus">+{f.adds}</span>
                        <span class="diff-minus">−{f.dels}</span>
                      </button>
                      <Show when={props.onOpenFile && f.path !== "changes"}>
                        <button
                          type="button"
                          class="turn-diff-open-btn"
                          title={`Open ${f.path} in Files pane`}
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onOpenFile?.(f.path);
                          }}
                        >
                          Open
                        </button>
                      </Show>
                    </div>
                    <Show when={isOpen()}>
                      <div class="turn-diff-box">
                        <For each={f.lines.slice(0, 140)}>
                          {(line) => (
                            <div
                              class={`diff-line ${
                                line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git")
                                  ? "dl-file"
                                  : line.startsWith("@@")
                                    ? "dl-hunk"
                                    : line.startsWith("+")
                                      ? "dl-add"
                                      : line.startsWith("-")
                                        ? "dl-del"
                                        : "dl-ctx"
                              }`}
                            >
                              {line || " "}
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

export interface SideChatSummaryItem {
  id: string;
  title: string;
  status: string;
  minimized: boolean;
  prCount?: number;
  subagentCount?: number;
  liveSubagents?: number;
}

let activeFindOwner: symbol | null = null;

export interface ThreadPaneProps {
  detail: RunDetailResponse;
  providers: ProviderStatus[];
  workflows: WorkflowFileInfo[];
  focused: boolean;
  zenFocused: boolean;
  overviewMode: boolean;
  hidden?: boolean;
  columnWidth: ColumnWidthPreset;
  isStacked: boolean;
  canConsumeRight: boolean;
  nowMs: number;
  defaultProvider: string;
  sideOf?: { parentRunId: string; parentTitle: string } | null;
  extraSubagentRuns?: RunRecord[];
  sideChats?: SideChatSummaryItem[];
  sideChatPrs?: ThreadInfoPrItem[];
  infoDrawerOpen?: boolean;
  onToggleInfoDrawer?: () => void;
  onCloseInfoDrawer?: () => void;
  remoteConnections?: ConnectionRecord[];
  queuedMessages?: string[];
  usageSummary?: UsageSummaryResponse | null;
  soundEnabled?: boolean;
  keybinds?: KeybindMap;
  onRefreshUsage?: () => void;
  onLoadFullHistory?: () => void | Promise<void>;
  onOpenFileRef?: (path: string, line?: number) => void;
  onOpenProjectFiles?: (dir: string) => void;
  onOpenDiff?: (dir: string) => void;
  onOpenPrColumn?: (pr: PrReference, dir: string) => void;
  onRunInTerminal?: (cmd: string) => void;
  autoTileWorkers?: boolean;
  onToggleAutoTileWorkers?: () => void;
  onPromoteWorker?: (workerRunId: string, targetWorkspace?: string) => void;
  onJumpToChildThread?: (childRunId: string) => void;
  isCompareCandidate?: boolean;
  onKeepCompareWinner?: () => void;
  onPreviewImage?: (url: string, alt: string) => void;
  onNotify?: (msg: string) => void;
  onFocus: () => void;
  onToggleZenFocus: () => void;
  onCycleWidth: () => void;
  onConsumeRight: () => void;
  onExpel: () => void;
  onSpawnRight: () => void;
  onSpawnSideChat: (prefill?: string, turnContext?: string) => void;
  projectFree?: boolean;
  isLiveMirror?: boolean;
  onJumpToProject?: () => void;
  unread?: boolean;
  unreadStartIndex?: number;
  muted?: boolean;
  onToggleMute?: () => void;
  onHeaderDblClick?: () => void;
  onHeaderMiddleClick?: () => void;
  onHeaderContextMenu?: (e: MouseEvent) => void;
  quoteTargets?: Array<{ paneId: string; title: string; ws: string; isDraft: boolean }>;
  incomingQuote?: { seq: number; text: string };
  onQuoteToPane?: (targetPaneId: string, targetWs: string, text: string) => void;
  workspaces?: string[];
  onMoveToWorkspace?: (targetWs: string) => void;
  onPointerDragColumn?: (e: PointerEvent) => void;
  onCollapseColumn?: () => void;
  onMinimizeToDock?: () => void;
  onMinimizeSideChat?: () => void;
  onRestoreSideChat?: (sideId: string) => void;
  onMinimizeSpecificSideChat?: (sideId: string) => void;
  onJumpToParent?: (parentRunId: string) => void;
  onFoldIntoParent?: (parentRunId: string, summary: string) => void;
  onOpenSubagentColumn: (subRunId: string) => void;
  onOpenThreadRef?: (threadRef: string) => void;
  onCancelSubagent: (subRunId: string) => void;
  onSteerSubagent?: (subRunId: string, note: string) => void;
  onDelegateSubagent: (payload: {
    role: string;
    prompt: string;
    provider: string;
    model: string;
    useWorktree: boolean;
  }) => void;
  onRewind: (opId?: string) => void;
  onResumeRun: (provider?: string, model?: string) => void;
  onRefreshDetail?: () => void;
  onSyncRun?: () => Promise<void> | void;
  onSettleRun: (payload: { note: string; cleanupWorktree: boolean; commitMessage: string }) => Promise<void>;
  onSnoozeRun?: () => void;
  onUpdateMeta: (patch: { title?: string; pinned?: boolean }) => void;
  onForkRun: (stepId?: string) => void;
  onEditRewind?: (payload: {
    stepId: string;
    prevStepId: string;
    prompt: string;
    rewindCode: boolean;
    opId: string;
    provider: string;
    model: string;
  }) => void;
  onCompactRun: (focus?: string) => void;
  onAutoHandoff?: () => void;
  onExportRun: () => void;
  onHandoffRun: (connectionId: string) => void;
  onQueueMessage: (text: string) => void;
  onRemoveQueued: (index: number) => void;
  onSendQueuedNow: (index: number) => void;
  onBuiltinCommand: (cmd: BuiltinSlashCommand, arg: string) => void;
  onClosePane: () => void;
  onCancel: () => void;
  onApprove: (stepId: string, note: string) => void;
  onReject: (stepId: string, note: string) => void;
  onRetry: (stepId: string, note: string) => void;
  onSteer: (note: string, provider: string, model: string, effort?: string, mode?: string) => void | Promise<void>;
  onSecondOpinion?: (stepOutput: string, stepPrompt: string, currentProvider: string) => void;
  threadBudgetMicros?: number;
  onOpenGuestShare?: (runId: string, title: string) => void;
  onMarkUnread?: (runId: string) => void;
  onMoveWorkspace?: (runId: string, ws: string) => void;
  onRefreshRuns?: () => void;
  onReorderQueued?: (fromIndex: number, toIndex: number) => void;
  sendShortcut?: "enter" | "mod-enter";
}

export function ThreadPane(props: ThreadPaneProps) {
  const draftKeyFor = (rid: string) => `duet.thread.draft.${rid}`;
  const draftStorageKey = () => draftKeyFor(props.detail.run.id);
  const loadSavedDraft = (rid = props.detail.run.id) => {
    try {
      return localStorage.getItem(draftKeyFor(rid)) || "";
    } catch {
      return "";
    }
  };
  const [composerText, setComposerText] = createSignal(loadSavedDraft());
  const [composerTags, setComposerTags] = createSignal<ContextTag[]>([]);
  const [attachPulse, setAttachPulse] = createSignal(0);
  const [voiceInterim, setVoiceInterim] = createSignal("");
  const [optimisticMsg, setOptimisticMsg] = createSignal<{
    text: string;
    attachments: ParsedAttachment[];
  } | null>(null);
  const [sendError, setSendError] = createSignal("");
  let hydratedRunId = props.detail.run.id;
  let hydratedStepIds = new Set(props.detail.steps.map((s) => s.step_id));
  let hydratedMaxSeq = props.detail.steps.reduce((m, s) => Math.max(m, s.seq), 0);
  const [composerProvider, setComposerProvider] = createSignal(
    props.detail.steps[0]?.provider || props.defaultProvider,
  );
  const [composerModel, setComposerModel] = createSignal(props.detail.steps[0]?.model || "");
  const [composerEffort, setComposerEffort] = createSignal(props.detail.run.effort || "");
  const [composerMode, setComposerMode] = createSignal(props.detail.run.interaction_mode || "default");

  let loadedDraftRunId = props.detail.run.id;
  let draftSaveTimer: number | null = null;
  let pendingDraftKey = "";
  let pendingDraftVal = "";

  const flushPendingDraft = () => {
    if (draftSaveTimer !== null) {
      window.clearTimeout(draftSaveTimer);
      draftSaveTimer = null;
    }
    if (!pendingDraftKey) return;
    const key = pendingDraftKey;
    const val = pendingDraftVal;
    pendingDraftKey = "";
    pendingDraftVal = "";
    try {
      if (val.trim()) localStorage.setItem(key, val);
      else localStorage.removeItem(key);
    } catch {}
  };

  // Debounce unsent per-thread draft persistence (~350ms) & clear optimistic bubble once server step arrives
  createEffect(
    () => [props.detail.run.id, composerText()] as const,
    ([runId, txt]) => {
      // Ignore stale composerText() during a run.id transition until the switch effect loads runId's draft.
      if (runId !== loadedDraftRunId) return;
      const key = draftKeyFor(runId);
      if (pendingDraftKey && pendingDraftKey !== key) {
        flushPendingDraft();
      }
      pendingDraftKey = key;
      pendingDraftVal = txt;
      if (draftSaveTimer !== null) window.clearTimeout(draftSaveTimer);
      draftSaveTimer = window.setTimeout(() => {
        flushPendingDraft();
      }, 350);
    },
  );
  createEffect(
    () => props.detail.steps.length,
    () => {
      if (optimisticMsg()) setOptimisticMsg(null);
    },
  );
  const [approvalNotes, setApprovalNotes] = createSignal<Record<string, string>>({});
  const [focusedStepId, setFocusedStepId] = createSignal<string>("");
  const run = () => props.detail.run;
  const steps = () => props.detail.steps;
  const events = () => props.detail.events;

  // Narrow, structurally-equal step metadata memos so pure SSE token chunks
  // (which only grow step.output) do NOT trigger O(N) re-scans in eventsByStep,
  // htmlRendersByStep, promptsByStep, subagentsByStep, or turnTickItems.
  const stepIdsMemo = createMemo<string[]>(
    () => steps().map((s) => s.step_id),
    {
      equals: (a, b) => {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
        return true;
      },
    },
  );
  const stepTimingMetaMemo = createMemo<Array<{ step_id: string; started_at: number; finished_at: number }>>(
    () => steps().map((s) => ({ step_id: s.step_id, started_at: s.started_at, finished_at: s.finished_at })),
    {
      equals: (a, b) => {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
          if (
            a[i].step_id !== b[i].step_id ||
            a[i].started_at !== b[i].started_at ||
            a[i].finished_at !== b[i].finished_at
          ) {
            return false;
          }
        }
        return true;
      },
    },
  );
  const stepTickMetaMemo = createMemo<Array<{ step_id: string; status: string; prompt: string }>>(
    () => steps().map((s) => ({ step_id: s.step_id, status: s.status, prompt: s.prompt || "" })),
    {
      equals: (a, b) => {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
          if (
            a[i].step_id !== b[i].step_id ||
            a[i].status !== b[i].status ||
            a[i].prompt !== b[i].prompt
          ) {
            return false;
          }
        }
        return true;
      },
    },
  );

  const [visibleTurnLimit, setVisibleTurnLimit] = createSignal(12);
  const [stickBottom, setStickBottom] = createSignal(true);
  const [projMenuOpen, setProjMenuOpen] = createSignal(false);
  const [outlineOpen, setOutlineOpen] = createSignal(false);
  const [findOpen, setFindOpen] = createSignal(false);
  const [findQuery, setFindQuery] = createSignal("");
  const [findCaseSensitive, setFindCaseSensitive] = createSignal(false);
  const [findIdx, setFindIdx] = createSignal(0);
  const [findTotalMarks, setFindTotalMarks] = createSignal(0);
  let findInputRef: HTMLInputElement | undefined;
  let activeFindMarks: Range[] = [];
  const findOwnerToken = Symbol("duet-find-owner");

  const [selectionPop, setSelectionPop] = createSignal<{ text: string; x: number; y: number } | null>(null);
  const [replyingTo, setReplyingTo] = createSignal<{ stepId: string; excerpt: string } | null>(null);

  // Never let unsent tags/images, optimistic bubbles, approval notes, reply context,
  // scroll window, or composer settings leak across threads when run.id changes (BUG-6: single canonical reset).
  createEffect(
    () => props.detail.run.id,
    (id, prev) => {
      if (prev && id !== prev) {
        flushPendingDraft();
        loadedDraftRunId = id;
        setComposerTags([]);
        setOptimisticMsg(null);
        setReplyingTo(null);
        setVisibleTurnLimit(12);
        setFocusedStepId("");
        setSelectionPop(null);
        setGhostSuggestion("");
        setApprovalNotes({});
        setComposerText(loadSavedDraft(id));
        setComposerProvider(props.detail.steps[0]?.provider || props.defaultProvider);
        setComposerModel(props.detail.steps[0]?.model || "");
        setComposerEffort(props.detail.run.effort || "");
        setComposerMode(props.detail.run.interaction_mode || "default");
      }
    },
  );
  const [stashItems, setStashItems] = createSignal<ComposerStashItem[]>(loadComposerStash());
  const [stashOpen, setStashOpen] = createSignal(false);
  const [ghostSuggestion, setGhostSuggestion] = createSignal("");
  const [followUpMode, setFollowUpMode] = createSignal<"queue" | "steer">(
    loadAppearance().followUpMode === "steer" ? "steer" : "queue",
  );
  const [regeneratingTitle, setRegeneratingTitle] = createSignal(false);
  let lastSuggestedKey = "";
  let initialScrollAppliedForRun = "";

  const [findMatches, setFindMatches] = createSignal<string[]>([]);
  let findMatchesTimer: number | undefined;
  createEffect(
    () => {
      if (!findOpen()) return null;
      const rawQ = findQuery().trim();
      if (!rawQ) return null;
      return [rawQ, findCaseSensitive(), run().id, steps()] as const;
    },
    (val) => {
      if (findMatchesTimer !== undefined) {
        window.clearTimeout(findMatchesTimer);
        findMatchesTimer = undefined;
      }
      if (!val) {
        if (findMatches().length > 0) setFindMatches([]);
        return;
      }
      const [rawQ, cs] = val;
      const compute = () => {
        const q = cs ? rawQ : rawQ.toLowerCase();
        const ids: string[] = [];
        const r = run();
        const list = steps();
        for (let i = 0; i < list.length; i++) {
          const s = list[i];
          const promptText = i === 0 ? r.prompt : s.prompt;
          const pTxt = cs ? promptText || "" : (promptText || "").toLowerCase();
          const oTxt = cs ? s.output || "" : (s.output || "").toLowerCase();
          const eTxt = cs ? s.error || "" : (s.error || "").toLowerCase();
          if (pTxt.includes(q) || oTxt.includes(q) || eTxt.includes(q)) {
            ids.push(s.step_id);
          }
        }
        setFindMatches(ids);
      };
      // PERF-2: debounce findMatches scans while streaming so every token chunk doesn't rescan all turns
      if (isActiveRun()) {
        findMatchesTimer = window.setTimeout(() => {
          findMatchesTimer = undefined;
          compute();
        }, 250);
      } else {
        compute();
      }
    },
  );
  onCleanup(() => {
    if (findMatchesTimer !== undefined) {
      window.clearTimeout(findMatchesTimer);
      findMatchesTimer = undefined;
    }
  });

  let fallbackFindMarkEls: HTMLElement[] = [];

  const scrollToTurn = (stepId: string) => {
    if (!streamRef || !stepId) return;
    const escapedId =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(stepId)
        : stepId.replace(/["\\]/g, "\\$&");
    const scrollElIntoStream = (el: HTMLElement | null) => {
      if (!el || !streamRef) return;
      const cRect = streamRef.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const targetTop = Math.max(0, eRect.top - cRect.top + streamRef.scrollTop - 12);
      springScrollTo(streamRef, "top", targetTop, { omega: 36 });
    };
    const all = steps();
    const idx = all.findIndex((s) => s.step_id === stepId);
    if (idx >= 0 && all.length - idx > visibleTurnLimit()) {
      setVisibleTurnLimit(all.length);
      requestAnimationFrame(() => {
        scrollElIntoStream(
          streamRef?.querySelector(`[data-turn-id="${escapedId}"]`) as HTMLElement | null,
        );
      });
      return;
    }
    scrollElIntoStream(
      streamRef.querySelector(`[data-turn-id="${escapedId}"]`) as HTMLElement | null,
    );
  };

  const clearFindMarks = () => {
    if (
      typeof CSS !== "undefined" &&
      "highlights" in CSS &&
      activeFindOwner === findOwnerToken
    ) {
      const highlights = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
      highlights.delete("duet-find");
      highlights.delete("duet-find-active");
      activeFindOwner = null;
    }
    if (fallbackFindMarkEls.length > 0) {
      for (const mark of fallbackFindMarkEls) {
        const parent = mark.parentNode;
        if (!parent) continue;
        while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
        parent.removeChild(mark);
      }
      fallbackFindMarkEls = [];
    }
  };

  const applyFindMarks = (query: string, caseSensitive: boolean): Range[] => {
    const container = streamInnerRef ?? streamRef;
    if (!container) return [];
    clearFindMarks();
    const needle = caseSensitive ? query : query.toLowerCase();
    if (!needle) return [];

    const hasCustomHighlights =
      typeof CSS !== "undefined" &&
      "highlights" in CSS &&
      typeof Highlight !== "undefined";

    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const val = node.nodeValue;
        if (!val || !val.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (
          parent.closest(
            "script, style, textarea, input, button, select, .turn-hover-actions, .earlier-turns-bar, .selection-popover",
          )
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        // Fallback when CSS.highlights is unavailable: NEVER touch Solid-managed text nodes;
        // restrict DOM <mark> wrapping strictly to isolated innerHTML `.md-html` containers.
        if (!hasCustomHighlights && !parent.closest(".md-html")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const ranges: Range[] = [];
    const MAX_MARKS = 800;

    if (hasCustomHighlights) {
      let current = walker.nextNode();
      while (current && ranges.length < MAX_MARKS) {
        const textNode = current as Text;
        const raw = textNode.nodeValue || "";
        const hay = caseSensitive ? raw : raw.toLowerCase();
        let idx = hay.indexOf(needle);
        while (idx !== -1 && ranges.length < MAX_MARKS) {
          const range = document.createRange();
          range.setStart(textNode, idx);
          range.setEnd(textNode, idx + query.length);
          ranges.push(range);
          idx = hay.indexOf(needle, idx + query.length);
        }
        current = walker.nextNode();
      }
      if (ranges.length > 0) {
        const highlights = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
        highlights.set("duet-find", new Highlight(...ranges));
        activeFindOwner = findOwnerToken;
      }
    } else {
      const matchedNodes: Text[] = [];
      let current = walker.nextNode();
      while (current) {
        const textNode = current as Text;
        const raw = textNode.nodeValue || "";
        const hay = caseSensitive ? raw : raw.toLowerCase();
        if (hay.includes(needle)) matchedNodes.push(textNode);
        current = walker.nextNode();
      }
      for (const textNode of matchedNodes) {
        if (ranges.length >= MAX_MARKS) break;
        const raw = textNode.nodeValue || "";
        const hay = caseSensitive ? raw : raw.toLowerCase();
        const frag = document.createDocumentFragment();
        let lastIdx = 0;
        let idx = hay.indexOf(needle);
        while (idx !== -1 && ranges.length < MAX_MARKS) {
          if (idx > lastIdx) {
            frag.appendChild(document.createTextNode(raw.slice(lastIdx, idx)));
          }
          const mark = document.createElement("mark");
          mark.className = "duet-find-mark";
          mark.textContent = raw.slice(idx, idx + query.length);
          frag.appendChild(mark);
          fallbackFindMarkEls.push(mark);
          const range = document.createRange();
          range.selectNodeContents(mark);
          ranges.push(range);
          lastIdx = idx + query.length;
          idx = hay.indexOf(needle, lastIdx);
        }
        if (lastIdx < raw.length) {
          frag.appendChild(document.createTextNode(raw.slice(lastIdx)));
        }
        textNode.parentNode?.replaceChild(frag, textNode);
      }
    }

    return ranges;
  };

  const focusFindMark = (index: number) => {
    if (activeFindMarks.length === 0) return;
    const clamped =
      ((index % activeFindMarks.length) + activeFindMarks.length) % activeFindMarks.length;
    setFindIdx(clamped);
    const target = activeFindMarks[clamped];
    if (
      target &&
      typeof CSS !== "undefined" &&
      "highlights" in CSS &&
      typeof Highlight !== "undefined"
    ) {
      const highlights = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
      highlights.set("duet-find-active", new Highlight(target));
      activeFindOwner = findOwnerToken;
    } else if (fallbackFindMarkEls.length > 0) {
      for (let i = 0; i < fallbackFindMarkEls.length; i++) {
        fallbackFindMarkEls[i].classList.toggle("active", i === clamped);
      }
    }
    if (target && target.startContainer.isConnected) {
      programmaticScrollUntil = performance.now() + 300;
      setStickBottom(false);
      const el =
        target.startContainer.nodeType === Node.ELEMENT_NODE
          ? (target.startContainer as HTMLElement)
          : target.startContainer.parentElement;
      if (el && streamRef) {
        const rect = target.getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          const stRect = streamRef.getBoundingClientRect();
          const nextTop =
            streamRef.scrollTop + (rect.top - stRect.top) - streamRef.clientHeight * 0.4;
          streamRef.scrollTop = Math.max(0, nextTop);
        } else {
          el.scrollIntoView({ block: "center" });
        }
      } else {
        el?.scrollIntoView({ block: "center" });
      }
    }
  };

  const stepFindMatch = (delta: 1 | -1) => {
    if (activeFindMarks.length > 0) {
      focusFindMark(findIdx() + delta);
      return;
    }
    const matches = findMatches();
    if (matches.length === 0) return;
    const next = (findIdx() + delta + matches.length) % matches.length;
    setFindIdx(next);
    scrollToTurn(matches[next]);
  };

  const isInactive = () => Boolean(props.overviewMode || props.hidden);

  createEffect(
    () => props.focused && !isInactive(),
    (active) => {
      if (!active) return;
      const onKey = (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "f") {
          e.preventDefault();
          setFindOpen(true);
          requestAnimationFrame(() => {
            findInputRef?.focus();
            findInputRef?.select();
          });
        } else if (e.key === "Escape") {
          if (selectionPop()) setSelectionPop(null);
          if (findOpen()) {
            setFindOpen(false);
            setFindQuery("");
          }
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    },
  );

  const handleSaveSnippet = (name: string, body: string) => {
    const saved = savePromptSnippet(name, body);
    if (saved) {
      props.onNotify?.(`Saved snippet /${saved.name}`);
    }
  };
  const [delegateOpen, setDelegateOpen] = createSignal(false);
  const [delRole, setDelRole] = createSignal("Reviewer");
  const [delPrompt, setDelPrompt] = createSignal("");
  const [delProvider, setDelProvider] = createSignal(props.defaultProvider);
  const [delModel, setDelModel] = createSignal("");
  const [delWorktree, setDelWorktree] = createSignal(false);

  // Thread Title inline rename, More menu, Settle popover & Ship drawer
  const [editingTitle, setEditingTitle] = createSignal(false);
  const [titleDraft, setTitleDraft] = createSignal("");
  const [moreMenuOpen, setMoreMenuOpen] = createSignal(false);
  const [composerToolsOpen, setComposerToolsOpen] = createSignal(false);
  const [settleOpen, setSettleOpen] = createSignal(false);
  const [settleInfo, setSettleInfo] = createSignal<SettleInfoResponse | null>(null);
  const [settleNote, setSettleNote] = createSignal("");
  const [settleCommitMsg, setSettleCommitMsg] = createSignal("");
  const [settleCleanup, setSettleCleanup] = createSignal(true);
  const [settlingBusy, setSettlingBusy] = createSignal(false);
  const [settleErr, setSettleErr] = createSignal("");

  const [shipOpen, setShipOpen] = createSignal(false);
  const [shipStatus, setShipStatus] = createSignal<VcsShipStatusResponse | null>(null);
  const [shipCommitMsg, setShipCommitMsg] = createSignal("");
  const [shipPrTitle, setShipPrTitle] = createSignal("");
  const [shipPrBody, setShipPrBody] = createSignal("");
  const [shipPrBase, setShipPrBase] = createSignal("");
  const [shipPrDraft, setShipPrDraft] = createSignal(false);
  const [shipBusy, setShipBusy] = createSignal(false);
  const [shipMsg, setShipMsg] = createSignal<{ ok: boolean; text: string; url?: string } | null>(null);
  const [peekingPr, setPeekingPr] = createSignal<PrReference | null>(null);
  const [peekFromInfo, setPeekFromInfo] = createSignal(false);
  const [threadUsageOpen, setThreadUsageOpen] = createSignal(false);

  const togglePeekPr = (pr: PrReference, fromInfo = false) => {
    if (props.onOpenPrColumn) {
      setPeekingPr(null);
      setPeekFromInfo(false);
      props.onCloseInfoDrawer?.();
      props.onOpenPrColumn(pr, run().worktree_path || run().cwd || ".");
      return;
    }
    const closing = Boolean(peekingPr() && prCacheKey(peekingPr()!) === prCacheKey(pr));
    setPeekingPr(closing ? null : pr);
    setPeekFromInfo(closing ? false : fromInfo);
  };

  // Cache extracted PR links per step_id + output length (plus WeakMap for events) so
  // completed steps are O(1) and 30fps token streaming skips regex rescans unless newly
  // appended text contains a PR-like token (github.com/, /pull/, gh pr, or #).
  let prCacheRunId = "";
  const stepPrCacheById = new Map<string, { len: number; refs: PrReference[] }>();
  const eventPrCache = new WeakMap<EventRecord, PrReference[]>();
  let cachedEvLen = -1;
  let cachedEvFirst: EventRecord | undefined;
  let cachedEvLast: EventRecord | undefined;
  let cachedEvPrsByStep = new Map<string, PrReference[]>();
  let cachedUnpinnedEvPrs: PrReference[] = [];
  let prevPrsResult: {
    byStep: Map<string, PrReference[]>;
    orphans: PrReference[];
    all: PrReference[];
  } | null = null;

  const prListsEqual = (a: PrReference[], b: PrReference[]): boolean => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (
        prCacheKey(a[i]) !== prCacheKey(b[i]) ||
        a[i].titleHint !== b[i].titleHint ||
        a[i].draftHint !== b[i].draftHint
      ) {
        return false;
      }
    }
    return true;
  };

  // Detect GitHub Pull Requests opened or linked in chat turns / events and pin each
  // unique PR ONCE to the exact turn where it was first generated (never jumping down on later turns).
  const prsByStep = createMemo(() => {
    const rid = run().id;
    if (rid !== prCacheRunId) {
      prCacheRunId = rid;
      stepPrCacheById.clear();
      cachedEvLen = -1;
      cachedEvFirst = undefined;
      cachedEvLast = undefined;
      cachedEvPrsByStep = new Map();
      cachedUnpinnedEvPrs = [];
      prevPrsResult = null;
    }
    const byStep = new Map<string, PrReference[]>();
    const orphans: PrReference[] = [];
    const all: PrReference[] = [];
    const ownerStepByKey = new Map<string, string>();
    const list = steps();
    const stepIds = new Set<string>();
    for (let i = 0; i < list.length; i++) stepIds.add(list[i].step_id);

    // Collect PR references from events grouped by step_id (preserving exact generation turn).
    // Reuse cached event parse across pure token chunks where events[] did not change.
    const evs = events();
    const evFirst = evs.length > 0 ? evs[0] : undefined;
    const evLast = evs.length > 0 ? evs[evs.length - 1] : undefined;
    if (evs.length !== cachedEvLen || evFirst !== cachedEvFirst || evLast !== cachedEvLast) {
      const nextEvPrsByStep = new Map<string, PrReference[]>();
      const nextUnpinnedEvPrs: PrReference[] = [];
      for (const ev of evs) {
        if ((ev.kind === "pr_opened" || ev.kind === "pr_linked") && ev.text) {
          let ref: PrReference | null = null;
          try {
            const parsed = JSON.parse(ev.text) as { url?: string; title?: string; draft?: boolean };
            if (parsed?.url) {
              const p = parsePrUrl(parsed.url);
              if (p) {
                ref = {
                  ...p,
                  titleHint: parsed.title || undefined,
                  draftHint: Boolean(parsed.draft),
                };
              }
            }
          } catch {
            /* raw URL string */
          }
          if (!ref) ref = parsePrUrl(ev.text);
          if (ref) {
            if (ev.step_id) {
              const arr = nextEvPrsByStep.get(ev.step_id) ?? [];
              arr.push(ref);
              nextEvPrsByStep.set(ev.step_id, arr);
            } else {
              nextUnpinnedEvPrs.push(ref);
            }
          }
        } else if (
          (ev.kind === "command" || ev.kind === "tool" || ev.kind === "info") &&
          ev.text &&
          ((ev.text.includes("github.com/") && ev.text.includes("/pull/")) ||
            ev.text.includes("gh pr ")) &&
          ev.step_id
        ) {
          const arr = nextEvPrsByStep.get(ev.step_id) ?? [];
          let evRefs = eventPrCache.get(ev);
          if (evRefs === undefined) {
            evRefs = extractPrReferences(ev.text);
            eventPrCache.set(ev, evRefs);
          }
          for (const r of evRefs) arr.push(r);
          nextEvPrsByStep.set(ev.step_id, arr);
        }
      }
      cachedEvLen = evs.length;
      cachedEvFirst = evFirst;
      cachedEvLast = evLast;
      cachedEvPrsByStep = nextEvPrsByStep;
      cachedUnpinnedEvPrs = nextUnpinnedEvPrs;
    }

    const claimPrForStep = (stepId: string, ref: PrReference) => {
      const k = prCacheKey(ref);
      const existingOwner = ownerStepByKey.get(k);
      if (existingOwner !== undefined) {
        // Enrich titleHint/draftHint if earlier entry lacked it, without moving its turn!
        if (ref.titleHint || ref.draftHint) {
          const arr = existingOwner ? byStep.get(existingOwner) : orphans;
          const hit = arr?.find((x) => prCacheKey(x) === k);
          if (hit) {
            if (!hit.titleHint && ref.titleHint) hit.titleHint = ref.titleHint;
            if (!hit.draftHint && ref.draftHint) hit.draftHint = ref.draftHint;
          }
        }
        return;
      }
      ownerStepByKey.set(k, stepId);
      if (stepId) {
        const arr = byStep.get(stepId) ?? [];
        arr.push(ref);
        byStep.set(stepId, arr);
      } else {
        orphans.push(ref);
      }
      all.push(ref);
    };

    // Walk turns strictly in chronological order so each PR is pinned to its FIRST turn
    for (let i = 0; i < list.length; i++) {
      const st = list[i];
      const evRefs = cachedEvPrsByStep.get(st.step_id);
      if (evRefs) {
        for (const r of evRefs) claimPrForStep(st.step_id, r);
      }
      const out = st.output || "";
      const outLen = out.length;
      const cached = stepPrCacheById.get(st.step_id);
      let outRefs: PrReference[];
      if (cached && cached.len === outLen) {
        outRefs = cached.refs;
      } else if (cached && outLen > cached.len) {
        const delta = out.slice(Math.max(0, cached.len - 80));
        if (
          delta.includes("github.com/") ||
          delta.includes("/pull/") ||
          delta.includes("gh pr ") ||
          delta.includes("#")
        ) {
          outRefs =
            (out.includes("github.com/") && out.includes("/pull/")) || out.includes("gh pr ")
              ? extractPrReferences(out)
              : cached.refs;
        } else {
          outRefs = cached.refs;
        }
        cached.len = outLen;
        cached.refs = outRefs;
      } else {
        outRefs =
          outLen > 0 &&
          ((out.includes("github.com/") && out.includes("/pull/")) || out.includes("gh pr "))
            ? extractPrReferences(out)
            : [];
        stepPrCacheById.set(st.step_id, { len: outLen, refs: outRefs });
      }
      for (const r of outRefs) {
        claimPrForStep(st.step_id, r);
      }
    }

    // Any event PRs whose step_id wasn't in stepIds (e.g. thread with 0 steps or legacy step_id)
    for (const [sid, evRefs] of cachedEvPrsByStep) {
      if (!stepIds.has(sid)) {
        for (const r of evRefs) claimPrForStep("", r);
      }
    }
    for (const r of cachedUnpinnedEvPrs) {
      claimPrForStep("", r);
    }

    if (prevPrsResult) {
      let sameAll =
        prevPrsResult.byStep.size === byStep.size &&
        prListsEqual(prevPrsResult.orphans, orphans) &&
        prListsEqual(prevPrsResult.all, all);
      for (const [sid, arr] of byStep) {
        const oldArr = prevPrsResult.byStep.get(sid);
        if (oldArr && prListsEqual(oldArr, arr)) {
          byStep.set(sid, oldArr);
        } else {
          sameAll = false;
        }
      }
      if (sameAll) return prevPrsResult;
    }
    prevPrsResult = { byStep, orphans, all };
    return prevPrsResult;
  });

  // Combined PR list for Thread Info: PRs in this thread + branch ship PR + PRs from non-empty side chats
  const allInfoPrs = createMemo<ThreadInfoPrItem[]>(() => {
    const out: ThreadInfoPrItem[] = [];
    const seen = new Set<string>();
    const push = (pr: PrReference, sourceLabel?: string) => {
      const k = prCacheKey(pr);
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ pr, sourceLabel });
    };
    const st = shipStatus();
    if (st?.pr_url) {
      const parsed = parsePrUrl(st.pr_url);
      if (parsed) push({ ...parsed, titleHint: st.pr_title || undefined });
    }
    for (const p of prsByStep().all) push(p);
    for (const sp of props.sideChatPrs ?? []) push(sp.pr, sp.sourceLabel);
    return out;
  });

  let streamRef: HTMLDivElement | undefined;
  let streamInnerRef: HTMLDivElement | undefined;
  let composerWrapRef: HTMLDivElement | undefined;
  let composerFormRef: HTMLFormElement | undefined;
  let autoLoadingHistory = false;
  let lastStreamSig = -1;
  let programmaticScrollUntil = 0;
  let lastProgrammaticScrollTop = 0;
  let userScrollIntentUntil = 0;
  let touchLastY: number | null = null;
  const [hasUnreadBelow, setHasUnreadBelow] = createSignal(false);

  let pinBottomRaf: number | null = null;
  const cancelPinBottom = () => {
    if (pinBottomRaf !== null) {
      cancelAnimationFrame(pinBottomRaf);
      pinBottomRaf = null;
    }
    programmaticScrollUntil = 0;
  };
  const pinStreamToBottom = () => {
    if (!streamRef || isInactive() || !stickBottom()) return;
    programmaticScrollUntil = performance.now() + 180;
    streamRef.scrollTop = streamRef.scrollHeight;
    lastProgrammaticScrollTop = streamRef.scrollTop;
  };
  const schedulePinBottom = () => {
    if (pinBottomRaf !== null || !streamRef || isInactive() || !stickBottom()) return;
    pinBottomRaf = requestAnimationFrame(() => {
      pinBottomRaf = null;
      pinStreamToBottom();
    });
  };
  const unstickForUser = (intentMs = 450) => {
    cancelSpringScroll(streamRef, "top");
    cancelPinBottom();
    userScrollIntentUntil = performance.now() + intentMs;
    if (stickBottom()) setStickBottom(false);
  };
  const [activeTurnId, setActiveTurnId] = createSignal("");
  const [hoveredTickId, setHoveredTickId] = createSignal("");
  const [speakReplies, setSpeakReplies] = createSignal(false);
  let lastSpokenStepId = "";

  // PERF-2: narrow memos to avoid scanning full steps() array per turn inside <For each={displayedSteps()}>
  const firstStepProvider = createMemo(() => steps()[0]?.provider || props.defaultProvider);
  const unreadStepId = createMemo(() => {
    const uIdx = props.unreadStartIndex;
    if (uIdx === undefined || uIdx <= 0) return "";
    return steps()[uIdx]?.step_id || "";
  });

  const displayedSteps = createMemo(() => {
    const list = steps();
    const focused = focusedStepId();
    if (focused) return list.filter((s) => s.step_id === focused);
    if (findQuery().trim()) return list;
    const lim = visibleTurnLimit();
    if (list.length <= lim) return list;
    return list.slice(list.length - lim);
  });

  const totalStepCount = () => Math.max(steps().length, props.detail.total_steps ?? steps().length);
  const serverEarlierCount = () =>
    props.detail.has_earlier_steps ? Math.max(0, totalStepCount() - steps().length) : 0;

  const hiddenTurnCount = createMemo(() => {
    if (focusedStepId() || findQuery().trim()) return 0;
    return Math.max(0, steps().length - displayedSteps().length) + serverEarlierCount();
  });

  createEffect(
    () => [outlineOpen(), Boolean(findQuery().trim()), Boolean(props.detail.has_earlier_steps)] as const,
    ([outline, searching, hasMore]) => {
      if ((outline || searching) && hasMore) {
        void props.onLoadFullHistory?.();
      }
    },
  );
  const subagents = createMemo<SubagentSummary[]>(() => {
    const out: SubagentSummary[] = [];
    const seen = new Set<string>();
    for (const c of props.detail.children ?? []) {
      if (c.run.thread_kind === "subagent") {
        seen.add(c.run.id);
        out.push(c);
      }
    }
    // Merge any newly discovered subagent rows from runs() before parent detail.children refreshes (parity with mobile)
    for (const r of props.extraSubagentRuns ?? []) {
      if (r.thread_kind === "subagent" && !seen.has(r.id)) {
        seen.add(r.id);
        out.push({ run: r, steps: [], events: [] });
      }
    }
    return out;
  });

  // Pin each subagent right next to the turn that spawned it (works on both main & side chats)
  const subagentsByStep = createMemo(() => {
    const byStep = new Map<string, SubagentSummary[]>();
    const unpinned: SubagentSummary[] = [];
    const all = subagents();
    if (all.length === 0) return { byStep, unpinned };
    const list = stepTimingMetaMemo();
    if (list.length === 0) return { byStep, unpinned: [...all] };

    const stepIds = new Set(list.map((s) => s.step_id));
    const stepTextParts = new Map<string, string[]>();
    for (const ev of events()) {
      if (!ev.step_id || !stepIds.has(ev.step_id) || !ev.text) continue;
      if (ev.kind === "tool" || ev.kind === "command" || ev.kind === "subagent" || ev.kind === "info") {
        let parts = stepTextParts.get(ev.step_id);
        if (!parts) {
          parts = [];
          stepTextParts.set(ev.step_id, parts);
        }
        parts.push(ev.text.toLowerCase());
      }
    }
    const stepTextLower = new Map<string, string>();
    for (const [sid, parts] of stepTextParts) {
      stepTextLower.set(sid, parts.join("\n"));
    }

    for (const sub of all) {
      let matchedStepId = "";
      const roleLower = (sub.run.role || "").trim().toLowerCase();
      const extId = (sub.run.external_ref || "").split(":").pop()?.trim().toLowerCase() || "";
      const runIdLower = sub.run.id.toLowerCase();

      for (let i = list.length - 1; i >= 0; i--) {
        const sid = list[i].step_id;
        const txt = stepTextLower.get(sid);
        if (!txt) continue;
        if (
          txt.includes(runIdLower) ||
          (extId.length >= 8 && txt.includes(extId)) ||
          (roleLower.length >= 3 && txt.includes(`invoke_subagent ${roleLower}`))
        ) {
          matchedStepId = sid;
          break;
        }
      }

      if (!matchedStepId && sub.run.created_at > 0) {
        const created = sub.run.created_at;
        const earliestStart = list[0].started_at || 0;
        if (props.detail.has_earlier_steps && earliestStart > 0 && created + 5000 < earliestStart) {
          matchedStepId = "";
        } else {
          for (let i = list.length - 1; i >= 0; i--) {
            const st = list[i];
            if (st.started_at > 0 && st.started_at <= created + 3000) {
              matchedStepId = st.step_id;
              break;
            }
          }
          if (!matchedStepId && !props.detail.has_earlier_steps) {
            matchedStepId = list[list.length - 1].step_id;
          }
        }
      }

      // Guarantee live/running subagents always pin to the active turn even under clock skew
      const isLiveSub =
        sub.run.status === "running" ||
        sub.run.status === "pending" ||
        sub.run.status === "waiting_approval" ||
        sub.run.status === "waiting_input";
      if (!matchedStepId && isLiveSub && list.length > 0) {
        matchedStepId = list[list.length - 1].step_id;
      }

      if (matchedStepId) {
        const arr = byStep.get(matchedStepId) ?? [];
        arr.push(sub);
        byStep.set(matchedStepId, arr);
      } else {
        unpinned.push(sub);
      }
    }

    return { byStep, unpinned };
  });

  const launchedChildren = createMemo(() =>
    (props.detail.children ?? []).filter((c) => c.run.thread_kind === "main"),
  );

  // Live lightweight Git diffstat pill (+N -M · Kf) for focused / active repo threads
  const [diffStat, setDiffStat] = createSignal<GitDiffStatResponse | null>(null);
  createEffect(
    () => {
      const shouldPoll = props.focused && !isInactive();
      const dir = run().worktree_path || run().cwd || "";
      if (!shouldPoll || !dir || dir === "." || props.projectFree || run().workspace === "home") {
        return "";
      }
      return `${dir}|${run().status}|${steps().length}`;
    },
    (key) => {
      if (!key) return;
      const dir = key.slice(0, key.indexOf("|"));
      const cached = diffStatCache.get(dir);
      const now = Date.now();
      if (cached && now - cached.ts < DIFFSTAT_TTL_MS) {
        setDiffStat(cached.data);
        return;
      }
      let cancelled = false;
      const timer = window.setTimeout(() => {
        if (cancelled) return;
        void api
          .gitDiffStat(dir)
          .then((res) => {
            const val = res.is_repo && res.files > 0 ? res : null;
            setBoundedMap(diffStatCache, dir, { ts: Date.now(), data: val }, 64);
            if (!cancelled) setDiffStat(val);
          })
          .catch(() => {});
      }, 180);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    },
  );

  // Visual multi-step .dcf workflow pipeline stages (only for named multi-stage workflows like plan-build-review)
  const pipelineStages = createMemo(() => {
    const wf = (run().workflow_name || "").trim().toLowerCase();
    if (!wf || wf === "quick" || wf === "import" || wf.startsWith("import")) return [];
    const list = steps().filter(
      (s) => !s.step_id.startsWith("steer_") && !s.step_id.startsWith("step-"),
    );
    if (list.length < 2) return [];
    return list;
  });

  // Conductor Mode: Mission Bar, Shared Blackboard, & Persistent Project Memory
  const isConductorThread = createMemo(
    () => composerMode() === "conductor" || run().interaction_mode === "conductor",
  );
  const [boardOpen, setBoardOpen] = createSignal(false);
  const [boardTab, setBoardTab] = createSignal<"board" | "memory">("board");
  const [boardNotes, setBoardNotes] = createSignal<BoardNoteRecord[]>([]);
  const [boardDraft, setBoardDraft] = createSignal("");
  const [boardFilesDraft, setBoardFilesDraft] = createSignal("");
  const [memoryDraft, setMemoryDraft] = createSignal("");
  const [memoryDirty, setMemoryDirty] = createSignal(false);
  const [memorySaving, setMemorySaving] = createSignal(false);
  const [memorySavedMsg, setMemorySavedMsg] = createSignal("");

  const loadBoardOnly = async (rid: string) => {
    try {
      const notes = await api.runBoardList(rid).catch(() => [] as BoardNoteRecord[]);
      if (run().id !== rid) return;
      setBoundedMap(boardListCache, rid, { ts: Date.now(), notes }, 64);
      setBoardNotes(notes);
    } catch {}
  };

  const loadMemoryOnly = async (ws: string) => {
    try {
      const mem = await api.memoryGet(ws).catch(() => null);
      if ((run().workspace || "home") !== ws) return;
      if (mem && !memoryDirty()) setMemoryDraft(mem.content || "");
    } catch {}
  };

  const loadBoardAndMemory = async () => {
    await Promise.all([loadBoardOnly(run().id), loadMemoryOnly(run().workspace || "home")]);
  };

  // Load board + memory when opening drawer or switching thread/workspace (never clobber unsaved memoryDraft on SSE ticks)
  createEffect(
    () => (boardOpen() ? `${run().id}|${run().workspace || "home"}` : ""),
    (key) => {
      if (!key) return;
      setMemoryDirty(false);
      const sep = key.indexOf("|");
      const rid = key.slice(0, sep);
      const ws = key.slice(sep + 1);
      void loadBoardOnly(rid);
      void loadMemoryOnly(ws);
    },
  );

  // Debounced board refresh on new events while drawer is open (does not overwrite memoryDraft)
  createEffect(
    () => (boardOpen() ? `${run().id}:${props.detail.events.length}` : ""),
    (key) => {
      if (!key) return;
      const rid = key.slice(0, key.indexOf(":"));
      const timer = window.setTimeout(() => {
        if (boardOpen() && run().id === rid) void loadBoardOnly(rid);
      }, 800);
      return () => window.clearTimeout(timer);
    },
  );

  // Also fetch board count quietly when in Conductor mode or subagents exist (deduped & scalar-keyed)
  createEffect(
    () => {
      if (isInactive()) return "";
      const active = isConductorThread() || subagents().length > 0;
      const rid = run().id;
      if (!active || !rid) return "";
      return `${rid}:${subagents().length}`;
    },
    (key) => {
      if (!key) return;
      const rid = key.slice(0, key.indexOf(":"));
      const cached = boardListCache.get(rid);
      if (cached && Date.now() - cached.ts < BOARD_TTL_MS) {
        setBoardNotes(cached.notes);
        return;
      }
      let cancelled = false;
      let req = boardListInFlight.get(rid);
      if (!req) {
        req = api
          .runBoardList(rid)
          .then((notes) => {
            setBoundedMap(boardListCache, rid, { ts: Date.now(), notes }, 64);
            return notes;
          })
          .finally(() => {
            boardListInFlight.delete(rid);
          });
        boardListInFlight.set(rid, req);
      }
      void req
        .then((notes) => {
          if (!cancelled) setBoardNotes(notes);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    },
  );

  const submitBoardNote = async () => {
    const text = boardDraft().trim();
    const files = boardFilesDraft().trim();
    if (!text && !files) return;
    try {
      const created = await api.runBoardPost(run().id, {
        author: "user",
        topic: files ? "file_claim" : "note",
        content: text || `Claimed ${files}`,
        files,
      });
      setBoardNotes((prev) => [...prev, created]);
      setBoardDraft("");
      setBoardFilesDraft("");
    } catch {}
  };

  const saveProjectMemory = async () => {
    setMemorySaving(true);
    setMemorySavedMsg("");
    try {
      await api.memorySave({
        workspace: run().workspace || "home",
        cwd: run().cwd || "",
        content: memoryDraft(),
      });
      setMemoryDirty(false);
      setMemorySavedMsg("Saved");
      window.setTimeout(() => setMemorySavedMsg(""), 1600);
    } catch {
      setMemorySavedMsg("Failed");
    } finally {
      setMemorySaving(false);
    }
  };

  createEffect(
    () => {
      if (!speakReplies()) return null;
      const list = steps();
      const last = list[list.length - 1];
      return {
        stepId: last?.step_id || "",
        status: last?.status || "",
        outLen: last?.output?.length || 0,
      };
    },
    (st) => {
      if (!st || st.status !== "completed" || !st.stepId || st.stepId === lastSpokenStepId) return;
      const last = steps()[steps().length - 1];
      if (last?.output?.trim()) {
        lastSpokenStepId = st.stepId;
        speakAssistantReply(last.output);
      }
    },
  );

  // Smooth smart auto-scroll while streaming unless the user scrolled up to read earlier messages.
  // O(1) tail signature instead of summing every historical step on every streamed token.
  const streamSignature = createMemo(() => {
    const list = steps();
    const last = list.length > 0 ? list[list.length - 1] : null;
    const evs = events();
    const lastEv = evs.length > 0 ? evs[evs.length - 1] : null;
    const opt = optimisticMsg();
    return (
      list.length * 97 +
      (last ? last.prompt.length + last.output.length + last.status.length * 17 : 0) +
      evs.length * 7 +
      (lastEv?.id ?? 0) * 13 +
      (lastEv?.text.length ?? 0) +
      (opt ? 100003 + opt.text.length : 0)
    );
  });

  const smoothScrollToBottom = () => {
    setStickBottom(true);
    setHasUnreadBelow(false);
    requestAnimationFrame(() => {
      if (!streamRef) return;
      programmaticScrollUntil = performance.now() + 360;
      streamRef.scrollTo({ top: streamRef.scrollHeight, behavior: "smooth" });
    });
  };

  const scrollToLastUserMessage = (): boolean => {
    if (!streamRef) return false;
    const userBubbles = streamRef.querySelectorAll(".msg-user");
    if (userBubbles.length === 0) return false;
    const lastBubble = userBubbles[userBubbles.length - 1] as HTMLElement;
    const cRect = streamRef.getBoundingClientRect();
    const eRect = lastBubble.getBoundingClientRect();
    const targetTop = Math.max(0, eRect.top - cRect.top + streamRef.scrollTop - 12);
    programmaticScrollUntil = performance.now() + 260;
    setStickBottom(false);
    streamRef.scrollTop = targetTop;
    return true;
  };

  createEffect(
    () => [run().id, streamSignature()] as const,
    ([rid, sig]) => {
      if (!streamRef || isInactive()) return;
      if (initialScrollAppliedForRun !== rid) {
        initialScrollAppliedForRun = rid;
        lastStreamSig = sig;
        let openAtLast = false;
        try {
          openAtLast = Boolean(loadAppearance().openAtLastMessage);
        } catch {}
        if (openAtLast) {
          setStickBottom(false);
          setHasUnreadBelow(false);
          requestAnimationFrame(() => {
            if (!scrollToLastUserMessage()) {
              setStickBottom(true);
              schedulePinBottom();
            }
          });
          return;
        }
        setStickBottom(true);
        setHasUnreadBelow(false);
        schedulePinBottom();
        return;
      }
      const changed = lastStreamSig !== -1 && sig !== lastStreamSig;
      lastStreamSig = sig;
      if (!stickBottom()) {
        if (changed) setHasUnreadBelow(true);
        return;
      }
      setHasUnreadBelow(false);
      // Coalesce into a single RAF-scheduled scroll pin per frame
      schedulePinBottom();
    },
  );

  // Keep viewport pinned to bottom whenever inner content grows OR outer stream viewport shrinks
  // (e.g. TaskProgressCard / QueueStrip appearing above composer, tall screenshots decoding,
  // or live activity peek lines expanding) while stickBottom is true.
  createEffect(
    () => (props.overviewMode ? "" : run().id),
    (visibleRid) => {
      if (!visibleRid || !streamRef || !streamInnerRef || typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(() => {
        if (!streamRef || autoLoadingHistory || isInactive()) return;
        if (performance.now() < programmaticScrollUntil) return;
        if (stickBottom() && streamRef.clientHeight > 0) {
          schedulePinBottom();
        }
      });
      ro.observe(streamInnerRef);
      ro.observe(streamRef);
      return () => ro.disconnect();
    },
  );

  // Auto-focus composer gently (without disrupting strip scroll) when a thread gains focus.
  createEffect(
    () => props.focused && !isInactive(),
    (isFocused) => {
      if (!isFocused) return;
      const tryFocus = (): boolean => {
        if (document.querySelector(".modal-backdrop")) return true;
        const sel = window.getSelection();
        if (sel && sel.type === "Range" && sel.toString().length > 0) return true;
        const thisPane = composerWrapRef?.closest(".thread-pane");
        const ae = document.activeElement as HTMLElement | null;
        if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) {
          // Keep focus if user is typing in a modal/menu/sidebar/topbar or another input inside THIS same pane.
          // If focus is still stuck in a DIFFERENT thread/draft column, transfer it to this focused thread's composer!
          if (
            ae.closest(".modal-backdrop, .glass-menu, .nav-surface") ||
            (thisPane && thisPane.contains(ae))
          ) {
            return true;
          }
        }
        const ta = composerWrapRef?.querySelector("textarea") as HTMLTextAreaElement | null;
        if (ta) {
          ta.focus({ preventScroll: true });
          return true;
        }
        return false;
      };
      if (!tryFocus()) {
        requestAnimationFrame(() => {
          if (props.focused && !isInactive()) tryFocus();
        });
      }
    },
  );

  // Keyboard turn-by-turn navigation (default Alt+Shift+[ / Alt+Shift+], customizable in Keybinds)
  createEffect(
    () => props.focused && !isInactive(),
    (isFocused) => {
      if (!isFocused) return;
      const onTurnNav = (e: KeyboardEvent) => {
        if (
          document.querySelector(
            '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .html-modal-backdrop',
          )
        ) {
          return;
        }
        const prevChord = props.keybinds?.prevTurn ?? "Alt+Shift+[";
        const nextChord = props.keybinds?.nextTurn ?? "Alt+Shift+]";
        const isPrev = matchChord(e, prevChord);
        const isNext = !isPrev && matchChord(e, nextChord);
        if (!isPrev && !isNext) return;
        const list = steps();
        if (list.length < 2) return;
        e.preventDefault();
        const curId = activeTurnId() || list[list.length - 1]?.step_id || "";
        let idx = list.findIndex((s) => s.step_id === curId);
        if (idx < 0) idx = list.length - 1;
        const nextIdx = isPrev ? Math.max(0, idx - 1) : Math.min(list.length - 1, idx + 1);
        const target = list[nextIdx];
        if (target) {
          setActiveTurnId(target.step_id);
          scrollToTurn(target.step_id);
        }
      };
      window.addEventListener("keydown", onTurnNav);
      return () => window.removeEventListener("keydown", onTurnNav);
    },
  );

  const loadEarlierTurns = (delta = 20) => {
    const el = streamRef;
    if (!el || hiddenTurnCount() <= 0 || autoLoadingHistory) return;
    autoLoadingHistory = true;
    const prevHeight = el.scrollHeight;
    const prevTop = el.scrollTop;
    const nextLimit = visibleTurnLimit() + delta;
    const needsServerFetch = Boolean(props.detail.has_earlier_steps) && nextLimit > steps().length;
    setVisibleTurnLimit(nextLimit);
    const restoreScroll = () => {
      requestAnimationFrame(() => {
        if (streamRef) {
          const diff = streamRef.scrollHeight - prevHeight;
          if (diff > 0) streamRef.scrollTop = prevTop + diff;
        }
        window.setTimeout(() => {
          autoLoadingHistory = false;
        }, 120);
      });
    };
    if (needsServerFetch && props.onLoadFullHistory) {
      Promise.resolve(props.onLoadFullHistory()).finally(restoreScroll);
    } else {
      restoreScroll();
    }
  };

  let activeTurnRaf: number | null = null;
  const scheduleActiveTurnScan = () => {
    if (activeTurnRaf !== null) return;
    if (steps().length < 3) return;
    activeTurnRaf = requestAnimationFrame(() => {
      activeTurnRaf = null;
      if (!streamRef) return;
      const stRect = streamRef.getBoundingClientRect();
      const midY = stRect.top + stRect.height * 0.35;
      const nodes = streamRef.querySelectorAll<HTMLElement>("[data-turn-id]");
      if (nodes.length === 0) return;
      // PERF-5: O(log N) binary search over vertical turn blocks
      let lo = 0;
      let hi = nodes.length - 1;
      let bestIdx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const r = nodes[mid].getBoundingClientRect();
        if (r.top <= midY) {
          bestIdx = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      const bestId = bestIdx >= 0 ? nodes[bestIdx].dataset.turnId || "" : "";
      if (bestId && bestId !== activeTurnId()) {
        setActiveTurnId(bestId);
      }
    });
  };

  const handleStreamScroll = () => {
    if (!streamRef) return;
    const now = performance.now();
    const curTop = streamRef.scrollTop;
    const scrolledUpPastProgrammatic = curTop < lastProgrammaticScrollTop - 8;
    const inProgrammatic = now < programmaticScrollUntil && !scrolledUpPastProgrammatic;
    // Fast-path: ignore scroll events fired by our own pinStreamToBottom() to avoid
    // synchronous scrollHeight/clientHeight forced layout and turn-rail scans during mount.
    if (inProgrammatic && stickBottom() && !selectionPop()) return;
    if (selectionPop()) setSelectionPop(null);
    const curHeight = streamRef.scrollHeight;
    const curClientH = streamRef.clientHeight;
    const dist = curHeight - curTop - curClientH;
    const atBottom = dist < 72;

    // Only unstick from the bottom when the user genuinely initiated an upward scroll
    // (wheel, touch drag, scrollbar thumb drag, or PageUp/ArrowUp/Home). Passive layout
    // shifts — including ActivityWindow shrinking/expanding or TaskProgressCard changing
    // height during live sync — must NEVER falsely unstick the viewport.
    const hasUserScrollIntent = now < userScrollIntentUntil || scrolledUpPastProgrammatic;

    let pinnedNow = false;
    if (atBottom) {
      if (!stickBottom()) setStickBottom(true);
      setHasUnreadBelow(false);
    } else if (hasUserScrollIntent && !inProgrammatic && !autoLoadingHistory) {
      cancelPinBottom();
      if (stickBottom()) setStickBottom(false);
    } else if (stickBottom() && !inProgrammatic && !autoLoadingHistory) {
      // Content grew/shrank or bottom tray changed height while pinned — stay locked to bottom!
      pinStreamToBottom();
      pinnedNow = true;
    }

    // Seamless auto-load earlier turns when scrolling near top
    if (curTop < 140 && hiddenTurnCount() > 0 && !autoLoadingHistory) {
      loadEarlierTurns(20);
    }

    // Defer active-turn tick-rail measurement to next animation frame (0 forced layout on wheel/scroll)
    if (!pinnedNow) {
      scheduleActiveTurnScan();
    }
  };

  const turnTickItems = createMemo(() => {
    const list = stepTickMetaMemo();
    if (list.length < 3) return [];
    const maxTicks = 36;
    const picked: Array<{ step_id: string; num: number; label: string; status: string }> = [];
    const stride = list.length <= maxTicks ? 1 : (list.length - 1) / (maxTicks - 1);
    const seen = new Set<number>();
    for (let i = 0; i < Math.min(list.length, maxTicks); i++) {
      const idx = Math.min(list.length - 1, Math.round(i * stride));
      if (seen.has(idx)) continue;
      seen.add(idx);
      const s = list[idx];
      const rawPrompt = idx === 0 && !s.prompt?.trim() ? run().prompt || "" : s.prompt || "";
      const clean = cleanPromptText(rawPrompt, `Turn ${idx + 1}`).replace(/\s+/g, " ").trim();
      picked.push({
        step_id: s.step_id,
        num: idx + 1,
        label: clean.slice(0, 68) || `Turn ${idx + 1}`,
        status: s.status,
      });
    }
    return picked;
  });

  // When returning to bottom after scrolling up through history, trim mounted historical turns back
  // to the recent window so WebKitGTK frees decoded images, markdown DOM, and old HTML iframes.
  createEffect(
    () => [stickBottom(), visibleTurnLimit() > 12] as const,
    ([atBottom, isExpanded]) => {
      if (!atBottom || !isExpanded) return;
      const t = window.setTimeout(() => {
        if (stickBottom() && visibleTurnLimit() > 12 && !autoLoadingHistory) {
          setVisibleTurnLimit(10);
          schedulePinBottom();
        }
      }, 2200);
      return () => window.clearTimeout(t);
    },
  );

  const jumpToBottom = () => {
    setStickBottom(true);
    setHasUnreadBelow(false);
    const trimmed = visibleTurnLimit() > 12;
    if (trimmed) {
      setVisibleTurnLimit(10);
    }
    const scrollNow = () => {
      const el = streamRef;
      if (!el) return;
      springScrollTo(el, "top", Math.max(0, el.scrollHeight - el.clientHeight), { omega: 38 });
    };
    if (trimmed) {
      requestAnimationFrame(() => requestAnimationFrame(scrollNow));
    } else {
      scrollNow();
    }
  };

  const isActiveRun = createMemo(
    () =>
      run().status === "running" ||
      run().status === "waiting_approval" ||
      run().status === "waiting_input" ||
      steps().some((s) => s.status === "running" || s.status === "pending"),
  );

  // Calm multi-turn reading: keep normal quick/import chats free of workflow step chrome
  // (step headers still appear for real multi-stage workflows, failures, or provider switches).
  const isWorkflow = createMemo(() => {
    const wf = run().workflow_name;
    return wf !== "quick" && wf !== "import";
  });
  const stMeta = createMemo(() => statusMeta(run().status));

  let prevEventsByStepMap = new Map<string, EventRecord[]>();
  const eventsByStep = createMemo(() => {
    const map = new Map<string, EventRecord[]>();
    const ids = stepIdsMemo();
    const stepIds = new Set(ids);
    const lastStepId = ids.length > 0 ? ids[ids.length - 1] : "";
    for (const ev of events()) {
      // Surface genuine thinking, commands, tools, and live status info (background tasks, active checklist step, errors)
      if (
        ev.kind !== "thought" &&
        ev.kind !== "command" &&
        ev.kind !== "tool" &&
        !(ev.kind === "info" && ev.text && !ev.text.startsWith("POST "))
      ) {
        continue;
      }
      const targetStepId = ev.step_id && stepIds.has(ev.step_id) ? ev.step_id : lastStepId;
      if (!targetStepId) continue;
      const bucket = map.get(targetStepId) ?? [];
      bucket.push(ev);
      map.set(targetStepId, bucket);
    }
    let unchanged = map.size === prevEventsByStepMap.size;
    for (const [sid, arr] of map) {
      const prevArr = prevEventsByStepMap.get(sid);
      if (
        prevArr &&
        prevArr.length === arr.length &&
        (arr.length === 0 ||
          (prevArr[0] === arr[0] && prevArr[arr.length - 1] === arr[arr.length - 1]))
      ) {
        map.set(sid, prevArr);
      } else {
        unchanged = false;
      }
    }
    if (unchanged) return prevEventsByStepMap;
    prevEventsByStepMap = map;
    return map;
  });

  const htmlRendersByStep = createMemo(
    () => {
      const map = new Map<string, HtmlRenderEventPayload[]>();
      const stepIds = new Set(stepIdsMemo());
      const orphans: HtmlRenderEventPayload[] = [];
      const seen = new Set<string>();
      for (const ev of events()) {
        if (ev.kind !== "html_render") continue;
        try {
          const parsed = JSON.parse(ev.text) as HtmlRenderEventPayload;
          if (!parsed?.url) continue;
          const dedupeKey = `${ev.step_id || ""}|${parsed.url}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          if (ev.step_id && stepIds.has(ev.step_id)) {
            const list = map.get(ev.step_id) ?? [];
            list.push(parsed);
            map.set(ev.step_id, list);
          } else {
            orphans.push(parsed);
          }
        } catch {
          // ignore malformed html_render event
        }
      }
      return { byStep: map, orphans };
    },
    {
      equals: (a, b) => {
        if (a.orphans.length !== b.orphans.length || a.byStep.size !== b.byStep.size) return false;
        for (let i = 0; i < a.orphans.length; i++) {
          if (a.orphans[i].url !== b.orphans[i].url || a.orphans[i].title !== b.orphans[i].title) {
            return false;
          }
        }
        for (const [k, listA] of a.byStep) {
          const listB = b.byStep.get(k);
          if (!listB || listA.length !== listB.length) return false;
          for (let i = 0; i < listA.length; i++) {
            if (listA[i].url !== listB[i].url || listA[i].title !== listB[i].title) return false;
          }
        }
        return true;
      },
    },
  );

  const latestTasks = createMemo<TaskStepItem[]>(
    () => {
      const evs = events();
      for (let i = evs.length - 1; i >= 0; i--) {
        if (evs[i].kind === "tasks" && evs[i].text) {
          const parsed = parseTaskStepsJson(evs[i].text);
          if (parsed.length > 0) return parsed;
        }
      }
      return [];
    },
    {
      equals: (a, b) => {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
          if (a[i].text !== b[i].text || a[i].status !== b[i].status) return false;
        }
        return true;
      },
    },
  );

  // Pending input requests, tool approvals, and dangerous commands stay docked right above the composer;
  // resolved (answered/dismissed) prompts remain as quiet 1-line receipts inside their turn.
  const pendingPrompts = createMemo(() =>
    (props.detail.prompts ?? []).filter((p) => !p.status || p.status === "pending"),
  );
  const pendingApprovalSteps = createMemo(() =>
    steps().filter((s) => s.status === "waiting_approval"),
  );
  const threadInfoPendingActions = createMemo(() => {
    const out: Array<{ id: string; kind: "danger" | "approval" | "input"; title: string; detail?: string }> = [];
    for (const st of pendingApprovalSteps()) {
      out.push({
        id: `gate-${st.step_id}`,
        kind: "approval",
        title: `Approval · ${st.title}`,
        detail: st.command ? `$ ${st.command}` : st.prompt || "Review upcoming action",
      });
    }
    for (const p of pendingPrompts()) {
      const cleanTitle = (p.title || "Input needed").replace(/^⚠\s*/, "").trim();
      const low = cleanTitle.toLowerCase();
      const kind: "danger" | "approval" | "input" = low.startsWith("dangerous ")
        ? "danger"
        : low.startsWith("approve ")
          ? "approval"
          : "input";
      out.push({
        id: p.id,
        kind,
        title: cleanTitle,
        detail: (p.description || "").slice(0, 80) || undefined,
      });
    }
    return out;
  });

  const isToolApprovalPrompt = (p: RunPromptRecord): boolean => {
    const title = (p.title || "").trim();
    if (/^(?:dangerous|approve)\s/i.test(title)) return true;
    const spec = p.spec_json || "";
    return (
      spec.includes('"id":"decision"') &&
      (spec.includes('"Allow once"') || spec.includes('"Deny"'))
    );
  };

  const promptsByStep = createMemo(() => {
    const all = (props.detail.prompts ?? []).filter((p) => p.status && p.status !== "pending");
    const stepList = stepTimingMetaMemo();
    const stepIds = new Set(stepList.map((s) => s.step_id));
    const byStep = new Map<string, RunPromptRecord[]>();
    const orphans: RunPromptRecord[] = [];
    const approvalsByStep = new Map<string, RunPromptRecord[]>();
    const orphanApprovals: RunPromptRecord[] = [];

    const resolveStepId = (p: RunPromptRecord): string | null => {
      if (p.step_id && stepIds.has(p.step_id)) return p.step_id;
      if (stepList.length === 0) return null;
      const ts = p.created_at || p.answered_at || 0;
      if (ts > 0) {
        // Prefer step whose [started_at, finished_at] window contains ts
        for (let i = stepList.length - 1; i >= 0; i--) {
          const s = stepList[i];
          const start = s.started_at || 0;
          const end = s.finished_at || Number.MAX_SAFE_INTEGER;
          if (start > 0 && ts >= start - 2000 && ts <= end + 2000) {
            return s.step_id;
          }
        }
        // Fallback: latest step that started before ts
        for (let i = stepList.length - 1; i >= 0; i--) {
          const start = stepList[i].started_at || 0;
          if (start > 0 && start <= ts) return stepList[i].step_id;
        }
      }
      return stepList[stepList.length - 1].step_id;
    };

    for (const p of all) {
      const targetStepId = resolveStepId(p);
      if (isToolApprovalPrompt(p)) {
        if (targetStepId) {
          const list = approvalsByStep.get(targetStepId) ?? [];
          list.push(p);
          approvalsByStep.set(targetStepId, list);
        } else {
          orphanApprovals.push(p);
        }
      } else if (targetStepId) {
        const list = byStep.get(targetStepId) ?? [];
        list.push(p);
        byStep.set(targetStepId, list);
      } else {
        orphans.push(p);
      }
    }
    return { byStep, orphans, approvalsByStep, orphanApprovals };
  });

  const primaryTag = createMemo(() => {
    if (run().workflow_name !== "quick" && run().workflow_name !== "import") return run().workflow_name;
    const first = steps()[0];
    const id = first?.provider || props.defaultProvider;
    return props.providers.find((p) => p.id === id)?.label ?? id;
  });

  const sourceAppTag = createMemo(() =>
    importSourceLabel(run().external_ref, run().workflow_name),
  );
  const canLiveSync = createMemo(() => {
    const ref = (run().external_ref || "").trim();
    return (
      ref.startsWith("t3code:") ||
      ref.startsWith("claude:") ||
      ref.startsWith("codex:") ||
      ref.startsWith("opencode:")
    );
  });
  const [syncingNow, setSyncingNow] = createSignal(false);

  const [copiedTurnId, setCopiedTurnId] = createSignal("");
  const [copiedLinkTurnId, setCopiedLinkTurnId] = createSignal("");
  const [quoteMenuStepId, setQuoteMenuStepId] = createSignal("");
  const [moreTurnMenuStepId, setMoreTurnMenuStepId] = createSignal("");
  createEffect(
    () => Boolean(moreTurnMenuStepId() || quoteMenuStepId()),
    (open) => {
      if (!open) return;
      const onDown = () => {
        setMoreTurnMenuStepId("");
        setQuoteMenuStepId("");
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          setMoreTurnMenuStepId("");
          setQuoteMenuStepId("");
        }
      };
      window.addEventListener("mousedown", onDown);
      window.addEventListener("keydown", onKey);
      onCleanup(() => {
        window.removeEventListener("mousedown", onDown);
        window.removeEventListener("keydown", onKey);
      });
    },
  );
  const [outlineBookmarkedOnly, setOutlineBookmarkedOnly] = createSignal(false);
  const loadBookmarkedTurns = (rid: string): string[] => {
    try {
      const raw = localStorage.getItem("duet.bookmarkedTurns.v1");
      const all = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
      return Array.isArray(all[rid]) ? all[rid] : [];
    } catch {
      return [];
    }
  };
  const [bookmarkedTurns, setBookmarkedTurns] = createSignal<string[]>(
    loadBookmarkedTurns(props.detail.run.id),
  );
  createEffect(
    () => props.detail.run.id,
    (rid) => {
      setBookmarkedTurns(loadBookmarkedTurns(rid));
    },
  );
  const isTurnBookmarked = (stepId: string) => bookmarkedTurns().includes(stepId);
  const toggleBookmarkTurn = (stepId: string) => {
    const rid = run().id;
    setBookmarkedTurns((prev) => {
      const next = prev.includes(stepId) ? prev.filter((x) => x !== stepId) : [...prev, stepId];
      try {
        const raw = localStorage.getItem("duet.bookmarkedTurns.v1");
        const all = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
        if (next.length === 0) delete all[rid];
        else all[rid] = next;
        localStorage.setItem("duet.bookmarkedTurns.v1", JSON.stringify(all));
      } catch {}
      return next;
    });
  };
  let lastAppliedQuoteSeq = 0;

  createEffect(
    () => props.incomingQuote,
    (q) => {
      if (!q || q.seq === lastAppliedQuoteSeq) return;
      lastAppliedQuoteSeq = q.seq;
      setComposerText((prev) => {
        const sep = prev.trim() ? "\n\n" : "";
        return `${prev}${sep}${q.text}`;
      });
      requestAnimationFrame(() => {
        const ta = (document.querySelector(`[data-draft-input="${props.detail.run.id}"]`) ??
          composerWrapRef?.querySelector("textarea")) as HTMLTextAreaElement | null;
        if (ta) {
          ta.focus({ preventScroll: true });
          ta.selectionStart = ta.selectionEnd = ta.value.length;
        }
      });
    },
  );
  const [switchProv, setSwitchProv] = createSignal("");
  const [projCtx, setProjCtx] = createSignal<ProjectContextResponse | null>(null);
  const [verifyBusy, setVerifyBusy] = createSignal(false);
  const [verifyResult, setVerifyResult] = createSignal<ProjectVerifyResponse | null>(null);
  const [verifyExpanded, setVerifyExpanded] = createSignal(false);

  createEffect(
    () => (props.projectFree ? "" : run().cwd || "."),
    (dir) => {
      if (!dir) {
        setProjCtx(null);
        return;
      }
      let cancelled = false;
      void getCachedProjectContext(dir).then((ctx) => {
        if (!cancelled) setProjCtx(ctx);
      });
      return () => {
        cancelled = true;
      };
    },
  );

  const runVerifyCheck = async () => {
    const dir = run().cwd || ".";
    const cmd = projCtx()?.verify_cmd || "";
    if (!cmd || verifyBusy()) return;
    setVerifyBusy(true);
    setVerifyExpanded(false);
    try {
      const res = await api.projectsVerify(dir, cmd);
      setVerifyResult(res);
      if (!res.ok) setVerifyExpanded(true);
    } catch (err) {
      setVerifyResult({
        ok: false,
        command: cmd,
        exit_code: 1,
        duration_ms: 0,
        output: err instanceof Error ? err.message : "Verification failed",
      });
      setVerifyExpanded(true);
    } finally {
      setVerifyBusy(false);
    }
  };

  const sendVerifyFailureToAgent = () => {
    const res = verifyResult();
    if (!res || res.ok) return;
    const prompt = `The verification check \`${res.command}\` failed (exit ${res.exit_code}). Please diagnose and fix the failure:\n\n\`\`\`\n${res.output.slice(-6000)}\n\`\`\``;
    setVerifyResult(null);
    void Promise.resolve(
      props.onSteer(prompt, composerProvider(), composerModel(), composerEffort(), composerMode()),
    ).catch(() => {});
  };

  const threadUsage = createMemo(() => {
    const r = run();
    let inTok = r.input_tokens ?? 0;
    let outTok = r.output_tokens ?? 0;
    let costMicros = r.cost_micros ?? 0;
    let cacheReadTok = r.cache_read_tokens ?? 0;
    let cacheWriteTok = r.cache_write_tokens ?? 0;
    let reasoningTok = r.reasoning_tokens ?? 0;
    let subIn = 0;
    let subOut = 0;
    let subCost = 0;
    for (const c of subagents()) {
      subIn += c.run.input_tokens ?? 0;
      subOut += c.run.output_tokens ?? 0;
      subCost += c.run.cost_micros ?? 0;
      cacheReadTok += c.run.cache_read_tokens ?? 0;
      cacheWriteTok += c.run.cache_write_tokens ?? 0;
      reasoningTok += c.run.reasoning_tokens ?? 0;
    }
    const totalIn = inTok + subIn;
    const totalOut = outTok + subOut;
    const totalCost = costMicros + subCost;
    const totalTok = totalIn + totalOut;
    const inPct = totalTok > 0 ? Math.round((totalIn / totalTok) * 100) : 50;
    // Estimated cache read savings (~90% of standard $3/1M input rate = $2.70/1M = 2.7 micros/tok)
    const estCacheSavingsMicros = cacheReadTok > 0 ? Math.round(cacheReadTok * 2.7) : 0;
    return {
      inTok: totalIn,
      outTok: totalOut,
      totalTok,
      costMicros: totalCost,
      subTok: subIn + subOut,
      subCost,
      inPct,
      cacheReadTok,
      cacheWriteTok,
      reasoningTok,
      estCacheSavingsMicros,
    };
  });

  const contextBudget = createMemo(
    () => {
      const prov = (composerProvider() || steps()[0]?.provider || "").toLowerCase();
      const mod = (composerModel() || steps()[0]?.model || "").toLowerCase();
      // T3 Code-aligned effective compaction windows (rather than nominal 1M ceilings)
      const maxCtx =
        prov.includes("gemini") || prov.includes("antigravity") || mod.includes("gemini")
          ? 512_000
          : (prov.includes("claude") || mod.includes("claude")) && mod.includes("1m")
            ? 400_000
            : prov.includes("claude") || prov.includes("codex") || mod.includes("claude") || mod.includes("gpt-5") || mod.includes("o3")
              ? 200_000
              : 128_000;
      const r = run();
      const list = steps();
      let lastCompactIdx = -1;
      for (let i = 0; i < list.length; i++) {
        if (list[i].kind === "compact" || list[i].step_id.startsWith("compact_")) {
          lastCompactIdx = i;
        }
      }
      let activeBytes = 0;
      const startIdx = lastCompactIdx >= 0 ? lastCompactIdx : 0;
      for (let i = startIdx; i < list.length; i++) {
        activeBytes += (list[i].prompt?.length ?? 0) + (list[i].output?.length ?? 0);
      }
      const textEst = Math.ceil(activeBytes / 4);
      // Prefer per-turn context_tokens (reset cleanly on /compact); never sum subagent or cumulative lifetime tokens!
      let used = 0;
      if ((r.context_tokens ?? 0) > 0) {
        used = Math.max(r.context_tokens ?? 0, textEst);
      } else if (lastCompactIdx >= 0) {
        used = textEst;
      } else {
        used = Math.max(r.input_tokens ?? 0, textEst);
      }
      const pct = used > 0 ? Math.min(100, Math.round((used / maxCtx) * 100)) : 0;
      const level: "ok" | "warn" | "err" = pct >= 85 ? "err" : pct >= 70 ? "warn" : "ok";
      return { used, maxCtx, pct, level };
    },
    {
      equals: (a, b) =>
        a.used === b.used && a.maxCtx === b.maxCtx && a.pct === b.pct && a.level === b.level,
    },
  );

  const usageLabel = createMemo(() =>
    formatUsageLabel(
      threadUsage().inTok,
      threadUsage().outTok,
      threadUsage().costMicros,
    ),
  );

  const fmtTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  const fmtUsd = (micros: number) => {
    const usd = micros / 1_000_000;
    if (usd <= 0) return "$0.00";
    return `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}`;
  };

  const otherAvailableProviders = createMemo(() => {
    const cur = steps()[0]?.provider || "";
    return props.providers.filter((p) => p.available && p.id !== cur);
  });

  const displayTitle = createMemo(() => {
    const r = run();
    const t = (r.title || "").trim();
    if (t) return t;
    return cleanPromptText(r.prompt, r.workflow_name || "Thread");
  });

  const openSettlePopover = async () => {
    setMoreMenuOpen(false);
    setShipOpen(false);
    setSettleErr("");
    setSettleOpen(true);
    try {
      const info = await api.settleInfo(run().id);
      setSettleInfo(info);
      setSettleCleanup(Boolean(info.worktree_path));
    } catch {
      setSettleInfo(null);
    }
  };

  const openShipDrawer = async () => {
    setMoreMenuOpen(false);
    setSettleOpen(false);
    setShipMsg(null);
    setShipOpen(true);
    if (!shipPrTitle()) setShipPrTitle(displayTitle().slice(0, 72));
    try {
      const dir = run().worktree_path || run().cwd || ".";
      const st = await api.vcsShipStatus(dir);
      setShipStatus(st);
    } catch {
      setShipStatus(null);
    }
  };

  const fillPrDescriptionFromThread = () => {
    const lastOut = latestOutputText().trim();
    if (!lastOut) {
      setShipPrBody(`## Summary\n\n- ${displayTitle()}\n`);
      return;
    }
    const clipped = lastOut.length > 1600 ? `${lastOut.slice(0, 1600).trimEnd()}\n…` : lastOut;
    setShipPrBody(`## Summary\n\n${clipped}`);
  };

  const submitShipCommit = async () => {
    const msg = shipCommitMsg().trim();
    if (!msg) return;
    setShipBusy(true);
    setShipMsg(null);
    try {
      const dir = run().worktree_path || run().cwd || ".";
      const res = await api.vcsCommit(dir, msg);
      if (res.ok) {
        setShipCommitMsg("");
        setShipMsg({ ok: true, text: res.output || "Committed cleanly." });
        setShipStatus(await api.vcsShipStatus(dir));
      } else {
        setShipMsg({ ok: false, text: res.error || "Commit failed" });
      }
    } catch (err) {
      setShipMsg({ ok: false, text: err instanceof Error ? err.message : "Commit failed" });
    } finally {
      setShipBusy(false);
    }
  };

  const submitShipPr = async () => {
    const title = shipPrTitle().trim();
    if (!title) return;
    setShipBusy(true);
    setShipMsg(null);
    try {
      const dir = run().worktree_path || run().cwd || ".";
      const list = steps();
      const lastStepId = list.length > 0 ? list[list.length - 1].step_id : "";
      const res = await api.vcsPrCreate({
        cwd: dir,
        title,
        body: shipPrBody().trim(),
        draft: shipPrDraft(),
        base: shipPrBase().trim(),
        run_id: run().id,
        step_id: lastStepId,
      });
      if (res.ok) {
        setShipMsg({ ok: true, text: "Pull Request created", url: res.url });
        setShipPrBody("");
        props.onNotify?.("Pull Request created");
        const parsed = res.url ? parsePrUrl(res.url) : null;
        if (parsed) {
          setShipOpen(false);
          setPeekingPr({ ...parsed, titleHint: title, draftHint: shipPrDraft() });
        }
        setShipStatus(await api.vcsShipStatus(dir));
      } else {
        setShipMsg({ ok: false, text: res.error || "Failed creating PR" });
      }
    } catch (err) {
      setShipMsg({ ok: false, text: err instanceof Error ? err.message : "Failed creating PR" });
    } finally {
      setShipBusy(false);
    }
  };

  const focusComposerTextarea = () => {
    requestAnimationFrame(() => {
      const ta = (composerWrapRef?.querySelector(`[data-draft-input="${run().id}"]`) ??
        composerWrapRef?.querySelector("textarea")) as HTMLTextAreaElement | null;
      if (ta) {
        ta.focus({ preventScroll: true });
        ta.selectionStart = ta.selectionEnd = ta.value.length;
      }
    });
  };

  const resolveSendMode = (invert = false): "queue" | "steer" => {
    const base = followUpMode();
    if (!invert) return base;
    return base === "queue" ? "steer" : "queue";
  };

  const handleSendWithText = (rawText: string, opts?: { invertFollowUp?: boolean }) => {
    const note = rawText.trim();
    if (!note) return;
    const targetRunId = run().id;
    const prevComposerText = composerText();
    setSendError("");
    recordPromptHistory(note);
    setGhostSuggestion("");
    const running = isActiveRun();
    const mode = resolveSendMode(Boolean(opts?.invertFollowUp));
    if (running && mode === "queue") {
      setStickBottom(true);
      props.onQueueMessage(note);
      return;
    }
    setOptimisticMsg({ text: note, attachments: [] });
    smoothScrollToBottom();
    const invokeSteer = () =>
      Promise.resolve()
        .then(() =>
          props.onSteer(note, composerProvider(), composerModel(), composerEffort(), composerMode()),
        )
        .catch((err) => {
          if (run().id !== targetRunId) return;
          setOptimisticMsg(null);
          if (!composerText().trim()) {
            setComposerText(prevComposerText || note);
          }
          setSendError(err instanceof Error ? err.message : "Failed to send message");
        });
    if (running && mode === "steer") {
      void api
        .cancelRun(targetRunId)
        .catch(() => {})
        .finally(() => {
          if (run().id !== targetRunId) return;
          void invokeSteer();
        });
    } else {
      void invokeSteer();
    }
  };

  const handleSend = (opts?: { invertFollowUp?: boolean }) => {
    const prevText = composerText();
    const prevTags = composerTags();
    const prevReply = replyingTo();
    const note = prevText.trim();
    if (!note && prevTags.length === 0) return;
    const targetRunId = run().id;
    const effectiveNote = prevReply
      ? `> Replying to: "${prevReply.excerpt}"\n\n${note}`
      : note;
    setSendError("");
    recordPromptHistory(note);
    setComposerText("");
    setComposerTags([]);
    setReplyingTo(null);
    setGhostSuggestion("");
    if (draftSaveTimer !== null) {
      window.clearTimeout(draftSaveTimer);
      draftSaveTimer = null;
    }
    pendingDraftKey = "";
    pendingDraftVal = "";
    try {
      localStorage.removeItem(draftKeyFor(targetRunId));
    } catch {}
    const cwd = run().cwd || ".";
    const running = isActiveRun();
    const mode = resolveSendMode(Boolean(opts?.invertFollowUp));
    const shouldQueue = running && mode === "queue";
    const shouldInterruptSteer = running && mode === "steer";
    if (!shouldQueue) {
      setOptimisticMsg({
        text: effectiveNote,
        attachments: tagsToParsedAttachments(prevTags),
      });
      smoothScrollToBottom();
    } else {
      setStickBottom(true);
    }
    const restoreDraftOnError = (err: unknown) => {
      if (run().id !== targetRunId) return;
      setOptimisticMsg(null);
      setComposerText(prevText);
      setComposerTags(prevTags);
      setReplyingTo(prevReply);
      setSendError(err instanceof Error ? err.message : "Failed to send message");
    };
    const invokeSteer = (finalText: string) =>
      Promise.resolve()
        .then(() =>
          props.onSteer(
            finalText,
            composerProvider(),
            composerModel(),
            composerEffort(),
            composerMode(),
          ),
        )
        .catch(restoreDraftOnError);
    void buildTaggedPrompt(effectiveNote, prevTags, cwd)
      .then((finalText) => {
        if (run().id !== targetRunId) return;
        if (shouldQueue) {
          props.onQueueMessage(finalText);
        } else if (shouldInterruptSteer) {
          void api
            .cancelRun(targetRunId)
            .catch(() => {})
            .finally(() => {
              if (run().id !== targetRunId) return;
              void invokeSteer(finalText);
            });
        } else {
          void invokeSteer(finalText);
        }
      })
      .catch(restoreDraftOnError);
  };

  const reorderQueuedItem = (fromIdx: number, toIdx: number) => {
    const list = props.queuedMessages ?? [];
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= list.length || toIdx >= list.length || fromIdx === toIdx) return;
    if (props.onReorderQueued) {
      props.onReorderQueued(fromIdx, toIdx);
      return;
    }
    const next = [...list];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    for (let i = list.length - 1; i >= 0; i--) {
      props.onRemoveQueued(i);
    }
    for (const item of next) {
      props.onQueueMessage(item);
    }
  };

  const updateStashItems = (updater: (prev: ComposerStashItem[]) => ComposerStashItem[]) => {
    setStashItems((prev) => {
      const next = updater(prev);
      saveComposerStash(next);
      window.dispatchEvent(new CustomEvent("duet:stash-changed"));
      return next;
    });
  };

  const stashCurrentDraft = () => {
    const text = composerText().trim();
    if (!text) return;
    const item: ComposerStashItem = {
      id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text,
      savedAt: Date.now(),
    };
    updateStashItems((prev) => [item, ...prev.filter((x) => x.text !== text)].slice(0, 30));
    setComposerText("");
    try {
      localStorage.removeItem(draftStorageKey());
    } catch {}
    props.onNotify?.("Draft stashed");
  };

  const restoreStashItem = (item: ComposerStashItem) => {
    const current = composerText().trim();
    updateStashItems((prev) => {
      let next = prev.filter((x) => x.id !== item.id);
      if (current && current !== item.text) {
        next = [
          {
            id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            text: current,
            savedAt: Date.now(),
          },
          ...next.filter((x) => x.text !== current),
        ].slice(0, 30);
      }
      return next;
    });
    setComposerText(item.text);
    setStashOpen(false);
    focusComposerTextarea();
  };

  const removeStashItem = (id: string) => {
    updateStashItems((prev) => {
      const next = prev.filter((x) => x.id !== id);
      if (next.length === 0) setStashOpen(false);
      return next;
    });
  };

  const handleStreamMouseUp = () => {
    if (props.overviewMode || !streamRef) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionPop(null);
      return;
    }
    const text = sel.toString().trim();
    if (!text || text.length < 2) {
      setSelectionPop(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const common = range.commonAncestorContainer;
    const el = common.nodeType === Node.ELEMENT_NODE ? (common as Element) : common.parentElement;
    if (!el || !streamRef.contains(el)) {
      setSelectionPop(null);
      return;
    }
    if (
      !el.closest(
        ".turn-output-wrap, .turn-body, .turn-body-plain, .proposed-plan-card, .compact-boundary-body",
      )
    ) {
      setSelectionPop(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSelectionPop(null);
      return;
    }
    const x = Math.max(12, Math.min(window.innerWidth - 280, rect.left + rect.width / 2 - 120));
    const y = Math.max(12, rect.top - 42);
    setSelectionPop({ text: text.slice(0, 2400), x, y });
  };

  // Sync composer stash across columns/tabs
  createEffect(
    () => true,
    () => {
      const syncStash = () => setStashItems(loadComposerStash());
      window.addEventListener("duet:stash-changed", syncStash);
      window.addEventListener("storage", syncStash);
      return () => {
        window.removeEventListener("duet:stash-changed", syncStash);
        window.removeEventListener("storage", syncStash);
      };
    },
  );

  // Real substring DOM <mark class="duet-find-mark"> highlighting with automatic cleanup
  createEffect(
    () => [findOpen(), findQuery(), findCaseSensitive(), displayedSteps().length, run().id] as const,
    ([open, q, cs]) => {
      const trimmed = q.trim();
      if (!open || !trimmed) {
        activeFindMarks = [];
        setFindTotalMarks(0);
        setFindIdx(0);
        clearFindMarks();
        return;
      }
      let rafId = requestAnimationFrame(() => {
        rafId = 0;
        const marks = applyFindMarks(trimmed, cs);
        activeFindMarks = marks;
        setFindTotalMarks(marks.length);
        if (marks.length > 0) {
          focusFindMark(0);
        } else {
          setFindIdx(0);
        }
      });
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        clearFindMarks();
        activeFindMarks = [];
      };
    },
  );

  onCleanup(() => {
    flushPendingDraft();
    clearFindMarks();
    activeFindMarks = [];
    if (activeTurnRaf !== null) {
      cancelAnimationFrame(activeTurnRaf);
      activeTurnRaf = null;
    }
    if (pinBottomRaf !== null) {
      cancelAnimationFrame(pinBottomRaf);
      pinBottomRaf = null;
    }
  });

  // Predictive next-prompt ghost suggestion when a run finishes (debounced & cached)
  createEffect(
    () => {
      if (isInactive() || !props.focused) return "";
      const r = run();
      if (!r.id) return "";
      const isFinished = r.status === "completed" || r.status === "failed";
      if (!isFinished) return `clear:${r.id}`;
      const list = steps();
      const last = list[list.length - 1];
      return `${r.id}:${last?.step_id || ""}:${r.status}`;
    },
    (key) => {
      if (!key) return;
      if (key.startsWith("clear:")) {
        setGhostSuggestion("");
        return;
      }
      let enabled = true;
      try {
        if (localStorage.getItem("duet.suggestNextPrompt") === "false") enabled = false;
        if (loadAppearance().suggestNextPrompt === false) enabled = false;
      } catch {}
      if (!enabled) {
        setGhostSuggestion("");
        return;
      }
      const cached = suggestPromptCache.get(key);
      if (cached !== undefined) {
        lastSuggestedKey = key;
        setGhostSuggestion(cached);
        return;
      }
      if (key === lastSuggestedKey) return;
      const runId = key.slice(0, key.indexOf(":"));
      let cancelled = false;
      const timer = window.setTimeout(() => {
        if (cancelled) return;
        lastSuggestedKey = key;
        void api
          .suggestPrompt(runId)
          .then((res) => {
            const suggestion = (res?.suggestion || "").trim();
            setBoundedMap(suggestPromptCache, key, suggestion, 128);
            if (!cancelled) setGhostSuggestion(suggestion);
          })
          .catch(() => {});
      }, 350);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    },
  );

  // Capture-phase composer keyboard handler: Tab ghost acceptance, Mod+Shift+Enter follow-up inversion, and sendShortcut setting
  createEffect(
    () => [run().id, props.overviewMode] as const,
    ([, isOverview]) => {
      if (isOverview || !composerFormRef) return;
      const formEl = composerFormRef;
      const onCaptureKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        if (!target || target.tagName !== "TEXTAREA") return;
        const ta = target as HTMLTextAreaElement;
        if (ta.closest(".composer-code-editor")) return;
        const mentionOpen = Boolean(formEl.querySelector(".mention-popover"));
        if (mentionOpen) return;

        // Tab accepts predictive ghost suggestion when composer is empty
        if (
          e.key === "Tab" &&
          !e.shiftKey &&
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !composerText().trim() &&
          ghostSuggestion()
        ) {
          e.preventDefault();
          e.stopPropagation();
          const accepted = ghostSuggestion();
          setComposerText(accepted);
          setGhostSuggestion("");
          focusComposerTextarea();
          return;
        }

        // Mod+Shift+Enter sends with the inverted follow-up mode (Queue <-> Steer)
        if (e.key === "Enter" && e.shiftKey && (e.metaKey || e.ctrlKey) && !e.altKey) {
          e.preventDefault();
          e.stopPropagation();
          handleSend({ invertFollowUp: true });
          return;
        }

        // Respect reactive sendShortcut prop ("enter" vs "mod-enter")
        const shortcut = props.sendShortcut || loadAppearance().sendShortcut || "enter";
        if (shortcut === "mod-enter" && e.key === "Enter" && !e.altKey) {
          if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            handleSend();
            return;
          }
          if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            const start = ta.selectionStart ?? composerText().length;
            const end = ta.selectionEnd ?? start;
            const cur = ta.value;
            const nextVal = `${cur.slice(0, start)}\n${cur.slice(end)}`;
            setComposerText(nextVal);
            requestAnimationFrame(() => {
              ta.selectionStart = ta.selectionEnd = start + 1;
            });
          }
        }
      };
      formEl.addEventListener("keydown", onCaptureKeyDown, true);
      return () => formEl.removeEventListener("keydown", onCaptureKeyDown, true);
    },
  );

  const latestOutputText = () => {
    const list = steps();
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].output.trim()) return list[i].output.trim();
    }
    return "";
  };

  return (
    <article
      class={`thread-pane ${props.sideOf ? "side-pane" : ""} ${props.focused ? "focused" : ""} ${props.zenFocused ? "zen-pane" : ""} status-border-${run().status}`}
      onMouseDown={() => {
        if (projMenuOpen()) setProjMenuOpen(false);
        if (outlineOpen()) setOutlineOpen(false);
        if (moreMenuOpen()) setMoreMenuOpen(false);
        if (settleOpen()) setSettleOpen(false);
        if (composerToolsOpen()) setComposerToolsOpen(false);
        if (selectionPop()) setSelectionPop(null);
        props.onFocus();
      }}
    >
      {/* Sleek single-line T3-style header: status dot + title + minimal hover-revealed actions */}
      <header
        class={`tp-header ${projMenuOpen() || outlineOpen() || settleOpen() || shipOpen() || moreMenuOpen() ? "has-menu" : ""}`}
        onDblClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest("button, input, textarea, a, .tp-title, .glass-menu")) return;
          props.onHeaderDblClick?.();
        }}
        onMouseDown={(e) => {
          if (e.button === 1 && !props.overviewMode) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button === 1 && !props.overviewMode && props.onHeaderMiddleClick) {
            e.preventDefault();
            e.stopPropagation();
            props.onHeaderMiddleClick();
          }
        }}
        onContextMenu={(e) => {
          if (props.overviewMode || !props.onHeaderContextMenu) return;
          props.onHeaderContextMenu(e);
        }}
      >
        <div class="tp-header-left">
          <Show when={!props.overviewMode && !props.zenFocused && props.onPointerDragColumn}>
            <span
              class="tp-drag-grip"
              title="Drag to reorder or drop onto a workspace"
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => props.onPointerDragColumn?.(e)}
            >
              ⋮⋮
            </span>
          </Show>
          <Show when={props.unread}>
            <span class="tp-unread-dot" title="Unread reply" />
          </Show>
          <Show when={props.sideOf}>
            {(s) => (
              <button
                type="button"
                class="side-badge-pill"
                title={`Branched from "${s().parentTitle}" — click to jump to parent`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onJumpToParent?.(s().parentRunId);
                }}
              >
                <IconBranch size={11} />
                <span>Side</span>
              </button>
            )}
          </Show>
          <Show
            when={run().status !== "completed"}
            fallback={<span class="t-dot ok" title="Done" />}
          >
            <span class={`tp-status-inline st-${stMeta().cls}`} title={stMeta().label}>
              <Show when={run().status === "running"}>
                <span class="mini-spinner" />
              </Show>
              <Show when={run().status === "waiting_approval" || run().status === "waiting_input" || run().status === "rate_limited"}>
                <span class="t-dot warn" />
              </Show>
              <Show when={run().status === "failed" || run().status === "rejected" || run().status === "cancelled"}>
                <span class="t-dot err" />
              </Show>
              <Show when={run().status !== "running"}>
                <span>{stMeta().label}</span>
              </Show>
              <Show when={run().status === "running" && run().created_at > 0}>
                <span class="status-dur">
                  {(() => {
                    const list = steps();
                    let activeStart = run().created_at;
                    for (let i = list.length - 1; i >= 0; i--) {
                      if (list[i].status === "running" && list[i].started_at > 0) {
                        activeStart = list[i].started_at;
                        break;
                      }
                    }
                    return formatDuration(activeStart, 0, props.nowMs);
                  })()}
                </span>
              </Show>
            </span>
          </Show>

          <Show when={run().pinned}>
            <button
              type="button"
              class="tp-pin-star"
              title="Pinned thread — click to unpin"
              onClick={(e) => {
                e.stopPropagation();
                props.onUpdateMeta({ pinned: false });
              }}
            >
              <IconStar size={11} filled />
            </button>
          </Show>
          <Show when={props.muted}>
            <button
              type="button"
              class="tp-mute-pill"
              title="Notifications muted for this thread — click to unmute"
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleMute?.();
              }}
            >
              <IconBellOff size={11} />
            </button>
          </Show>

          <Show
            when={!editingTitle()}
            fallback={
              <input
                class="tp-title-input"
                type="text"
                value={titleDraft()}
                autofocus
                onClick={(e) => e.stopPropagation()}
                onInput={(e) => setTitleDraft(e.currentTarget.value)}
                onBlur={() => {
                  const next = titleDraft().trim();
                  if (next && next !== displayTitle()) {
                    props.onUpdateMeta({ title: next });
                  }
                  setEditingTitle(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const next = titleDraft().trim();
                    if (next && next !== displayTitle()) {
                      props.onUpdateMeta({ title: next });
                    }
                    setEditingTitle(false);
                  } else if (e.key === "Escape") {
                    setEditingTitle(false);
                  }
                }}
              />
            }
          >
            <span
              class="tp-title"
              title={`${displayTitle()} (double-click to rename)`}
              onDblClick={(e) => {
                e.stopPropagation();
                setTitleDraft(displayTitle());
                setEditingTitle(true);
              }}
            >
              {run().role ? `${run().role}: ` : ""}
              {displayTitle()}
            </span>
          </Show>
          {(() => {
            const isHome = () => Boolean(props.projectFree || run().workspace === "home");
            const rawDir = () => (run().cwd || "").replace(/\/+$/, "");
            const baseName = () => {
              if (isHome()) return "Home";
              const d = rawDir();
              if (!d || d === ".") return run().workspace || "main";
              const seg = d.split("/").filter(Boolean).pop();
              return seg || run().workspace || "main";
            };
            const curWs = () => run().workspace || "main";
            const otherWorkspaces = () => (props.workspaces ?? []).filter((w) => w !== curWs());
            const fullTip = () => {
              if (isHome()) return "Home · no project bound — click to move to a project";
              const d = rawDir();
              return d && d !== "."
                ? `Project: ${d} (/${curWs()}) — click for Files or Move`
                : `Workspace /${curWs()} — click for Files or Move`;
            };
            return (
              <div class="menu-anchor">
                <button
                  type="button"
                  class={`tp-tag proj-tag ${isHome() ? "home" : ""} ${projMenuOpen() ? "active" : ""} ${!props.isLiveMirror ? "tp-quiet-meta" : ""}`}
                  title={fullTip()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = !projMenuOpen();
                    setSettleOpen(false);
                    setMoreMenuOpen(false);
                    setOutlineOpen(false);
                    setShipOpen(false);
                    setProjMenuOpen(next);
                  }}
                >
                  <Show when={!isHome()} fallback={<IconHome size={11} />}>
                    <IconFolder size={11} />
                  </Show>
                  <span>{baseName()}</span>
                </button>
                <Show when={props.isLiveMirror && !isHome() && props.onJumpToProject}>
                  <button
                    type="button"
                    class="tp-tag proj-tag live-jump-tag"
                    title={`Jump to this thread inside /${curWs()} workspace`}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onJumpToProject?.();
                    }}
                  >
                    ↗ /{curWs()}
                  </button>
                </Show>
                <Show when={projMenuOpen()}>
                  <div
                    class="glass-menu proj-move-popover"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <Show when={props.isLiveMirror && !isHome() && props.onJumpToProject}>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setProjMenuOpen(false);
                          props.onJumpToProject?.();
                        }}
                      >
                        <span class="menu-glyph">↗</span>
                        <span class="menu-row-label">Open in /{curWs()} workspace</span>
                      </button>
                      <div class="menu-divider" />
                    </Show>
                    <Show when={!isHome() && props.onOpenProjectFiles}>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setProjMenuOpen(false);
                          props.onOpenProjectFiles?.(rawDir() || ".");
                        }}
                      >
                        <IconFolder size={12} />
                        <span class="menu-row-label">Open Files</span>
                      </button>
                      <Show when={otherWorkspaces().length > 0 && props.onMoveToWorkspace}>
                        <div class="menu-divider" />
                      </Show>
                    </Show>
                    <Show when={otherWorkspaces().length > 0 && props.onMoveToWorkspace}>
                      <div class="menu-section-label">Move to Workspace</div>
                      <div class="menu-list">
                        <For each={otherWorkspaces()} keyed={(w) => w}>
                          {(targetWs) => (
                            <button
                              type="button"
                              class="menu-row"
                              onClick={() => {
                                setProjMenuOpen(false);
                                props.onMoveToWorkspace?.(targetWs());
                              }}
                            >
                              <span class="menu-glyph">
                                {targetWs() === "home" ? <IconHome size={11} /> : "/"}
                              </span>
                              <span class="menu-row-label">
                                {targetWs() === "home" ? "Home" : targetWs()}
                              </span>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </Show>
              </div>
            );
          })()}
          <Show when={sourceAppTag()}>
            <Show
              when={canLiveSync() && props.onSyncRun}
              fallback={
                <span class="tp-tag tp-quiet-meta" title={`Imported from ${sourceAppTag()}`}>
                  {sourceAppTag()}
                </span>
              }
            >
              <button
                type="button"
                class={`tp-tag live-sync-tag tp-quiet-meta ${syncingNow() ? "syncing" : ""}`}
                disabled={syncingNow()}
                title={`Live-synced from ${sourceAppTag()} (auto-checks every 2s) · Click to sync now`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (syncingNow()) return;
                  setSyncingNow(true);
                  void Promise.resolve(props.onSyncRun?.()).finally(() => setSyncingNow(false));
                }}
              >
                <span class="live-sync-dot" />
                <span>{sourceAppTag()}</span>
                <span class="live-sync-ico">{syncingNow() ? "…" : "↻"}</span>
              </button>
            </Show>
          </Show>
          <Show when={run().worktree_branch}>
            <span class="tp-tag wt-tag" title={run().worktree_path}>
              <IconBranch size={10} />
              <span>{run().worktree_branch}</span>
            </span>
          </Show>
          <Show
            when={
              (props.threadBudgetMicros ?? 0) > 0 &&
              threadUsage().costMicros >= (props.threadBudgetMicros ?? 0)
            }
          >
            <span
              class="tp-tag budget-warn-tag"
              title={`Thread spend (${fmtUsd(threadUsage().costMicros)}) reached your ${fmtUsd(props.threadBudgetMicros!)} cap`}
            >
              <IconAlertTriangle size={10} />
              <span>{fmtUsd(threadUsage().costMicros)} cap</span>
            </span>
          </Show>
          <Show when={run().thread_kind === "subagent" && run().parent_run_id && props.onJumpToParent}>
            <button
              type="button"
              class="tp-parent-pill"
              title="Jump back to parent thread"
              onClick={(e) => {
                e.stopPropagation();
                if (run().parent_run_id) props.onJumpToParent?.(run().parent_run_id!);
              }}
            >
              ← Parent
            </button>
          </Show>
          <Show when={run().thread_kind === "subagent" && props.onPromoteWorker}>
            <button
              type="button"
              class="tp-promote-pill"
              title={`Promote this worker into a permanent thread on /${run().workspace && run().workspace !== "home" ? run().workspace : "main"}`}
              onClick={(e) => {
                e.stopPropagation();
                props.onPromoteWorker?.(
                  run().id,
                  run().workspace && run().workspace !== "home" ? run().workspace : "main",
                );
              }}
            >
              ↗ Move to /{run().workspace && run().workspace !== "home" ? run().workspace : "main"}
            </button>
          </Show>
          <Show when={diffStat()}>
            {(ds) => (
              <button
                type="button"
                class="tp-diffstat-pill"
                title={`${ds().files} modified ${ds().files === 1 ? "file" : "files"} on ${ds().branch} — click to open Git Diff beside this thread`}
                onClick={(e) => {
                  e.stopPropagation();
                  const dir = run().worktree_path || run().cwd || ".";
                  props.onOpenDiff?.(dir);
                }}
              >
                <span class="ds-add">+{ds().insertions}</span>
                <span class="ds-del">-{ds().deletions}</span>
                <span class="ds-files">{ds().files}f</span>
              </button>
            )}
          </Show>
        </div>

        <Show when={!props.overviewMode}>
          <div class={`tp-actions ${projMenuOpen() || outlineOpen() || settleOpen() || shipOpen() || moreMenuOpen() ? "has-menu" : ""}`}>
            <Show when={props.isCompareCandidate && props.onKeepCompareWinner}>
              <button
                type="button"
                class="icon-btn compare-win-btn"
                title="Keep this model's answer and archive the other comparison threads"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onKeepCompareWinner?.();
                }}
              >
                Keep
              </button>
            </Show>
            <Show when={steps().length >= 2}>
              <div class="menu-anchor">
                <button
                  type="button"
                  class={`icon-btn turns-outline-btn tp-hover-only ${outlineOpen() ? "active" : ""}`}
                  title="Jump to any turn in this thread"
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = !outlineOpen();
                    setProjMenuOpen(false);
                    setSettleOpen(false);
                    setMoreMenuOpen(false);
                    setShipOpen(false);
                    setOutlineOpen(next);
                  }}
                >
                  <span>{steps().length}t</span>
                  <IconChevronDown size={10} />
                </button>
                <Show when={outlineOpen()}>
                  <div
                    class="glass-menu turns-outline-popover"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <div class="ws-menu-head">
                      <span class="menu-section-label">Jump to Turn</span>
                      <div style="display:flex;align-items:center;gap:4px;">
                        <Show when={bookmarkedTurns().length > 0}>
                          <button
                            type="button"
                            class={`mini-btn ${outlineBookmarkedOnly() ? "active" : ""}`}
                            title="Filter to bookmarked turns only"
                            onClick={() => setOutlineBookmarkedOnly((v) => !v)}
                          >
                            <IconStar size={10} filled />
                            <span>{bookmarkedTurns().length}</span>
                          </button>
                        </Show>
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() => {
                            setOutlineOpen(false);
                            setFindOpen(true);
                            requestAnimationFrame(() => findInputRef?.focus());
                          }}
                        >
                          Find
                        </button>
                      </div>
                    </div>
                    <div class="menu-list">
                      <For
                        each={
                          outlineBookmarkedOnly()
                            ? steps().filter((s) => isTurnBookmarked(s.step_id))
                            : steps()
                        }
                        keyed={(s) => s.step_id}
                      >
                        {(st, idx) => {
                          const label = () => {
                            const raw = idx() === 0 ? run().prompt : st().prompt;
                            const clean = cleanPromptText(raw || "", st().title || `Turn ${idx() + 1}`);
                            return clean.slice(0, 48) || `Turn ${idx() + 1}`;
                          };
                          return (
                            <button
                              type="button"
                              class="menu-row"
                              onClick={() => {
                                setOutlineOpen(false);
                                scrollToTurn(st().step_id);
                              }}
                            >
                              <Show when={isTurnBookmarked(st().step_id)}>
                                <span class="outline-star" title="Bookmarked">
                                  <IconStar size={10} filled />
                                </span>
                              </Show>
                              <span class={statusDotClass(st().status)} />
                              <span class="turn-outline-idx">#{idx() + 1}</span>
                              <span class="menu-row-label">{label()}</span>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>
            <Show when={props.sideOf && latestOutputText()}>
              <button
                type="button"
                class="icon-btn fold-btn"
                title="Send this side chat's answer back into the parent thread"
                onClick={(e) => {
                  e.stopPropagation();
                  if (props.sideOf) {
                    props.onFoldIntoParent?.(props.sideOf.parentRunId, latestOutputText());
                  }
                }}
              >
                ↵ Fold
              </button>
            </Show>
            <Show when={props.sideOf && props.onMinimizeSideChat}>
              <button
                type="button"
                class="icon-btn tp-hover-only"
                title="Minimize side chat (reopen from Navigator or Thread Info)"
                aria-label="Minimize side chat"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onMinimizeSideChat?.();
                }}
              >
                —
              </button>
            </Show>
            <Show when={isActiveRun()}>
              <button
                type="button"
                class="icon-btn danger stop-header-btn"
                title={`Stop current response (${formatChord(props.keybinds?.stopResponse || "Alt+.")})`}
                onClick={(e) => {
                  e.stopPropagation();
                  setOptimisticMsg(null);
                  props.onCancel();
                }}
              >
                ■ Stop
              </button>
            </Show>

            {/* Unified Thread Info Badge (replaces PR / Side Chat / Subagent header badges — Alt+I) */}
            <Show when={props.onToggleInfoDrawer}>
              <button
                type="button"
                class={`icon-btn tp-info-pill has-alt-hint ${props.infoDrawerOpen ? "active" : ""} ${subagents().some((s) => s.run.status === "running") ? "is-live" : ""}`}
                title={`Thread Info: PRs, side chats, subagents & actions (${formatChord(props.keybinds?.toggleThreadInfo || "Alt+I")})`}
                onClick={(e) => {
                  e.stopPropagation();
                  setPeekingPr(null);
                  setPeekFromInfo(false);
                  props.onToggleInfoDrawer?.();
                }}
              >
                <span>Info</span>
                <Show
                  when={threadInfoPendingActions().length > 0}
                  fallback={
                    <Show when={subagents().some((s) => s.run.status === "running")}>
                      <span class="subagent-live-dot" />
                    </Show>
                  }
                >
                  <span
                    class={`t-dot ${threadInfoPendingActions().some((a) => a.kind === "danger") ? "err" : "warn"}`}
                  />
                </Show>
                <span class="alt-kbd-hint" aria-hidden="true">
                  {formatChord(props.keybinds?.toggleThreadInfo || "Alt+I")
                    .replace(/^Alt\+/i, "")
                    .replace(/^Shift\+/i, "⇧")}
                </span>
              </button>
            </Show>

            {/* Compact Conductor Board toggle in header (shown only when notes exist or open) */}
            <Show when={boardOpen() || boardNotes().length > 0}>
              <button
                type="button"
                class={`icon-btn ${boardOpen() ? "active" : ""}`}
                title="Open shared Conductor Blackboard & Project Memory"
                onClick={(e) => {
                  e.stopPropagation();
                  setBoardOpen((v) => !v);
                }}
              >
                <span>Board{boardNotes().length > 0 ? ` ${boardNotes().length}` : ""}</span>
              </button>
            </Show>

            {/* Instant 1-Click Settle + Optional Details Caret */}
            <div class="menu-anchor">
              <div class={`settle-split-pill tp-hover-only ${settleOpen() ? "open" : ""}`}>
                <button
                  type="button"
                  class="settle-split-main"
                  disabled={settlingBusy()}
                  title={`Settle thread now (${formatChord(props.keybinds?.settleFocused || "Alt+Shift+S")}) · Shift-click for note/commit options`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (e.shiftKey) {
                      if (settleOpen()) setSettleOpen(false);
                      else void openSettlePopover();
                      return;
                    }
                    setSettleOpen(false);
                    setSettlingBusy(true);
                    void props
                      .onSettleRun({
                        note: "",
                        cleanupWorktree: Boolean(run().worktree_path),
                        commitMessage: "",
                      })
                      .catch((err) =>
                        props.onNotify?.(err instanceof Error ? err.message : "Settle failed"),
                      )
                      .finally(() => setSettlingBusy(false));
                  }}
                >
                  <IconCheck size={11} />
                  <span>{settlingBusy() ? "Settling…" : "Settle"}</span>
                </button>
                <button
                  type="button"
                  class="settle-split-caret"
                  aria-label="Settle with note or commit options"
                  title="Settle with note, commit, or worktree options (/settle)"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (settleOpen()) setSettleOpen(false);
                    else void openSettlePopover();
                  }}
                >
                  <IconChevronDown size={10} />
                </button>
              </div>
              <Show when={settleOpen()}>
                <div
                  class="glass-menu settle-popover"
                  onMouseDown={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setSettleOpen(false);
                    }
                  }}
                >
                  <div class="settle-pop-head">
                    <strong>Settle Thread</strong>
                    <Show when={settleInfo()?.branch}>
                      <span class="tp-tag">{settleInfo()!.branch}</span>
                    </Show>
                  </div>
                  <Show when={settleInfo()}>
                    {(info) => (
                      <div class={`settle-vcs-pill ${info().has_changes ? "dirty" : "clean"}`}>
                        <span class={info().has_changes ? "t-dot warn" : "t-dot ok"} />
                        <span>
                          {info().has_changes
                            ? `${info().changed_count} uncommitted ${info().changed_count === 1 ? "file" : "files"} (${info().vcs_kind || "vcs"})`
                            : `Working tree clean (${info().vcs_kind || "vcs"})`}
                        </span>
                      </div>
                    )}
                  </Show>
                  <Show when={settleInfo()?.has_changes}>
                    <input
                      class="settings-path-input slim"
                      type="text"
                      placeholder="Optional commit message before settling…"
                      value={settleCommitMsg()}
                      onInput={(e) => setSettleCommitMsg(e.currentTarget.value)}
                    />
                  </Show>
                  <input
                    class="settings-path-input slim"
                    type="text"
                    placeholder="Outcome note (e.g. Shipped PR #42)…"
                    value={settleNote()}
                    onInput={(e) => setSettleNote(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !settlingBusy()) {
                        e.preventDefault();
                        setSettlingBusy(true);
                        setSettleErr("");
                        void props
                          .onSettleRun({
                            note: settleNote().trim(),
                            cleanupWorktree: settleCleanup(),
                            commitMessage: settleCommitMsg().trim(),
                          })
                          .then(() => setSettleOpen(false))
                          .catch((err) =>
                            setSettleErr(err instanceof Error ? err.message : "Settle failed"),
                          )
                          .finally(() => setSettlingBusy(false));
                      }
                    }}
                  />
                  <Show when={settleInfo()?.worktree_path}>
                    <label class="settle-check-row">
                      <input
                        type="checkbox"
                        checked={settleCleanup()}
                        onChange={(e) => setSettleCleanup(e.currentTarget.checked)}
                      />
                      <span>Clean up isolated worktree</span>
                    </label>
                  </Show>
                  <Show when={settleErr()}>
                    <div class="turn-error">{settleErr()}</div>
                  </Show>
                  <div class="settle-pop-foot">
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => setSettleOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      class="primary-btn"
                      disabled={settlingBusy()}
                      onClick={async () => {
                        setSettlingBusy(true);
                        setSettleErr("");
                        try {
                          await props.onSettleRun({
                            note: settleNote().trim(),
                            cleanupWorktree: settleCleanup(),
                            commitMessage: settleCommitMsg().trim(),
                          });
                          setSettleOpen(false);
                        } catch (err) {
                          setSettleErr(err instanceof Error ? err.message : "Settle failed");
                        } finally {
                          setSettlingBusy(false);
                        }
                      }}
                    >
                      {settlingBusy() ? "Settling…" : "Settle"}
                    </button>
                  </div>
                </div>
              </Show>
            </div>

            {/* Thread Actions ⋯ Menu (Ship, Pin, Rename, Compact, Fork, Export, Handoff) */}
            <div class="menu-anchor">
              <button
                type="button"
                class={`icon-btn ${moreMenuOpen() ? "active" : ""}`}
                title="Thread actions (Ship, Compact, Fork, Export, Remote Handoff)"
                aria-label="Thread actions"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = !moreMenuOpen();
                  setProjMenuOpen(false);
                  setOutlineOpen(false);
                  setSettleOpen(false);
                  setShipOpen(false);
                  setMoreMenuOpen(next);
                }}
              >
                ⋯
              </button>
              <Show when={moreMenuOpen()}>
                <div
                  class="glass-menu thread-more-menu"
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <Show when={props.onSnoozeRun}>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onSnoozeRun?.();
                      }}
                    >
                      <IconClock size={13} />
                      <span class="menu-row-label">Snooze thread</span>
                      <kbd>{formatChord(props.keybinds?.snoozeFocused || "Alt+Z")}</kbd>
                    </button>
                  </Show>
                  <Show when={!props.projectFree}>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => void openShipDrawer()}
                    >
                      <IconGitPr size={13} />
                      <span class="menu-row-label">Ship (Commit / PR)</span>
                      <kbd>/ship</kbd>
                    </button>
                  </Show>
                  <Show when={props.onToggleMute}>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onToggleMute?.();
                      }}
                    >
                      {props.muted ? <IconBell size={13} /> : <IconBellOff size={13} />}
                      <span class="menu-row-label">
                        {props.muted ? "Unmute notifications" : "Mute notifications"}
                      </span>
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      props.onSpawnSideChat();
                    }}
                  >
                    <IconBranch size={13} />
                    <span class="menu-row-label">Open Side Chat</span>
                    <kbd>{formatChord(props.keybinds?.sideChat || "Alt+S")}</kbd>
                  </button>
                  <Show when={!props.zenFocused}>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onCycleWidth();
                      }}
                    >
                      <span class="menu-glyph">{WIDTH_LABELS[props.columnWidth]}</span>
                      <span class="menu-row-label">Cycle column width</span>
                      <kbd>{formatChord(props.keybinds?.cycleWidth || "Alt+R")}</kbd>
                    </button>
                    <Show when={props.isStacked}>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          props.onExpel();
                        }}
                      >
                        <span class="menu-glyph">↗</span>
                        <span class="menu-row-label">Expel pane from stack</span>
                        <kbd>{formatChord(props.keybinds?.expelPane || "Alt+E")}</kbd>
                      </button>
                    </Show>
                    <Show when={!props.isStacked && props.canConsumeRight}>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          props.onConsumeRight();
                        }}
                      >
                        <span class="menu-glyph">⇳</span>
                        <span class="menu-row-label">Stack right column</span>
                        <kbd>{formatChord(props.keybinds?.consumeRight || "Alt+C")}</kbd>
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onSpawnRight();
                      }}
                    >
                      <span class="menu-glyph">+</span>
                      <span class="menu-row-label">New thread right</span>
                      <kbd>{formatChord(props.keybinds?.newChat || "Alt+N")}</kbd>
                    </button>
                  </Show>
                  <Show when={props.onCollapseColumn}>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onCollapseColumn?.();
                      }}
                    >
                      <span class="menu-glyph">⇥</span>
                      <span class="menu-row-label">Collapse to spine</span>
                      <kbd>{formatChord(props.keybinds?.toggleCollapse || "Alt+M")}</kbd>
                    </button>
                  </Show>
                  <Show when={props.onMinimizeToDock}>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onMinimizeToDock?.();
                      }}
                    >
                      <span class="menu-glyph">⊟</span>
                      <span class="menu-row-label">Park thread</span>
                      <kbd>{formatChord(props.keybinds?.minimizeToDock || "Alt+Shift+M")}</kbd>
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      props.onUpdateMeta({ pinned: !run().pinned });
                    }}
                  >
                    <IconStar size={13} filled={Boolean(run().pinned)} />
                    <span class="menu-row-label">{run().pinned ? "Unpin thread" : "Pin thread"}</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setTitleDraft(displayTitle());
                      setEditingTitle(true);
                    }}
                  >
                    <IconEdit size={13} />
                    <span class="menu-row-label">Rename title</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    disabled={regeneratingTitle()}
                    onClick={() => {
                      if (regeneratingTitle()) return;
                      setMoreMenuOpen(false);
                      setRegeneratingTitle(true);
                      void api
                        .regenerateTitle(run().id)
                        .then((res) => {
                          if (res.ok) {
                            props.onRefreshDetail?.();
                            props.onRefreshRuns?.();
                            props.onNotify?.(
                              res.title ? `Renamed to "${res.title}"` : "Title regenerated",
                            );
                          }
                        })
                        .catch((err) =>
                          props.onNotify?.(err instanceof Error ? err.message : "Regenerate title failed"),
                        )
                        .finally(() => setRegeneratingTitle(false));
                    }}
                  >
                    <IconSparkles size={13} />
                    <span class="menu-row-label">
                      {regeneratingTitle() ? "Regenerating title…" : "Regenerate title"}
                    </span>
                  </button>
                  <Show when={!props.projectFree && Boolean(run().worktree_path || run().cwd)}>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        const dir = run().worktree_path || run().cwd || ".";
                        void api
                          .editorsOpen(dir)
                          .then((res) => {
                            if (res.ok) {
                              props.onNotify?.(
                                res.editor ? `Opened in ${res.editor}` : "Opened in Editor",
                              );
                            } else {
                              props.onNotify?.(res.error || "Could not open editor");
                            }
                          })
                          .catch((err) =>
                            props.onNotify?.(err instanceof Error ? err.message : "Open in Editor failed"),
                          );
                      }}
                    >
                      <IconFolder size={13} />
                      <span class="menu-row-label">Open in Editor</span>
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      if (props.onOpenGuestShare) {
                        props.onOpenGuestShare(run().id, displayTitle());
                      } else {
                        void api
                          .guestShareCreate(run().id, displayTitle())
                          .then((res) => {
                            if (res.ok && res.url_path) {
                              const fullUrl = `${window.location.origin}${res.url_path}`;
                              void copyTextToClipboard(fullUrl);
                              props.onNotify?.("Guest share link copied to clipboard");
                            }
                          })
                          .catch((err) =>
                            props.onNotify?.(err instanceof Error ? err.message : "Guest share failed"),
                          );
                      }
                    }}
                  >
                    <IconLink size={13} />
                    <span class="menu-row-label">Share with guest…</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      if (props.onMarkUnread) {
                        props.onMarkUnread(run().id);
                      } else {
                        window.dispatchEvent(
                          new CustomEvent("duet:mark-unread", { detail: { runId: run().id } }),
                        );
                        props.onNotify?.("Marked thread unread");
                      }
                    }}
                  >
                    <span class="t-dot ok" />
                    <span class="menu-row-label">Mark unread</span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      window.open(
                        `/?popout=${encodeURIComponent(run().id)}`,
                        "_blank",
                        "width=920,height=840,noopener,noreferrer",
                      );
                    }}
                  >
                    <span class="menu-glyph">↗</span>
                    <span class="menu-row-label">Pop out window</span>
                  </button>
                  <div class="menu-sep" />
                  <Show when={props.onToggleAutoTileWorkers}>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onToggleAutoTileWorkers?.();
                      }}
                    >
                      <span class="menu-glyph">{props.autoTileWorkers ? "✓" : "⊟"}</span>
                      <span class="menu-row-label">Auto-tile worker columns</span>
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setBoardOpen((v) => !v);
                    }}
                  >
                    <IconSparkles size={13} />
                    <span class="menu-row-label">
                      Blackboard &amp; Memory{boardNotes().length > 0 ? ` (${boardNotes().length})` : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setFindOpen(true);
                      requestAnimationFrame(() => findInputRef?.focus());
                    }}
                  >
                    <IconSearch size={13} />
                    <span class="menu-row-label">Find in thread</span>
                    <kbd>{formatChord("Mod+F")}</kbd>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      props.onForkRun();
                    }}
                  >
                    <IconBranch size={13} />
                    <span class="menu-row-label">Fork thread</span>
                    <kbd>/fork</kbd>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      props.onCompactRun();
                    }}
                  >
                    <span class="menu-glyph">⇳</span>
                    <span class="menu-row-label">Compact context</span>
                    <kbd>/compact</kbd>
                  </button>
                  <button
                    type="button"
                    class="menu-row"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      props.onExportRun();
                    }}
                  >
                    <span class="menu-glyph">↓</span>
                    <span class="menu-row-label">Export Markdown</span>
                    <kbd>.md</kbd>
                  </button>
                  <Show when={(props.remoteConnections?.length ?? 0) > 0}>
                    <div class="menu-sep" />
                    <div class="menu-section-label">Hand Off to Remote</div>
                    <For each={props.remoteConnections!}>
                      {(rc) => (
                        <button
                          type="button"
                          class="menu-row"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            props.onHandoffRun(rc.id);
                          }}
                        >
                          <span class="t-dot ok" />
                          <span class="menu-row-label">{rc.name}</span>
                          <span class="menu-row-path">
                            {rc.endpoint ? "peer" : "ssh"}
                          </span>
                        </button>
                      )}
                    </For>
                  </Show>
                </div>
              </Show>
            </div>

            <button
              type="button"
              class={`icon-btn tp-hover-only ${props.zenFocused ? "active" : ""}`}
              title={
                props.zenFocused
                  ? `Return to workspace strip (${formatChord(props.keybinds?.toggleFocus || "Alt+F")})`
                  : `Focus on this thread (${formatChord(props.keybinds?.toggleFocus || "Alt+F")})`
              }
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
                class="icon-btn tp-hover-only"
                title={`Close column (${formatChord(props.keybinds?.closePane || "Alt+W")})`}
                aria-label="Close thread column"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onClosePane();
                }}
              >
                ×
              </button>
            </Show>
          </div>
        </Show>
      </header>

      {/* Visual Multi-Step Workflow Pipeline Strip (plan -> build -> review) */}
      <Show when={pipelineStages().length > 0 && !props.overviewMode}>
        <div class="wf-pipeline-strip" aria-label="Workflow stages">
          <span class="wf-pipe-name">{run().workflow_name}</span>
          <div class="wf-pipe-nodes">
            <For each={pipelineStages()} keyed={(s) => s.step_id}>
              {(st, idx) => (
                <>
                  <Show when={idx() > 0}>
                    <span class="wf-pipe-arrow">→</span>
                  </Show>
                  <button
                    type="button"
                    class={`wf-pipe-node st-${st().status}`}
                    title={`${st().step_id} · ${st().provider}${st().model ? ` (${st().model})` : ""} · ${st().status} — click to jump`}
                    onClick={() => scrollToTurn(st().step_id)}
                  >
                    <span class={statusDotClass(st().status)} />
                    <span class="wf-pipe-label">{st().step_id}</span>
                    <Show when={st().started_at > 0}>
                      <span class="wf-pipe-dur">
                        {formatDuration(
                          st().started_at,
                          st().finished_at,
                          st().finished_at > 0 ? 0 : props.nowMs,
                        )}
                      </span>
                    </Show>
                  </button>
                </>
              )}
            </For>
          </div>
        </div>
      </Show>

      {/* Compact Handoff Strip — only shown when this thread handed off to other project rows (inline subagents live directly in chat) */}
      <Show when={launchedChildren().length > 0 && !props.overviewMode}>
        <div class="conductor-bar compact-handoffs">
          <span class="conductor-badge">↗ Handed off</span>
          <div class="conductor-workers">
            <For each={launchedChildren()} keyed={(c) => c.run.id}>
              {(child) => {
                const st = () => child().run.status;
                const label = () =>
                  (child().run.title || "").trim() ||
                  child().run.role ||
                  cleanPromptText(child().run.prompt || "", "Thread").slice(0, 28);
                const wsName = () => child().run.workspace || "main";
                return (
                  <button
                    type="button"
                    class={`conductor-worker-pill launched st-${st()}`}
                    title={`Project thread in /${wsName()} (${st()}) — click to jump there`}
                    onClick={() => props.onJumpToChildThread?.(child().run.id)}
                  >
                    <span class={statusDotClass(st())} />
                    <span class="cw-role">{label()}</span>
                    <span class="cw-meta">↗ /{wsName()}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </div>
      </Show>

      {/* Collapsible Shared Blackboard & Persistent Project Memory Drawer */}
      <Show when={boardOpen() && !props.overviewMode}>
        <div class="conductor-drawer">
          <div class="conductor-drawer-head">
            <div class="seg-group slim">
              <button
                type="button"
                class={`seg-btn ${boardTab() === "board" ? "active" : ""}`}
                onClick={() => setBoardTab("board")}
              >
                Blackboard ({boardNotes().length})
              </button>
              <button
                type="button"
                class={`seg-btn ${boardTab() === "memory" ? "active" : ""}`}
                onClick={() => {
                  setBoardTab("memory");
                  void loadBoardAndMemory();
                }}
              >
                Project Memory (/{run().workspace || "home"})
              </button>
            </div>
            <button type="button" class="icon-btn" aria-label="Close blackboard drawer" onClick={() => setBoardOpen(false)}>
              ×
            </button>
          </div>

          <Show when={boardTab() === "board"}>
            <div class="conductor-board-list">
              <Show
                when={boardNotes().length > 0}
                fallback={
                  <div class="conductor-empty">
                    No shared notes or file-ownership claims yet. The Conductor and workers post contracts and claimed files here.
                  </div>
                }
              >
                <For each={boardNotes()} keyed={(n) => n.id}>
                  {(note) => (
                    <div class="board-note-row">
                      <span class={`board-topic ${note().topic === "file_claim" ? "claim" : ""}`}>
                        {note().topic}
                      </span>
                      <span class="board-author">{note().author}</span>
                      <Show when={note().files}>
                        <span class="board-files">{note().files}</span>
                      </Show>
                      <span class="board-text">{note().content}</span>
                    </div>
                  )}
                </For>
              </Show>
            </div>
            <form
              class="board-post-form"
              onSubmit={(e) => {
                e.preventDefault();
                void submitBoardNote();
              }}
            >
              <input
                class="settings-path-input slim"
                type="text"
                placeholder="Post a shared note or contract for workers…"
                value={boardDraft()}
                onInput={(e) => setBoardDraft(e.currentTarget.value)}
              />
              <input
                class="settings-path-input slim board-files-in"
                type="text"
                placeholder="Files (optional)"
                value={boardFilesDraft()}
                onInput={(e) => setBoardFilesDraft(e.currentTarget.value)}
              />
              <button
                type="submit"
                class="primary-btn"
                disabled={!boardDraft().trim() && !boardFilesDraft().trim()}
              >
                Post
              </button>
            </form>
          </Show>

          <Show when={boardTab() === "memory"}>
            <div class="memory-editor-wrap">
              <textarea
                class="settings-path-input memory-ta"
                rows={4}
                placeholder="Durable repo conventions, build/test commands, architecture notes, and recurring pitfalls (auto-injected into every agent in this workspace)…"
                value={memoryDraft()}
                onInput={(e) => {
                  setMemoryDirty(true);
                  setMemoryDraft(e.currentTarget.value);
                }}
              />
              <div class="memory-foot">
                <span class="memory-hint">
                  Auto-injected into prompts for /{run().workspace || "home"}
                </span>
                <div style="display:flex;align-items:center;gap:8px;">
                  <Show when={memorySavedMsg()}>
                    <span class="tp-tag">{memorySavedMsg()}</span>
                  </Show>
                  <button
                    type="button"
                    class="primary-btn"
                    disabled={memorySaving()}
                    onClick={() => void saveProjectMemory()}
                  >
                    {memorySaving() ? "Saving…" : "Save Memory"}
                  </button>
                </div>
              </div>
            </div>
          </Show>
        </div>
      </Show>

      {/* Polished T3-style Open Pull Request / Ship Panel */}
      <Show when={shipOpen() && !props.overviewMode}>
        <div class="ship-drawer pr-create-panel" onMouseDown={(e) => e.stopPropagation()}>
          <div class="ship-drawer-head">
            <div class="ship-head-left">
              <span class="pr-inline-icon compact st-open" aria-hidden="true">
                <IconGitPr size={13} />
              </span>
              <strong>{shipStatus()?.pr_number ? "Pull Request" : "Open Pull Request"}</strong>
              <Show when={shipStatus()?.branch}>
                <span class="pr-branch-pill">
                  <span class="pr-branch-head">{shipStatus()!.branch}</span>
                  <span class="pr-branch-arrow">→</span>
                  <span class="pr-branch-base">{shipPrBase().trim() || "default"}</span>
                </span>
              </Show>
              <Show when={shipStatus()?.has_changes}>
                <span class="conn-badge warn">
                  {shipStatus()!.changed_count} uncommitted
                </span>
              </Show>
            </div>
            <div class="pr-create-head-actions">
              <button
                type="button"
                class="icon-btn"
                title="Refresh git & PR status"
                disabled={shipBusy()}
                onClick={() => void openShipDrawer()}
              >
                ↻
              </button>
              <button type="button" class="icon-btn" onClick={() => setShipOpen(false)}>
                ×
              </button>
            </div>
          </div>

          <Show when={shipStatus()?.has_changes}>
            <div class="ship-row pr-commit-strip">
              <input
                class="settings-path-input slim"
                type="text"
                placeholder={
                  shipStatus()?.vcs_kind === "jj"
                    ? "Describe jj change & start new…"
                    : "Commit message (stages all changes before opening PR)…"
                }
                value={shipCommitMsg()}
                onInput={(e) => setShipCommitMsg(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void submitShipCommit();
                  }
                }}
              />
              <button
                type="button"
                class="mini-btn"
                title="Pre-fill commit message from thread title"
                onClick={() => setShipCommitMsg(displayTitle().slice(0, 72))}
              >
                Auto
              </button>
              <button
                type="button"
                class="mini-btn accent"
                disabled={shipBusy() || !shipCommitMsg().trim()}
                onClick={() => void submitShipCommit()}
              >
                {shipStatus()?.vcs_kind === "jj" ? "Describe" : "Commit"}
              </button>
            </div>
          </Show>

          <Show
            when={shipStatus()?.pr_url ? parsePrUrl(shipStatus()!.pr_url) : null}
            fallback={
              <div class="pr-create-form">
                <div class="pr-create-title-row">
                  <input
                    class="settings-path-input pr-title-input"
                    type="text"
                    placeholder="Pull Request title…"
                    value={shipPrTitle()}
                    onInput={(e) => setShipPrTitle(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        void submitShipPr();
                      }
                    }}
                  />
                  <input
                    class="settings-path-input pr-base-input"
                    type="text"
                    placeholder="Base (default)"
                    title="Optional target base branch (defaults to repository default branch)"
                    value={shipPrBase()}
                    onInput={(e) => setShipPrBase(e.currentTarget.value)}
                  />
                </div>
                <textarea
                  class="pr-body-textarea"
                  rows={3}
                  placeholder="Optional description (Markdown supported)…"
                  value={shipPrBody()}
                  onInput={(e) => setShipPrBody(e.currentTarget.value)}
                />
                <div class="pr-create-footer">
                  <div class="pr-create-footer-left">
                    <button
                      type="button"
                      class={`pr-draft-toggle ${shipPrDraft() ? "active" : ""}`}
                      onClick={() => setShipPrDraft((v) => !v)}
                    >
                      <span class="pr-draft-dot" />
                      <span>Draft PR</span>
                    </button>
                    <button
                      type="button"
                      class="mini-btn"
                      title="Pre-fill description from this thread's latest response"
                      onClick={fillPrDescriptionFromThread}
                    >
                      Fill from thread
                    </button>
                  </div>
                  <button
                    type="button"
                    class="primary-btn"
                    disabled={shipBusy() || !shipPrTitle().trim()}
                    onClick={() => void submitShipPr()}
                  >
                    <IconGitPr size={12} />
                    <span>
                      {shipBusy()
                        ? "Creating PR…"
                        : shipPrDraft()
                          ? "Create Draft PR"
                          : "Create Pull Request"}
                    </span>
                  </button>
                </div>
              </div>
            }
          >
            {(existingPr) => (
              <InlinePrCard
                pr={{ ...existingPr(), titleHint: shipStatus()?.pr_title || undefined }}
                dir={run().worktree_path || run().cwd || "."}
                active={Boolean(peekingPr() && prCacheKey(peekingPr()!) === prCacheKey(existingPr()))}
                onPeek={(pr) => {
                  setShipOpen(false);
                  togglePeekPr(pr);
                }}
              />
            )}
          </Show>

          <Show when={shipMsg()}>
            {(m) => (
              <div class={`ship-feedback ${m().ok ? "ok" : "err"}`}>
                <span>{m().text}</span>
                <Show when={m().url}>
                  <button
                    type="button"
                    class="mini-btn"
                    onClick={() => openInExternalBrowser(m().url!)}
                  >
                    Open in Browser ↗
                  </button>
                </Show>
              </div>
            )}
          </Show>
        </div>
      </Show>

      {/* Whisper-quiet step strip (only shown on multi-step workflows) */}
      <Show when={isWorkflow()}>
        <div class="tp-dag-ribbon">
          <div class={props.zenFocused ? "zen-inner-row" : "ribbon-inner-row"}>
            <For each={steps()} keyed={(s) => s.step_id}>
              {(step) => (
                <button
                  type="button"
                  class={`dag-pill st-${step().status} ${focusedStepId() === step().step_id ? "active" : ""}`}
                  onClick={() =>
                    setFocusedStepId((prev) => (prev === step().step_id ? "" : step().step_id))
                  }
                >
                  <span class={statusDotClass(step().status)} />
                  <span>{step().title}</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>

      {/* Inline Find-in-Thread Bar (Ctrl/Cmd+F) */}
      <Show when={findOpen() && !props.overviewMode}>
        <div class="tp-find-bar" onMouseDown={(e) => e.stopPropagation()}>
          <input
            ref={findInputRef}
            class="tp-find-input"
            type="text"
            placeholder="Find in thread…"
            value={findQuery()}
            onInput={(e) => setFindQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                stepFindMatch(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape") {
                setFindOpen(false);
                setFindQuery("");
              }
            }}
          />
          <button
            type="button"
            class={`mini-btn ${findCaseSensitive() ? "active" : ""}`}
            title="Match case (Aa)"
            aria-pressed={findCaseSensitive() ? "true" : "false"}
            onClick={() => setFindCaseSensitive((v) => !v)}
          >
            Aa
          </button>
          <Show when={findQuery().trim()}>
            <span class="tp-find-count">
              {findTotalMarks() > 0 ? `${findIdx() + 1} / ${findTotalMarks()}` : "0 matches"}
            </span>
          </Show>
          <button
            type="button"
            class="icon-btn"
            disabled={findTotalMarks() === 0}
            title="Previous match (Shift+Enter)"
            onClick={() => stepFindMatch(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            class="icon-btn"
            disabled={findTotalMarks() === 0}
            title="Next match (Enter)"
            onClick={() => stepFindMatch(1)}
          >
            ↓
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Close Find (Esc)"
            onClick={() => {
              setFindOpen(false);
              setFindQuery("");
              clearFindMarks();
            }}
          >
            ×
          </button>
        </div>
      </Show>

      {/* Calm Conversational Stream + Left-Edge Turn Tick Rail */}
      <div class="tp-stream-shell">
        <Show when={turnTickItems().length >= 3 && !props.overviewMode && props.columnWidth !== "narrow"}>
          <nav
            class="turn-tick-rail"
            aria-label="Jump to turn"
            onMouseLeave={() => setHoveredTickId("")}
          >
            <For each={turnTickItems()} keyed={(t) => t.step_id}>
              {(tick) => {
                const isActive = () =>
                  activeTurnId()
                    ? activeTurnId() === tick().step_id
                    : tick().num === steps().length;
                const isHovered = () => hoveredTickId() === tick().step_id;
                const isStarred = () => isTurnBookmarked(tick().step_id);
                return (
                  <button
                    type="button"
                    class={`turn-tick ${isActive() ? "active" : ""} ${tick().status === "running" ? "running" : ""} ${isStarred() ? "bookmarked" : ""}`}
                    onMouseEnter={() => setHoveredTickId(tick().step_id)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveTurnId(tick().step_id);
                      scrollToTurn(tick().step_id);
                    }}
                  >
                    <span class="turn-tick-bar" />
                    <Show when={isHovered()}>
                      <span class="turn-tick-tip">
                        <Show when={isStarred()}>
                          <span class="outline-star">
                            <IconStar size={10} filled />
                          </span>
                        </Show>
                        <span class="turn-tick-num">#{tick().num}</span>
                        <span class="turn-tick-text">{tick().label}</span>
                      </span>
                    </Show>
                  </button>
                );
              }}
            </For>
          </nav>
        </Show>

        <div
          ref={streamRef}
          class="tp-stream"
          onScroll={handleStreamScroll}
          onMouseUp={handleStreamMouseUp}
          onWheel={(e) => {
            if (e.deltaY < 0) {
              unstickForUser(600);
            } else {
              cancelSpringScroll(streamRef, "top");
            }
          }}
          onTouchStart={(e) => {
            touchLastY = e.touches[0]?.clientY ?? null;
          }}
          onTouchMove={(e) => {
            const y = e.touches[0]?.clientY;
            // Swiping finger downward (y > touchLastY) scrolls content upward away from bottom
            if (y !== undefined && touchLastY !== null && y > touchLastY + 4) {
              unstickForUser(600);
            } else if (streamRef && streamRef.scrollHeight - streamRef.scrollTop - streamRef.clientHeight > 72) {
              unstickForUser(600);
            } else {
              cancelSpringScroll(streamRef, "top");
              userScrollIntentUntil = performance.now() + 450;
            }
            if (y !== undefined) touchLastY = y;
          }}
          onTouchEnd={() => {
            touchLastY = null;
          }}
          onPointerDown={(e) => {
            const el = e.currentTarget;
            if (e.clientX >= el.getBoundingClientRect().right - 24) {
              unstickForUser(1500);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "PageUp" || e.key === "ArrowUp" || e.key === "Home") {
              unstickForUser(600);
            }
          }}
        >
          <div ref={streamInnerRef} class={props.zenFocused ? "zen-inner-col" : "stream-inner-col"}>
            <Show when={hiddenTurnCount() > 0}>
              <div class="earlier-turns-bar">
                <button
                  type="button"
                  class="earlier-turns-btn"
                  onClick={() => loadEarlierTurns(20)}
                >
                  ↑ Load earlier turns ({hiddenTurnCount()} hidden)
                </button>
                <Show when={hiddenTurnCount() > 20}>
                  <button
                    type="button"
                    class="earlier-turns-all-btn"
                    onClick={() => loadEarlierTurns(totalStepCount())}
                  >
                    Show all {totalStepCount()}
                  </button>
                </Show>
              </div>
            </Show>

          <Show when={run().prompt && hiddenTurnCount() === 0}>
            <UserMessageBubble
              raw={run().prompt}
              copyLink={buildTurnLink(run().id, steps()[0]?.step_id)}
              onOpenFile={(p, ln) => props.onOpenFileRef?.(p, ln || undefined)}
              onOpenImage={(src, alt) => props.onPreviewImage?.(src, alt || "image")}
              onSaveSnippet={handleSaveSnippet}
              hasCodeCheckpoint={Boolean(steps()[0]?.op_id)}
              onEditRewind={
                props.onEditRewind
                  ? (nextPrompt, rewindCode) =>
                      props.onEditRewind?.({
                        stepId: steps()[0]?.step_id || "",
                        prevStepId: "",
                        prompt: nextPrompt,
                        rewindCode,
                        opId: steps()[0]?.op_id || "",
                        provider: composerProvider(),
                        model: composerModel(),
                      })
                  : undefined
              }
            />
          </Show>

          <For
            each={displayedSteps()}
            keyed={(s) => s.step_id}
          >
            {(step) => {
              const isCompact = () =>
                step().kind === "compact" || step().step_id.startsWith("compact_");
              const isSteer = () => step().step_id.startsWith("steer_");
              const showTurnUserBubble = () =>
                !isCompact() &&
                (isSteer() ||
                  (run().workflow_name === "import" &&
                    step().seq > 1 &&
                    Boolean(step().prompt?.trim())));
              const showStepHead = () =>
                isWorkflow() ||
                step().status === "failed" ||
                step().status === "rejected" ||
                step().status === "cancelled" ||
                (isSteer() &&
                  Boolean(step().provider) &&
                  step().provider !== firstStepProvider());
              const stepEvs = () => eventsByStep().get(step().step_id) ?? EMPTY_ARR;

              const isFindHit = () => {
                const m = findMatches();
                return m.length > 0 && m[findIdx()] === step().step_id;
              };
              const showUnreadDivider = () => {
                const targetId = unreadStepId();
                return Boolean(targetId && step().step_id === targetId);
              };
              const isFreshStep = () => {
                const rid = run().id;
                if (hydratedRunId !== rid) {
                  const list = steps();
                  hydratedRunId = rid;
                  hydratedStepIds = new Set(list.map((x) => x.step_id));
                  hydratedMaxSeq = list.reduce((m, x) => Math.max(m, x.seq), 0);
                  return false;
                }
                const cur = step();
                return !hydratedStepIds.has(cur.step_id) && cur.seq > hydratedMaxSeq;
              };

              return (
                <div
                  data-turn-id={step().step_id}
                  class={`turn-block st-${step().status} ${isFreshStep() ? "turn-enter-slide" : ""} ${isFindHit() ? "find-hit-active" : ""}`}
                >
                  <Show when={showUnreadDivider()}>
                    <div class="unread-turn-divider" aria-label="New unread turns below">
                      <span class="unread-turn-line" />
                      <span class="unread-turn-pill">New</span>
                      <span class="unread-turn-line" />
                    </div>
                  </Show>
                  <Show
                    when={!isCompact()}
                    fallback={
                      <details class="compact-boundary-card">
                        <summary class="compact-boundary-summary">
                          <span class="compact-boundary-line" />
                          <span class="compact-boundary-pill">
                            {step().title || "Context compacted"} · ~
                            {Math.max(1, Math.round((step().output?.length || 0) / 4000 * 10) / 10)}k tok ▾
                          </span>
                          <span class="compact-boundary-line" />
                        </summary>
                        <div class="compact-boundary-body">
                          <RichText
                            text={step().output}
                            allowHtmlRender
                            onOpenFile={(p, ln) => props.onOpenFileRef?.(p, ln)}
                            onPreviewImage={(url, alt) => props.onPreviewImage?.(url, alt)}
                          />
                        </div>
                      </details>
                    }
                  >
                  <Show when={showTurnUserBubble()}>
                    <UserMessageBubble
                      raw={step().prompt}
                      copyLink={buildTurnLink(run().id, step().step_id)}
                      onOpenFile={(p, ln) => props.onOpenFileRef?.(p, ln || undefined)}
                      onOpenImage={(src, alt) => props.onPreviewImage?.(src, alt || "image")}
                      onSaveSnippet={handleSaveSnippet}
                      hasCodeCheckpoint={Boolean(step().op_id)}
                      onEditRewind={
                        props.onEditRewind
                          ? (nextPrompt, rewindCode) => {
                              const list = steps();
                              const curIdx = list.findIndex((s) => s.step_id === step().step_id);
                              const prev = curIdx > 0 ? list[curIdx - 1] : null;
                              props.onEditRewind?.({
                                stepId: step().step_id,
                                prevStepId: prev?.step_id || "",
                                prompt: nextPrompt,
                                rewindCode,
                                opId: prev?.op_id || step().op_id || "",
                                provider: step().provider || composerProvider(),
                                model: step().model || composerModel(),
                              });
                            }
                          : undefined
                      }
                    />
                  </Show>

                  <Show when={showStepHead()}>
                    <div class="turn-head">
                      <span class={statusDotClass(step().status)} />
                      <span class="turn-title">{step().title}</span>
                      <span class="turn-tag">
                        <Show when={step().kind === "agent"}>
                          <ProviderIcon
                            provider={step().provider || props.defaultProvider}
                            model={step().model}
                            preferModel={Boolean(step().model)}
                            size={12}
                          />
                        </Show>
                        <span>
                          {step().kind === "agent"
                            ? step().provider || props.defaultProvider
                            : step().kind}
                        </span>
                      </span>
                      <span class="spacer" />
                      <Show when={step().started_at > 0}>
                        <span class="turn-time">
                          {formatDuration(step().started_at, step().finished_at, step().finished_at > 0 ? 0 : props.nowMs)}
                        </span>
                      </Show>
                      <Show
                        when={
                          step().status === "failed" ||
                          step().status === "rejected" ||
                          step().status === "cancelled"
                        }
                      >
                        <button
                          type="button"
                          class="mini-btn"
                          onClick={() => props.onRetry(step().step_id, "")}
                        >
                          Retry
                        </button>
                      </Show>
                    </div>
                  </Show>

                  <Show when={step().status !== "running"}>
                    <ActivityWindow
                      events={stepEvs()}
                      approvals={promptsByStep().approvalsByStep.get(step().step_id) ?? EMPTY_ARR}
                      running={false}
                      startedAt={step().started_at}
                      finishedAt={step().finished_at}
                    />
                  </Show>

                  {/* Subagents spawned during this turn (slim inline rows right under the tool activity — main & side chats) */}
                  <Show when={step().status !== "running" && (subagentsByStep().byStep.get(step().step_id) ?? EMPTY_ARR).length > 0}>
                    <div class="turn-subagents-inline">
                      <For each={subagentsByStep().byStep.get(step().step_id) ?? EMPTY_ARR} keyed={(s) => s.run.id}>
                        {(sub) => (
                          <SubagentCard
                            subagent={sub()}
                            nowMs={props.nowMs}
                            onOpenColumn={(id) => props.onOpenSubagentColumn(id)}
                            onCancel={(id) => props.onCancelSubagent(id)}
                            onSteer={props.onSteerSubagent}
                            onPromote={props.onPromoteWorker}
                          />
                        )}
                      </For>
                    </div>
                  </Show>

                  {/* Slim Pull Request strips created during this turn's activity (when URL isn't already embedded in prose) */}
                  {(() => {
                    const turnActivityPrs = createMemo(() => {
                      if (step().status === "running") return [];
                      const list = prsByStep().byStep.get(step().step_id) ?? [];
                      if (list.length === 0) return list;
                      const outLower = (step().output || "").toLowerCase();
                      if (!outLower || step().kind === "shell") return list;
                      return list.filter(
                        (pr) => !outLower.includes(`${pr.repo.toLowerCase()}/pull/${pr.number}`),
                      );
                    });
                    return (
                      <Show when={turnActivityPrs().length > 0}>
                        <div class="turn-pr-cards">
                          <For each={turnActivityPrs()} keyed={(pr) => prCacheKey(pr)}>
                            {(pr) => (
                              <InlinePrCard
                                pr={pr()}
                                dir={run().worktree_path || run().cwd || "."}
                                active={Boolean(
                                  peekingPr() && prCacheKey(peekingPr()!) === prCacheKey(pr()),
                                )}
                                onPeek={(p) => togglePeekPr(p, false)}
                              />
                            )}
                          </For>
                        </div>
                      </Show>
                    );
                  })()}

                  {/* Workflow waiting_approval gates now live in the sticky Composer Action Dock above the input */}

                  <Show when={step().error && step().status !== "rate_limited"}>
                    <div class="turn-error">{step().error}</div>
                  </Show>

                  {/* Interactive HTML Renders attached to this turn (kept mounted across Overview/ws switches to prevent iframe reload flicker) */}
                  <Show when={(htmlRendersByStep().byStep.get(step().step_id) ?? EMPTY_ARR).length > 0}>
                    <Loading fallback={null}>
                      <div class="turn-html-renders">
                        <For
                          each={htmlRendersByStep().byStep.get(step().step_id) ?? EMPTY_ARR}
                          keyed={(hr) => hr.id || hr.url}
                        >
                          {(hr) => (
                            <HtmlRenderCard
                              id={hr().id}
                              title={hr().title}
                              url={hr().url}
                              initialHeight={hr().height}
                            />
                          )}
                        </For>
                      </div>
                    </Loading>
                  </Show>

                  <Show when={step().output}>
                    {(() => {
                      const extractedPlan = createMemo(() => {
                        if (step().kind === "shell" || step().status === "running") return null;
                        const out = step().output;
                        if (!out) return null;
                        if (!out.includes("plan") && !out.includes("Plan") && !out.includes("PLAN")) {
                          return null;
                        }
                        return extractProposedPlan(out);
                      });
                      const renderRichBlock = (getTxt: () => string) => (
                        <RichText
                          text={getTxt()}
                          mono={step().kind === "shell"}
                          streaming={step().status === "running"}
                          allowHtmlRender={step().kind !== "shell"}
                          onOpenFile={props.onOpenFileRef}
                          onOpenThreadRef={(refId) => {
                            const directSub = subagents().find(
                              (s) =>
                                s.run.id === refId ||
                                s.run.external_ref === refId ||
                                s.run.external_ref === `t3code:${refId}` ||
                                (s.run.external_ref || "").endsWith(`:${refId}`),
                            );
                            if (directSub) {
                              props.onOpenSubagentColumn(directSub.run.id);
                              return;
                            }
                            props.onOpenThreadRef?.(refId);
                          }}
                          onOpenPr={togglePeekPr}
                          embedPrs={prsByStep().byStep.get(step().step_id) ?? EMPTY_ARR}
                          embedPrDir={run().worktree_path || run().cwd || "."}
                          activePrKey={peekingPr() ? prCacheKey(peekingPr()!) : ""}
                          onPreviewImage={props.onPreviewImage}
                          onRunInTerminal={props.onRunInTerminal}
                          onSubmitInlinePrompt={(formatted) => {
                            void Promise.resolve(
                              props.onSteer(
                                formatted,
                                composerProvider(),
                                composerModel(),
                                composerEffort(),
                                composerMode(),
                              ),
                            ).catch(() => {});
                          }}
                        />
                      );
                      return (
                    <div class="turn-output-wrap">
                      <div class={showStepHead() ? "turn-body" : "turn-body-plain"}>
                        <Show
                          when={extractedPlan()}
                          fallback={renderRichBlock(() => step().output)}
                        >
                          {(plan) => (
                            <>
                              <Show when={plan().before}>
                                {renderRichBlock(() => plan().before)}
                              </Show>
                              <ProposedPlanCard
                                runId={run().id}
                                title={plan().title}
                                markdown={plan().content}
                                onImplement={() =>
                                  handleSendWithText(
                                    "Implement the plan above and verify all tests pass.",
                                  )
                                }
                                onSaved={(savedPath) =>
                                  props.onNotify?.(`Saved plan to ${savedPath}`)
                                }
                                onError={(msg) => props.onNotify?.(msg)}
                                onOpenFile={props.onOpenFileRef}
                              />
                              <Show when={plan().after}>
                                {renderRichBlock(() => plan().after)}
                              </Show>
                            </>
                          )}
                        </Show>
                      </div>
                      <div class="turn-hover-actions">
                          <button
                            type="button"
                            class={`turn-act-btn turn-copy-btn ${copiedTurnId() === step().step_id ? "copied" : ""}`}
                            title={copiedTurnId() === step().step_id ? "Copied" : "Copy response text"}
                            aria-label="Copy response text"
                            onClick={() => {
                              void copyTextToClipboard(step().output).then((ok) => {
                                if (!ok) return;
                                setCopiedTurnId(step().step_id);
                                window.setTimeout(() => {
                                  if (copiedTurnId() === step().step_id) setCopiedTurnId("");
                                }, 1300);
                              });
                            }}
                          >
                            <Show when={copiedTurnId() === step().step_id} fallback={<IconCopy size={12} />}>
                              <IconCheck size={12} />
                            </Show>
                            <Show when={copiedTurnId() === step().step_id}>
                              <span>Copied</span>
                            </Show>
                          </button>
                          <button
                            type="button"
                            class={`turn-act-btn turn-act-secondary ${replyingTo()?.stepId === step().step_id ? "active" : ""}`}
                            title="Reply to this response"
                            aria-label="Reply to this response"
                            onClick={() => {
                              const clean = (step().output || "").replace(/\s+/g, " ").trim();
                              setReplyingTo({
                                stepId: step().step_id,
                                excerpt: clean.slice(0, 180),
                              });
                              focusComposerTextarea();
                            }}
                          >
                            <span>↩ Reply</span>
                          </button>
                          <Show when={step().status !== "running"}>
                            <button
                              type="button"
                              class="turn-act-btn turn-act-secondary"
                              title="Fork an independent thread column up to this turn"
                              onClick={() => props.onForkRun(step().step_id)}
                            >
                              <span>Fork</span>
                            </button>
                          </Show>
                          <Show when={isTurnBookmarked(step().step_id)}>
                            <button
                              type="button"
                              class="turn-act-btn turn-star-btn starred"
                              title="Remove bookmark"
                              aria-label="Remove bookmark"
                              onClick={() => toggleBookmarkTurn(step().step_id)}
                            >
                              <IconStar size={11} filled={true} />
                            </button>
                          </Show>
                          <div class="menu-anchor turn-act-secondary">
                            <button
                              type="button"
                              class={`turn-act-btn ${moreTurnMenuStepId() === step().step_id ? "active" : ""}`}
                              title="More turn actions"
                              aria-label="More turn actions"
                              onClick={(e) => {
                                e.stopPropagation();
                                setQuoteMenuStepId("");
                                setMoreTurnMenuStepId((cur) => (cur === step().step_id ? "" : step().step_id));
                              }}
                            >
                              <span>⋯</span>
                            </button>
                            <Show when={moreTurnMenuStepId() === step().step_id}>
                              <div
                                class="glass-menu turn-more-pop"
                                onMouseDown={(e) => e.stopPropagation()}
                              >
                                <div class="menu-list">
                                  <button
                                    type="button"
                                    class="menu-row"
                                    onClick={() => {
                                      setMoreTurnMenuStepId("");
                                      toggleBookmarkTurn(step().step_id);
                                    }}
                                  >
                                    <span class="menu-row-label">
                                      {isTurnBookmarked(step().step_id) ? "Remove bookmark" : "Bookmark turn"}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    class="menu-row"
                                    onClick={() => {
                                      setMoreTurnMenuStepId("");
                                      void copyTextToClipboard(buildTurnLink(run().id, step().step_id)).then((ok) => {
                                        if (!ok) return;
                                        setCopiedLinkTurnId(step().step_id);
                                        window.setTimeout(() => {
                                          if (copiedLinkTurnId() === step().step_id) setCopiedLinkTurnId("");
                                        }, 1300);
                                      });
                                    }}
                                  >
                                    <span class="menu-row-label">
                                      {copiedLinkTurnId() === step().step_id ? "Link copied" : "Copy link"}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    class="menu-row"
                                    onClick={() => {
                                      setMoreTurnMenuStepId("");
                                      speakTextRich(step().output);
                                    }}
                                  >
                                    <span class="menu-row-label">Read aloud</span>
                                  </button>
                                  <Show when={step().status !== "running"}>
                                    <button
                                      type="button"
                                      class="menu-row"
                                      onClick={() => {
                                        setMoreTurnMenuStepId("");
                                        props.onSpawnSideChat("", step().output.slice(0, 3200));
                                      }}
                                    >
                                      <span class="menu-row-label">Side chat from here</span>
                                    </button>
                                    <Show when={props.onQuoteToPane && (props.quoteTargets?.length ?? 0) > 0}>
                                      <button
                                        type="button"
                                        class="menu-row"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setMoreTurnMenuStepId("");
                                          const targets = props.quoteTargets ?? EMPTY_ARR;
                                          if (targets.length === 1) {
                                            props.onQuoteToPane?.(targets[0].paneId, targets[0].ws, step().output);
                                          } else {
                                            setQuoteMenuStepId(step().step_id);
                                          }
                                        }}
                                      >
                                        <span class="menu-row-label">↪ Quote to another column</span>
                                      </button>
                                    </Show>
                                    <Show when={props.onSecondOpinion && otherAvailableProviders().length > 0}>
                                      <button
                                        type="button"
                                        class="menu-row"
                                        onClick={() => {
                                          setMoreTurnMenuStepId("");
                                          props.onSecondOpinion?.(
                                            step().output,
                                            step().prompt,
                                            step().provider || composerProvider(),
                                          );
                                        }}
                                      >
                                        <span class="menu-row-label">
                                          Second opinion ({otherAvailableProviders()[0]?.label || "model"})
                                        </span>
                                      </button>
                                    </Show>
                                  </Show>
                                </div>
                              </div>
                            </Show>
                            <Show when={quoteMenuStepId() === step().step_id}>
                              <div
                                class="glass-menu quote-target-pop"
                                onMouseDown={(e) => e.stopPropagation()}
                              >
                                <div class="menu-section-label">Send quote to column</div>
                                <div class="menu-list">
                                  <For each={props.quoteTargets ?? EMPTY_ARR} keyed={(t) => t.paneId}>
                                    {(tgt) => (
                                      <button
                                        type="button"
                                        class="menu-row"
                                        onClick={() => {
                                          setQuoteMenuStepId("");
                                          props.onQuoteToPane?.(tgt().paneId, tgt().ws, step().output);
                                        }}
                                      >
                                        <span class="menu-row-label">{tgt().title}</span>
                                        <span class="spacer" />
                                        <span class="menu-row-path">/{tgt().ws}</span>
                                      </button>
                                    )}
                                  </For>
                                </div>
                              </div>
                            </Show>
                          </div>
                        </div>
                    </div>
                      );
                    })()}
                  </Show>

                  {/* While actively running, keep the live thinking/command bar pinned at the bottom of the turn */}
                  <Show when={step().status === "running"}>
                    <ActivityWindow
                      events={stepEvs()}
                      approvals={promptsByStep().approvalsByStep.get(step().step_id) ?? EMPTY_ARR}
                      running={true}
                      startedAt={step().started_at}
                      finishedAt={step().finished_at}
                      nowMs={props.nowMs}
                    />
                    <Show when={(subagentsByStep().byStep.get(step().step_id) ?? EMPTY_ARR).length > 0}>
                      <div class="turn-subagents-inline">
                        <For each={subagentsByStep().byStep.get(step().step_id) ?? EMPTY_ARR} keyed={(s) => s.run.id}>
                          {(sub) => (
                            <SubagentCard
                              subagent={sub()}
                              nowMs={props.nowMs}
                              onOpenColumn={(id) => props.onOpenSubagentColumn(id)}
                              onCancel={(id) => props.onCancelSubagent(id)}
                              onSteer={props.onSteerSubagent}
                              onPromote={props.onPromoteWorker}
                            />
                          )}
                        </For>
                      </div>
                    </Show>
                    {(() => {
                      const liveTurnPrs = createMemo(() => {
                        const list = prsByStep().byStep.get(step().step_id) ?? [];
                        if (list.length === 0) return list;
                        const outLower = (step().output || "").toLowerCase();
                        if (!outLower) return list;
                        return list.filter(
                          (pr) => !outLower.includes(`${pr.repo.toLowerCase()}/pull/${pr.number}`),
                        );
                      });
                      return (
                        <Show when={liveTurnPrs().length > 0}>
                          <div class="turn-pr-cards">
                            <For each={liveTurnPrs()} keyed={(pr) => prCacheKey(pr)}>
                              {(pr) => (
                                <InlinePrCard
                                  pr={pr()}
                                  dir={run().worktree_path || run().cwd || "."}
                                  active={Boolean(
                                    peekingPr() && prCacheKey(peekingPr()!) === prCacheKey(pr()),
                                  )}
                                  onPeek={(p) => togglePeekPr(p, false)}
                                />
                              )}
                            </For>
                          </div>
                        </Show>
                      );
                    })()}
                  </Show>

                  {/* Interactive Multi-Type Prompt Cards attached to this turn (duet ask + T3 Code user_input_request) */}
                  <Show when={(promptsByStep().byStep.get(step().step_id) ?? EMPTY_ARR).length > 0}>
                    <Loading fallback={null}>
                      <div class="turn-prompts-stack">
                        <For
                          each={promptsByStep().byStep.get(step().step_id) ?? EMPTY_ARR}
                          keyed={(p) => p.id}
                        >
                          {(prm) => {
                            const isT3Synced = () => prm().id.startsWith("t3prm_");
                            return (
                              <PromptInputCard
                                title={prm().title}
                                description={prm().description}
                                specJson={prm().spec_json}
                                status={prm().status}
                                responseJson={prm().response_json}
                                isSecret={prm().is_secret}
                                sourceBadge={isT3Synced() ? "T3 Code" : undefined}
                                submitLabel={isT3Synced() ? "Reply in Duet ↵" : undefined}
                                helperNote={
                                  isT3Synced()
                                    ? "Answer in T3 Code to resume there, or reply here to continue in Duet."
                                    : undefined
                                }
                                onSubmit={async (ans, formattedText) => {
                                  await api.runPromptAnswer(
                                    run().id,
                                    prm().id,
                                    JSON.stringify({ answers: ans }),
                                  );
                                  if (isT3Synced() && formattedText) {
                                    void Promise.resolve(
                                      props.onSteer(
                                        formattedText,
                                        composerProvider(),
                                        composerModel(),
                                        composerEffort(),
                                        composerMode(),
                                      ),
                                    ).catch(() => {});
                                  }
                                }}
                                onDismiss={
                                  isT3Synced()
                                    ? undefined
                                    : async () => {
                                        await api.runPromptDismiss(run().id, prm().id);
                                      }
                                }
                              />
                            );
                          }}
                        </For>
                      </div>
                    </Loading>
                  </Show>

                  <Show when={step().diff_snapshot}>
                    <TurnDiffDisclosure
                      diff={step().diff_snapshot!}
                      opId={step().op_id}
                      projectFree={props.projectFree}
                      onRewind={(opId) => props.onRewind(opId)}
                      onCommit={() => void openShipDrawer()}
                      onOpenFile={(path) => props.onOpenFileRef?.(path, 0)}
                      onOpenDiff={
                        props.onOpenDiff
                          ? () => props.onOpenDiff?.(run().worktree_path || run().cwd || ".")
                          : undefined
                      }
                    />
                  </Show>
                  </Show>
                </div>
              );
            }}
          </For>

          {/* Orphan PRs & earlier unpinned subagents live cleanly in Thread Info (Alt+I) rather than cluttering the stream */}

          {/* Orphan / top-level HTML renders not bound to a specific step */}
          <Show when={htmlRendersByStep().orphans.length > 0}>
            <Loading fallback={null}>
              <div class="turn-html-renders">
                <For each={htmlRendersByStep().orphans} keyed={(hr) => hr.id || hr.url}>
                  {(hr) => (
                    <HtmlRenderCard
                      id={hr().id}
                      title={hr().title}
                      url={hr().url}
                      initialHeight={hr().height}
                    />
                  )}
                </For>
              </div>
            </Loading>
          </Show>
          <Show when={promptsByStep().orphanApprovals.length > 0}>
            <ActivityWindow
              events={[]}
              approvals={promptsByStep().orphanApprovals}
              running={false}
            />
          </Show>
          <Show when={promptsByStep().orphans.length > 0}>
            <Loading fallback={null}>
              <div class="turn-prompts-stack">
                <For each={promptsByStep().orphans} keyed={(p) => p.id}>
                  {(prm) => {
                    const isT3Synced = () => prm().id.startsWith("t3prm_");
                    return (
                      <PromptInputCard
                        title={prm().title}
                        description={prm().description}
                        specJson={prm().spec_json}
                        status={prm().status}
                        responseJson={prm().response_json}
                        isSecret={prm().is_secret}
                        sourceBadge={isT3Synced() ? "T3 Code" : undefined}
                        onSubmit={async () => {}}
                      />
                    );
                  }}
                </For>
              </div>
            </Loading>
          </Show>

          {/* Instant Optimistic User Message + Thinking Shimmer (zero perceived send lag) */}
          <Show when={optimisticMsg()}>
            {(opt) => (
              <div class="turn-block optimistic-turn">
                <UserMessageBubble
                  text={opt().text}
                  attachments={opt().attachments}
                  onOpenFile={(p, ln) => props.onOpenFileRef?.(p, ln || undefined)}
                  onOpenImage={(src, alt) => props.onPreviewImage?.(src, alt || "image")}
                />
                <div class="optimistic-think">
                  <span class="wave-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span class="shimmer-text">Thinking…</span>
                </div>
              </div>
            )}
          </Show>

          {/* Rate-Limit / Usage Exhaustion Auto-Resume Banner */}
          <Show when={run().status === "rate_limited"}>
            <div class="rate-limit-card">
              <div class="rl-head">
                <span class="status-pill st-warn">Usage Limit Reached</span>
                <Show when={(run().resume_at ?? 0) > 0}>
                  <span class="rl-countdown">
                    Auto-resumes in{" "}
                    <strong>{formatCountdown(run().resume_at!, props.nowMs)}</strong>
                  </span>
                </Show>
              </div>
              <div class="rl-msg">
                {run().rate_limit_msg || "Provider usage window exhausted — duet will automatically resume once reset."}
              </div>
              <div class="rl-actions">
                <button
                  type="button"
                  class="primary-btn"
                  onClick={() => props.onResumeRun()}
                >
                  Resume Now
                </button>
                <Show when={otherAvailableProviders().length > 0}>
                  <div class="rl-switch-wrap">
                    <select
                      class="rl-select"
                      value={switchProv() || otherAvailableProviders()[0]?.id || ""}
                      onChange={(e) => setSwitchProv(e.currentTarget.value)}
                    >
                      <For each={otherAvailableProviders()}>
                        {(p) => <option value={p.id}>Continue on {p.label}</option>}
                      </For>
                    </select>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => {
                        const target = switchProv() || otherAvailableProviders()[0]?.id || "";
                        if (target) props.onResumeRun(target, "");
                      }}
                    >
                      Switch &amp; Resume
                    </button>
                  </div>
                </Show>
              </div>
            </div>
          </Show>

          {/* Historical unpinned subagents live cleanly in Thread Info (Alt+I) */}
        </div>
        </div>

        {/* Jump-to-bottom pill anchored cleanly inside stream shell (always above Tasks & Composer) */}
        <Show when={!stickBottom()}>
          <button
            type="button"
            class={`jump-bottom-btn ${hasUnreadBelow() ? "has-unread" : ""}`}
            onClick={jumpToBottom}
            title="Jump to latest"
          >
            {hasUnreadBelow() ? "↓ New reply" : "↓ Latest"}
          </button>
        </Show>

        {/* T3-style Side Pull Request Peek Drawer (Checks, Overview, Merge, Diff, Open in Browser) */}
        <Show
          when={peekingPr()}
          fallback={
            <Show when={props.infoDrawerOpen}>
              <Loading fallback={null}>
                <ThreadInfoDrawer
                  threadTitle={displayTitle()}
                  isSideChat={Boolean(props.sideOf)}
                  parentTitle={props.sideOf?.parentTitle}
                  onJumpToParent={
                    props.sideOf && props.onJumpToParent
                      ? () => props.onJumpToParent?.(props.sideOf!.parentRunId)
                      : undefined
                  }
                  dir={run().worktree_path || run().cwd || "."}
                  branch={run().worktree_branch || diffStat()?.branch || shipStatus()?.branch || ""}
                  diffStat={diffStat()}
                  turnCount={props.detail.total_steps || steps().length}
                  costLabel={threadUsage().costMicros > 0 ? fmtUsd(threadUsage().costMicros) : undefined}
                  tokensLabel={
                    threadUsage().inTok + threadUsage().outTok > 0
                      ? `${fmtTok(threadUsage().inTok + threadUsage().outTok)} tok`
                      : undefined
                  }
                  pendingActions={threadInfoPendingActions()}
                  prs={allInfoPrs()}
                  sideChats={props.sideChats ?? EMPTY_ARR}
                  subagents={subagents()}
                  nowMs={props.nowMs}
                  projectFree={props.projectFree}
                  hotkeyLabel={formatChord(props.keybinds?.toggleThreadInfo || "Alt+I")}
                  onClose={() => props.onCloseInfoDrawer?.()}
                  onPeekPr={(pr) => togglePeekPr(pr, true)}
                  onCreatePr={() => {
                    props.onCloseInfoDrawer?.();
                    void openShipDrawer();
                  }}
                  onOpenSideChat={(id) => {
                    props.onCloseInfoDrawer?.();
                    props.onRestoreSideChat?.(id);
                  }}
                  onMinimizeSideChat={(id) => props.onMinimizeSpecificSideChat?.(id)}
                  onNewSideChat={() => {
                    props.onCloseInfoDrawer?.();
                    props.onSpawnSideChat();
                  }}
                  onOpenSubagent={(id) => {
                    props.onCloseInfoDrawer?.();
                    props.onOpenSubagentColumn(id);
                  }}
                  onCancelSubagent={(id) => props.onCancelSubagent(id)}
                  onOpenDiff={
                    props.onOpenDiff
                      ? (dir) => {
                          props.onCloseInfoDrawer?.();
                          props.onOpenDiff?.(dir);
                        }
                      : undefined
                  }
                />
              </Loading>
            </Show>
          }
        >
          {(pr) => (
            <Loading fallback={null}>
              <PrPeekDrawer
                pr={pr()}
                dir={run().worktree_path || run().cwd || "."}
                onClose={() => {
                  setPeekingPr(null);
                  setPeekFromInfo(false);
                }}
                onBackToInfo={
                  peekFromInfo()
                    ? () => {
                        setPeekingPr(null);
                        setPeekFromInfo(false);
                        if (!props.infoDrawerOpen) props.onToggleInfoDrawer?.();
                      }
                    : undefined
                }
                onOpenDiffColumn={props.onOpenDiff}
                onNotify={props.onNotify}
                onFixCi={(prompt) => {
                  setComposerText(prompt);
                  props.onNotify?.("Prepared CI fix prompt in composer");
                }}
              />
            </Loading>
          )}
        </Show>
      </div>

      {/* Inline Quick Delegate Bar (opened via /delegate) */}
      <Show when={delegateOpen()}>
        <form
          class="delegate-bar"
          onSubmit={(e) => {
            e.preventDefault();
            if (!delPrompt().trim()) return;
            props.onDelegateSubagent({
              role: delRole().trim() || "Subagent",
              prompt: delPrompt().trim(),
              provider: delProvider(),
              model: delModel(),
              useWorktree: delWorktree(),
            });
            setDelPrompt("");
            setDelegateOpen(false);
          }}
        >
          <div class="delegate-bar-top">
            <span class="side-badge-pill">
              <IconSparkles size={11} />
              <span>Delegate Subagent</span>
            </span>
            <input
              class="delegate-role-input"
              type="text"
              placeholder="Role (e.g. Reviewer)"
              value={delRole()}
              onInput={(e) => setDelRole(e.currentTarget.value)}
            />
            <ModelPicker
              providers={props.providers}
              provider={delProvider()}
              model={delModel()}
              onChange={(prov, mod) => {
                setDelProvider(prov);
                setDelModel(mod);
              }}
            />
            <button
              type="button"
              class={`composer-pill quiet mono ${delWorktree() ? "tinted" : ""}`}
              title="Run subagent in an isolated git worktree"
              onClick={() => setDelWorktree((v) => !v)}
            >
              <IconBranch size={11} />
              <span>wt</span>
            </button>
            <span class="spacer" />
            <button type="button" class="icon-btn" onClick={() => setDelegateOpen(false)}>
              ×
            </button>
          </div>
          <div class="delegate-bar-row">
            <input
              class="delegate-prompt-input"
              type="text"
              placeholder="Task for the subagent to run in parallel…"
              value={delPrompt()}
              onInput={(e) => setDelPrompt(e.currentTarget.value)}
            />
            <button type="submit" class="primary-btn" disabled={!delPrompt().trim()}>
              Spawn
            </button>
          </div>
        </form>
      </Show>

      {/* Minimal T3 Floating Composer + Sticky Action Dock + Queued Follow-ups Strip (stays mounted across Overview & warm ws switches to avoid flicker) */}
      <div
        ref={composerWrapRef}
        class={props.zenFocused ? "zen-composer-wrap" : "strip-composer-wrap"}
      >
        {/* Sticky Action Dock: Dangerous Commands, Tool Approvals, Workflow Gates & Input Requests pinned right above composer */}
        <Show when={pendingApprovalSteps().length > 0 || pendingPrompts().length > 0}>
          <div class="composer-action-dock" aria-label="Pending thread actions">
            <For each={pendingApprovalSteps()} keyed={(s) => s.step_id}>
              {(step) => {
                const noteValue = () => approvalNotes()[step().step_id] ?? "";
                const setNote = (v: string) =>
                  setApprovalNotes((prev) => ({ ...prev, [step().step_id]: v }));
                const prevDiff = () => {
                  const list = steps();
                  const idx = list.findIndex((s) => s.step_id === step().step_id);
                  for (let j = idx - 1; j >= 0; j--) {
                    if (list[j].diff_snapshot?.trim()) return list[j].diff_snapshot!;
                  }
                  return "";
                };
                return (
                  <div class="gate-card is-docked">
                    <div class="gate-copy">
                      <strong>Approval needed · {step().title}</strong>
                      <p>{step().prompt || "Review upcoming action before continuing."}</p>
                    </div>
                    <Show when={step().command}>
                      <pre class="gate-cmd-preview">
                        <code>$ {step().command}</code>
                      </pre>
                    </Show>
                    <Show when={prevDiff()}>
                      <div class="gate-diff-preview">
                        <div class="gate-diff-label">Upstream patch preview</div>
                        <pre class="gate-diff-code">
                          {prevDiff().split("\n").slice(0, 12).join("\n")}
                        </pre>
                      </div>
                    </Show>
                    <div class="gate-controls">
                      <input
                        class="gate-input"
                        type="text"
                        placeholder="Optional guidance…"
                        value={noteValue()}
                        onInput={(e) => setNote(e.currentTarget.value)}
                      />
                      <button
                        type="button"
                        class="gate-btn approve"
                        title={`Approve (${formatChord(props.keybinds?.approveFocused || "Alt+Y")} · Approve & Next ${formatChord(props.keybinds?.approveAndNext || "Alt+Shift+Y")})`}
                        onClick={() => {
                          props.onApprove(step().step_id, noteValue().trim());
                          setNote("");
                        }}
                      >
                        <span>Approve</span>
                        <kbd class="gate-kbd">{formatChord(props.keybinds?.approveFocused || "Alt+Y")}</kbd>
                      </button>
                      <button
                        type="button"
                        class="gate-btn reject"
                        onClick={() => {
                          props.onReject(step().step_id, noteValue().trim());
                          setNote("");
                        }}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                );
              }}
            </For>
            <Show when={pendingPrompts().length > 0}>
              <Loading fallback={null}>
                <For each={pendingPrompts()} keyed={(p) => p.id}>
                  {(prm) => {
                    const isT3Synced = () => prm().id.startsWith("t3prm_");
                    return (
                      <PromptInputCard
                        docked
                        approveHotkeyLabel={formatChord(props.keybinds?.approveFocused || "Alt+Y")}
                        title={prm().title}
                        description={prm().description}
                        specJson={prm().spec_json}
                        status={prm().status}
                        responseJson={prm().response_json}
                        isSecret={prm().is_secret}
                        sourceBadge={isT3Synced() ? "T3 Code" : undefined}
                        submitLabel={isT3Synced() ? "Reply in Duet ↵" : undefined}
                        helperNote={
                          isT3Synced()
                            ? "Answer in T3 Code to resume there, or reply here to continue in Duet."
                            : undefined
                        }
                        onSubmit={async (ans, formattedText) => {
                          await api.runPromptAnswer(
                            run().id,
                            prm().id,
                            JSON.stringify({ answers: ans }),
                          );
                          if (isT3Synced() && formattedText) {
                            void Promise.resolve(
                              props.onSteer(
                                formattedText,
                                composerProvider(),
                                composerModel(),
                                composerEffort(),
                                composerMode(),
                              ),
                            ).catch(() => {});
                          }
                        }}
                        onDismiss={
                          isT3Synced()
                            ? undefined
                            : async () => {
                                await api.runPromptDismiss(run().id, prm().id);
                              }
                        }
                      />
                    );
                  }}
                </For>
              </Loading>
            </Show>
          </div>
        </Show>

        {/* Live Task Progress Checklist (T3 Code todo_list, Claude TodoWrite, Duet update_tasks) */}
          <TaskProgressCard tasks={latestTasks()} running={isActiveRun()} />

          <Show when={(props.queuedMessages?.length ?? 0) > 0}>
            <div class="queue-strip">
              <div class="queue-strip-head">
                <span class="t-dot warn" />
                <span>Queued ({props.queuedMessages!.length}) · sends automatically when turn finishes</span>
              </div>
              <For each={props.queuedMessages!} keyed={false}>
                {(msg, idx) => (
                  <div class="queue-item">
                    <span class="queue-item-text" title={msg()}>
                      {msg()}
                    </span>
                    <Show when={(props.queuedMessages?.length ?? 0) > 1}>
                      <button
                        type="button"
                        class="conn-act-btn"
                        disabled={idx === 0}
                        title="Move queued item up"
                        onClick={() => reorderQueuedItem(idx, idx - 1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        class="conn-act-btn"
                        disabled={idx >= (props.queuedMessages?.length ?? 1) - 1}
                        title="Move queued item down"
                        onClick={() => reorderQueuedItem(idx, idx + 1)}
                      >
                        ↓
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="conn-act-btn"
                      title="Interrupt current turn and send immediately"
                      onClick={() => props.onSendQueuedNow(idx)}
                    >
                      Send now
                    </button>
                    <button
                      type="button"
                      class="conn-act-btn"
                      title="Move back into composer to edit"
                      onClick={() => {
                        setComposerText(msg());
                        props.onRemoveQueued(idx);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      class="conn-del-btn"
                      title="Cancel queued message"
                      onClick={() => props.onRemoveQueued(idx)}
                    >
                      ×
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={verifyResult()}>
            {(vr) => (
              <div class={`verify-card ${vr().ok ? "ok" : "fail"}`}>
                <div class="verify-card-head">
                  <span class={`verify-badge ${vr().ok ? "ok" : "fail"}`}>
                    {vr().ok ? "✓ Verified" : `✗ Failed (exit ${vr().exit_code})`}
                  </span>
                  <code class="verify-cmd">{vr().command}</code>
                  <span class="verify-dur">{(vr().duration_ms / 1000).toFixed(1)}s</span>
                  <span class="spacer" />
                  <Show when={vr().output}>
                    <button
                      type="button"
                      class="mini-btn"
                      onClick={() => setVerifyExpanded((v) => !v)}
                    >
                      {verifyExpanded() ? "Hide" : "Output"}
                    </button>
                  </Show>
                  <Show when={!vr().ok}>
                    <button
                      type="button"
                      class="mini-btn verify-fix-btn"
                      onClick={sendVerifyFailureToAgent}
                    >
                      Fix with Agent →
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="icon-btn"
                    title="Dismiss"
                    onClick={() => setVerifyResult(null)}
                  >
                    ×
                  </button>
                </div>
                <Show when={verifyExpanded() && vr().output}>
                  <pre class="verify-output">{vr().output}</pre>
                </Show>
              </div>
            )}
          </Show>

          {/* Reply-To Context Bar */}
          <Show when={replyingTo()}>
            {(rep) => (
              <div class="composer-reply-bar">
                <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  Replying to: &ldquo;
                  {rep().excerpt.length > 96 ? `${rep().excerpt.slice(0, 96)}…` : rep().excerpt}
                  &rdquo;
                </span>
                <button
                  type="button"
                  class="icon-btn"
                  title="Cancel reply"
                  onClick={() => setReplyingTo(null)}
                >
                  ×
                </button>
              </div>
            )}
          </Show>

          {/* Composer Stash Drawer */}
          <Show when={stashOpen() && stashItems().length > 0}>
            <div
              class="composer-stash-bar"
              style="flex-direction:column;align-items:stretch;gap:4px;"
            >
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span style="font-weight:600;color:var(--text);">
                  Stashed drafts ({stashItems().length})
                </span>
                <button
                  type="button"
                  class="icon-btn"
                  title="Close stash"
                  onClick={() => setStashOpen(false)}
                >
                  ×
                </button>
              </div>
              <For each={stashItems()} keyed={(s) => s.id}>
                {(item) => (
                  <div style="display:flex;align-items:center;gap:6px;">
                    <button
                      type="button"
                      class="mini-btn"
                      style="flex:1;min-width:0;justify-content:flex-start;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                      title={`${item().text} — click to restore`}
                      onClick={() => restoreStashItem(item())}
                    >
                      {item().text.replace(/\s+/g, " ").slice(0, 110)}
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Delete stashed draft"
                      onClick={() => removeStashItem(item().id)}
                    >
                      ×
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>

          {/* Predictive Next-Prompt Ghost Suggestion */}
          <Show when={!composerText().trim() && ghostSuggestion() && !isActiveRun()}>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <button
                type="button"
                class="composer-ghost-pill"
                title="Press Tab or click to accept suggested next prompt"
                onClick={() => {
                  const s = ghostSuggestion();
                  if (!s) return;
                  setComposerText(s);
                  setGhostSuggestion("");
                  focusComposerTextarea();
                }}
              >
                <span>✦ {ghostSuggestion()}</span>
                <kbd>Tab</kbd>
              </button>
            </div>
          </Show>

          <Show when={sendError()}>
            <div class="composer-send-error" role="alert">
              <span>{sendError()}</span>
              <button
                type="button"
                class="mini-btn"
                onClick={() => setSendError("")}
              >
                Dismiss
              </button>
            </div>
          </Show>

          <form
            ref={composerFormRef}
            class="tp-composer"
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
          >
            <MentionComposer
              dir={run().cwd || "."}
              dataAttr={run().id}
              rows={1}
              placeholder={
                run().external_ref?.startsWith("t3code:")
                  ? run().status === "running"
                    ? "Live-synced from T3 Code (working…) · type to send a local Duet follow-up"
                    : "Reply locally in Duet (T3 Code sync is read-only) · / for commands, @ for files"
                  : run().status === "running"
                    ? "Queue your next message while agent works… (/settle, /ship, @file)"
                    : "Message or steer… / for commands, @ for files, drop files or use mic"
              }
              value={composerText()}
              tags={composerTags()}
              attachPulse={attachPulse()}
              voiceInterim={voiceInterim()}
              onPreviewImage={props.onPreviewImage}
              onValueChange={(val) => {
                setComposerText(val);
                if (sendError()) setSendError("");
              }}
              onTagsChange={(nextTags) => setComposerTags(nextTags)}
              onBuiltinCommand={(cmd, arg) => {
                if (cmd === "delegate") {
                  setDelPrompt(arg);
                  setDelegateOpen(true);
                  return;
                }
                if (cmd === "settle") {
                  if (arg.trim()) setSettleNote(arg.trim());
                  void openSettlePopover();
                  return;
                }
                if (cmd === "ship") {
                  void openShipDrawer();
                  return;
                }
                if (cmd === "verify") {
                  void runVerifyCheck();
                  return;
                }
                if (cmd === "compact") {
                  props.onCompactRun(arg.trim());
                  return;
                }
                if (cmd === "loop") {
                  const raw = arg.trim();
                  if (raw === "0" || raw === "off") {
                    void api
                      .setRunLoop(run().id, 0, "")
                      .then(() => {
                        props.onNotify?.("Verify loop disabled");
                        props.onRefreshDetail?.();
                      })
                      .catch((e) => props.onNotify?.(`Loop update failed: ${String(e)}`));
                    return;
                  }
                  const m = raw.match(/^(\d+)(?:\s+(.*))?$/);
                  const maxIters = m ? Math.min(12, Math.max(1, Number(m[1]))) : 4;
                  const customCmd = m ? (m[2] || "").trim() : raw;
                  void api
                    .setRunLoop(run().id, maxIters, customCmd)
                    .then(() => {
                      props.onNotify?.(
                        `↻ Loop until green armed (${maxIters} rounds${customCmd ? ` · ${customCmd}` : ""})`,
                      );
                      props.onRefreshDetail?.();
                    })
                    .catch((e) => props.onNotify?.(`Loop update failed: ${String(e)}`));
                  return;
                }
                if (cmd === "fork") {
                  props.onForkRun();
                  return;
                }
                if (cmd === "export") {
                  props.onExportRun();
                  return;
                }
                props.onBuiltinCommand(cmd, arg);
              }}
              onSubmit={handleSend}
            />
            <div class="tp-composer-foot">
              <ModelPicker
                providers={props.providers}
                provider={composerProvider()}
                model={composerModel()}
                onChange={(prov, mod) => {
                  setComposerProvider(prov);
                  setComposerModel(mod);
                }}
              />
              <EffortModePicker
                mode={composerMode()}
                effort={composerEffort()}
                onChange={(m, ef) => {
                  setComposerMode(m);
                  setComposerEffort(ef);
                }}
              />
              {/* Active-only Verify / Loop pills when armed or busy */}
              <Show when={verifyBusy()}>
                <span class="composer-pill tinted" title={`Running ${projCtx()?.verify_cmd || "verify"}`}>
                  <span class="mini-spinner" />
                  <span>Checking…</span>
                </span>
              </Show>
              <Show when={(run().verify_loop_max ?? 0) > 0}>
                <button
                  type="button"
                  class="composer-pill tinted"
                  title={`Loop until green armed (${run().verify_loop_max} rounds · ${run().verify_loop_cmd || projCtx()?.verify_cmd}) — click to disable`}
                  onClick={() => {
                    void api
                      .setRunLoop(run().id, 0, "")
                      .then(() => {
                        props.onNotify?.("Verify loop disarmed");
                        props.onRefreshDetail?.();
                      })
                      .catch((e) => props.onNotify?.(`Loop toggle failed: ${String(e)}`));
                  }}
                >
                  <span>↻ {run().verify_loop_max}</span>
                </button>
              </Show>
              <Show when={isActiveRun()}>
                <button
                  type="button"
                  class={`composer-pill quiet ${followUpMode() === "steer" ? "tinted" : ""}`}
                  title={
                    followUpMode() === "queue"
                      ? "Follow-up mode: Queue (append after current turn) — click to switch to Steer, or press ⌘⇧↵ to invert"
                      : "Follow-up mode: Steer (interrupt & send immediately) — click to switch to Queue, or press ⌘⇧↵ to invert"
                  }
                  onClick={() => setFollowUpMode((m) => (m === "queue" ? "steer" : "queue"))}
                >
                  <span>{followUpMode() === "queue" ? "Queue" : "Steer"}</span>
                </button>
              </Show>
              <div class="spacer" />
              <Show when={composerText().trim().length > 0}>
                <button
                  type="button"
                  class="composer-pill quiet"
                  title="Park current draft into composer stash"
                  onClick={stashCurrentDraft}
                >
                  <span>Stash</span>
                </button>
              </Show>
              <Show when={stashItems().length > 0}>
                <button
                  type="button"
                  class={`composer-pill quiet ${stashOpen() ? "tinted" : ""}`}
                  title="Open stashed drafts drawer"
                  onClick={() => setStashOpen((v) => !v)}
                >
                  <span>Stash ({stashItems().length})</span>
                </button>
              </Show>
              <button
                type="button"
                class="composer-pill quiet"
                title="Attach any file or image from disk (or drag & drop)"
                aria-label="Attach file or image"
                onClick={() => setAttachPulse((n) => n + 1)}
              >
                <IconPaperclip size={12} />
              </button>
              <VoiceInputButton
                soundEnabled={props.soundEnabled}
                activeShortcut={props.focused && !isInactive()}
                shortcutChord={props.keybinds?.toggleVoice ?? "Alt+Space"}
                speakEnabled={speakReplies()}
                onSpeakToggle={(en) => {
                  setSpeakReplies(en);
                  if (en) {
                    const last = steps()[steps().length - 1];
                    if (last) lastSpokenStepId = last.step_id;
                  }
                }}
                onTranscript={(txt) => {
                  setComposerText((prev) => (prev.trim() ? `${prev.trim()} ${txt}` : txt));
                }}
                onAutoSend={(txt) => {
                  setComposerText((prev) => (prev.trim() ? `${prev.trim()} ${txt}` : txt));
                  queueMicrotask(() => void handleSend());
                }}
                onStatusChange={(st) => setVoiceInterim(st.interim)}
                onError={(msg) => props.onNotify?.(msg)}
              />
              <Show when={!props.projectFree && projCtx()?.verify_cmd}>
                <div class="menu-anchor">
                  <button
                    type="button"
                    class={`composer-pill quiet ${composerToolsOpen() ? "open" : ""}`}
                    title="Verify & Loop tools (/verify · /loop)"
                    onClick={(e) => {
                      e.stopPropagation();
                      setComposerToolsOpen((v) => !v);
                    }}
                  >
                    <IconCheck size={12} />
                  </button>
                  <Show when={composerToolsOpen()}>
                    <div
                      class="glass-menu composer-tools-pop"
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        class="menu-row"
                        disabled={verifyBusy()}
                        onClick={() => {
                          setComposerToolsOpen(false);
                          void runVerifyCheck();
                        }}
                      >
                        <IconCheck size={12} />
                        <span class="menu-row-label">
                          {verifyBusy() ? "Running verify…" : "Run verify check"}
                        </span>
                        <kbd>/verify</kbd>
                      </button>
                      <button
                        type="button"
                        class={`menu-row ${(run().verify_loop_max ?? 0) > 0 ? "active" : ""}`}
                        onClick={() => {
                          setComposerToolsOpen(false);
                          const active = (run().verify_loop_max ?? 0) > 0;
                          const nextMax = active ? 0 : 4;
                          void api
                            .setRunLoop(run().id, nextMax, active ? "" : run().verify_loop_cmd || "")
                            .then(() => {
                              props.onNotify?.(
                                active ? "Verify loop disarmed" : "↻ Loop until green armed (4 rounds)",
                              );
                              props.onRefreshDetail?.();
                            })
                            .catch((e) => props.onNotify?.(`Loop toggle failed: ${String(e)}`));
                        }}
                      >
                        <span class="menu-glyph">↻</span>
                        <span class="menu-row-label">
                          {(run().verify_loop_max ?? 0) > 0 ? "Disable verify loop" : "Loop until green (4×)"}
                        </span>
                        <kbd>/loop</kbd>
                      </button>
                    </div>
                  </Show>
                </div>
              </Show>
              <Show when={threadUsage().totalTok > 0 || threadUsageOpen()}>
                <div class="menu-anchor">
                  <button
                    type="button"
                    class={`usage-pill clickable ctx-${contextBudget().level} ${threadUsageOpen() ? "open" : ""}`}
                    title={`Context window: ${contextBudget().pct}% (${fmtTok(contextBudget().used)} / ${fmtTok(contextBudget().maxCtx)}) — click to inspect, compact, or hand off to a fresh thread`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = !threadUsageOpen();
                      setThreadUsageOpen(next);
                      if (next) props.onRefreshUsage?.();
                    }}
                  >
                    <Show when={contextBudget().pct > 0}>
                      <span class="ctx-mini-bar" aria-hidden="true">
                        <span
                          class={`ctx-mini-fill ${contextBudget().level}`}
                          style={{ width: `${Math.max(8, contextBudget().pct)}%` }}
                        />
                      </span>
                    </Show>
                    <span>
                      {contextBudget().used > 0
                        ? `${contextBudget().pct}%`
                        : usageLabel() || `${steps().length}t`}
                    </span>
                  </button>
                  <Show when={threadUsageOpen()}>
                    <div
                      class="glass-menu thread-usage-popover"
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      <div class="ws-menu-head">
                        <span class="menu-section-label">Thread Usage &amp; Spend</span>
                        <span class="tp-tag">
                          {steps().length} {steps().length === 1 ? "turn" : "turns"}
                        </span>
                      </div>
                      <div class="usage-kpi-row">
                        <div class="usage-kpi">
                          <span class="usage-kpi-val">{fmtTok(threadUsage().inTok)}</span>
                          <span class="usage-kpi-lbl">Input</span>
                        </div>
                        <div class="usage-kpi">
                          <span class="usage-kpi-val">{fmtTok(threadUsage().outTok)}</span>
                          <span class="usage-kpi-lbl">Output</span>
                        </div>
                        <div class="usage-kpi">
                          <span class="usage-kpi-val">{fmtUsd(threadUsage().costMicros)}</span>
                          <span class="usage-kpi-lbl">Est. spend</span>
                        </div>
                      </div>
                      <Show when={threadUsage().totalTok > 0}>
                        <div class="usage-bar-row">
                          <div class="usage-bar-top">
                            <span>
                              Context ({fmtTok(contextBudget().used)} / {fmtTok(contextBudget().maxCtx)})
                            </span>
                            <span class={`usage-bar-num ctx-txt-${contextBudget().level}`}>
                              {contextBudget().pct}%
                            </span>
                          </div>
                          <div class="usage-bar-track ctx-bar-wrap" style="overflow:visible;">
                            <div
                              class={`usage-bar-fill ctx-fill-${contextBudget().level}`}
                              style={{ width: `${Math.max(4, contextBudget().pct)}%` }}
                            />
                            <span
                              class="ctx-compact-tick"
                              style={{ left: "80%" }}
                              title="Auto-compaction threshold (80%)"
                            />
                          </div>
                        </div>
                        <div style="display:flex; flex-direction:column; gap:5px; margin-top:6px;">
                          <button
                            type="button"
                            class="mini-btn"
                            style="width:100%;justify-content:center;"
                            onClick={() => {
                              setThreadUsageOpen(false);
                              props.onCompactRun();
                            }}
                          >
                            Compact context in place
                          </button>
                          <Show when={props.onAutoHandoff}>
                            <button
                              type="button"
                              class={contextBudget().pct >= 70 ? "primary-btn" : "mini-btn"}
                              style="width:100%;justify-content:center;height:27px;font-size:11.5px;"
                              onClick={() => {
                                setThreadUsageOpen(false);
                                props.onAutoHandoff?.();
                              }}
                            >
                              ↗ Fresh thread with summary
                            </button>
                          </Show>
                        </div>
                      </Show>
                      <Show when={threadUsage().cacheReadTok > 0}>
                        <div class="usage-ws-line">
                          <span>Cached input</span>
                          <span class="usage-bar-num">
                            {fmtTok(threadUsage().cacheReadTok)}
                            <Show when={threadUsage().estCacheSavingsMicros > 0}>
                              {" "}· ~{fmtUsd(threadUsage().estCacheSavingsMicros)} saved
                            </Show>
                          </span>
                        </div>
                      </Show>
                      <Show when={threadUsage().cacheWriteTok > 0}>
                        <div class="usage-ws-line">
                          <span>Cache write</span>
                          <span class="usage-bar-num">{fmtTok(threadUsage().cacheWriteTok)}</span>
                        </div>
                      </Show>
                      <Show when={threadUsage().reasoningTok > 0}>
                        <div class="usage-ws-line">
                          <span>Reasoning</span>
                          <span class="usage-bar-num">{fmtTok(threadUsage().reasoningTok)}</span>
                        </div>
                      </Show>
                      <div class="usage-ws-line">
                        <span>Provider</span>
                        <span class="usage-bar-num">
                          {primaryTag()}
                          {composerModel() ? ` · ${composerModel()}` : ""}
                        </span>
                      </div>
                      <Show when={subagents().length > 0}>
                        <div class="usage-ws-line">
                          <span>Subagents ({subagents().length})</span>
                          <span class="usage-bar-num">
                            {fmtTok(threadUsage().subTok)} tok · {fmtUsd(threadUsage().subCost)}
                          </span>
                        </div>
                      </Show>
                      <Show when={props.usageSummary}>
                        {(all) => {
                          const wsKey = run().workspace || "main";
                          const wsBucket = () =>
                            all().by_workspace.find((b) => b.key === wsKey);
                          return (
                            <div class="usage-foot-summary">
                              <Show when={wsBucket()}>
                                {(wb) => (
                                  <div class="usage-ws-line">
                                    <span>Workspace /{wsKey}</span>
                                    <span class="usage-bar-num">
                                      {fmtTok(wb().input_tokens + wb().output_tokens)} · {fmtUsd(wb().cost_micros)}
                                    </span>
                                  </div>
                                )}
                              </Show>
                              <div class="usage-ws-line">
                                <span>All threads ({all().total_runs})</span>
                                <span class="usage-bar-num">
                                  {fmtTok(all().input_tokens + all().output_tokens)} · {fmtUsd(all().cost_micros)}
                                </span>
                              </div>
                            </div>
                          );
                        }}
                      </Show>
                    </div>
                  </Show>
                </div>
              </Show>
              <Show when={isActiveRun()}>
                <button
                  type="button"
                  class="stop-btn"
                  title={`Stop current response (${formatChord(props.keybinds?.stopResponse || "Alt+.")})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOptimisticMsg(null);
                    props.onCancel();
                  }}
                >
                  <span class="stop-sq" />
                  <span>Stop</span>
                </button>
              </Show>
              <Show when={!isActiveRun() || composerText().trim().length > 0 || composerTags().length > 0}>
                <button
                  type="submit"
                  class={`send-btn ${isActiveRun() ? "queue-mode" : ""}`}
                  disabled={!composerText().trim() && composerTags().length === 0}
                  title={(() => {
                    const keyLabel =
                      (props.sendShortcut || loadAppearance().sendShortcut) === "mod-enter"
                        ? "⌘↵"
                        : "Enter";
                    if (!isActiveRun()) return `Send (${keyLabel})`;
                    return followUpMode() === "steer"
                      ? `Interrupt and steer immediately (${keyLabel} · ⌘⇧↵ to queue)`
                      : `Queue message for after current turn (${keyLabel} · ⌘⇧↵ to steer immediately)`;
                  })()}
                >
                  {isActiveRun() ? (followUpMode() === "steer" ? "Steer" : "Queue") : "↑"}
                </button>
              </Show>
            </div>
          </form>
        </div>

      {/* Floating Text-Selection Popover on Assistant Responses */}
      <Show when={selectionPop()}>
        {(pop) => (
          <div
            class="selection-popover"
            style={{ left: `${pop().x}px`, top: `${pop().y}px` }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <button
              type="button"
              title="Insert cited blockquote into composer"
              onClick={() => {
                const cited = `> "${pop().text.replace(/\s+/g, " ").trim()}"\n\n`;
                setComposerText((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${cited}` : cited));
                setSelectionPop(null);
                window.getSelection()?.removeAllRanges();
                focusComposerTextarea();
              }}
            >
              Cite
            </button>
            <button
              type="button"
              title="Ask about this selection in a side chat"
              onClick={() => {
                const excerpt = pop().text;
                setSelectionPop(null);
                window.getSelection()?.removeAllRanges();
                props.onSpawnSideChat(
                  `> "${excerpt.replace(/\s+/g, " ").trim()}"\n\n`,
                  excerpt.slice(0, 3200),
                );
              }}
            >
              Ask in side chat
            </button>
            <button
              type="button"
              title="Read selected text aloud"
              onClick={() => {
                const excerpt = pop().text;
                setSelectionPop(null);
                window.getSelection()?.removeAllRanges();
                speakTextRich(excerpt);
              }}
            >
              Read from here
            </button>
          </div>
        )}
      </Show>
    </article>
  );
}
