import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js";
import { Portal } from "@solidjs/web";
import { WorkspaceMonogram, createSidebarShiftGuard } from "./workspaceVisuals";
import {
  IconCheck,
  IconChevronDown,
  IconClock,
  IconClose,
  IconGrid,
  IconHome,
  IconPlus,
  IconSearch,
  IconSettings,
  IconSidebar,
} from "./icons";
import { cleanPromptText } from "./MentionMenu";
import { formatChord, matchesAction, type KeybindMap } from "./keybinds";
import {
  type OverviewCommandIntent,
  type OverviewNavDirection,
  type OverviewSearchToken,
  type OverviewTileBox,
  type OverviewWorkspaceCandidate,
  applyOverviewSearchSuggestion,
  emptyWsTileKey,
  extractCommittedSearchTokens,
  getOverviewSearchSuggestions,
  jumpOverviewToVisualRow,
  parseOverviewCommand,
  parseOverviewSearchQuery,
  resolveOverviewEscapeAction,
  shouldKeepEmptyOverviewRow,
  stepOverviewSelection,
  toggleOverviewActivePill,
} from "./overviewNav";
import { HOME_WS, isVirtualPaneId } from "./stripState";
import {
  type InterfaceMode,
  normalizeInterfaceMode,
  shouldShowHomeBoardToggle,
  shouldShowPowerNavTools,
} from "./progressiveDisclosure";
import {
  NAV_SCOPE_KEY,
  TILE_JUMP_KEYS,
  classifyRunState,
  filterItemsByScope,
  isItemActiveThread,
  isItemWaitingThread,
  isRunSettled,
  kindBadgeLabel,
  loadNavScope,
  wsDigitForIndex,
  type NavItemKind,
  type NavItemState,
  type NavScopeFilter,
} from "./triageModel";
import type { RunRecord, StripColumn, TerminalInfo } from "./types";

export type { NavItemKind, NavItemState, NavScopeFilter };
export type NavFooterBucket = "active" | "settled" | "snoozed";

export interface NavItem {
  key: string;
  paneId: string;
  colId?: string;
  workspace: string;
  kind: NavItemKind;
  title: string;
  snippet: string;
  state: NavItemState;
  onStrip: boolean;
  isActivePaneInCol?: boolean;
  unread: boolean;
  pinned: boolean;
  run?: RunRecord;
  updatedAt: number;
}

export interface WorkspaceNavigatorProps {
  /** Whether Navigator is pinned open beside the strip */
  pinned: boolean;
  /** Whether Navigator is transiently opened via Cmd+B / mobile menu button */
  transientOpen: boolean;
  /** Whether Navigator is peeking due to left-edge hover */
  hoverPeek: boolean;
  /** Whether Navigator is expanded to 100% Spatial Overview (Alt+O) */
  overview: boolean;
  /** True during the brief shrink-back animation right after closing Overview */
  overviewClosing?: boolean;
  /** Home strip feed scope: live-only vs all open threads across workspaces */
  homeFeedScope?: "live" | "all";
  onToggleHomeFeedScope?: () => void;
  /** Home view mode: scrollable horizontal strip vs live Kanban board */
  homeViewMode?: "strip" | "board";
  onToggleHomeViewMode?: () => void;
  /** Progressive disclosure interface mode (Focused vs Full) */
  interfaceMode?: InterfaceMode;
  /** Alt key held (reveals 0..9 workspace jump badges and peeks sidebar when hidden) */
  altPeek: boolean;
  /** Ctrl key held (reveals 1..9 item jump badges and peeks sidebar when hidden) */
  ctrlPeek: boolean;
  /** Server connection indicator (only shown when disconnected) */
  connected: boolean;
  /** True when the backend restarted with a newer build */
  serverUpdated?: boolean;
  /** Active workspace name */
  activeWorkspace: string;
  /** Ordered workspaces to display */
  workspaces: string[];
  /** Workspace directories map */
  workspaceDirs: Record<string, string>;
  /** Columns per workspace */
  columnsByWs: Record<string, StripColumn[]>;
  /** Focused column ID on active workspace */
  focusedColId: string;
  /** All runs */
  runs: RunRecord[];
  /** Side chat metadata map */
  sideMeta: Record<string, { parentRunId: string; parentTitle: string }>;
  /** Live status overrides */
  liveStatusById: Record<string, string>;
  /** Live activity 1-line hints */
  liveActivityById: Record<string, string>;
  /** Unread run IDs */
  unreadRunIds: Set<string>;
  /** Virtual pane maps for crisp titles/snippets */
  terminalsMap: Record<string, TerminalInfo>;
  filesPanesMap: Record<string, { dir: string; initialPath?: string; initialLine?: number }>;
  diffPanesMap: Record<string, { dir: string }>;
  prPanesMap: Record<string, { dir: string; pr: { number: number | string; title?: string; repo?: string } }>;
  previewPanesMap: Record<string, { url: string }>;
  imagePanesMap: Record<string, { url: string; name: string }>;
  /** Global triage counts (honest — excludes background running) */
  waitingCount: number;
  runningCount: number;
  settledCount: number;
  snoozedCount: number;
  /** Optional machine switcher label when connected/paired with remotes */
  machineLabel?: string;
  onOpenMachineMenu?: () => void;
  /** True when the OS Keep-Awake inhibitor is actively preventing idle sleep */
  keepAwakeActive?: boolean;
  /** Detected listening localhost dev servers */
  livePorts?: Array<{ port: number; label: string; url: string }>;
  onOpenPreviewUrl?: (url: string) => void;
  /** Called when a user drops a folder onto the sidebar */
  onDropFolder?: (pathOrName: string, isAbsolutePath: boolean) => void;
  /** Hover lifecycle callbacks */
  onHoverEnter: () => void;
  onHoverLeave: () => void;
  /** Actions */
  onTogglePin: () => void;
  onCloseTransient: () => void;
  onToggleOverview: () => void;
  onCloseOverview: () => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
  onJumpAttention: () => void;
  onSelectWorkspace: (ws: string) => void;
  onSelectItem: (item: NavItem) => void;
  onPrefetchRun: (runId: string) => void;
  onNewChatInWorkspace: (ws: string) => void;
  onNewWorkspace: () => void;
  onSettleRun: (runId: string) => void;
  onSnoozeRun: (run: RunRecord) => void;
  onWakeSnoozedRun: (runId: string) => void;
  onReopenRun: (run: RunRecord) => void;
  onDeleteRun?: (runId: string) => void;
  onClosePane: (colId: string, paneId: string, ws: string) => void;
  onSweepWorkspace: (ws: string) => void;
  onRenameWorkspace?: (ws: string, nextName: string) => void;
  onRenameRun?: (runId: string, nextTitle: string) => void;
  onMoveWorkspaceOrder?: (ws: string, delta: -1 | 1) => void;
  onRegisterStartRenameWs?: (fn: (ws: string) => void) => void;
  onRegisterStartRenameRun?: (fn: (runId: string, currentTitle?: string) => void) => void;
  onWorkspaceContextMenu?: (e: MouseEvent, ws: string) => void;
  onItemContextMenu?: (e: MouseEvent, item: NavItem) => void;
  onStartItemDrag?: (e: PointerEvent, item: NavItem, source: "overview" | "sidebar") => void;
  onStartWorkspaceDrag?: (e: PointerEvent, ws: string, source: "overview" | "sidebar") => void;
  dropTargetWs?: string;
  dropTargetCol?: string;
  draggingWs?: string | null;
  dropWsTarget?: { ws: string; pos: "before" | "after" } | null;
  onBindScrollContainer?: (kind: "overview" | "sidebar", el: HTMLDivElement | undefined) => void;
  keybinds?: KeybindMap;
  /** Tools menu actions */
  onOpenPrs: () => void;
  onOpenDiff: () => void;
  onOpenIssues: () => void;
  onOpenUsage: () => void;
  onOpenDevices: () => void;
  onOpenConnect: () => void;
  onOpenShortcuts: () => void;
  /** Register Ctrl+1..9 jump callback */
  onRegisterJumpIndex?: (fn: (idx1Based: number) => boolean) => void;
  /** Register callback to toggle Active-only thread scope from Command Palette */
  onRegisterToggleActiveScope?: (fn: () => NavScopeFilter) => void;
  /** Optional notification callback when scope toggles via keyboard while Navigator is hidden */
  onScopeNotify?: (scope: NavScopeFilter) => void;
  /** Keep parent aware of current scope filter for subtle hidden-Navigator indicator */
  onScopeChange?: (scope: NavScopeFilter) => void;
}

const OVERVIEW_DENSITY_KEY = "duet.ui.ovDensity";
const COLLAPSED_WS_KEY = "duet.ui.navCollapsedWs";

function safeGet(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {}
}

function loadCollapsedSet(): Set<string> {
  try {
    const raw = safeGet(COLLAPSED_WS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function runDisplayTitle(r: RunRecord): string {
  const t = (r.title || "").trim();
  if (t) return t;
  const cleaned = cleanPromptText(r.prompt || "", "").trim();
  if (cleaned) return cleaned.slice(0, 72);
  return "Untitled thread";
}

function formatShortTime(ts: number): string {
  if (!ts || ts <= 0) return "";
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (sameDay) return `Today ${hh}:${mm}`;
  const mon = d.toLocaleString(undefined, { month: "short" });
  return `${mon} ${d.getDate()} ${hh}:${mm}`;
}

function NavStatePill(props: { state: NavItemState }) {
  return (
    <Show when={props.state}>
      <span class={`nav-state-pill st-${props.state}`}>
        <Show when={props.state === "working"}>
          <span class="nav-spin-dot" aria-hidden="true" />
        </Show>
        <span>{props.state}</span>
      </span>
    </Show>
  );
}

function NavKindPill(props: { kind: NavItemKind; alwaysShow?: boolean }) {
  return (
    <Show when={props.alwaysShow || props.kind !== "chat"}>
      <span class={`nav-kind-pill k-${props.kind}`}>{kindBadgeLabel(props.kind)}</span>
    </Show>
  );
}

export function WorkspaceNavigator(props: WorkspaceNavigatorProps) {
  const [footerBucket, setFooterBucket] = createSignal<NavFooterBucket>("active");
  const [navScope, setNavScope] = createSignal<NavScopeFilter>(loadNavScope());
  const [toolsOpen, setToolsOpen] = createSignal(false);
  const [portsOpen, setPortsOpen] = createSignal(false);
  const [portsFade, setPortsFade] = createSignal<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const [moreToolsOpen, setMoreToolsOpen] = createSignal(false);
  const [folderDropActive, setFolderDropActive] = createSignal(false);
  const interfaceMode = () => normalizeInterfaceMode(props.interfaceMode);
  const showHomeBoardPill = () =>
    shouldShowHomeBoardToggle({
      mode: interfaceMode(),
      homeViewMode: props.homeViewMode,
    });
  const showPowerTools = () =>
    shouldShowPowerNavTools({
      mode: interfaceMode(),
      hasRemotes: Boolean(props.machineLabel),
      expanded: moreToolsOpen(),
    });
  const [collapsedWs, setCollapsedWs] = createSignal<Set<string>>(loadCollapsedSet());

  const updateNavScope = (next: NavScopeFilter) => {
    setNavScope(next);
    safeSet(NAV_SCOPE_KEY, next);
  };

  createEffect(
    () => navScope(),
    (scope) => {
      props.onScopeChange?.(scope);
    },
  );

  // Overview state
  const [ovQuery, setOvQuery] = createSignal("");
  const [ovFilterTokens, setOvFilterTokens] = createSignal<OverviewSearchToken[]>([]);
  const [ovSearchFocused, setOvSearchFocused] = createSignal(false);

  const toggleOverviewActiveFilter = (): NavScopeFilter => {
    const committed = extractCommittedSearchTokens(`${ovQuery()} `, ovFilterTokens());
    const { nextTokens, isActive } = toggleOverviewActivePill(committed.tokens);
    setOvFilterTokens(nextTokens);
    if (committed.remainingText.trim() !== ovQuery().trim()) {
      setOvQuery(committed.remainingText.trimEnd());
    }
    return isActive ? "active" : "all";
  };
  const [ovSuggestIdx, setOvSuggestIdx] = createSignal(0);
  const [ovMinimized, setOvMinimized] = createSignal(safeGet(OVERVIEW_DENSITY_KEY) !== "cards");
  const [ovSelectedKey, setOvSelectedKey] = createSignal<string>("");
  const [ovJumpRowWs, setOvJumpRowWs] = createSignal<string | null>(null);
  const [ovCountStr, setOvCountStr] = createSignal("");
  const [ovCmdOpen, setOvCmdOpen] = createSignal(false);
  const [ovCmdText, setOvCmdText] = createSignal("");
  const [ovCmdIdx, setOvCmdIdx] = createSignal(0);

  let ovSearchRef: HTMLInputElement | undefined;
  let ovCmdRef: HTMLInputElement | undefined;
  let ovMatrixRef: HTMLDivElement | undefined;
  let ovPreferredX: number | null = null;
  let ovKeyNavUntil = 0;
  let ovLastGPressAt = 0;
  let toolsAnchorRef: HTMLDivElement | undefined;
  let portsAnchorRef: HTMLDivElement | undefined;
  let portsListRef: HTMLDivElement | undefined;
  let sidebarScrollRef: HTMLDivElement | undefined;

  const syncPortsFade = () => {
    const el = portsListRef;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setPortsFade((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  };
  const shiftGuard = createSidebarShiftGuard();

  // Floating Thread Hover Preview Card state (240ms intent delay, zero layout shift)
  const [hoverCard, setHoverCard] = createSignal<{
    item: NavItem;
    top: number;
    left: number;
  } | null>(null);
  let hoverCardTimer: number | null = null;
  const clearHoverCard = () => {
    if (hoverCardTimer !== null) {
      window.clearTimeout(hoverCardTimer);
      hoverCardTimer = null;
    }
    if (hoverCard() !== null) setHoverCard(null);
  };
  onCleanup(clearHoverCard);

  const scheduleHoverCard = (item: NavItem, el: HTMLElement) => {
    if (props.overview || !item.run) {
      clearHoverCard();
      return;
    }
    if (hoverCardTimer !== null) window.clearTimeout(hoverCardTimer);
    hoverCardTimer = window.setTimeout(() => {
      hoverCardTimer = null;
      if (!el.isConnected || props.overview) return;
      const rect = el.getBoundingClientRect();
      const cardH = 148;
      const maxTop = Math.max(12, window.innerHeight - cardH - 14);
      const clampedTop = Math.max(12, Math.min(rect.top - 6, maxTop));
      const left = Math.min(rect.right + 10, Math.max(16, window.innerWidth - 310));
      setHoverCard({ item, top: clampedTop, left });
    }, 240);
  };

  const isDevInstance = (() => {
    try {
      if (import.meta.env.DEV) return true;
      const port = typeof window !== "undefined" ? window.location.port : "";
      return Boolean(port && port !== "4321" && port !== "80" && port !== "443");
    } catch {
      return false;
    }
  })();

  const formatHoverAgo = (ts: number): string => {
    if (!ts || ts <= 0) return "";
    const secs = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (secs < 60) return "just now";
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  };

  const [ovSettled, setOvSettled] = createSignal(false);

  const isOverlayPeek = createMemo(
    () => !props.overview && !props.pinned && (props.transientOpen || props.hoverPeek || props.altPeek || props.ctrlPeek),
  );
  const hasVisibleSidebar = createMemo(
    () => props.pinned || props.transientOpen || props.hoverPeek || props.altPeek || props.ctrlPeek,
  );
  const isNavVisible = createMemo(
    () => props.overview || Boolean(props.overviewClosing) || hasVisibleSidebar(),
  );
  // Keep the sidebar layer mounted (zero unmount/scroll-reset flicker) during the 120ms expand morph
  // when opening Overview from an already-visible sidebar (Ctrl+B pinned or Alt+A / peek), then unmount.
  const showSidebarLayer = createMemo(
    () =>
      (!props.overview && (!props.overviewClosing || hasVisibleSidebar())) ||
      (props.overview && !ovSettled() && hasVisibleSidebar()),
  );
  const showOverviewLayer = createMemo(() => props.overview || Boolean(props.overviewClosing));

  // Track vertical positions of sidebar rows to suppress misclicks when background updates shift rows
  // (skipped while sidebar is hidden/closed or overview is open to avoid offscreen DOM layout reads).
  createEffect(
    () => [hasVisibleSidebar(), props.overview, props.runs, props.workspaces, navScope(), collapsedWs().size] as const,
    ([sidebarVisible, isOverview]) => {
      if (!sidebarVisible || isOverview) return;
      queueMicrotask(() => {
        if (!hasVisibleSidebar() || props.overview) return;
        if (!sidebarScrollRef || !sidebarScrollRef.isConnected) return;
        const tops = new Map<string, number>();
        const scrollTop = sidebarScrollRef.scrollTop;
        sidebarScrollRef.querySelectorAll<HTMLElement>("[data-nav-item-key]").forEach((row) => {
          const k = row.getAttribute("data-nav-item-key");
          if (k) tops.set(k, row.getBoundingClientRect().top + scrollTop);
        });
        shiftGuard.recordPositions(tops);
      });
    },
  );

  // Dismiss Tools popover on outside pointerdown, Escape, or when Navigator hides
  createEffect(
    () => [toolsOpen(), isNavVisible()] as const,
    ([open, vis]) => {
      if (open && !vis) {
        setToolsOpen(false);
        return;
      }
      if (!open) return;
      const onPtrDown = (e: PointerEvent) => {
        if (e.target instanceof Node && toolsAnchorRef?.contains(e.target)) return;
        setToolsOpen(false);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setToolsOpen(false);
        }
      };
      window.addEventListener("pointerdown", onPtrDown, true);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("pointerdown", onPtrDown, true);
        window.removeEventListener("keydown", onKey, true);
      };
    },
  );

  // Dismiss Live Ports popover on outside pointerdown, Escape, or when Navigator hides
  createEffect(
    () => [portsOpen(), isNavVisible(), props.livePorts?.length ?? 0] as const,
    ([open, vis, count]) => {
      if (open && (!vis || count === 0)) {
        setPortsOpen(false);
        return;
      }
      if (!open) return;
      const onPtrDown = (e: PointerEvent) => {
        if (e.target instanceof Node && portsAnchorRef?.contains(e.target)) return;
        setPortsOpen(false);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setPortsOpen(false);
        }
      };
      window.addEventListener("pointerdown", onPtrDown, true);
      window.addEventListener("keydown", onKey, true);
      return () => {
        window.removeEventListener("pointerdown", onPtrDown, true);
        window.removeEventListener("keydown", onKey, true);
      };
    },
  );

  // Keep Live Ports scroll-fade edges in sync with port list & viewport width
  createEffect(
    () => [props.livePorts?.length ?? 0, isNavVisible()] as const,
    () => {
      const raf = window.requestAnimationFrame(syncPortsFade);
      const onResize = () => syncPortsFade();
      window.addEventListener("resize", onResize, { passive: true });
      return () => {
        window.cancelAnimationFrame(raf);
        window.removeEventListener("resize", onResize);
      };
    },
  );

  const runsById = createMemo(() => {
    const map = new Map<string, RunRecord>();
    for (const r of props.runs) map.set(r.id, r);
    return map;
  });

  const toggleWsCollapsed = (ws: string) => {
    setCollapsedWs((prev) => {
      const next = new Set(prev);
      if (next.has(ws)) next.delete(ws);
      else next.add(ws);
      safeSet(COLLAPSED_WS_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const toggleOvDensity = () => {
    setOvMinimized((v) => {
      const next = !v;
      safeSet(OVERVIEW_DENSITY_KEY, next ? "minimized" : "cards");
      return next;
    });
  };

  const [confirmDeleteRunId, setConfirmDeleteRunId] = createSignal("");

  // Build unified single-source-of-truth items grouped by workspace.
  // Gated on isNavVisible() in the reactive memo so streaming run updates do zero work
  // while Navigator is hidden, while buildItemsByWs() can still be called on demand for
  // instant Ctrl+1..9 jumps even before numbers are visible.
  const buildItemsByWs = (): Map<string, NavItem[]> => {
    const out = new Map<string, NavItem[]>();
    const now = Date.now();
    const rMap = runsById();

    // Pre-bucket active non-subagent runs by workspace once: O(R)
    const activeRunsByWs = new Map<string, RunRecord[]>();
    for (const r of props.runs) {
      if (isRunSettled(r)) continue;
      if (r.snoozed_until && r.snoozed_until > now) continue;
      if (r.thread_kind === "subagent") continue;
      const rws = r.workspace || "main";
      let bucket = activeRunsByWs.get(rws);
      if (!bucket) {
        bucket = [];
        activeRunsByWs.set(rws, bucket);
      }
      bucket.push(r);
    }

    for (const ws of props.workspaces) {
      const list: NavItem[] = [];
      const seenRunIds = new Set<string>();
      const cols = props.columnsByWs[ws] ?? [];

      // 1) Strip columns in exact left-to-right Niri order
      for (const col of cols) {
        const activePaneIdx = col.activePane ?? 0;
        for (let pi = 0; pi < col.runIds.length; pi++) {
          const paneId = col.runIds[pi];
          const isActivePaneInCol = pi === activePaneIdx;
          if (!isVirtualPaneId(paneId)) {
            const run = rMap.get(paneId);
            if (!run) continue;
            if (isRunSettled(run)) continue;
            if (run.snoozed_until && run.snoozed_until > now) continue;
            seenRunIds.add(run.id);
            const isSide = Boolean(props.sideMeta[run.id]) || run.thread_kind === "side";
            const unread = props.unreadRunIds.has(run.id);
            const st = classifyRunState(run, props.liveStatusById[run.id], unread);
            const hint = cleanPromptText(run.prompt || "", "").slice(0, 96);
            list.push({
              key: `${ws}::${paneId}`,
              paneId,
              colId: col.id,
              workspace: ws,
              kind: isSide ? "side" : "chat",
              title: runDisplayTitle(run),
              snippet: hint,
              state: st,
              onStrip: true,
              isActivePaneInCol,
              unread,
              pinned: Boolean(run.pinned),
              run,
              updatedAt: run.updated_at || run.created_at || 0,
            });
          } else if (paneId.startsWith("term-")) {
            const t = props.terminalsMap[paneId];
            const shell = t?.shell ? t.shell.split("/").pop() || "shell" : "shell";
            const cwd = t?.cwd || props.workspaceDirs[ws] || "";
            const folder = cwd ? cwd.split("/").filter(Boolean).pop() || cwd : ws;
            list.push({
              key: `${ws}::${paneId}`,
              paneId,
              colId: col.id,
              workspace: ws,
              kind: "term",
              title: `${shell} · ${folder}`,
              snippet: cwd || "Interactive terminal",
              state: t && !t.exited ? "working" : "",
              onStrip: true,
              isActivePaneInCol,
              unread: false,
              pinned: false,
              updatedAt: now,
            });
          } else if (paneId.startsWith("files-")) {
            const f = props.filesPanesMap[paneId];
            const label = f?.initialPath ? f.initialPath.split("/").pop() || "Files" : "Files";
            list.push({
              key: `${ws}::${paneId}`,
              paneId,
              colId: col.id,
              workspace: ws,
              kind: "files",
              title: label,
              snippet: f?.initialPath || f?.dir || "Repo files",
              state: "",
              onStrip: true,
              isActivePaneInCol,
              unread: false,
              pinned: false,
              updatedAt: now,
            });
          } else if (paneId.startsWith("diff-") || paneId.startsWith("pr-")) {
            const pr = props.prPanesMap[paneId];
            const diff = props.diffPanesMap[paneId];
            list.push({
              key: `${ws}::${paneId}`,
              paneId,
              colId: col.id,
              workspace: ws,
              kind: "diff",
              title: pr ? `PR #${pr.pr.number}${pr.pr.title ? ` ${pr.pr.title}` : ""}` : "Git Diff",
              snippet: pr ? pr.dir : diff?.dir || "Working tree changes",
              state: "",
              onStrip: true,
              isActivePaneInCol,
              unread: false,
              pinned: false,
              updatedAt: now,
            });
          } else if (paneId.startsWith("preview-")) {
            const p = props.previewPanesMap[paneId];
            list.push({
              key: `${ws}::${paneId}`,
              paneId,
              colId: col.id,
              workspace: ws,
              kind: "web",
              title: p?.url ? p.url.replace(/^https?:\/\//, "") : "Dev Preview",
              snippet: p?.url || "Live preview browser",
              state: "",
              onStrip: true,
              isActivePaneInCol,
              unread: false,
              pinned: false,
              updatedAt: now,
            });
          } else if (paneId.startsWith("computer-")) {
            list.push({
              key: `${ws}::${paneId}`,
              paneId,
              colId: col.id,
              workspace: ws,
              kind: "screen",
              title: "Desktop Screen",
              snippet: "Computer use studio",
              state: "",
              onStrip: true,
              isActivePaneInCol,
              unread: false,
              pinned: false,
              updatedAt: now,
            });
          } else if (paneId.startsWith("device-")) {
            list.push({
              key: `${ws}::${paneId}`,
              paneId,
              colId: col.id,
              workspace: ws,
              kind: "screen",
              title: "Device Hub",
              snippet: "Connected mobile devices & emulators",
              state: "",
              onStrip: true,
              isActivePaneInCol,
              unread: false,
              pinned: false,
              updatedAt: now,
            });
          } else if (paneId.startsWith("img-")) {
            const img = props.imagePanesMap[paneId];
            list.push({
              key: `${ws}::${paneId}`,
              paneId,
              colId: col.id,
              workspace: ws,
              kind: "img",
              title: img?.name || "Image",
              snippet: img?.url || "Image preview",
              state: "",
              onStrip: true,
              isActivePaneInCol,
              unread: false,
              pinned: false,
              updatedAt: now,
            });
          } else if (paneId.startsWith("draft-")) {
            list.push({
              key: `${ws}::${paneId}`,
              paneId,
              colId: col.id,
              workspace: ws,
              kind: "chat",
              title: "New chat",
              snippet: "Draft composer",
              state: "",
              onStrip: true,
              isActivePaneInCol,
              unread: false,
              pinned: false,
              updatedAt: now,
            });
          }
        }
      }

      // 2) Active off-strip runs belonging to this workspace (skip duplicates, settled, snoozed, parked, subagents)
      if (ws !== HOME_WS) {
        const wsBucket = activeRunsByWs.get(ws);
        if (wsBucket && wsBucket.length > 0) {
          const offStrip = wsBucket
            .filter((r) => !seenRunIds.has(r.id))
            .sort((a, b) => (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0));

          for (const run of offStrip) {
            const isSide = Boolean(props.sideMeta[run.id]) || run.thread_kind === "side";
            const unread = props.unreadRunIds.has(run.id);
            const st = classifyRunState(run, props.liveStatusById[run.id], unread);
            const hint = cleanPromptText(run.prompt || "", "").slice(0, 96);
            list.push({
              key: `${ws}::${run.id}`,
              paneId: run.id,
              workspace: ws,
              kind: isSide ? "side" : "chat",
              title: runDisplayTitle(run),
              snippet: hint,
              state: st,
              onStrip: false,
              unread,
              pinned: Boolean(run.pinned),
              run,
              updatedAt: run.updated_at || run.created_at || 0,
            });
          }
        }
      }

      out.set(ws, list);
    }
    return out;
  };

  const itemsByWs = createMemo(() => {
    if (!isNavVisible()) return new Map<string, NavItem[]>();
    return buildItemsByWs();
  });

  // Compute focus state directly against props.focusedColId / activeWorkspace so
  // switching focus never rebuilds itemsByWs() or every NavItem object.
  const focusedLiveRunId = createMemo(() =>
    props.activeWorkspace === HOME_WS && props.focusedColId.startsWith("live-")
      ? props.focusedColId.slice(5)
      : "",
  );
  const isItemFocused = (item: NavItem): boolean => {
    if (
      item.onStrip &&
      item.workspace === props.activeWorkspace &&
      item.colId === props.focusedColId &&
      item.isActivePaneInCol
    ) {
      return true;
    }
    const liveRid = focusedLiveRunId();
    return liveRid.length > 0 && item.paneId === liveRid;
  };

  const [renamingWs, setRenamingWs] = createSignal<string | null>(null);
  const [renameWsDraft, setRenameWsDraft] = createSignal("");
  let wsRenameCancelled = false;

  const startRenameWs = (ws: string) => {
    if (ws === HOME_WS || !props.onRenameWorkspace) return;
    wsRenameCancelled = false;
    setRenamingWs(ws);
    setRenameWsDraft(ws);
  };

  const commitRenameWs = () => {
    const cur = renamingWs();
    if (!cur) return;
    setRenamingWs(null);
    if (wsRenameCancelled) {
      wsRenameCancelled = false;
      return;
    }
    const next = renameWsDraft().trim();
    if (next && next !== cur) {
      props.onRenameWorkspace?.(cur, next);
    }
  };

  const [renamingRunId, setRenamingRunId] = createSignal<string | null>(null);
  const [renameRunDraft, setRenameRunDraft] = createSignal("");
  let renameRunOrigTitle = "";
  let runRenameCancelled = false;

  const startRenameRun = (runId: string, currentTitle?: string) => {
    if (!runId || !props.onRenameRun) return;
    const rec = props.runs.find((r) => r.id === runId);
    const initial = (currentTitle ?? (rec ? runDisplayTitle(rec) : "")).trim();
    runRenameCancelled = false;
    renameRunOrigTitle = initial;
    setRenamingRunId(runId);
    setRenameRunDraft(initial);
  };

  const commitRenameRun = (overrideValue?: string) => {
    const cur = renamingRunId();
    if (!cur) return;
    setRenamingRunId(null);
    if (runRenameCancelled) {
      runRenameCancelled = false;
      return;
    }
    const next = (overrideValue ?? renameRunDraft()).trim();
    if (next && next !== renameRunOrigTitle) {
      props.onRenameRun?.(cur, next);
    }
  };

  createEffect(
    () => props.onRegisterStartRenameWs,
    (register) => {
      register?.(startRenameWs);
    },
  );

  createEffect(
    () => props.onRegisterStartRenameRun,
    (register) => {
      register?.(startRenameRun);
    },
  );

  const filterItemsForScope = (items: NavItem[], scope: NavScopeFilter): NavItem[] =>
    filterItemsByScope(items, scope);

  const computeJumpItems = (map: Map<string, NavItem[]>): NavItem[] => {
    const scope = navScope();
    const collapsed = collapsedWs();
    const flat: NavItem[] = [];
    for (const ws of props.workspaces) {
      if (scope === "all" && collapsed.has(ws)) continue;
      const items = filterItemsForScope(map.get(ws) ?? [], scope);
      for (const item of items) flat.push(item);
    }
    return flat;
  };

  // Flat visible list for sidebar Ctrl+1..9 jumps
  const sidebarJumpItems = createMemo(() => computeJumpItems(itemsByWs()));

  createEffect(
    () => props.onRegisterJumpIndex,
    (register) => {
      register?.((idx1Based: number) => {
        const list = isNavVisible() ? sidebarJumpItems() : computeJumpItems(buildItemsByWs());
        const target = list[idx1Based - 1];
        if (!target) return false;
        props.onSelectItem(target);
        return true;
      });
    },
  );

  createEffect(
    () => props.onRegisterToggleActiveScope,
    (register) => {
      register?.(() => {
        if (props.overview) {
          return toggleOverviewActiveFilter();
        }
        setFooterBucket("active");
        const next: NavScopeFilter = navScope() === "active" ? "all" : "active";
        updateNavScope(next);
        return next;
      });
    },
  );

  // Overview & sidebar counts
  const allItemsFlat = createMemo(() => {
    const map = itemsByWs();
    const out: NavItem[] = [];
    for (const ws of props.workspaces) {
      const items = map.get(ws) ?? [];
      for (const it of items) out.push(it);
    }
    return out;
  });

  const activeThreadCount = createMemo(() => {
    let n = 0;
    for (const it of allItemsFlat()) {
      if (isItemActiveThread(it)) n += 1;
    }
    return n;
  });

  const waitingThreadCount = createMemo(() => {
    let n = 0;
    for (const it of allItemsFlat()) {
      if (isItemWaitingThread(it)) n += 1;
    }
    return n;
  });

  const ovStateCounts = createMemo(() => {
    const counts: Record<string, number> = {
      all: 0,
      active: 0,
      input: 0,
      working: 0,
      done: 0,
      failed: 0,
      limited: 0,
      woke: 0,
    };
    for (const it of allItemsFlat()) {
      counts.all += 1;
      if (isItemActiveThread(it)) counts.active += 1;
      if (it.state && it.state in counts) counts[it.state] += 1;
    }
    return counts;
  });

  const ovKindCounts = createMemo(() => {
    const counts: Record<string, number> = {
      chat: 0,
      side: 0,
      term: 0,
      files: 0,
      diff: 0,
      web: 0,
      screen: 0,
      img: 0,
    };
    for (const it of allItemsFlat()) {
      if (it.kind in counts) counts[it.kind] += 1;
    }
    return counts;
  });

  const ovParsedSearch = createMemo(() => parseOverviewSearchQuery(ovQuery(), ovFilterTokens()));

  const ovFilteredRows = createMemo(() => {
    const parsed = ovParsedSearch();
    const q = parsed.text;
    const stFilters = parsed.states;
    const kFilters = parsed.kinds;
    const wsFilters = parsed.workspaces;
    const map = itemsByWs();
    const hasFilter = Boolean(q || parsed.hasStructuredFilter);

    const rows: Array<{ ws: string; digit: number | null; items: NavItem[] }> = [];
    const hasHomeFirst = props.workspaces[0] === HOME_WS;

    props.workspaces.forEach((ws, idx) => {
      const digit = hasHomeFirst
        ? idx <= 9
          ? idx
          : null
        : idx < 9
          ? idx + 1
          : null;
      const raw = map.get(ws) ?? [];
      const wsLabel = ws === HOME_WS ? "home" : ws.toLowerCase();
      if (wsFilters.length > 0 && !wsFilters.some((wf) => wsLabel.includes(wf))) {
        return;
      }
      const wsMatchesQuery = q ? wsLabel.includes(q) : false;
      const filtered = raw.filter((item) => {
        if (stFilters.length > 0) {
          const stOk = stFilters.some((st) => {
            if (st === "active") return isItemActiveThread(item);
            if (st === "input") return item.state === "input" || item.state === "woke";
            return item.state === st;
          });
          if (!stOk) return false;
        }
        if (kFilters.length > 0 && !kFilters.includes(item.kind)) return false;
        if (q && !wsMatchesQuery) {
          const hay = `${item.title} ${item.snippet} ${item.workspace} ${kindBadgeLabel(item.kind)} ${item.state}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      if (
        hasFilter &&
        filtered.length === 0 &&
        !shouldKeepEmptyOverviewRow(
          wsLabel,
          q,
          stFilters.length > 0 ? stFilters[0] : "all",
          kFilters.length > 0 ? kFilters[0] : "all",
          wsFilters,
        )
      ) {
        return;
      }
      rows.push({ ws, digit, items: filtered });
    });

    return rows;
  });

  type OvSelectableEntry =
    | { kind: "item"; key: string; workspace: string; item: NavItem }
    | { kind: "empty_ws"; key: string; workspace: string };

  const ovSelectableEntries = createMemo<OvSelectableEntry[]>(() => {
    const out: OvSelectableEntry[] = [];
    for (const row of ovFilteredRows()) {
      if (row.items.length > 0) {
        for (const it of row.items) {
          out.push({ kind: "item", key: it.key, workspace: row.ws, item: it });
        }
      } else {
        out.push({ kind: "empty_ws", key: emptyWsTileKey(row.ws), workspace: row.ws });
      }
    }
    return out;
  });

  const ovSelectedRowIdx = createMemo(() => {
    const sel = ovSelectedKey();
    const rows = ovFilteredRows();
    const idx = rows.findIndex((r) =>
      r.items.length > 0
        ? r.items.some((it) => it.key === sel)
        : emptyWsTileKey(r.ws) === sel,
    );
    return idx >= 0 ? idx : 0;
  });

  const ovWorkspaceCandidates = createMemo<OverviewWorkspaceCandidate[]>(() => {
    const map = itemsByWs();
    const hasHomeFirst = props.workspaces[0] === HOME_WS;
    return props.workspaces.map((ws, idx) => ({
      ws,
      label: ws === HOME_WS ? "Home" : ws,
      rowNumber: idx + 1,
      digit: hasHomeFirst ? (idx <= 9 ? idx : null) : idx < 9 ? idx + 1 : null,
      itemCount: (map.get(ws) ?? []).length,
    }));
  });

  const ovSearchSuggestions = createMemo(() =>
    getOverviewSearchSuggestions(ovQuery(), {
      stateCounts: ovStateCounts(),
      kindCounts: ovKindCounts(),
      workspaces: ovWorkspaceCandidates(),
    }),
  );

  const handleOvSearchInput = (raw: string) => {
    setOvJumpRowWs(null);
    setOvSuggestIdx(0);
    const { tokens, remainingText } = extractCommittedSearchTokens(raw, ovFilterTokens());
    if (tokens.length !== ovFilterTokens().length) {
      setOvFilterTokens(tokens);
    }
    setOvQuery(remainingText);
  };

  const applySearchSuggestion = (insert: string) => {
    setOvJumpRowWs(null);
    const applied = applyOverviewSearchSuggestion(ovQuery(), insert);
    const { tokens, remainingText } = extractCommittedSearchTokens(applied, ovFilterTokens());
    setOvFilterTokens(tokens);
    setOvQuery(remainingText);
    setOvSuggestIdx(0);
    queueMicrotask(() => {
      ovSearchRef?.focus();
      const len = ovSearchRef?.value.length ?? 0;
      ovSearchRef?.setSelectionRange(len, len);
    });
  };

  const ovCmdIntent = createMemo<OverviewCommandIntent>(() =>
    parseOverviewCommand(ovCmdText(), ovWorkspaceCandidates()),
  );

  const ovCmdMatches = createMemo(() => {
    const intent = ovCmdIntent();
    return intent.kind === "goto_ws" || intent.kind === "new_chat" ? intent.matches : [];
  });

  const ovCmdVisibleMatches = createMemo(() => {
    const all = ovCmdMatches();
    const maxVisible = 8;
    if (all.length <= maxVisible) return all.map((m, absIdx) => ({ m, absIdx }));
    const cur = Math.min(ovCmdIdx(), all.length - 1);
    const start = Math.max(0, Math.min(all.length - maxVisible, cur - Math.floor(maxVisible / 2)));
    return all.slice(start, start + maxVisible).map((m, i) => ({ m, absIdx: start + i }));
  });

  const executeOvCommand = (overrideWs?: string) => {
    const intent = ovCmdIntent();
    setOvCmdOpen(false);
    setOvCmdText("");
    setOvCmdIdx(0);
    setOvCountStr("");
    if (intent.kind === "close") {
      props.onCloseOverview();
      return;
    }
    if (intent.kind === "toggle_density") {
      toggleOvDensity();
      return;
    }
    if (intent.kind === "new_chat") {
      const targetWs =
        overrideWs ||
        intent.matches[Math.min(ovCmdIdx(), Math.max(0, intent.matches.length - 1))]?.ws ||
        ovFilteredRows()[ovSelectedRowIdx()]?.ws ||
        props.activeWorkspace;
      if (targetWs) {
        props.onNewChatInWorkspace(targetWs);
        props.onCloseOverview();
      }
      return;
    }
    const targetWs =
      overrideWs ||
      intent.matches[Math.min(ovCmdIdx(), Math.max(0, intent.matches.length - 1))]?.ws;
    if (targetWs) {
      props.onSelectWorkspace(targetWs);
      props.onCloseOverview();
    }
  };

  // Reset when opening Overview; start in Vim Normal mode (search unfocused) so
  // hjkl / 5j / gg / G / : / Alt+0-9 work immediately and `/` focuses the filter.
  createEffect(
    () => props.overview,
    (isOv) => {
      if (isOv) {
        setFooterBucket("active");
        setToolsOpen(false);
        setPortsOpen(false);
        setOvJumpRowWs(null);
        setOvCountStr("");
        setOvCmdOpen(false);
        setOvCmdText("");
        setOvCmdIdx(0);
        ovPreferredX = null;
        ovLastGPressAt = 0;
        const focused = allItemsFlat().find((x) => isItemFocused(x));
        const entries = ovSelectableEntries();
        const activeEmptyKey = emptyWsTileKey(props.activeWorkspace);
        const activeEmpty = entries.find((e) => e.key === activeEmptyKey);
        setOvSelectedKey(focused?.key ?? activeEmpty?.key ?? entries[0]?.key ?? "");
        const ae = document.activeElement;
        if (ae instanceof HTMLElement && ae !== ovSearchRef) {
          ae.blur();
        }
        // Unmount the fading-out sidebar layer once the expand cross-fade finishes.
        if (hasVisibleSidebar()) {
          const t = window.setTimeout(() => setOvSettled(true), 120);
          return () => window.clearTimeout(t);
        }
        setOvSettled(true);
      } else {
        setOvSettled(false);
        setOvJumpRowWs(null);
        setOvCountStr("");
        setOvCmdOpen(false);
        setOvCmdText("");
        setOvCmdIdx(0);
        ovPreferredX = null;
        ovLastGPressAt = 0;
      }
    },
  );

  // Clear Overview search only after the shrink-back animation finishes
  // so closing Overview never flashes unfiltered items mid-shrink.
  createEffect(
    () => [props.overview, Boolean(props.overviewClosing)] as const,
    ([isOv, isClosing]) => {
      if (!isOv && !isClosing) {
        setOvQuery("");
        setOvFilterTokens([]);
        setOvSearchFocused(false);
        setOvSuggestIdx(0);
      }
    },
  );

  // Keep selected item valid as filters narrow (gated on props.overview so closed Overview never tracks)
  createEffect(
    () => (props.overview ? ovSelectableEntries() : null),
    (entries) => {
      if (!entries) return;
      if (entries.length === 0) {
        setOvSelectedKey("");
        return;
      }
      const cur = ovSelectedKey();
      if (!entries.some((x) => x.key === cur)) {
        ovPreferredX = null;
        setOvSelectedKey(entries[0].key);
      }
    },
  );

  // Overview keyboard handler: Enter jump, Arrow nav, Alt+M toggle density, Vimium row->tile quick-jump
  createEffect(
    () => props.overview,
    (isOv) => {
      if (!isOv) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (!props.overview) return;
        // Never hijack keyboard events when a modal, dialog, command palette, or context menu is open above Overview
        if (
          document.querySelector(
            '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .glass-menu',
          )
        ) {
          return;
        }
        const key = e.key;
        const lower = key.toLowerCase();

        // Don't hijack typing while inline-renaming a workspace or thread in Overview
        if (renamingWs() || renamingRunId()) return;

        // Configurable renameThread keybind (default F2) renames the selected thread tile inline in Overview
        if (
          matchesAction(e, "renameThread", props.keybinds, {
            inInput: false,
            inTerminal: false,
            hasModal: false,
            overviewOpen: true,
            view: "overview",
          })
        ) {
          const entries = ovSelectableEntries();
          const chosenEntry = entries.find((x) => x.key === ovSelectedKey()) ?? entries[0];
          const chosen = chosenEntry?.kind === "item" ? chosenEntry.item : undefined;
          if (chosen?.run && props.onRenameRun) {
            e.preventDefault();
            e.stopPropagation();
            startRenameRun(chosen.run.id, chosen.title);
            return;
          }
        }

        // Alt+M toggles Minimized <-> Cards inside Overview
        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && lower === "m") {
          e.preventDefault();
          e.stopPropagation();
          toggleOvDensity();
          return;
        }

        // Overview keyboard triage shortcuts acting on the currently selected tile (or empty workspace row)
        if (e.altKey && !e.ctrlKey && !e.metaKey) {
          const entries = ovSelectableEntries();
          const chosenEntry = entries.find((x) => x.key === ovSelectedKey()) ?? entries[0];
          const chosen = chosenEntry?.kind === "item" ? chosenEntry.item : undefined;
          const chosenWs = chosenEntry?.workspace || props.activeWorkspace;
          if (e.shiftKey && lower === "s" && chosen?.run) {
            e.preventDefault();
            e.stopPropagation();
            props.onSettleRun(chosen.run.id);
            return;
          }
          if (!e.shiftKey && lower === "z" && chosen?.run) {
            e.preventDefault();
            e.stopPropagation();
            props.onSnoozeRun(chosen.run);
            return;
          }
          if (!e.shiftKey && lower === "w" && chosen?.colId) {
            e.preventDefault();
            e.stopPropagation();
            props.onClosePane(chosen.colId, chosen.paneId, chosen.workspace);
            return;
          }
          if (!e.shiftKey && lower === "n") {
            e.preventDefault();
            e.stopPropagation();
            props.onNewChatInWorkspace(chosenWs);
            props.onCloseOverview();
            return;
          }
          if (e.shiftKey && (lower === "j" || lower === "k") && chosenEntry && props.onMoveWorkspaceOrder) {
            if (chosenWs !== HOME_WS) {
              e.preventDefault();
              e.stopPropagation();
              props.onMoveWorkspaceOrder(chosenWs, lower === "j" ? 1 : -1);
              return;
            }
          }
        }

        const jumpWs = ovJumpRowWs();
        const cmdOpen = ovCmdOpen();
        const countStr = ovCountStr();
        const searchHasText = ovQuery().trim().length > 0;
        const inSearch = document.activeElement === ovSearchRef;
        const inButton = document.activeElement?.tagName === "BUTTON";

        // Reset `gg` chord if any other key is pressed
        if (lower !== "g" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) {
          ovLastGPressAt = 0;
        }

        // `:` Command / Go-to-workspace bar key handling
        if (cmdOpen) {
          if (key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setOvCmdOpen(false);
            setOvCmdText("");
            setOvCmdIdx(0);
            ovCmdRef?.blur();
            return;
          }
          if (key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            executeOvCommand();
            return;
          }
          const matches = ovCmdMatches();
          if (
            matches.length > 0 &&
            (key === "ArrowDown" ||
              (key === "Tab" && !e.shiftKey) ||
              (e.ctrlKey && !e.metaKey && !e.altKey && (lower === "j" || lower === "n")))
          ) {
            e.preventDefault();
            e.stopPropagation();
            setOvCmdIdx((i) => (i + 1) % matches.length);
            return;
          }
          if (
            matches.length > 0 &&
            (key === "ArrowUp" ||
              (key === "Tab" && e.shiftKey) ||
              (e.ctrlKey && !e.metaKey && !e.altKey && (lower === "k" || lower === "p")))
          ) {
            e.preventDefault();
            e.stopPropagation();
            setOvCmdIdx((i) => (i - 1 + matches.length) % matches.length);
            return;
          }
          if (key === "Backspace" && ovCmdText().length === 0) {
            e.preventDefault();
            e.stopPropagation();
            setOvCmdOpen(false);
            ovCmdRef?.blur();
            return;
          }
          return;
        }

        // Esc: close `:` command -> clear pending count -> clear jump row -> exit `/` search -> clear filters -> close overview
        if (key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          const action = resolveOverviewEscapeAction({
            inCommand: cmdOpen,
            hasCount: countStr.length > 0,
            hasJumpRow: Boolean(jumpWs),
            inSearch,
            hasActiveFilters: searchHasText || ovParsedSearch().hasStructuredFilter,
          });
          if (action === "clear_count") {
            setOvCountStr("");
            return;
          }
          if (action === "clear_jump") {
            setOvJumpRowWs(null);
            return;
          }
          if (action === "blur_search") {
            setOvSearchFocused(false);
            ovSearchRef?.blur();
            if (!searchHasText && ovQuery().length > 0) setOvQuery("");
            return;
          }
          if (action === "clear_filters") {
            setOvQuery("");
            setOvFilterTokens([]);
            return;
          }
          props.onCloseOverview();
          return;
        }

        // Discord-style `/` search token autocomplete (Tab completes typed prefixes & values; Up/Down/Enter navigate values when typing `is:` / `type:` / `in:`)
        if (inSearch && !jumpWs) {
          const suggest = ovSearchSuggestions();
          if (suggest.items.length > 0) {
            if (
              key === "Tab" &&
              !e.ctrlKey &&
              !e.metaKey &&
              !e.altKey &&
              (suggest.activeColonPrefix || ovQuery().trim().length > 0)
            ) {
              e.preventDefault();
              e.stopPropagation();
              const picked = suggest.items[Math.min(ovSuggestIdx(), suggest.items.length - 1)] ?? suggest.items[0];
              if (picked) applySearchSuggestion(picked.insert);
              return;
            }
            if (suggest.activeColonPrefix) {
              if (
                key === "ArrowDown" ||
                (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (lower === "j" || lower === "n"))
              ) {
                e.preventDefault();
                e.stopPropagation();
                setOvSuggestIdx((i) => (i + 1) % suggest.items.length);
                return;
              }
              if (
                key === "ArrowUp" ||
                (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (lower === "k" || lower === "p"))
              ) {
                e.preventDefault();
                e.stopPropagation();
                setOvSuggestIdx((i) => (i - 1 + suggest.items.length) % suggest.items.length);
                return;
              }
              if (key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                const picked = suggest.items[Math.min(ovSuggestIdx(), suggest.items.length - 1)] ?? suggest.items[0];
                if (picked) applySearchSuggestion(picked.insert);
                return;
              }
            }
          }
        }

        // If a quick-jump row is locked (e.g., user pressed `Alt+4`), next key (`1`..`9` or `a`..`z`) jumps immediately!
        if (jumpWs && !e.ctrlKey && !e.metaKey && !e.altKey && key.length === 1) {
          const idx = TILE_JUMP_KEYS.indexOf(lower);
          if (idx >= 0) {
            const row = ovFilteredRows().find((r) => r.ws === jumpWs);
            const target = row?.items[idx];
            e.preventDefault();
            e.stopPropagation();
            if (target) {
              setOvJumpRowWs(null);
              props.onSelectItem(target);
            } else {
              setOvJumpRowWs(null);
            }
            return;
          }
        }

        const digitMatch = /^(?:Digit|Numpad)([0-9])$/.exec(e.code) || /^([0-9])$/.exec(key);

        // `Alt+0..9` jumps/locks directly to numbered workspace rows anytime in Overview
        if (digitMatch && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
          const digit = Number(digitMatch[1]);
          const row = ovFilteredRows().find((r) => r.digit === digit);
          if (row) {
            e.preventDefault();
            e.stopPropagation();
            setOvCountStr("");
            if (inSearch) ovSearchRef?.blur();
            if (row.items.length === 0) {
              props.onSelectWorkspace(row.ws);
              props.onCloseOverview();
            } else {
              setOvJumpRowWs(row.ws);
              setOvSelectedKey(row.items[0].key);
            }
            return;
          }
        }

        // Bare digits in Normal mode accumulate Vim count prefixes (`5j`, `3k`, `2l`, `5G`, `5gg`);
        // bare `0` with no count jumps to start-of-row like Vim `0`.
        if (
          digitMatch &&
          !inSearch &&
          !jumpWs &&
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.shiftKey
        ) {
          const d = digitMatch[1];
          e.preventDefault();
          e.stopPropagation();
          if (d === "0" && countStr.length === 0) {
            // handled below as rowStart
          } else {
            setOvCountStr((prev) => (prev.length >= 3 ? prev : `${prev}${d}`));
            return;
          }
        }

        // `/` enters filter/search mode; `:` opens Vim go-to-workspace / command prompt
        if (!inSearch && !jumpWs && !e.ctrlKey && !e.metaKey && !e.altKey && key === "/") {
          e.preventDefault();
          e.stopPropagation();
          setOvCountStr("");
          ovSearchRef?.focus();
          ovSearchRef?.select();
          return;
        }
        if (!inSearch && !jumpWs && !e.ctrlKey && !e.metaKey && !e.altKey && key === ":") {
          e.preventDefault();
          e.stopPropagation();
          setOvCountStr("");
          setOvCmdText("");
          setOvCmdIdx(0);
          setOvCmdOpen(true);
          queueMicrotask(() => ovCmdRef?.focus());
          return;
        }

        // 2D spatial navigation (arrows + Vim hjkl/5j/gg/G/0/^/$/Ctrl+d/Ctrl+u), Tab/Shift+Tab, Home/End & Enter
        const entries = ovSelectableEntries();
        if (
          (key === "Enter" || (key === " " && !inSearch && !inButton && !jumpWs)) &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          entries.length > 0
        ) {
          e.preventDefault();
          e.stopPropagation();
          setOvCountStr("");
          const chosen = entries.find((x) => x.key === ovSelectedKey()) ?? entries[0];
          if (chosen) {
            if (chosen.kind === "item") {
              props.onSelectItem(chosen.item);
            } else {
              props.onSelectWorkspace(chosen.workspace);
              props.onCloseOverview();
            }
          }
          return;
        }

        const collectOverviewBoxes = () => {
          const boxes: OverviewTileBox[] = [];
          const elByKey = new Map<string, HTMLElement>();
          if (ovMatrixRef) {
            const nodes = ovMatrixRef.querySelectorAll<HTMLElement>("[data-ov-tile-key]");
            for (const el of nodes) {
              const tileKey = el.dataset.ovTileKey;
              if (!tileKey) continue;
              const rect = el.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) continue;
              boxes.push({
                key: tileKey,
                ws: el.dataset.ovWs || "",
                left: rect.left,
                right: rect.right,
                top: rect.top,
                bottom: rect.bottom,
              });
              elByKey.set(tileKey, el);
            }
          }
          if (boxes.length === 0) {
            const rows = ovFilteredRows();
            rows.forEach((row, rIdx) => {
              if (row.items.length === 0) {
                boxes.push({
                  key: emptyWsTileKey(row.ws),
                  ws: row.ws,
                  left: 0,
                  right: 120,
                  top: rIdx * 72,
                  bottom: rIdx * 72 + 32,
                });
              } else {
                row.items.forEach((it, cIdx) => {
                  boxes.push({
                    key: it.key,
                    ws: row.ws,
                    left: cIdx * 230,
                    right: cIdx * 230 + 220,
                    top: rIdx * 72,
                    bottom: rIdx * 72 + 56,
                  });
                });
              }
            });
          }
          return { boxes, elByKey };
        };

        const applyOverviewSelection = (
          res: { key: string; preferredX: number | null } | null,
          elByKey: Map<string, HTMLElement>,
          scrollMode: "home" | "end" | "nearest" = "nearest",
        ) => {
          if (!res) return;
          ovPreferredX = res.preferredX;
          ovKeyNavUntil = performance.now() + 220;
          setOvSelectedKey(res.key);
          const targetEl = elByKey.get(res.key);
          if (scrollMode === "home" && ovMatrixRef) {
            ovMatrixRef.scrollTop = 0;
            if (targetEl) {
              const mr = ovMatrixRef.getBoundingClientRect();
              const tr = targetEl.getBoundingClientRect();
              if (tr.bottom > mr.bottom || tr.top < mr.top) {
                targetEl.scrollIntoView({ block: "start", inline: "nearest" });
              }
            }
          } else if (scrollMode === "end" && ovMatrixRef) {
            ovMatrixRef.scrollTop = ovMatrixRef.scrollHeight;
            if (targetEl) {
              const mr = ovMatrixRef.getBoundingClientRect();
              const tr = targetEl.getBoundingClientRect();
              if (tr.bottom > mr.bottom || tr.top < mr.top) {
                targetEl.scrollIntoView({ block: "end", inline: "nearest" });
              }
            }
          } else {
            targetEl?.scrollIntoView({ block: "nearest", inline: "nearest" });
          }
          const nextEntry = entries.find((x) => x.key === res.key);
          if (nextEntry?.kind === "item" && nextEntry.item.run) {
            props.onPrefetchRun(nextEntry.item.run.id);
          }
        };

        const consumeCount = (): { hasCount: boolean; n: number } => {
          const raw = ovCountStr();
          if (raw) setOvCountStr("");
          return raw ? { hasCount: true, n: Math.max(1, Number(raw)) } : { hasCount: false, n: 1 };
        };

        const navigateOverview = (dir: OverviewNavDirection, count = 1) => {
          const { boxes, elByKey } = collectOverviewBoxes();
          const res = stepOverviewSelection(boxes, ovSelectedKey(), dir, ovPreferredX, count);
          applyOverviewSelection(res, elByKey, dir === "home" ? "home" : dir === "end" ? "end" : "nearest");
        };

        const jumpOverviewRow = (oneBasedRow: number) => {
          const { boxes, elByKey } = collectOverviewBoxes();
          const res = jumpOverviewToVisualRow(boxes, oneBasedRow, ovPreferredX);
          applyOverviewSelection(res, elByKey, "nearest");
        };

        // Bare `0` with no count prefix -> Vim start-of-row
        if (
          digitMatch &&
          digitMatch[1] === "0" &&
          countStr.length === 0 &&
          !inSearch &&
          !jumpWs &&
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.shiftKey &&
          entries.length > 0
        ) {
          navigateOverview("rowStart", 1);
          return;
        }

        // Arrow keys (plain or Alt+Arrow, with optional Vim count prefix)
        if (
          (key === "ArrowRight" || key === "ArrowLeft" || key === "ArrowDown" || key === "ArrowUp") &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.shiftKey &&
          entries.length > 0
        ) {
          if ((key === "ArrowRight" || key === "ArrowLeft") && inSearch && searchHasText) return;
          e.preventDefault();
          e.stopPropagation();
          const { n } = consumeCount();
          const dir: OverviewNavDirection =
            key === "ArrowRight"
              ? "right"
              : key === "ArrowLeft"
                ? "left"
                : key === "ArrowDown"
                  ? "down"
                  : "up";
          navigateOverview(dir, n);
          return;
        }

        // Ctrl+j/k/n/p navigate vertically even while typing in search; Ctrl+d/u page down/up in Normal mode
        if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && entries.length > 0) {
          if (lower === "j" || lower === "n") {
            e.preventDefault();
            e.stopPropagation();
            navigateOverview("down", consumeCount().n);
            return;
          }
          if (lower === "k" || lower === "p") {
            e.preventDefault();
            e.stopPropagation();
            navigateOverview("up", consumeCount().n);
            return;
          }
          if (!inSearch && (lower === "d" || lower === "u")) {
            e.preventDefault();
            e.stopPropagation();
            navigateOverview(lower === "d" ? "pageDown" : "pageUp", consumeCount().n);
            return;
          }
        }

        // Vim Normal-mode navigation & ergonomics (only when not typing in `/` search and no row jump locked)
        if (!inSearch && !jumpWs && !e.ctrlKey && !e.metaKey) {
          // h/j/k/l (plain or Alt+h/j/k/l, with optional count prefix like `5j`, `3k`, `2l`)
          if (!e.shiftKey && (lower === "h" || lower === "j" || lower === "k" || lower === "l") && entries.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            const { n } = consumeCount();
            const dir: OverviewNavDirection =
              lower === "h" ? "left" : lower === "l" ? "right" : lower === "j" ? "down" : "up";
            navigateOverview(dir, n);
            return;
          }

          if (!e.altKey) {
            // `gg` jumps to top / first tile (`<n>gg` jumps to row N)
            if (key === "g" && !e.shiftKey && entries.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              const now = performance.now();
              if (now - ovLastGPressAt <= 600) {
                ovLastGPressAt = 0;
                const { hasCount, n } = consumeCount();
                if (hasCount) jumpOverviewRow(n);
                else navigateOverview("home", 1);
              } else {
                ovLastGPressAt = now;
              }
              return;
            }
            // `G` jumps to bottom / last tile (`<n>G` jumps to row N)
            if ((key === "G" || (e.shiftKey && lower === "g")) && entries.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              const { hasCount, n } = consumeCount();
              if (hasCount) jumpOverviewRow(n);
              else navigateOverview("end", 1);
              return;
            }
            // `^` / `$` jump to start / end of current visual row
            if ((key === "^" || key === "$") && entries.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              setOvCountStr("");
              navigateOverview(key === "^" ? "rowStart" : "rowEnd", 1);
              return;
            }
            // `m` toggles Minimized <-> Cards density
            if (!e.shiftKey && lower === "m") {
              e.preventDefault();
              e.stopPropagation();
              setOvCountStr("");
              toggleOvDensity();
              return;
            }
            // `q` closes Overview
            if (!e.shiftKey && lower === "q") {
              e.preventDefault();
              e.stopPropagation();
              setOvCountStr("");
              props.onCloseOverview();
              return;
            }
          }
        }

        if (key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey && entries.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          navigateOverview(e.shiftKey ? "prev" : "next", consumeCount().n);
          return;
        }

        if (
          (key === "Home" || key === "End" || key === "PageUp" || key === "PageDown") &&
          !inSearch &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !e.shiftKey &&
          entries.length > 0
        ) {
          e.preventDefault();
          e.stopPropagation();
          const { n } = consumeCount();
          const dir: OverviewNavDirection =
            key === "Home"
              ? "home"
              : key === "End"
                ? "end"
                : key === "PageUp"
                  ? "pageUp"
                  : "pageDown";
          navigateOverview(dir, n);
          return;
        }

        // Clear stale pending count if user presses an unrelated key in Normal mode
        if (countStr.length > 0 && !inSearch && !e.altKey && !e.ctrlKey && !e.metaKey && key.length === 1) {
          setOvCountStr("");
        }
      };

      window.addEventListener("keydown", onKeyDown, true);
      return () => window.removeEventListener("keydown", onKeyDown, true);
    },
  );

  // Footer buckets (Done / Later)
  const bucketRuns = createMemo(() => {
    const b = footerBucket();
    if (!isNavVisible() || b === "active") return [] as RunRecord[];
    const now = Date.now();
    if (b === "settled") {
      return props.runs
        .filter((r) => isRunSettled(r))
        .sort((a, b2) => (b2.settled_at || b2.updated_at || 0) - (a.settled_at || a.updated_at || 0))
        .slice(0, 60);
    }
    return props.runs
      .filter((r) => Boolean(r.snoozed_until && r.snoozed_until > now && !isRunSettled(r)))
      .sort((a, b2) => (a.snoozed_until || 0) - (b2.snoozed_until || 0));
  });

  // Map each currently listed sidebar workspace to its Alt+0..9 digit (matches filtered Alt+1..9 jumps)
  const sidebarDigitMap = createMemo(() => {
    const scope = navScope();
    const map = itemsByWs();
    const listed =
      scope === "all"
        ? props.workspaces
        : props.workspaces.filter((ws) => filterItemsForScope(map.get(ws) ?? [], scope).length > 0);
    const hasHomeFirst = listed[0] === HOME_WS;
    const digits = new Map<string, number | null>();
    listed.forEach((ws, i) => {
      digits.set(ws, wsDigitForIndex(i, hasHomeFirst));
    });
    return digits;
  });

  // Build quick lookup for Ctrl+1..9 index in sidebar
  const ctrlIndexMap = createMemo(() => {
    const m = new Map<string, number>();
    const list = sidebarJumpItems();
    for (let i = 0; i < Math.min(9, list.length); i++) {
      m.set(list[i].key, i + 1);
    }
    return m;
  });

  const kbdLabel = (chord: string | undefined, fallback: string) =>
    formatChord(chord ?? fallback) || fallback;

  return (
    <>
      {/* Subtle left-edge handle + hover zone when Navigator is hidden */}
      <Show when={!props.pinned && !props.overview}>
        <div
          class={`nav-edge-trigger ${props.waitingCount > 0 ? "st-warn" : props.runningCount > 0 ? "st-working" : ""}`}
          title={`Hover for Navigator · Hold Alt for Workspaces · Hold Ctrl for Threads (${kbdLabel(props.keybinds?.toggleVerticalTabs, "Mod+B")})`}
          onMouseEnter={props.onHoverEnter}
          onMouseLeave={props.onHoverLeave}
          onClick={props.onTogglePin}
        >
          <span class="nav-edge-pill" aria-hidden="true" />
        </div>
      </Show>

      {/* Backdrop for transient overlay / mobile drawer */}
      <Show when={isOverlayPeek() && props.transientOpen}>
        <div
          class="nav-backdrop"
          onMouseDown={props.onCloseTransient}
          onClick={props.onCloseTransient}
        />
      </Show>

      {/* Single Morphing Navigator Surface: Hidden | Pinned Sidebar | Expanded Overview */}
      <aside
        class={`nav-surface ${props.overview ? "mode-overview" : props.pinned ? "mode-pinned" : isOverlayPeek() ? "mode-peek" : "mode-hidden"} ${props.overviewClosing && !props.overview ? "is-ov-closing" : ""} ${props.altPeek ? "is-alt-peek" : ""} ${props.ctrlPeek ? "is-ctrl-peek" : ""} ${folderDropActive() ? "is-folder-drop" : ""}`}
        aria-label={props.overview ? "Spatial Workspace Overview" : "Workspace Navigator"}
        onMouseEnter={() => {
          if (isOverlayPeek()) props.onHoverEnter();
        }}
        onMouseLeave={() => {
          if (isOverlayPeek()) props.onHoverLeave();
        }}
        onDragOver={(e) => {
          if (!props.onDropFolder) return;
          const types = e.dataTransfer?.types ?? [];
          if (types.includes("Files") || types.includes("text/uri-list")) {
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
            if (!folderDropActive()) setFolderDropActive(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setFolderDropActive(false);
          }
        }}
        onDrop={(e) => {
          setFolderDropActive(false);
          if (!props.onDropFolder) return;
          const uriRaw = (e.dataTransfer?.getData("text/uri-list") || "").trim();
          const firstUri = uriRaw
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => l && !l.startsWith("#") && l.startsWith("file://"));
          if (firstUri) {
            e.preventDefault();
            e.stopPropagation();
            const decoded = decodeURIComponent(firstUri.replace(/^file:\/\//i, "").replace(/^\/([A-Za-z]:\/)/, "$1"));
            if (decoded) {
              props.onDropFolder(decoded, true);
              return;
            }
          }
          const items = e.dataTransfer?.items;
          if (items && items.length > 0) {
            for (let i = 0; i < items.length; i++) {
              const item = items[i];
              if (item.kind !== "file") continue;
              const file = item.getAsFile() as (File & { path?: string }) | null;
              const absPath = (file?.path || "").trim();
              const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => any }).webkitGetAsEntry?.();
              if (absPath && (absPath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(absPath))) {
                e.preventDefault();
                e.stopPropagation();
                props.onDropFolder(absPath, true);
                return;
              }
              if (entry?.isDirectory && entry.name) {
                e.preventDefault();
                e.stopPropagation();
                props.onDropFolder(String(entry.name), false);
                return;
              }
            }
          }
        }}
      >
        <Show when={folderDropActive()}>
          <div class="nav-folder-drop-overlay">
            <span>Drop folder to open as project</span>
          </div>
        </Show>
        {/* === EXPANDED OVERVIEW LAYER (fixed 100vw width inside clipping morph shell — zero inner reflow) === */}
        <Show when={showOverviewLayer()}>
          <div class={`nav-ov-layer ${props.overviewClosing && !props.overview ? "is-ov-closing" : ""}`}>
            {/* Expanded Overview Top Search & Filter Bar */}
            <div class="nav-ov-bar">
              <div class="nav-ov-search-row">
                <button
                  type="button"
                  class="nav-icon-btn"
                  title="Close Overview (Esc / Alt+O)"
                  aria-label="Close Overview"
                  onClick={props.onCloseOverview}
                >
                  <IconClose size={14} />
                </button>
                <div class="nav-ov-search-wrap">
                  <IconSearch size={14} class="nav-ov-search-ico" />
                  <Show when={ovFilterTokens().length > 0}>
                    <div class="nav-ov-token-pills">
                      <For each={ovFilterTokens()} keyed={(t) => `${t.key}:${t.value}`}>
                        {(tok) => (
                          <span class={`nav-ov-tok-pill ${tok().key === "is" ? `st-${tok().value}` : ""}`}>
                            <span class="nav-ov-tok-key">{tok().key}:</span>
                            <span class="nav-ov-tok-val">{tok().value}</span>
                            <button
                              type="button"
                              class="nav-ov-tok-x"
                              aria-label={`Remove ${tok().raw} filter`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() =>
                                setOvFilterTokens((prev) =>
                                  prev.filter((p) => !(p.key === tok().key && p.value === tok().value)),
                                )
                              }
                            >
                              ×
                            </button>
                          </span>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    ref={(el) => (ovSearchRef = el)}
                    type="text"
                    class="nav-ov-search-input"
                    value={ovQuery()}
                    onFocus={() => {
                      setOvSearchFocused(true);
                      setOvSuggestIdx(0);
                    }}
                    onBlur={() => setOvSearchFocused(false)}
                    onInput={(e) => handleOvSearchInput(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Backspace" &&
                        !e.ctrlKey &&
                        !e.metaKey &&
                        !e.altKey &&
                        !e.shiftKey &&
                        e.currentTarget.selectionStart === 0 &&
                        e.currentTarget.selectionEnd === 0 &&
                        ovFilterTokens().length > 0
                      ) {
                        e.preventDefault();
                        setOvFilterTokens((prev) => prev.slice(0, -1));
                      }
                    }}
                    placeholder={ovFilterTokens().length > 0 ? "Add filter or text…" : "Search… (/)"}
                    aria-label="Search or filter overview"
                  />
                  <Show when={ovQuery() || ovFilterTokens().length > 0}>
                    <button
                      type="button"
                      class="nav-ov-clear"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setOvQuery("");
                        setOvFilterTokens([]);
                        setOvSuggestIdx(0);
                        ovSearchRef?.focus();
                      }}
                      title="Clear filter"
                    >
                      ×
                    </button>
                  </Show>

                  {/* Discord-style filter suggestions: single quiet inline hint on `/`, value list only once `is:` / `type:` / `in:` is typed */}
                  <Show when={ovSearchFocused() && ovSearchSuggestions().items.length > 0}>
                    <Show
                      when={ovSearchSuggestions().mode === "values"}
                      fallback={
                        <div class="nav-ov-suggest-hint" role="listbox" aria-label="Search filter prefixes">
                          <span class="nav-ov-hint-label">Filter:</span>
                          <For each={ovSearchSuggestions().items} keyed={(s) => s.id}>
                            {(s) => (
                              <button
                                type="button"
                                role="option"
                                class="nav-ov-hint-chip"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  applySearchSuggestion(s().insert);
                                }}
                                title={`Filter by ${s().desc}`}
                              >
                                <span class="nav-ov-hint-tok">{s().label}</span>
                                <span class="nav-ov-hint-desc">{s().desc}</span>
                              </button>
                            )}
                          </For>
                        </div>
                      }
                    >
                      <div class="nav-ov-suggest-pop" role="listbox" aria-label="Search filter values">
                        <div class="nav-ov-suggest-head">
                          <span>Filter values</span>
                          <span class="nav-ov-suggest-kbd">Tab / Enter · Esc</span>
                        </div>
                        <For each={ovSearchSuggestions().items} keyed={(s) => s.id}>
                          {(s, idx) => {
                            const isPicked = () =>
                              idx() === Math.min(ovSuggestIdx(), Math.max(0, ovSearchSuggestions().items.length - 1));
                            return (
                              <button
                                type="button"
                                role="option"
                                aria-selected={isPicked() ? "true" : "false"}
                                class={`nav-ov-suggest-row ${isPicked() ? "is-picked" : ""}`}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  applySearchSuggestion(s().insert);
                                }}
                                onMouseEnter={() => setOvSuggestIdx(idx())}
                              >
                                <span class={`nav-ov-suggest-tok ${s().tone ? `st-${s().tone}` : ""}`}>
                                  {s().label}
                                </span>
                                <span class="nav-ov-suggest-desc">{s().desc}</span>
                                <Show when={s().count !== undefined}>
                                  <span class="nav-ov-suggest-cnt">{s().count}</span>
                                </Show>
                              </button>
                            );
                          }}
                        </For>
                      </div>
                    </Show>
                  </Show>
                </div>

                <Show when={ovCountStr()}>
                  {(cnt) => (
                    <span class="nav-count-pill" title="Pending Vim motion count (press j/k/h/l/G/gg or Esc to cancel)">
                      {cnt()}
                    </span>
                  )}
                </Show>

                <Show when={ovJumpRowWs()}>
                  {(ws) => (
                    <span class="nav-jump-hint-pill">
                      Row {ws() === HOME_WS ? "Home" : `/${ws()}`} · press <strong>1–9</strong> / <strong>a–z</strong> · Esc
                    </span>
                  )}
                </Show>

                <div class="nav-ov-density" role="group" aria-label="Overview tile density">
                  <button
                    type="button"
                    class={`nav-density-btn ${ovMinimized() ? "active" : ""}`}
                    onClick={() => {
                      setOvMinimized(true);
                      safeSet(OVERVIEW_DENSITY_KEY, "minimized");
                    }}
                    title="Compact wrapping titles (m)"
                  >
                    Minimized
                  </button>
                  <button
                    type="button"
                    class={`nav-density-btn ${!ovMinimized() ? "active" : ""}`}
                    onClick={() => {
                      setOvMinimized(false);
                      safeSet(OVERVIEW_DENSITY_KEY, "cards");
                    }}
                    title="2-line preview cards (m)"
                  >
                    Cards
                  </button>
                </div>
              </div>
            </div>

            {/* Expanded Dense Spatial Matrix */}
            <div
              class="nav-ov-matrix"
              ref={(el) => {
                ovMatrixRef = el;
                props.onBindScrollContainer?.("overview", el);
              }}
            >
              <For
                each={ovFilteredRows()}
                keyed={(row) => row.ws}
                fallback={
                  <div class="nav-ov-empty">
                    No matching threads or panes.{" "}
                    <button
                      type="button"
                      class="nav-link-btn"
                      onClick={() => {
                        setOvQuery("");
                        setOvFilterTokens([]);
                      }}
                    >
                      Clear filter
                    </button>
                  </div>
                }
              >
                {(row, rowIdx) => {
                  const isHome = () => row().ws === HOME_WS;
                  const isActiveWs = () => row().ws === props.activeWorkspace;
                  const isLockedJump = () => ovJumpRowWs() === row().ws;
                  const isSelectedRow = () => rowIdx() === ovSelectedRowIdx();
                  const relDelta = () => rowIdx() - ovSelectedRowIdx();
                  const rowNumLabel = () => {
                    if (isLockedJump() && row().digit !== null) return String(row().digit);
                    if (isSelectedRow()) return String(rowIdx() + 1);
                    return String(Math.abs(relDelta()));
                  };
                  const hasDone = () => row().items.some((i) => i.run && i.state === "done");
                  const isDropWs = () => props.dropTargetWs === row().ws;
                  const isDraggingThisWs = () => props.draggingWs === row().ws;
                  const dropWsPos = () =>
                    props.dropWsTarget?.ws === row().ws ? props.dropWsTarget.pos : null;
                  return (
                    <section
                      class={`nav-ov-row ${isActiveWs() ? "is-active-ws" : ""} ${isSelectedRow() ? "is-sel-row" : ""} ${isLockedJump() ? "is-jump-locked" : ""} ${isDropWs() ? "is-drop-target" : ""} ${isDraggingThisWs() ? "is-dragging-ws" : ""} ${dropWsPos() === "before" ? "is-drop-ws-before" : ""} ${dropWsPos() === "after" ? "is-drop-ws-after" : ""}`}
                      data-ov-drop-ws={row().ws}
                      data-nav-drop-ws={row().ws}
                    >
                      <div
                        class="nav-ov-ws-col"
                        onPointerDown={(e) => {
                          if (isHome()) return;
                          if (e.target instanceof Element && e.target.closest("button")) return;
                          props.onStartWorkspaceDrag?.(e, row().ws, "overview");
                        }}
                        onClick={() => {
                          props.onSelectWorkspace(row().ws);
                          props.onCloseOverview();
                        }}
                        onContextMenu={(e) => props.onWorkspaceContextMenu?.(e, row().ws)}
                        title={
                          isHome()
                            ? "Home · Live workspace (Alt+0)"
                            : `/${row().ws}${props.workspaceDirs[row().ws] ? ` · ${props.workspaceDirs[row().ws]}` : ""} · Drag to reorder`
                        }
                      >
                        <div class="nav-ov-ws-top">
                          <span
                            class={`nav-ws-digit ${isLockedJump() ? "locked" : isSelectedRow() ? "is-cur-row" : "is-rel-row"}`}
                            title={
                              isSelectedRow()
                                ? `Row ${rowIdx() + 1}${row().digit !== null ? ` · Alt+${row().digit}` : ""}`
                                : `Row ${rowIdx() + 1} (${Math.abs(relDelta())}${relDelta() > 0 ? "j" : "k"})${row().digit !== null ? ` · Alt+${row().digit}` : ""}`
                            }
                          >
                            {rowNumLabel()}
                          </span>
                          <Show
                            when={isHome()}
                            fallback={<WorkspaceMonogram name={row().ws} class="nav-ws-mono" />}
                          >
                            <IconHome size={12} class="nav-ws-ico" />
                          </Show>
                          <Show
                            when={!isHome() && renamingWs() === row().ws}
                            fallback={
                              <span
                                class="nav-ov-ws-name"
                                onDblClick={(e) => {
                                  if (isHome()) return;
                                  e.stopPropagation();
                                  startRenameWs(row().ws);
                                }}
                                title={isHome() ? undefined : "Double-click to rename workspace"}
                              >
                                {isHome() ? "Home" : row().ws}
                              </span>
                            }
                          >
                            <input
                              type="text"
                              class="nav-ws-rename-input"
                              value={renameWsDraft()}
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) => e.stopPropagation()}
                              onInput={(e) => setRenameWsDraft(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === "Enter") commitRenameWs();
                                if (e.key === "Escape") {
                                  wsRenameCancelled = true;
                                  setRenamingWs(null);
                                }
                              }}
                              onBlur={commitRenameWs}
                              ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                            />
                          </Show>
                          <span class="nav-ov-ws-cnt">{row().items.length}</span>
                        </div>
                        <div class="nav-ov-ws-acts">
                          <button
                            type="button"
                            class="nav-mini-btn"
                            title={`New chat in ${isHome() ? "Home" : `/${row().ws}`}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onNewChatInWorkspace(row().ws);
                              props.onCloseOverview();
                            }}
                          >
                            <IconPlus size={11} />
                          </button>
                          <Show when={isHome() && props.onToggleHomeViewMode && showHomeBoardPill()}>
                            <button
                              type="button"
                              class={`nav-home-scope-pill ${props.homeViewMode === "board" ? "is-all" : ""}`}
                              title={
                                props.homeViewMode === "board"
                                  ? "Home is in Kanban Board mode · click to switch back to Strip"
                                  : "Switch Home to Kanban Board mode (auto-moving status columns + side-peek chat)"
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                props.onToggleHomeViewMode?.();
                                props.onCloseOverview();
                              }}
                            >
                              {props.homeViewMode === "board" ? "Board" : "Strip"}
                            </button>
                          </Show>
                          <Show when={isHome() && props.onToggleHomeFeedScope && props.homeViewMode !== "board"}>
                            <button
                              type="button"
                              class={`nav-home-scope-pill ${props.homeFeedScope === "all" ? "is-all" : ""}`}
                              title={
                                props.homeFeedScope === "all"
                                  ? `Home strip showing All Open threads across workspaces · click or ${kbdLabel(props.keybinds?.toggleHomeFeedScope, "Alt+Shift+0")} for Live only`
                                  : `Home strip showing Live threads only · click or ${kbdLabel(props.keybinds?.toggleHomeFeedScope, "Alt+Shift+0")} to show All Open threads together`
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                props.onToggleHomeFeedScope?.();
                              }}
                            >
                              {props.homeFeedScope === "all" ? "All" : "Live"}
                            </button>
                          </Show>
                          <Show when={hasDone()}>
                            <button
                              type="button"
                              class="nav-mini-btn settle"
                              title={`Mark finished threads Done in ${isHome() ? "Home" : `/${row().ws}`}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                props.onSweepWorkspace(row().ws);
                              }}
                            >
                              <IconCheck size={11} />
                            </button>
                          </Show>
                        </div>
                      </div>

                      <div class={`nav-ov-tiles ${ovMinimized() ? "is-compact" : "is-cards"}`}>
                        <For
                          each={row().items}
                          keyed={(item) => item.key}
                          fallback={
                            <button
                              type="button"
                              class={`nav-ov-empty-tile ${ovSelectedKey() === emptyWsTileKey(row().ws) ? "is-selected" : ""}`}
                              data-ov-tile-key={emptyWsTileKey(row().ws)}
                              data-ov-ws={row().ws}
                              title={`Enter to open ${isHome() ? "Home" : `/${row().ws}`} · click or Alt+N for new chat`}
                              onMouseEnter={() => {
                                if (performance.now() < ovKeyNavUntil) return;
                                ovPreferredX = null;
                                setOvSelectedKey(emptyWsTileKey(row().ws));
                              }}
                              onClick={() => {
                                props.onNewChatInWorkspace(row().ws);
                                props.onCloseOverview();
                              }}
                            >
                              <span class="nav-ov-empty-quiet">—</span>
                              <span class="nav-ov-empty-cta">+ New chat</span>
                            </button>
                          }
                        >
                          {(item, idx) => {
                            const isSel = () => ovSelectedKey() === item().key;
                            const isDropCol = () => Boolean(item().colId && props.dropTargetCol === item().colId);
                            const jumpChar = () =>
                              isLockedJump() && idx() < TILE_JUMP_KEYS.length ? TILE_JUMP_KEYS[idx()] : "";
                            const cardSnippet = () =>
                              (!ovMinimized() && (props.liveActivityById[item().paneId] || item().snippet)) || "";
                            return (
                              <div
                                role="button"
                                tabindex={0}
                                class={`nav-ov-tile ${ovMinimized() ? "compact" : "card"} ${isItemFocused(item()) ? "is-focused" : ""} ${item().onStrip ? "on-strip" : ""} ${isSel() ? "is-selected" : ""} ${isDropCol() ? "is-drop-col" : ""} ${item().state ? `st-${item().state}` : ""}`}
                                data-ov-tile-key={item().key}
                                data-ov-ws={row().ws}
                                data-ov-drop-col={item().colId || undefined}
                                data-ov-drop-col-ws={item().colId ? row().ws : undefined}
                                data-nav-drop-col={item().colId || undefined}
                                data-nav-drop-col-ws={item().colId ? row().ws : undefined}
                                onPointerDown={(e) => {
                                  if (!item().colId && !item().run) return;
                                  if (e.target instanceof Element && e.target.closest("button, input")) return;
                                  props.onStartItemDrag?.(e, item(), "overview");
                                }}
                                onMouseEnter={() => {
                                  if (performance.now() < ovKeyNavUntil) return;
                                  ovPreferredX = null;
                                  setOvSelectedKey(item().key);
                                  if (item().run) props.onPrefetchRun(item().run!.id);
                                }}
                                onContextMenu={(e) => props.onItemContextMenu?.(e, item())}
                                onClick={() => {
                                  if (item().run && renamingRunId() === item().run!.id) return;
                                  props.onSelectItem(item());
                                }}
                                onKeyDown={(e) => {
                                  if (item().run && renamingRunId() === item().run!.id) return;
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    props.onSelectItem(item());
                                  }
                                }}
                              >
                                <div class="nav-ov-tile-main">
                                  <Show when={jumpChar()}>
                                    <span class="nav-tile-jump-kbd">{jumpChar()}</span>
                                  </Show>
                                  <NavKindPill kind={item().kind} alwaysShow={true} />
                                  <Show
                                    when={props.overview && Boolean(item().run) && renamingRunId() === item().run?.id}
                                    fallback={<span class="nav-ov-tile-title">{item().title}</span>}
                                  >
                                    <input
                                      type="text"
                                      class="nav-run-rename-input"
                                      value={renameRunDraft()}
                                      onClick={(e) => e.stopPropagation()}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onInput={(e) => setRenameRunDraft(e.currentTarget.value)}
                                      onKeyDown={(e) => {
                                        e.stopPropagation();
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          commitRenameRun(e.currentTarget.value);
                                        } else if (e.key === "Escape") {
                                          e.preventDefault();
                                          runRenameCancelled = true;
                                          setRenamingRunId(null);
                                        }
                                      }}
                                      onBlur={(e) => commitRenameRun(e.currentTarget.value)}
                                      ref={(el) =>
                                        requestAnimationFrame(() => {
                                          if (!el.isConnected) return;
                                          el.focus();
                                          el.select();
                                        })
                                      }
                                    />
                                  </Show>
                                  <NavStatePill state={item().state} />
                                  <div class="nav-ov-tile-acts">
                                    <Show when={item().run}>
                                      {(r) => (
                                        <>
                                          <button
                                            type="button"
                                            class="nav-tile-act"
                                            title="Mark Done"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              props.onSettleRun(r().id);
                                            }}
                                          >
                                            <IconCheck size={11} />
                                          </button>
                                          <button
                                            type="button"
                                            class="nav-tile-act"
                                            title={`Later (${kbdLabel(props.keybinds?.snoozeFocused, "Alt+Z")})`}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              props.onSnoozeRun(r());
                                            }}
                                          >
                                            <IconClock size={11} />
                                          </button>
                                        </>
                                      )}
                                    </Show>
                                    <Show when={item().colId}>
                                      {(cid) => (
                                        <button
                                          type="button"
                                          class="nav-tile-act close"
                                          title="Close pane from strip"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            props.onClosePane(cid(), item().paneId, item().workspace);
                                          }}
                                        >
                                          ×
                                        </button>
                                      )}
                                    </Show>
                                  </div>
                                </div>
                                <Show when={cardSnippet()}>
                                  <div class="nav-ov-tile-sub">{cardSnippet()}</div>
                                </Show>
                              </div>
                            );
                          }}
                        </For>
                      </div>
                    </section>
                  );
                }}
              </For>
              <div class="nav-ov-footer-bar">
                <button
                  type="button"
                  class="nav-add-ws nav-ov-add-ws"
                  onClick={() => {
                    props.onCloseOverview();
                    props.onNewWorkspace();
                  }}
                >
                  <IconPlus size={12} />
                  <span>Add workspace</span>
                </button>
              </div>
            </div>

            {/* Vim `:` Go-to-workspace / command prompt (unmounted when closed — zero clutter at rest) */}
            <Show when={ovCmdOpen()}>
              <div class="nav-ov-cmd-dock" onMouseDown={(e) => e.stopPropagation()}>
                <Show when={ovCmdVisibleMatches().length > 0}>
                  <div class="nav-ov-cmd-matches" role="listbox" aria-label="Matching workspaces">
                    <For each={ovCmdVisibleMatches()} keyed={(entry) => entry.m.ws}>
                      {(entry) => {
                        const isPicked = () =>
                          entry().absIdx === Math.min(ovCmdIdx(), Math.max(0, ovCmdMatches().length - 1));
                        return (
                          <button
                            type="button"
                            role="option"
                            aria-selected={isPicked() ? "true" : "false"}
                            class={`nav-ov-cmd-chip ${isPicked() ? "is-picked" : ""}`}
                            onMouseEnter={() => setOvCmdIdx(entry().absIdx)}
                            onClick={() => executeOvCommand(entry().m.ws)}
                          >
                            <span class="nav-ov-cmd-row">{entry().m.rowNumber}</span>
                            <span class="nav-ov-cmd-name">
                              {entry().m.ws === HOME_WS ? "Home" : entry().m.label}
                            </span>
                            <Show when={entry().m.itemCount > 0}>
                              <span class="nav-ov-cmd-cnt">{entry().m.itemCount}</span>
                            </Show>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </Show>
                <div class="nav-ov-cmd-bar">
                  <span class="nav-ov-cmd-colon">:</span>
                  <input
                    ref={(el) => (ovCmdRef = el)}
                    type="text"
                    class="nav-ov-cmd-input"
                    value={ovCmdText()}
                    onInput={(e) => {
                      setOvCmdText(e.currentTarget.value);
                      setOvCmdIdx(0);
                    }}
                    placeholder="workspace name or row # · n <ws> new chat · q close"
                    aria-label="Go to workspace or run overview command"
                  />
                  <span class="nav-ov-cmd-hint">
                    {ovCmdIntent().kind === "close"
                      ? "Close Overview"
                      : ovCmdIntent().kind === "toggle_density"
                        ? "Toggle density"
                        : ovCmdIntent().kind === "new_chat"
                          ? "Enter → New chat"
                          : ovCmdMatches().length > 0
                            ? "Enter → Go"
                            : "No match"}
                  </span>
                </div>
              </div>
            </Show>
          </div>
        </Show>

        {/* === SIDEBAR LAYER (Pinned / Peek — fixed sidebar width, cross-fades during morph) === */}
        <Show when={showSidebarLayer()}>
          <div
            class={`nav-sidebar-layer ${props.overview ? "is-fading-out" : ""} ${props.overviewClosing && !props.overview ? "is-fading-in" : ""}`}
          >
            {/* Sidebar Header (Pinned / Peek) */}
            <div class="nav-head">
              <div class="nav-brand">
                <span class="brand-glyph">d</span>
                <span class="brand-name">duet</span>
                <Show when={!props.connected}>
                  <span class="t-dot err" title="Reconnecting to Duet server…" />
                </Show>
                <Show when={props.serverUpdated}>
                  <button
                    type="button"
                    class="nav-machine-pill"
                    onClick={() => window.location.reload()}
                    title="Server restarted with an update — click to reload UI"
                  >
                    Reload
                  </button>
                </Show>
                <Show when={props.machineLabel}>
                  <button
                    type="button"
                    class="nav-machine-pill"
                    onClick={() => props.onOpenMachineMenu?.()}
                    title="Switch connected machine"
                  >
                    {props.machineLabel}
                  </button>
                </Show>
                <Show when={!props.machineLabel && isDevInstance}>
                  <span class="nav-env-pill" title="Development / non-default port instance">
                    dev
                  </span>
                </Show>
                <Show when={props.keepAwakeActive}>
                  <span class="nav-awake-pill" title="System idle sleep inhibited while agents are working">
                    <span class="nav-awake-dot" aria-hidden="true" />
                    Awake
                  </span>
                </Show>
              </div>

              <div class="nav-head-actions">
                <button
                  type="button"
                  class="nav-icon-btn"
                  title={`Command Palette (${kbdLabel(props.keybinds?.openPalette, "Mod+K")})`}
                  aria-label="Command Palette"
                  onClick={props.onOpenPalette}
                >
                  <IconSearch size={13} />
                </button>
                <button
                  type="button"
                  class="nav-icon-btn"
                  title={`Expanded Spatial Overview (${kbdLabel(props.keybinds?.toggleOverview, "Alt+O")})`}
                  aria-label="Open Spatial Overview"
                  onClick={props.onToggleOverview}
                >
                  <IconGrid size={13} />
                </button>
                <button
                  type="button"
                  class={`nav-icon-btn ${props.pinned ? "active" : ""}`}
                  title={
                    props.pinned
                      ? `Hide Navigator (${kbdLabel(props.keybinds?.toggleVerticalTabs, "Mod+B")} · hold Alt/Ctrl to peek)`
                      : `Pin Navigator (${kbdLabel(props.keybinds?.toggleVerticalTabs, "Mod+B")})`
                  }
                  aria-label={props.pinned ? "Hide Navigator" : "Pin Navigator"}
                  onClick={props.onTogglePin}
                >
                  <IconSidebar size={13} />
                </button>
              </div>
            </div>

            {/* Triage banner only appears when something actually waits on you + calm All / Active / Waiting scope filter */}
            <Show when={props.waitingCount > 0 || footerBucket() === "active"}>
            <div class="nav-triage-wrap">
              <Show when={props.waitingCount > 0}>
                <button
                  type="button"
                  class="nav-triage-btn"
                  onClick={props.onJumpAttention}
                  title={`Jump to next thread needing attention (${kbdLabel(props.keybinds?.jumpAttention, "Alt+U")})`}
                >
                  <span class="nav-warn-dot" aria-hidden="true" />
                  <span class="nav-triage-txt">{props.waitingCount} waiting</span>
                  <span class="spacer" />
                  <span class="nav-triage-arrow">
                    {props.altPeek ? kbdLabel(props.keybinds?.jumpAttention, "Alt+U") : "→"}
                  </span>
                </button>
              </Show>

              <Show when={footerBucket() === "active"}>
                <div class="nav-scope-bar" role="tablist" aria-label="Filter threads">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={navScope() === "all" ? "true" : "false"}
                    class={`nav-scope-btn ${navScope() === "all" ? "active" : ""}`}
                    onClick={() => updateNavScope("all")}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={navScope() === "active" ? "true" : "false"}
                    class={`nav-scope-btn ${navScope() === "active" ? "active" : ""}`}
                    onClick={() => updateNavScope(navScope() === "active" ? "all" : "active")}
                    title="Show only active threads (Alt+A)"
                  >
                    Active
                    <Show when={activeThreadCount() > 0}>
                      <span class="nav-scope-cnt">{activeThreadCount()}</span>
                    </Show>
                  </button>
                  <Show when={waitingThreadCount() > 0 || navScope() === "waiting"}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={navScope() === "waiting" ? "true" : "false"}
                      class={`nav-scope-btn st-warn ${navScope() === "waiting" ? "active" : ""}`}
                      onClick={() => updateNavScope(navScope() === "waiting" ? "all" : "waiting")}
                      title="Show only threads waiting on you"
                    >
                      Waiting
                      <Show when={waitingThreadCount() > 0}>
                        <span class="nav-scope-cnt">{waitingThreadCount()}</span>
                      </Show>
                    </button>
                  </Show>
                </div>
              </Show>
            </div>
            </Show>

            {/* Sidebar Body: Active Workspaces OR Footer Bucket (Settled / Snoozed / Parked) */}
          <Show
            when={footerBucket() === "active"}
            fallback={
              <div class="nav-bucket-view">
                <div class="nav-bucket-head">
                  <button
                    type="button"
                    class="nav-bucket-back"
                    onClick={() => setFooterBucket("active")}
                  >
                    ← Workspaces
                  </button>
                  <span class="nav-bucket-title">
                    {footerBucket() === "settled" ? "Done" : "Later"}
                  </span>
                </div>
                <div class="nav-bucket-list">
                  <For
                    each={bucketRuns()}
                    keyed={(r) => r.id}
                    fallback={<div class="nav-bucket-empty">Nothing here right now.</div>}
                  >
                    {(r) => (
                      <div
                        class="nav-bucket-row"
                        onContextMenu={(e) => {
                          const runRec = r();
                          props.onItemContextMenu?.(e, {
                            key: `bucket:${runRec.id}`,
                            workspace: runRec.workspace || HOME_WS,
                            colId: "",
                            paneId: runRec.id,
                            kind: runRec.thread_kind === "side" ? "side" : "chat",
                            title: runDisplayTitle(runRec),
                            snippet: "",
                            state: "done",
                            updatedAt: runRec.updated_at || runRec.created_at || 0,
                            onStrip: false,
                            isActivePaneInCol: false,
                            run: runRec,
                            unread: false,
                            pinned: Boolean(runRec.pinned),
                          });
                        }}
                      >
                        <Show
                          when={renamingRunId() === r().id}
                          fallback={
                            <button
                              type="button"
                              class="nav-bucket-hit"
                              title={
                                footerBucket() === "snoozed"
                                  ? "Click to wake thread now"
                                  : "Click to reopen thread"
                              }
                              onClick={() => {
                                if (footerBucket() === "snoozed") props.onWakeSnoozedRun(r().id);
                                else props.onReopenRun(r());
                              }}
                            >
                              <span class="nav-bucket-name">{runDisplayTitle(r())}</span>
                              <span class="nav-bucket-meta">
                                {r().workspace === HOME_WS ? "Home" : `/${r().workspace || "main"}`}
                                {footerBucket() === "snoozed" && r().snoozed_until
                                  ? ` · wakes ${formatShortTime(r().snoozed_until!)}`
                                  : ""}
                              </span>
                            </button>
                          }
                        >
                          <div class="nav-bucket-hit">
                            <input
                              type="text"
                              class="nav-run-rename-input"
                              value={renameRunDraft()}
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) => e.stopPropagation()}
                              onInput={(e) => setRenameRunDraft(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  commitRenameRun(e.currentTarget.value);
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  runRenameCancelled = true;
                                  setRenamingRunId(null);
                                }
                              }}
                              onBlur={(e) => commitRenameRun(e.currentTarget.value)}
                              ref={(el) =>
                                requestAnimationFrame(() => {
                                  if (!el.isConnected) return;
                                  el.focus();
                                  el.select();
                                })
                              }
                            />
                          </div>
                        </Show>
                        <Show when={footerBucket() === "settled" && props.onDeleteRun}>
                          <Show
                            when={confirmDeleteRunId() === r().id}
                            fallback={
                              <button
                                type="button"
                                class="nav-item-act close"
                                title="Permanently delete thread"
                                aria-label="Permanently delete thread"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteRunId(r().id);
                                }}
                              >
                                ×
                              </button>
                            }
                          >
                            <button
                              type="button"
                              class="mini-btn"
                              style="color:var(--err);border-color:rgba(251,113,133,0.4);padding:2px 6px;font-size:10.5px;flex-shrink:0;"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteRunId("");
                                props.onDeleteRun?.(r().id);
                              }}
                            >
                              Delete
                            </button>
                          </Show>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            }
          >
            <div
              class="nav-ws-scroll"
              ref={(el) => {
                sidebarScrollRef = el;
                props.onBindScrollContainer?.("sidebar", el);
              }}
              onScroll={() => clearHoverCard()}
              onMouseLeave={() => clearHoverCard()}
              onPointerDown={() => shiftGuard.noteUserInput()}
              onKeyDown={() => shiftGuard.noteUserInput()}
            >
              <Show when={navScope() !== "all" && sidebarJumpItems().length === 0}>
                <div class="nav-scope-empty">
                  <span>
                    {navScope() === "waiting"
                      ? "Nothing waiting on you right now."
                      : "All quiet — no active threads right now."}
                  </span>
                  <button
                    type="button"
                    class="nav-link-btn"
                    onClick={() => updateNavScope("all")}
                  >
                    Show all
                  </button>
                </div>
              </Show>
              <For each={props.workspaces} keyed={(ws) => ws}>
                {(ws) => {
                  const isHome = () => ws() === HOME_WS;
                  const isActiveWs = () => ws() === props.activeWorkspace;
                  const items = createMemo(() =>
                    filterItemsForScope(itemsByWs().get(ws()) ?? [], navScope()),
                  );
                  const isCollapsed = () => navScope() === "all" && collapsedWs().has(ws());
                  const digit = () => sidebarDigitMap().get(ws()) ?? null;
                  const hasUrgent = () => items().some((i) => i.state === "input" || i.state === "woke" || i.state === "failed");
                  const hasWorking = () => items().some((i) => i.state === "working");
                  const hasDone = () => items().some((i) => i.state === "done" && Boolean(i.run));
                  const isDropWs = () => props.dropTargetWs === ws();
                  const isDraggingThisWs = () => props.draggingWs === ws();
                  const dropWsPos = () =>
                    props.dropWsTarget?.ws === ws() ? props.dropWsTarget.pos : null;
                  return (
                    <Show when={navScope() === "all" || items().length > 0}>
                    <div
                      class={`nav-ws-group ${isActiveWs() ? "active" : ""} ${isDropWs() ? "is-drop-target" : ""} ${isDraggingThisWs() ? "is-dragging-ws" : ""} ${dropWsPos() === "before" ? "is-drop-ws-before" : ""} ${dropWsPos() === "after" ? "is-drop-ws-after" : ""}`}
                      data-vtabs-drop-ws={ws()}
                      data-nav-drop-ws={ws()}
                    >
                      <div
                        class="nav-ws-row"
                        onPointerDown={(e) => {
                          if (isHome()) return;
                          if (e.target instanceof Element && e.target.closest(".nav-ws-toggle, .nav-ws-add")) return;
                          props.onStartWorkspaceDrag?.(e, ws(), "sidebar");
                        }}
                        onContextMenu={(e) => props.onWorkspaceContextMenu?.(e, ws())}
                      >
                        <button
                          type="button"
                          class="nav-ws-toggle"
                          aria-label={isCollapsed() ? `Expand ${ws()}` : `Collapse ${ws()}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleWsCollapsed(ws());
                          }}
                        >
                          <IconChevronDown
                            size={11}
                            class={`nav-caret ${isCollapsed() ? "is-collapsed" : ""}`}
                          />
                        </button>

                        <button
                          type="button"
                          class="nav-ws-hit"
                          onClick={() => props.onSelectWorkspace(ws())}
                          title={
                            isHome()
                              ? "Home · Live (Alt+0)"
                              : `/${ws()}${props.workspaceDirs[ws()] ? ` · ${props.workspaceDirs[ws()]}` : ""} · Drag to reorder`
                          }
                        >
                          <Show when={props.altPeek && digit() !== null}>
                            <span class="nav-alt-keycap">{digit()}</span>
                          </Show>
                          <Show
                            when={isHome()}
                            fallback={<WorkspaceMonogram name={ws()} class="nav-ws-mono" />}
                          >
                            <IconHome size={12} class="nav-ws-ico" />
                          </Show>
                          <Show
                            when={!isHome() && renamingWs() === ws()}
                            fallback={
                              <span
                                class="nav-ws-name"
                                onDblClick={(e) => {
                                  if (isHome()) return;
                                  e.stopPropagation();
                                  startRenameWs(ws());
                                }}
                              >
                                {isHome() ? "Home" : ws()}
                              </span>
                            }
                          >
                            <input
                              type="text"
                              class="nav-ws-rename-input"
                              value={renameWsDraft()}
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) => e.stopPropagation()}
                              onInput={(e) => setRenameWsDraft(e.currentTarget.value)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === "Enter") commitRenameWs();
                                if (e.key === "Escape") {
                                  wsRenameCancelled = true;
                                  setRenamingWs(null);
                                }
                              }}
                              onBlur={commitRenameWs}
                              ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                            />
                          </Show>
                          <Show when={isCollapsed() && items().length > 0}>
                            <span class="nav-ws-cnt">{items().length}</span>
                          </Show>
                          <Show when={isCollapsed() && hasUrgent()}>
                            <span class="nav-ws-dot warn" />
                          </Show>
                          <Show when={isCollapsed() && !hasUrgent() && hasWorking()}>
                            <span class="nav-ws-dot working" />
                          </Show>
                        </button>

                        <Show when={isHome() && props.onToggleHomeFeedScope}>
                          <button
                            type="button"
                            class={`nav-home-scope-pill ${props.homeFeedScope === "all" ? "is-all" : ""}`}
                            title={
                              props.homeFeedScope === "all"
                                ? `Home strip showing All Open threads across workspaces · click or ${kbdLabel(props.keybinds?.toggleHomeFeedScope, "Alt+Shift+0")} for Live only`
                                : `Home strip showing Live threads only · click or ${kbdLabel(props.keybinds?.toggleHomeFeedScope, "Alt+Shift+0")} to show All Open threads together`
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onToggleHomeFeedScope?.();
                            }}
                          >
                            {props.homeFeedScope === "all" ? "All" : "Live"}
                          </button>
                        </Show>

                        <Show when={hasDone()}>
                          <button
                            type="button"
                            class="nav-ws-add nav-ws-sweep"
                            title={`Mark finished threads Done in ${isHome() ? "Home" : `/${ws()}`}`}
                            aria-label={`Mark finished threads Done in ${ws()}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onSweepWorkspace(ws());
                            }}
                          >
                            <IconCheck size={11} />
                          </button>
                        </Show>

                        <button
                          type="button"
                          class="nav-ws-add"
                          title={`New chat in ${isHome() ? "Home" : `/${ws()}`}`}
                          aria-label={`New chat in ${ws()}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onNewChatInWorkspace(ws());
                          }}
                        >
                          <IconPlus size={12} />
                        </button>
                      </div>

                      <Show when={!isCollapsed()}>
                        <div class="nav-ws-items">
                          <For each={items()} keyed={(item) => item.key}>
                            {(item) => {
                              const ctrlNum = () => ctrlIndexMap().get(item().key);
                              const isDropCol = () => Boolean(item().colId && props.dropTargetCol === item().colId);
                              return (
                                <div
                                  role="button"
                                  tabindex={0}
                                  class={`nav-item ${isItemFocused(item()) ? "is-focused" : ""} ${item().onStrip ? "on-strip" : ""} ${item().unread ? "is-unread" : ""} ${isDropCol() ? "is-drop-col" : ""}`}
                                  data-nav-item-key={item().key}
                                  data-nav-drop-col={item().colId || undefined}
                                  data-nav-drop-col-ws={item().colId ? ws() : undefined}
                                  onPointerDown={(e) => {
                                    shiftGuard.noteUserInput();
                                    clearHoverCard();
                                    if (!item().colId && !item().run) return;
                                    if (e.target instanceof Element && e.target.closest("button, input")) return;
                                    props.onStartItemDrag?.(e, item(), "sidebar");
                                  }}
                                  onMouseEnter={(e) => {
                                    if (item().run) props.onPrefetchRun(item().run!.id);
                                    scheduleHoverCard(item(), e.currentTarget);
                                  }}
                                  onMouseLeave={() => clearHoverCard()}
                                  onContextMenu={(e) => {
                                    clearHoverCard();
                                    props.onItemContextMenu?.(e, item());
                                  }}
                                  onClick={() => {
                                    clearHoverCard();
                                    if (shiftGuard.shouldIgnoreClick(item().key)) return;
                                    if (item().run && renamingRunId() === item().run!.id) return;
                                    props.onSelectItem(item());
                                  }}
                                  onKeyDown={(e) => {
                                    if (item().run && renamingRunId() === item().run!.id) return;
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      props.onSelectItem(item());
                                    }
                                  }}
                                >
                                  <Show when={props.ctrlPeek && ctrlNum()}>
                                    <span class="nav-ctrl-keycap">{ctrlNum()}</span>
                                  </Show>
                                  <NavKindPill kind={item().kind} alwaysShow={false} />
                                  <Show
                                    when={!props.overview && Boolean(item().run) && renamingRunId() === item().run?.id}
                                    fallback={<span class="nav-item-title">{item().title}</span>}
                                  >
                                    <input
                                      type="text"
                                      class="nav-run-rename-input"
                                      value={renameRunDraft()}
                                      onClick={(e) => e.stopPropagation()}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onInput={(e) => setRenameRunDraft(e.currentTarget.value)}
                                      onKeyDown={(e) => {
                                        e.stopPropagation();
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          commitRenameRun(e.currentTarget.value);
                                        } else if (e.key === "Escape") {
                                          e.preventDefault();
                                          runRenameCancelled = true;
                                          setRenamingRunId(null);
                                        }
                                      }}
                                      onBlur={(e) => commitRenameRun(e.currentTarget.value)}
                                      ref={(el) =>
                                        requestAnimationFrame(() => {
                                          if (!el.isConnected) return;
                                          el.focus();
                                          el.select();
                                        })
                                      }
                                    />
                                  </Show>
                                  <NavStatePill state={item().state} />
                                  <div class="nav-item-acts">
                                    <Show when={item().run}>
                                      {(r) => (
                                        <>
                                          <button
                                            type="button"
                                            class="nav-item-act"
                                            title="Mark Done"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              props.onSettleRun(r().id);
                                            }}
                                          >
                                            <IconCheck size={11} />
                                          </button>
                                          <button
                                            type="button"
                                            class="nav-item-act"
                                            title={`Later (${kbdLabel(props.keybinds?.snoozeFocused, "Alt+Z")})`}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              props.onSnoozeRun(r());
                                            }}
                                          >
                                            <IconClock size={11} />
                                          </button>
                                        </>
                                      )}
                                    </Show>
                                    <Show when={item().colId}>
                                      {(cid) => (
                                        <button
                                          type="button"
                                          class="nav-item-act close"
                                          title="Close pane from strip"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            props.onClosePane(cid(), item().paneId, item().workspace);
                                          }}
                                        >
                                          ×
                                        </button>
                                      )}
                                    </Show>
                                  </div>
                                </div>
                              );
                            }}
                          </For>
                        </div>
                      </Show>
                    </div>
                    </Show>
                  );
                }}
              </For>

              <Show when={navScope() === "all"}>
              <button
                type="button"
                class="nav-add-ws-btn"
                onClick={props.onNewWorkspace}
                title="Add or open another workspace"
              >
                <IconPlus size={11} />
                <span>Add workspace</span>
              </button>
              </Show>
            </div>
          </Show>

          {/* === LIVE LOCALHOST PORTS STRIP === */}
          <Show when={(props.livePorts?.length ?? 0) > 0 && props.onOpenPreviewUrl}>
            <div
              class="nav-ports-strip"
              ref={(el) => (portsAnchorRef = el)}
              title="Active localhost dev servers — click to open in Preview"
            >
              <button
                type="button"
                class={`nav-ports-label ${portsOpen() ? "active" : ""}`}
                aria-expanded={portsOpen() ? "true" : "false"}
                aria-haspopup="menu"
                title="Show all active localhost dev servers"
                onClick={() => setPortsOpen((v) => !v)}
              >
                <span class="nav-ports-dot" aria-hidden="true" />
                <span>Live</span>
              </button>
              <div
                class={`nav-ports-list ${portsFade().left ? "fade-left" : ""} ${portsFade().right ? "fade-right" : ""}`}
                ref={(el) => {
                  portsListRef = el;
                  queueMicrotask(syncPortsFade);
                }}
                onScroll={syncPortsFade}
              >
                <For each={props.livePorts ?? []} keyed={(p) => p.port}>
                  {(p) => (
                    <button
                      type="button"
                      class="nav-port-pill"
                      title={`Open ${p().label ? `${p().label} (` : ""}${p().url}${p().label ? ")" : ""} in Preview`}
                      onClick={() => props.onOpenPreviewUrl?.(p().url)}
                    >
                      :{p().port}
                    </button>
                  )}
                </For>
              </div>
              <Show when={(props.livePorts?.length ?? 0) > 2}>
                <button
                  type="button"
                  class={`nav-ports-more ${portsOpen() ? "active" : ""}`}
                  aria-expanded={portsOpen() ? "true" : "false"}
                  aria-haspopup="menu"
                  title={`View all ${props.livePorts?.length ?? 0} live servers`}
                  onClick={() => setPortsOpen((v) => !v)}
                >
                  <span>{props.livePorts?.length ?? 0}</span>
                  <IconChevronDown size={9} />
                </button>
              </Show>
              <Show when={portsOpen()}>
                <div class="glass-menu nav-ports-popover" role="menu">
                  <div class="nav-ports-popover-hdr">
                    <span class="nav-ports-dot" aria-hidden="true" />
                    <span>Live Dev Servers</span>
                    <span class="spacer" />
                    <span class="nav-ports-popover-cnt">{props.livePorts?.length ?? 0}</span>
                  </div>
                  <div class="nav-ports-popover-list">
                    <For each={props.livePorts ?? []} keyed={(p) => p.port}>
                      {(p) => (
                        <button
                          type="button"
                          class="menu-row nav-ports-popover-row"
                          role="menuitem"
                          title={`Open ${p().url} in Preview`}
                          onClick={() => {
                            setPortsOpen(false);
                            props.onOpenPreviewUrl?.(p().url);
                          }}
                        >
                          <span class="nav-ports-popover-port">:{p().port}</span>
                          <span class="nav-ports-popover-label">
                            {p().label || "localhost"}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>

          {/* === QUIET FOOTER (Sidebar Mode) === */}
          <div class="nav-foot">
            <div class="nav-foot-left">
              <button
                type="button"
                class={`nav-foot-btn ${footerBucket() === "settled" ? "active" : ""}`}
                onClick={() => setFooterBucket((b) => (b === "settled" ? "active" : "settled"))}
                title="Done threads"
              >
                Done
                <Show when={props.settledCount > 0}>
                  <span class="nav-foot-cnt">{props.settledCount}</span>
                </Show>
              </button>
              <Show when={props.snoozedCount > 0 || footerBucket() === "snoozed"}>
                <button
                  type="button"
                  class={`nav-foot-btn ${footerBucket() === "snoozed" ? "active" : ""}`}
                  onClick={() => setFooterBucket((b) => (b === "snoozed" ? "active" : "snoozed"))}
                  title="Saved for later"
                >
                  Later <span class="nav-foot-cnt">{props.snoozedCount}</span>
                </button>
              </Show>
            </div>

            <div class="nav-foot-right">
              <div class="nav-tools-anchor" ref={(el) => (toolsAnchorRef = el)}>
                <button
                  type="button"
                  class={`nav-foot-btn ${toolsOpen() ? "active" : ""}`}
                  onClick={() => setToolsOpen((v) => !v)}
                  title="Tools & Views"
                >
                  Tools
                  <IconChevronDown size={10} />
                </button>
                <Show when={toolsOpen()}>
                  <div class="glass-menu nav-tools-popover">
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setToolsOpen(false);
                        props.onOpenDiff();
                      }}
                    >
                      <span class="menu-row-label">Git Diff</span>
                      <span class="spacer" />
                      <span class="kbd">{kbdLabel(props.keybinds?.openDiff, "Alt+D")}</span>
                    </button>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setToolsOpen(false);
                        props.onOpenPrs();
                      }}
                    >
                      <span class="menu-row-label">Pull Requests</span>
                    </button>
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setToolsOpen(false);
                        props.onOpenIssues();
                      }}
                    >
                      <span class="menu-row-label">Issues</span>
                    </button>
                    <Show
                      when={showPowerTools()}
                      fallback={
                        <button
                          type="button"
                          class="menu-row"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMoreToolsOpen(true);
                          }}
                        >
                          <span class="menu-row-label" style="color:var(--text-muted);">
                            More tools (Usage, Devices, Pairing)…
                          </span>
                        </button>
                      }
                    >
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setToolsOpen(false);
                          props.onOpenUsage();
                        }}
                      >
                        <span class="menu-row-label">Usage &amp; Limits</span>
                      </button>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setToolsOpen(false);
                          props.onOpenDevices();
                        }}
                      >
                        <span class="menu-row-label">Devices</span>
                      </button>
                      <button
                        type="button"
                        class="menu-row"
                        onClick={() => {
                          setToolsOpen(false);
                          props.onOpenConnect();
                        }}
                      >
                        <span class="menu-row-label">Phone &amp; Remote Pairing…</span>
                      </button>
                    </Show>
                    <div class="menu-divider" />
                    <button
                      type="button"
                      class="menu-row"
                      onClick={() => {
                        setToolsOpen(false);
                        props.onOpenShortcuts();
                      }}
                    >
                      <span class="menu-row-label">Keyboard Shortcuts</span>
                      <span class="spacer" />
                      <span class="kbd">{kbdLabel(props.keybinds?.showShortcuts, "Alt+/")}</span>
                    </button>
                  </div>
                </Show>
              </div>

              <button
                type="button"
                class="nav-icon-btn"
                title={`Settings (${kbdLabel(props.keybinds?.openSettings, "Alt+,")})`}
                aria-label="Settings"
                onClick={props.onOpenSettings}
              >
                <IconSettings size={13} />
              </button>
            </div>
          </div>
          </div>
        </Show>
      </aside>
      <Show when={hoverCard()}>
        {(hc) => {
          const r = () => hc().item.run;
          const liveAct = () => (r() ? props.liveActivityById[r()!.id] : "");
          const excerpt = () =>
            liveAct() ||
            hc().item.snippet ||
            (r()?.prompt ? cleanPromptText(r()!.prompt).slice(0, 160) : "");
          const totalTokens = () =>
            (r()?.context_tokens ?? 0) || ((r()?.input_tokens ?? 0) + (r()?.output_tokens ?? 0));
          const tokenLabel = () => {
            const n = totalTokens();
            if (!n) return "";
            return n >= 1000 ? `${(n / 1000).toFixed(1)}k tok` : `${n} tok`;
          };
          return (
            <Portal mount={document.body}>
              <div
                class="nav-hover-card"
                role="tooltip"
                style={{ top: `${hc().top}px`, left: `${hc().left}px` }}
              >
                <div class="nav-hover-card-head">
                  <span class="nav-hover-card-title">{hc().item.title}</span>
                  <NavStatePill state={hc().item.state} />
                </div>
                <div class="nav-hover-card-meta">
                  <Show when={hc().item.workspace && hc().item.workspace !== HOME_WS}>
                    <WorkspaceMonogram name={hc().item.workspace} class="nav-hover-card-mono" />
                    <span>{hc().item.workspace}</span>
                  </Show>
                  <Show when={r()?.worktree_branch}>
                    <span class="nav-hover-card-sep">·</span>
                    <span class="nav-hover-card-branch">{r()!.worktree_branch}</span>
                  </Show>
                  <Show when={r()?.workflow_name && r()!.workflow_name !== "chat"}>
                    <span class="nav-hover-card-sep">·</span>
                    <span>{r()!.workflow_name}</span>
                  </Show>
                </div>
                <Show when={excerpt()}>
                  <div class="nav-hover-card-excerpt">{excerpt()}</div>
                </Show>
                <div class="nav-hover-card-foot">
                  <Show when={tokenLabel()}>
                    <span class="nav-hover-card-diff">{tokenLabel()}</span>
                  </Show>
                  <Show when={r()?.effort}>
                    <span class="nav-hover-card-sep">·</span>
                    <span>{r()!.effort}</span>
                  </Show>
                  <span class="spacer" />
                  <span class="nav-hover-card-time">{formatHoverAgo(hc().item.updatedAt)}</span>
                </div>
              </div>
            </Portal>
          );
        }}
      </Show>
    </>
  );
}
