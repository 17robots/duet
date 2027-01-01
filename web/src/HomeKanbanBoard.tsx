import type { JSX } from "@solidjs/web";
import { type Accessor, For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import {
  type AttachedCompanionEntry,
  buildKanbanBoard,
  extractKanbanSearchTokens,
  formatWakeCountdown,
  getKanbanSearchSuggestions,
  HOME_BOARD_GROUP_WS_KEY,
  HOME_BOARD_SHOW_DONE_KEY,
  KANBAN_COLUMNS,
  type KanbanCard,
  type KanbanColumnId,
  type KanbanSearchToken,
  type KanbanSubItemKind,
  moveBoardSelection,
  parseKanbanCommand,
  workspaceAccentIndex,
} from "./homeKanban";
import { preloadXtermRuntime } from "./xtermRuntime";
import {
  IconBranch,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconClose,
  IconFileCode,
  IconFolder,
  IconGitPr,
  IconGrid,
  IconHome,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconStar,
  IconTerminal,
  ProviderIcon,
} from "./icons";
import type { OverviewWorkspaceCandidate } from "./overviewNav";
import { HOME_WS, type DraftState } from "./stripState";
import { formatAgo } from "./triageModel";
import type { RunDetailResponse, RunRecord, StripColumn } from "./types";
import {
  buildVirtualOffsets,
  computeScrollTopForIndex,
  computeVirtualRange,
  estimateKanbanCardHeight,
  type VirtualRange,
} from "./virtualList";

export interface BoardPeekTarget {
  kind: "run" | "draft";
  id: string;
  openedColumn: KanbanColumnId;
}

export interface BoardPeekCompanion {
  kind: KanbanSubItemKind;
  id: string;
  parentId: string;
}

export interface HomeKanbanBoardProps {
  runs: RunRecord[];
  drafts: Record<string, DraftState>;
  columnsByWs: Record<string, StripColumn[]>;
  workspaces: string[];
  unreadRunIds: Set<string>;
  liveStatusById: Record<string, string>;
  liveActivityById: Record<string, string>;
  detailsMap?: Record<string, RunDetailResponse>;
  attachedCompanionsByParent?: Record<string, AttachedCompanionEntry[]>;
  nowMs: number;
  selectedCardId: string | null;
  onSelectCard: (id: string | null) => void;
  onRegisterNav?: (fn: ((dir: "left" | "right" | "up" | "down") => void) | null) => void;
  peekTarget: BoardPeekTarget | null;
  peekCompanion: BoardPeekCompanion | null;
  peekFocusSlot: "parent" | "companion";
  onOpenPeek: (target: BoardPeekTarget) => void;
  onClosePeek: () => void;
  onOpenCompanion: (comp: BoardPeekCompanion, parentTarget?: BoardPeekTarget) => void;
  onFocusPeekSlot: (slot: "parent" | "companion") => void;
  onCloseCompanion: (destroy?: boolean) => void;
  onDetachCompanion: (parentId: string, kind: KanbanSubItemKind, id: string) => void;
  onSpawnCompanion: (kind: "side" | "term" | "diff" | "files") => void;
  onPreloadTerminal?: () => void;
  onCardContextMenu: (e: MouseEvent, card: KanbanCard) => void;
  onWorkspaceContextMenu?: (e: MouseEvent, ws: string) => void;
  onOpenWorkspaceSettings?: (ws?: string) => void;
  onJumpToWorkspace: (ws: string) => void;
  workspaceFilter: string | null;
  onWorkspaceFilterChange: (ws: string | null) => void;
  onSwitchToStrip: () => void;
  onNewDraft: (workspace?: string, dir?: string) => void;
  onAddWorkspace: (onSelected: (ws: string, dir?: string) => void) => void;
  onLaunchDraft: (draftId: string) => void;
  onDiscardDraft: (draftId: string) => void;
  onRetargetDraft: (draftId: string, targetWs: string, targetDir?: string) => void;
  onMoveRunWorkspace: (runId: string, fromWs: string, targetWs: string) => void;
  onArchiveRun: (runId: string) => void;
  onRestoreRun: (runId: string) => void;
  onSnoozeRun: (run: RunRecord) => void;
  onWakeRun: (runId: string) => void;
  onApproveRun: (runId: string) => void;
  onOpenInWorkspaceStrip: (card: KanbanCard) => void;
  renderRunPeek: (runId: string) => JSX.Element;
  renderDraftPeek: (draftId: string) => JSX.Element;
  renderCompanionPeek: (comp: BoardPeekCompanion) => JSX.Element;
}

interface BoardDragState {
  card: KanbanCard;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  hoverCol: KanbanColumnId | null;
  hoverWs: string | null;
}

const HOME_BOARD_COMPACT_KEY = "duet.homeBoard.compact";
const KANBAN_VIRTUAL_THRESHOLD = 20;
const KANBAN_OVERSCAN_ITEMS = 4;
const KANBAN_COL_GAP = 8;
const SWIM_CELL_PAGE_SIZE = 10;

function KanbanColumnList(props: {
  colId: KanbanColumnId;
  emptyText: string;
  cards: KanbanCard[];
  compact: boolean;
  expandedSubsByCard: Record<string, boolean>;
  selectedCardId: string | null;
  hideScrollIntoView: boolean;
  filterKey: string;
  doneTotal: number;
  onLoadMoreDone: () => void;
  onNewDraft: () => void;
  renderCard: (card: Accessor<KanbanCard>) => JSX.Element;
}) {
  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewportH, setViewportH] = createSignal(720);
  let listEl: HTMLDivElement | undefined;
  let scrollRaf = 0;
  let selectSnapRaf = 0;
  let resizeObs: ResizeObserver | null = null;

  const stopScrollRaf = () => {
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    if (selectSnapRaf) {
      cancelAnimationFrame(selectSnapRaf);
      selectSnapRaf = 0;
    }
  };

  onCleanup(() => {
    stopScrollRaf();
    resizeObs?.disconnect();
    resizeObs = null;
  });

  const handleScroll = (el: HTMLDivElement) => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      setScrollTop(el.scrollTop);
      if (el.clientHeight > 0 && Math.abs(el.clientHeight - viewportH()) > 24) {
        setViewportH(el.clientHeight);
      }
    });
  };

  const attachListEl = (el: HTMLDivElement) => {
    listEl = el;
    if (el.clientHeight > 0) setViewportH(el.clientHeight);
    resizeObs?.disconnect();
    if (typeof ResizeObserver !== "undefined") {
      resizeObs = new ResizeObserver(() => {
        if (listEl && listEl.clientHeight > 0 && Math.abs(listEl.clientHeight - viewportH()) > 8) {
          setViewportH(listEl.clientHeight);
        }
      });
      resizeObs.observe(el);
    }
  };

  const layout = createMemo(() => {
    const list = props.cards;
    const compact = props.compact;
    const expanded = props.expandedSubsByCard;
    const heights = new Array<number>(list.length);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      heights[i] = estimateKanbanCardHeight(c, compact, Boolean(expanded[c.id]));
    }
    return buildVirtualOffsets(heights, KANBAN_COL_GAP);
  });

  const range = createMemo<VirtualRange>((prev) => {
    const next = computeVirtualRange(layout(), {
      scrollTop: scrollTop(),
      viewportH: viewportH(),
      overscanItems: KANBAN_OVERSCAN_ITEMS,
      threshold: KANBAN_VIRTUAL_THRESHOLD,
    });
    if (
      prev &&
      prev.startIdx === next.startIdx &&
      prev.endIdx === next.endIdx &&
      prev.topPad === next.topPad &&
      prev.bottomPad === next.bottomPad &&
      prev.virtualized === next.virtualized
    ) {
      return prev;
    }
    return next;
  });

  const visibleCards = createMemo(() => {
    const r = range();
    return r.virtualized ? props.cards.slice(r.startIdx, r.endIdx) : props.cards;
  });

  // Reset column scroll when search or workspace filter changes
  createEffect(
    () => props.filterKey,
    () => {
      stopScrollRaf();
      setScrollTop(0);
      if (listEl) listEl.scrollTop = 0;
    },
  );

  // Ensure keyboard-selected card scrolls into view even when outside the mounted virtual slice
  createEffect(
    () => props.selectedCardId,
    (id) => {
      if (!id || !listEl || props.hideScrollIntoView) return;
      const idx = props.cards.findIndex((c) => c.id === id);
      if (idx < 0) return;
      const existing = listEl.querySelector(
        `[data-kb-card-id="${CSS.escape(id)}"]`,
      ) as HTMLElement | null;
      if (existing) {
        existing.scrollIntoView({ block: "nearest", inline: "nearest" });
        return;
      }
      const nextTop = computeScrollTopForIndex(
        layout(),
        idx,
        listEl.scrollTop,
        listEl.clientHeight || viewportH(),
        "nearest",
        8,
      );
      if (nextTop !== null) {
        listEl.scrollTop = nextTop;
        setScrollTop(nextTop);
      }
      if (selectSnapRaf) cancelAnimationFrame(selectSnapRaf);
      selectSnapRaf = requestAnimationFrame(() => {
        selectSnapRaf = 0;
        if (!listEl) return;
        const mounted = listEl.querySelector(
          `[data-kb-card-id="${CSS.escape(id)}"]`,
        ) as HTMLElement | null;
        mounted?.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
    },
  );

  return (
    <div
      ref={attachListEl}
      class="kb-col-list"
      onScroll={(e) => handleScroll(e.currentTarget)}
    >
      <Show when={range().topPad > 0}>
        <div
          class="kb-virt-spacer"
          style={{ height: `${range().topPad}px` }}
          aria-hidden="true"
        />
      </Show>
      <For
        each={visibleCards()}
        keyed={(c) => c.id}
        fallback={
          <div class="kb-col-empty">
            <span>{props.emptyText}</span>
            <Show when={props.colId === "queued"}>
              <button
                type="button"
                class="kb-empty-new-btn"
                onClick={() => props.onNewDraft()}
              >
                <IconPlus size={11} />
                <span>Queue a thread</span>
              </button>
            </Show>
          </div>
        }
      >
        {(card) => props.renderCard(card)}
      </For>
      <Show when={range().bottomPad > 0}>
        <div
          class="kb-virt-spacer"
          style={{ height: `${range().bottomPad}px` }}
          aria-hidden="true"
        />
      </Show>
      <Show when={props.colId === "done" && props.doneTotal > props.cards.length}>
        <button
          type="button"
          class="kb-load-more-btn"
          onClick={() => props.onLoadMoreDone()}
        >
          Show more ({props.doneTotal - props.cards.length} older)
        </button>
      </Show>
    </div>
  );
}

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {}
  return fallback;
}

function prefersReducedMotion(): boolean {
  if (typeof document !== "undefined" && document.documentElement.dataset.motion === "reduced") {
    return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
}

function shortModelName(model: string): string {
  const m = (model || "").trim();
  if (!m) return "";
  const seg = m.includes("/") ? m.split("/").pop() || m : m;
  return seg.length > 22 ? `${seg.slice(0, 20)}…` : seg;
}

function statusPillLabel(card: KanbanCard, nowMs: number): string {
  if (card.kind === "draft") {
    return card.draft?.launching ? "Starting…" : "Draft";
  }
  if (card.isSnoozed) {
    return `Wakes ${formatWakeCountdown(card.snoozedUntil, nowMs)}`;
  }
  const st = (card.status || "").toLowerCase();
  if (st === "waiting_approval") return "Approve";
  if (st === "waiting_input" || st === "needs_input" || st === "paused") return "Input";
  if (card.lifecycle === "failed") return "Failed";
  if (card.lifecycle === "limited") return "Rate limited";
  if (card.lifecycle === "woke") return "Woke";
  if (card.lifecycle === "working") return "Running";
  if (card.unread && card.column === "needs_you") return "Unread";
  if (card.column === "needs_you" && card.naturalColumn === "ready") return "Read · moves on close";
  if (card.column === "done") return "Done";
  return "";
}

function describeDropAction(
  card: KanbanCard,
  hoverCol: KanbanColumnId | null,
  hoverWs: string | null,
): string {
  if (hoverWs && hoverWs !== card.workspace) {
    return `Move to ${hoverWs === HOME_WS ? "Home" : `/${hoverWs}`}`;
  }
  if (!hoverCol || hoverCol === card.column) return "";
  if (card.kind === "draft") {
    if (hoverCol === "working") return "Launch now";
    if (hoverCol === "done") return "Discard draft";
    return "";
  }
  if (card.column === "done" && hoverCol !== "done") {
    return hoverCol === "queued" ? "Restore & snooze" : "Restore thread";
  }
  if (hoverCol === "done") return "Mark Done";
  if (hoverCol === "queued") return card.isSnoozed ? "" : "Snooze thread";
  if (card.isSnoozed && (hoverCol === "working" || hoverCol === "needs_you" || hoverCol === "ready")) {
    return "Wake thread";
  }
  return "";
}

function subItemGlyph(kind: KanbanSubItemKind): string {
  switch (kind) {
    case "side":
    case "side_draft":
      return "↳";
    case "term":
      return ">_";
    case "diff":
      return "±";
    case "files":
      return "⊞";
    case "pr":
      return "⎇";
    default:
      return "◉";
  }
}

export function HomeKanbanBoard(props: HomeKanbanBoardProps) {
  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchTokens, setSearchTokens] = createSignal<KanbanSearchToken[]>([]);
  const [searchFocused, setSearchFocused] = createSignal(false);
  const [searchSugIdx, setSearchSugIdx] = createSignal(0);

  const [colonOpen, setColonOpen] = createSignal(false);
  const [colonInput, setColonInput] = createSignal("");

  const [showDone, setShowDone] = createSignal(readBoolPref(HOME_BOARD_SHOW_DONE_KEY, true));
  const [groupByWs, setGroupByWs] = createSignal(readBoolPref(HOME_BOARD_GROUP_WS_KEY, false));
  const [compactCards, setCompactCards] = createSignal(readBoolPref(HOME_BOARD_COMPACT_KEY, false));
  const [doneLimit, setDoneLimit] = createSignal(25);
  const [peekWidthPx, setPeekWidthPx] = createSignal<number | null>(null);
  const [peekSplitWidthPx, setPeekSplitWidthPx] = createSignal<number | null>(null);
  const [peekWide, setPeekWide] = createSignal(false);
  const [peekResizing, setPeekResizing] = createSignal(false);
  const [displayedTarget, setDisplayedTarget] = createSignal<BoardPeekTarget | null>(
    props.peekTarget,
  );
  const [displayedCompanion, setDisplayedCompanion] = createSignal<BoardPeekCompanion | null>(
    props.peekCompanion,
  );
  const [peekPhase, setPeekPhase] = createSignal<"closed" | "entering" | "open" | "closing">(
    props.peekTarget ? "open" : "closed",
  );
  const [peekAnimating, setPeekAnimating] = createSignal(false);
  const [wsMenuCardId, setWsMenuCardId] = createSignal<string | null>(null);
  const [peekWsMenuOpen, setPeekWsMenuOpen] = createSignal(false);
  const [newWsMenuOpen, setNewWsMenuOpen] = createSignal(false);
  const [filterMenuOpen, setFilterMenuOpen] = createSignal(false);
  const [viewMenuOpen, setViewMenuOpen] = createSignal(false);
  const [expandedSubsByCard, setExpandedSubsByCard] = createSignal<Record<string, boolean>>({});
  const [swimCellLimits, setSwimCellLimits] = createSignal<Record<string, number>>({});
  const [dragState, setDragState] = createSignal<BoardDragState | null>(null);
  const [arrivedIds, setArrivedIds] = createSignal<Set<string>>(new Set());

  let searchInputRef: HTMLInputElement | undefined;
  let colonInputRef: HTMLInputElement | undefined;
  let rootRef: HTMLDivElement | undefined;
  let peekParentPaneRef: HTMLDivElement | undefined;
  let peekEnterRaf1: number | null = null;
  let peekEnterRaf2: number | null = null;
  let peekSettleTimer: number | null = null;
  let peekCloseTimer: number | null = null;
  let lastOpenedTargetKey = props.peekTarget
    ? `${props.peekTarget.kind}:${props.peekTarget.id}`
    : "";
  const prevColumnById = new Map<string, KanbanColumnId>();
  const arrivalTimers = new Map<string, number>();
  const lastSelectedByCol: Partial<Record<KanbanColumnId, string>> = {};
  let activeDragCleanup: (() => void) | null = null;
  let activePeekResizeCleanup: (() => void) | null = null;
  let suppressClickCleanup: (() => void) | null = null;

  const suppressNextClick = () => {
    suppressClickCleanup?.();
    const onSuppressClick = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      cleanup();
    };
    const timer = window.setTimeout(() => {
      cleanup();
    }, 0);
    const cleanup = () => {
      window.removeEventListener("click", onSuppressClick, true);
      window.clearTimeout(timer);
      if (suppressClickCleanup === cleanup) suppressClickCleanup = null;
    };
    suppressClickCleanup = cleanup;
    window.addEventListener("click", onSuppressClick, true);
  };

  const clearPeekTimers = () => {
    if (peekEnterRaf1 !== null) {
      cancelAnimationFrame(peekEnterRaf1);
      peekEnterRaf1 = null;
    }
    if (peekEnterRaf2 !== null) {
      cancelAnimationFrame(peekEnterRaf2);
      peekEnterRaf2 = null;
    }
    if (peekSettleTimer !== null) {
      window.clearTimeout(peekSettleTimer);
      peekSettleTimer = null;
    }
    if (peekCloseTimer !== null) {
      window.clearTimeout(peekCloseTimer);
      peekCloseTimer = null;
    }
  };

  const toggleShowDone = () => {
    const next = !showDone();
    setShowDone(next);
    try {
      localStorage.setItem(HOME_BOARD_SHOW_DONE_KEY, String(next));
    } catch {}
  };

  const toggleGroupByWs = () => {
    const next = !groupByWs();
    setGroupByWs(next);
    try {
      localStorage.setItem(HOME_BOARD_GROUP_WS_KEY, String(next));
    } catch {}
  };

  const toggleCompactCards = () => {
    const next = !compactCards();
    setCompactCards(next);
    try {
      localStorage.setItem(HOME_BOARD_COMPACT_KEY, String(next));
    } catch {}
  };

  const visibleColumns = createMemo<KanbanColumnId[]>(() =>
    showDone() || searchTokens().some((t) => t.key === "is" && t.value === "done")
      ? ["queued", "working", "needs_you", "ready", "done"]
      : ["queued", "working", "needs_you", "ready"],
  );

  // Decouple board snapshots & relative labels from 1Hz props.nowMs ticks:
  // only step when the minute bucket rolls over or an active snooze deadline crosses nowMs.
  const snoozedWakeTimes = createMemo(() => {
    const wakes: number[] = [];
    for (const r of props.runs) {
      const until = Number(r.snoozed_until || 0);
      if (until > 0) wakes.push(until);
    }
    return wakes;
  });

  const boardClockMs = createMemo<number>((prev) => {
    const now = props.nowMs;
    if (prev === undefined) return now;
    if (Math.floor(now / 60_000) !== Math.floor(prev / 60_000)) {
      return now;
    }
    const wakes = snoozedWakeTimes();
    for (let i = 0; i < wakes.length; i++) {
      const until = wakes[i];
      if (until > prev && until <= now) {
        return now;
      }
    }
    return prev;
  });

  const snapshot = createMemo(() =>
    buildKanbanBoard({
      runs: props.runs,
      drafts: props.drafts,
      columnsByWs: props.columnsByWs,
      unreadRunIds: props.unreadRunIds,
      liveStatusById: props.liveStatusById,
      liveActivityById: props.liveActivityById,
      detailsMap: props.detailsMap,
      attachedCompanionsByParent: props.attachedCompanionsByParent,
      pinnedPeekCard: props.peekTarget
        ? { id: props.peekTarget.id, column: props.peekTarget.openedColumn }
        : null,
      workspaceFilter: props.workspaceFilter,
      searchQuery: searchQuery(),
      searchTokens: searchTokens(),
      showDone: showDone(),
      doneLimit: doneLimit(),
      nowMs: boardClockMs(),
    }),
  );

  const cardById = createMemo(() => {
    const map = new Map<string, KanbanCard>();
    const byCol = snapshot().byColumn;
    for (const col of KANBAN_COLUMNS) {
      for (const card of byCol[col.id]) {
        map.set(card.id, card);
      }
    }
    return map;
  });

  const swimlaneWorkspaces = createMemo(() => {
    if (props.workspaceFilter) return [props.workspaceFilter];
    const all = snapshot().allWorkspaces;
    return all.length > 0 ? all : [HOME_WS];
  });

  const selectedColumnId = createMemo<KanbanColumnId | null>(() => {
    const id = props.selectedCardId;
    if (!id) return null;
    return cardById().get(id)?.column ?? null;
  });

  const moveSelection = (dir: "left" | "right" | "up" | "down") => {
    const curId = props.selectedCardId;
    if (curId) {
      const curCard = cardById().get(curId);
      if (curCard) {
        lastSelectedByCol[curCard.column] = curCard.id;
      }
    }
    const next = moveBoardSelection(snapshot().byColumn, visibleColumns(), curId, dir, {
      rememberedByColumn: lastSelectedByCol,
      swimlaneWorkspaces: groupByWs() ? swimlaneWorkspaces() : undefined,
    });
    if (next) {
      const nextCard = cardById().get(next);
      if (nextCard) {
        lastSelectedByCol[nextCard.column] = nextCard.id;
      }
      props.onSelectCard(next);
    }
  };

  createEffect(
    () => props.selectedCardId,
    (id) => {
      if (!id) return;
      const card = cardById().get(id);
      if (card) {
        lastSelectedByCol[card.column] = card.id;
      }
    },
  );

  createEffect(
    () => props.onRegisterNav,
    (register) => {
      if (!register) return;
      register(moveSelection);
      return () => register(null);
    },
  );

  const wsCandidates = createMemo<OverviewWorkspaceCandidate[]>(() => {
    const list = props.workspaces.length > 0 ? props.workspaces : [HOME_WS];
    return list.map((w, idx) => ({
      ws: w,
      label: w === HOME_WS ? "Home" : w,
      rowNumber: idx,
      digit: idx <= 9 ? idx : null,
      itemCount: snapshot().workspaceCounts[w] ?? 0,
    }));
  });

  const colonIntent = createMemo(() => parseKanbanCommand(colonInput(), wsCandidates()));

  const availableProviders = createMemo(() => {
    const set = new Set<string>();
    for (const col of KANBAN_COLUMNS) {
      for (const c of snapshot().byColumn[col.id]) {
        if (c.provider) set.add(c.provider);
      }
    }
    return Array.from(set);
  });

  const workspaceListForMenu = createMemo(() => {
    const set = new Set<string>([HOME_WS, ...props.workspaces]);
    return Array.from(set);
  });

  const searchSuggestions = createMemo(() =>
    searchFocused()
      ? getKanbanSearchSuggestions(
          searchQuery(),
          workspaceListForMenu(),
          searchTokens(),
          availableProviders(),
        )
      : [],
  );

  const applySearchSuggestion = (insert: string) => {
    const raw = searchQuery();
    const trailingSpace = /\s$/.test(raw);
    const parts = raw.split(/\s+/).filter(Boolean);
    const base = trailingSpace ? raw : parts.slice(0, -1).join(" ") + (parts.length > 1 ? " " : "");
    const combined = `${base}${insert}`;
    const ex = extractKanbanSearchTokens(combined, searchTokens());
    setSearchTokens(ex.tokens);
    setSearchQuery(ex.remainingText);
    setSearchSugIdx(0);
    searchInputRef?.focus();
  };

  const clearAllSearch = () => {
    setSearchQuery("");
    setSearchTokens([]);
    setSearchSugIdx(0);
  };

  const hasFilterToken = (key: "is" | "in" | "by", value: string) => {
    const lower = value.toLowerCase();
    return searchTokens().some((t) => t.key === key && t.value.toLowerCase() === lower);
  };

  const toggleFilterToken = (key: "is" | "in" | "by", value: string) => {
    const lower = value.toLowerCase();
    setSearchTokens((prev) => {
      if (prev.some((t) => t.key === key && t.value.toLowerCase() === lower)) {
        return prev.filter((t) => !(t.key === key && t.value.toLowerCase() === lower));
      }
      return [...prev, { key, value: lower, raw: `${key}:${lower}` }];
    });
  };

  const activeFilterCount = createMemo(
    () => searchTokens().length + (props.workspaceFilter !== null ? 1 : 0),
  );

  const boardFilterKey = createMemo(
    () =>
      `${props.workspaceFilter ?? ""}|${searchQuery()}|${searchTokens()
        .map((t) => t.raw)
        .join(",")}`,
  );

  const openFirstMatchingCard = () => {
    const prefCols: KanbanColumnId[] = ["needs_you", "working", "queued", "ready", "done"];
    for (const c of prefCols) {
      const first = snapshot().byColumn[c][0];
      if (first) {
        props.onSelectCard(first.id);
        props.onOpenPeek({ kind: first.kind, id: first.id, openedColumn: first.column });
        searchInputRef?.blur();
        setSearchFocused(false);
        return;
      }
    }
  };

  const executeColonCommand = () => {
    const intent = colonIntent();
    setColonOpen(false);
    setColonInput("");
    if (intent.kind === "strip") {
      props.onSwitchToStrip();
    } else if (intent.kind === "toggle_lanes") {
      toggleGroupByWs();
    } else if (intent.kind === "toggle_done") {
      toggleShowDone();
    } else if (intent.kind === "clear_filters") {
      props.onWorkspaceFilterChange(null);
      clearAllSearch();
    } else if (intent.kind === "new_draft") {
      const targetWs = intent.matches[0]?.ws ?? props.workspaceFilter ?? HOME_WS;
      props.onNewDraft(targetWs);
    } else if (intent.kind === "filter_ws") {
      const targetWs = intent.matches[0]?.ws ?? null;
      props.onWorkspaceFilterChange(targetWs);
    } else if (intent.kind === "goto_ws") {
      const targetWs = intent.matches[0]?.ws;
      if (targetWs) {
        props.onJumpToWorkspace(targetWs);
      }
    }
  };

  // Auto-scroll selected card smoothly into view in Swimlanes mode (flat columns handle
  // virtualized scroll-into-view inside KanbanColumnList)
  createEffect(
    () => props.selectedCardId,
    (id) => {
      if (!id || !rootRef || !groupByWs()) return;
      // On narrow/mobile viewports where the peek drawer covers the board fullscreen,
      // avoid calling scrollIntoView on hidden board cards underneath the active composer.
      if (props.peekTarget && typeof window !== "undefined" && window.innerWidth <= 900) return;
      const el = rootRef.querySelector(`[data-kb-card-id="${CSS.escape(id)}"]`) as HTMLElement | null;
      if (el) {
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    },
  );

  // Track automatic column transitions so cards animate smoothly on arrival
  createEffect(
    () => {
      const byCol = snapshot().byColumn;
      const entries: Array<[string, KanbanColumnId]> = [];
      for (const col of KANBAN_COLUMNS) {
        for (const c of byCol[col.id]) {
          entries.push([c.id, c.column]);
        }
      }
      return entries;
    },
    (entries) => {
      const isInitial = prevColumnById.size === 0;
      const movedNow: string[] = [];
      const seen = new Set<string>();
      for (const [id, col] of entries) {
        seen.add(id);
        const prev = prevColumnById.get(id);
        if (!isInitial && prev && prev !== col) {
          movedNow.push(id);
        }
        prevColumnById.set(id, col);
      }
      for (const id of Array.from(prevColumnById.keys())) {
        if (!seen.has(id)) prevColumnById.delete(id);
      }
      if (props.peekTarget && typeof window !== "undefined" && window.innerWidth <= 900) {
        return;
      }
      if (movedNow.length > 0) {
        setArrivedIds((prev) => {
          const next = new Set(prev);
          for (const id of movedNow) next.add(id);
          return next;
        });
        for (const id of movedNow) {
          const oldTimer = arrivalTimers.get(id);
          if (oldTimer) window.clearTimeout(oldTimer);
          const t = window.setTimeout(() => {
            arrivalTimers.delete(id);
            setArrivedIds((prev) => {
              if (!prev.has(id)) return prev;
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          }, 850);
          arrivalTimers.set(id, t);
        }
      }
    },
  );

  // Smooth GPU-composited side-peek enter / switch / exit choreography
  createEffect(
    () => props.peekTarget,
    (next) => {
      clearPeekTimers();
      const reduced = prefersReducedMotion();

      if (next) {
        const nextKey = `${next.kind}:${next.id}`;
        const prevDisplayed = displayedTarget();
        const phase = peekPhase();

        if (
          !prevDisplayed ||
          prevDisplayed.kind !== next.kind ||
          prevDisplayed.id !== next.id ||
          prevDisplayed.openedColumn !== next.openedColumn
        ) {
          setDisplayedTarget(next);
        }
        setDisplayedCompanion(props.peekCompanion);

        if (reduced) {
          lastOpenedTargetKey = nextKey;
          setPeekAnimating(false);
          setPeekPhase("open");
          return;
        }

        if (!prevDisplayed || phase === "closed") {
          // Mount offscreen first so thread DOM completes layout/paint before frame 1 of slide
          lastOpenedTargetKey = nextKey;
          setPeekAnimating(true);
          setPeekPhase("entering");
          peekEnterRaf1 = requestAnimationFrame(() => {
            peekEnterRaf1 = null;
            peekEnterRaf2 = requestAnimationFrame(() => {
              peekEnterRaf2 = null;
              if (!props.peekTarget) return;
              setPeekPhase("open");
              peekSettleTimer = window.setTimeout(() => {
                peekSettleTimer = null;
                setPeekAnimating(false);
              }, 300);
            });
          });
          return;
        }

        if (phase === "closing") {
          // Reverse an in-flight close smoothly back into open
          lastOpenedTargetKey = nextKey;
          setPeekAnimating(true);
          peekEnterRaf1 = requestAnimationFrame(() => {
            peekEnterRaf1 = null;
            if (!props.peekTarget) return;
            setPeekPhase("open");
            peekSettleTimer = window.setTimeout(() => {
              peekSettleTimer = null;
              setPeekAnimating(false);
            }, 300);
          });
          return;
        }

        if (nextKey !== lastOpenedTargetKey) {
          lastOpenedTargetKey = nextKey;
          if (
            phase === "open" &&
            peekParentPaneRef &&
            typeof peekParentPaneRef.animate === "function"
          ) {
            peekParentPaneRef.animate(
              [
                { opacity: 0.68, transform: "translate3d(0, 5px, 0)" },
                { opacity: 1, transform: "translate3d(0, 0, 0)" },
              ],
              { duration: 165, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
            );
          }
        }
        return;
      }

      lastOpenedTargetKey = "";
      if (!displayedTarget() || reduced) {
        setPeekAnimating(false);
        setPeekPhase("closed");
        setDisplayedTarget(null);
        setDisplayedCompanion(null);
        return;
      }

      setPeekAnimating(true);
      setPeekPhase("closing");
      peekCloseTimer = window.setTimeout(() => {
        peekCloseTimer = null;
        if (props.peekTarget) return;
        setPeekAnimating(false);
        setPeekPhase("closed");
        setDisplayedTarget(null);
        setDisplayedCompanion(null);
      }, 120);
    },
  );

  // Sync companion pane while drawer is open (keep snapshot intact during drawer exit slide)
  createEffect(
    () => props.peekCompanion,
    (comp) => {
      if (props.peekTarget) {
        setDisplayedCompanion(comp);
      }
    },
  );

  onCleanup(() => {
    activeDragCleanup?.();
    activePeekResizeCleanup?.();
    suppressClickCleanup?.();
    clearPeekTimers();
    for (const t of arrivalTimers.values()) window.clearTimeout(t);
    arrivalTimers.clear();
  });

  const handleRootPointerDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      !target?.closest(
        ".kb-ws-popover, .kb-ws-pill-btn, .kb-peek-ws-wrap, .kb-new-wrap, .kb-topbar-menu-wrap",
      )
    ) {
      setWsMenuCardId(null);
      setPeekWsMenuOpen(false);
      setNewWsMenuOpen(false);
      setFilterMenuOpen(false);
      setViewMenuOpen(false);
    }
    if (!target?.closest(".kb-search-wrap")) {
      setSearchFocused(false);
    }
    if (!target?.closest(".kb-colon-bar")) {
      setColonOpen(false);
    }
  };

  // Close open board workspace popovers on Escape before global Escape closes the peek drawer
  createEffect(
    () =>
      Boolean(
        newWsMenuOpen() ||
          peekWsMenuOpen() ||
          wsMenuCardId() ||
          filterMenuOpen() ||
          viewMenuOpen(),
      ),
    (hasOpenMenu) => {
      if (!hasOpenMenu) return;
      const onEsc = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setNewWsMenuOpen(false);
          setPeekWsMenuOpen(false);
          setWsMenuCardId(null);
          setFilterMenuOpen(false);
          setViewMenuOpen(false);
        }
      };
      window.addEventListener("keydown", onEsc, true);
      return () => window.removeEventListener("keydown", onEsc, true);
    },
  );

  // Board-level keyboard navigation (`/` search, `:` command prompt, hjkl/arrows, Enter)
  createEffect(
    () => true,
    () => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
        const ae = document.activeElement as HTMLElement | null;
        if (
          ae &&
          (ae.tagName === "INPUT" ||
            ae.tagName === "TEXTAREA" ||
            ae.tagName === "SELECT" ||
            ae.isContentEditable ||
            Boolean(ae.closest(".xterm, .xterm-screen")))
        ) {
          return;
        }
        if (
          document.querySelector(
            '[role="dialog"], [aria-modal="true"], .modal-backdrop, .ql-backdrop, .parity-modal-backdrop, .glass-menu',
          )
        ) {
          return;
        }

        if (e.key === "/") {
          e.preventDefault();
          setColonOpen(false);
          setSearchFocused(true);
          searchInputRef?.focus();
          searchInputRef?.select();
          return;
        }

        if (e.key === ":") {
          e.preventDefault();
          setSearchFocused(false);
          setColonInput("");
          setColonOpen(true);
          requestAnimationFrame(() => colonInputRef?.focus());
          return;
        }

        if (e.key === "ArrowDown" || e.key === "j") {
          if (props.peekTarget && e.key === "j") return;
          e.preventDefault();
          moveSelection("down");
          return;
        }
        if (e.key === "ArrowUp" || e.key === "k") {
          if (props.peekTarget && e.key === "k") return;
          e.preventDefault();
          moveSelection("up");
          return;
        }
        if (e.key === "ArrowLeft" || e.key === "h") {
          if (props.peekTarget) return;
          e.preventDefault();
          moveSelection("left");
          return;
        }
        if (e.key === "ArrowRight" || e.key === "l") {
          if (props.peekTarget) return;
          e.preventDefault();
          moveSelection("right");
          return;
        }
        if (e.key === "Enter" && !props.peekTarget && props.selectedCardId) {
          const card = cardById().get(props.selectedCardId);
          if (card) {
            e.preventDefault();
            props.onOpenPeek({ kind: card.kind, id: card.id, openedColumn: card.column });
          }
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    },
  );

  // Pointer-event drag-and-drop (100% reliable on Linux Wayland + WebKitGTK)
  const startCardPointerDrag = (e: PointerEvent, card: KanbanCard) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, a, .kb-ws-popover, .kb-sub-row")) return;

    activeDragCleanup?.();

    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    let prevSelect = "";

    const resolveDropTargets = (cx: number, cy: number) => {
      const els = document.elementsFromPoint(cx, cy);
      let hoverCol: KanbanColumnId | null = null;
      let hoverWs: string | null = null;
      for (const el of els) {
        if (!hoverWs) {
          const wsAttr = (el as HTMLElement).dataset?.kanbanWs;
          if (wsAttr) hoverWs = wsAttr;
        }
        if (!hoverCol) {
          const colAttr = (el as HTMLElement).dataset?.kanbanCol as KanbanColumnId | undefined;
          if (colAttr) hoverCol = colAttr;
        }
        if (hoverCol && hoverWs) break;
      }
      return { hoverCol, hoverWs };
    };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      if (!moved) {
        moved = true;
        prevSelect = document.body.style.userSelect;
        document.body.style.userSelect = "none";
      }
      const { hoverCol, hoverWs } = resolveDropTargets(ev.clientX, ev.clientY);
      setDragState({
        card,
        startX,
        startY,
        x: ev.clientX,
        y: ev.clientY,
        active: true,
        hoverCol,
        hoverWs,
      });
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      if (moved) {
        document.body.style.userSelect = prevSelect;
      }
      if (activeDragCleanup === cleanup) activeDragCleanup = null;
    };

    const onCancel = () => {
      cleanup();
      setDragState(null);
    };

    const onUp = (ev: PointerEvent) => {
      cleanup();
      const st = dragState();
      setDragState(null);
      if (!moved) return;
      suppressNextClick();
      if (!st) return;

      const { hoverCol, hoverWs } = resolveDropTargets(ev.clientX, ev.clientY);

      if (hoverWs && hoverWs !== card.workspace) {
        if (card.kind === "draft") {
          props.onRetargetDraft(card.id, hoverWs);
        } else {
          props.onMoveRunWorkspace(card.id, card.workspace, hoverWs);
        }
      }

      if (hoverCol && hoverCol !== card.column) {
        if (card.kind === "draft") {
          if (hoverCol === "working") {
            props.onLaunchDraft(card.id);
          } else if (hoverCol === "done") {
            props.onDiscardDraft(card.id);
          }
        } else if (card.run) {
          if (card.column === "done" && hoverCol !== "done") {
            props.onRestoreRun(card.id);
            if (hoverCol === "queued") {
              props.onSnoozeRun(card.run);
            }
          } else if (hoverCol === "done") {
            props.onArchiveRun(card.id);
          } else if (hoverCol === "queued") {
            if (!card.isSnoozed) props.onSnoozeRun(card.run);
          } else if (card.isSnoozed) {
            props.onWakeRun(card.id);
          }
        }
      }
    };

    activeDragCleanup = cleanup;
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
  };

  // Resizable side-peek left border drag
  const startPeekResize = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    activePeekResizeCleanup?.();
    const startX = e.clientX;
    const rootW = rootRef?.getBoundingClientRect().width ?? window.innerWidth;
    const hasSplit = Boolean(props.peekCompanion);
    const activeSavedW = hasSplit ? peekSplitWidthPx() : peekWidthPx();
    const startW =
      activeSavedW ?? Math.round(rootW * (hasSplit ? 0.88 : peekWide() ? 0.62 : 0.46));
    const prevSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    setPeekResizing(true);

    const onMove = (ev: PointerEvent) => {
      const delta = startX - ev.clientX;
      const minW = hasSplit ? 680 : 360;
      const next = Math.max(minW, Math.min(Math.round(rootW * 0.92), startW + delta));
      if (hasSplit) setPeekSplitWidthPx(next);
      else setPeekWidthPx(next);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", cleanup, true);
      window.removeEventListener("pointercancel", cleanup, true);
      document.body.style.userSelect = prevSelect;
      setPeekResizing(false);
      if (activePeekResizeCleanup === cleanup) activePeekResizeCleanup = null;
    };
    activePeekResizeCleanup = cleanup;
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", cleanup, true);
    window.addEventListener("pointercancel", cleanup, true);
  };

  const peekCard = createMemo(() => {
    const t = displayedTarget();
    if (!t) return null;
    return cardById().get(t.id) ?? null;
  });

  const peekColumnList = createMemo(() => {
    const c = peekCard();
    if (!c) return [] as KanbanCard[];
    return snapshot().byColumn[c.column] ?? [];
  });

  const stepPeekCard = (delta: -1 | 1) => {
    const cur = peekCard();
    if (!cur) return;
    const list = peekColumnList();
    const idx = list.findIndex((c) => c.id === cur.id);
    if (idx < 0) return;
    const next = list[idx + delta];
    if (!next) return;
    props.onOpenPeek({ kind: next.kind, id: next.id, openedColumn: next.column });
  };

  const peekWorkspace = createMemo(() => {
    const card = peekCard();
    if (card) return card.workspace;
    const t = displayedTarget();
    if (!t) return HOME_WS;
    if (t.kind === "draft") {
      return props.drafts[t.id]?.workspace || HOME_WS;
    }
    const r = props.runs.find((x) => x.id === t.id);
    return (r?.workspace || HOME_WS).trim() || HOME_WS;
  });

  const renderCard = (card: Accessor<KanbanCard>) => {
    const isSelected = () => props.selectedCardId === card().id;
    const isPeeked = () => props.peekTarget?.id === card().id;
    const isParentFocused = () =>
      isPeeked() && (!props.peekCompanion || props.peekFocusSlot === "parent");
    const isDraggingThis = () => dragState()?.active && dragState()?.card.id === card().id;
    const isArrived = () => arrivedIds().has(card().id);
    const pill = () => statusPillLabel(card(), boardClockMs());
    const wsAccent = () => workspaceAccentIndex(card().workspace);
    const wsLabel = () => (card().workspace === HOME_WS ? "Home" : card().workspace);
    const isApproval = () => (card().status || "").toLowerCase() === "waiting_approval";
    const isUrgent = () => isApproval() || card().lifecycle === "failed";
    const menuOpen = () => wsMenuCardId() === card().id;

    const subExpanded = () => Boolean(expandedSubsByCard()[card().id]);
    const visibleSubs = () => {
      const subs = card().subItems;
      return subExpanded() || subs.length <= 3 ? subs : subs.slice(0, 3);
    };
    const hiddenSubCount = () => Math.max(0, card().subItems.length - visibleSubs().length);

    return (
      <div
        class={`kb-card kind-${card().kind} col-${card().column} tone-${card().tone} ${
          isUrgent() ? "is-urgent" : ""
        } ${isSelected() ? "is-selected" : ""} ${isPeeked() ? "is-peeked" : ""} ${
          isParentFocused() ? "is-peek-focused" : ""
        } ${isDraggingThis() ? "is-dragging" : ""} ${isArrived() ? "kb-card-arrived" : ""}`}
        data-kb-card-id={card().id}
        onPointerDown={(e) => startCardPointerDrag(e, card())}
        onContextMenu={(e) => props.onCardContextMenu(e, card())}
        onClick={(e) => {
          if ((e.target as HTMLElement | null)?.closest("button, .kb-ws-popover, .kb-sub-row")) return;
          const c = card();
          props.onSelectCard(c.id);
          props.onOpenPeek({ kind: c.kind, id: c.id, openedColumn: c.column });
        }}
      >
        <div class="kb-card-top">
          <span
            class={`kb-status-dot tone-${card().tone} ${
              card().lifecycle === "working" ? "is-live" : ""
            } ${card().kind === "draft" ? "is-draft" : ""}`}
          />
          <span class="kb-card-title" title={card().title}>
            {card().title}
          </span>
          <Show when={card().pinned}>
            <span class="kb-pin-star" title="Pinned">
              <IconStar size={11} filled />
            </span>
          </Show>
          <Show when={card().updatedAt > 0 && !card().isSnoozed}>
            <span class="kb-card-age">{formatAgo(card().updatedAt, boardClockMs())}</span>
          </Show>
        </div>

        <Show when={card().liveActivity || card().snippet}>
          <div class={`kb-card-body ${card().liveActivity ? "is-live-act" : ""}`}>
            {card().liveActivity || card().snippet}
          </div>
        </Show>

        <div class="kb-card-meta">
          <div class="kb-ws-pill-wrap">
            <button
              type="button"
              class={`kb-ws-pill ws-accent-${wsAccent()} kb-ws-pill-btn`}
              title={`Workspace: ${wsLabel()} · click to reassign`}
              onClick={(e) => {
                e.stopPropagation();
                const id = card().id;
                setWsMenuCardId((cur) => (cur === id ? null : id));
              }}
            >
              <span class={`kb-ws-dot ws-accent-${wsAccent()}`} />
              <span>{wsLabel()}</span>
            </button>
            <Show when={menuOpen()}>
              <div class="kb-ws-popover" onPointerDown={(e) => e.stopPropagation()}>
                <div class="kb-ws-pop-head">Move to workspace</div>
                <For each={workspaceListForMenu()} keyed={(w) => w}>
                  {(w) => (
                    <button
                      type="button"
                      class={`kb-ws-pop-item ${w() === card().workspace ? "active" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setWsMenuCardId(null);
                        const c = card();
                        if (w() === c.workspace) return;
                        if (c.kind === "draft") {
                          props.onRetargetDraft(c.id, w());
                        } else {
                          props.onMoveRunWorkspace(c.id, c.workspace, w());
                        }
                      }}
                    >
                      <span class={`kb-ws-dot ws-accent-${workspaceAccentIndex(w())}`} />
                      <span>{w() === HOME_WS ? "Home" : `/${w()}`}</span>
                    </button>
                  )}
                </For>
                <div class="kb-ws-pop-divider" />
                <button
                  type="button"
                  class="kb-ws-pop-item kb-ws-pop-add"
                  onClick={(e) => {
                    e.stopPropagation();
                    setWsMenuCardId(null);
                    const c = card();
                    props.onAddWorkspace((newWs, newDir) => {
                      if (newWs === c.workspace && (!newDir || c.kind !== "draft")) return;
                      if (c.kind === "draft") {
                        props.onRetargetDraft(c.id, newWs, newDir);
                      } else {
                        props.onMoveRunWorkspace(c.id, c.workspace, newWs);
                      }
                    });
                  }}
                >
                  <IconPlus size={12} />
                  <span>Add workspace…</span>
                </button>
              </div>
            </Show>
          </div>

          <Show when={pill()}>
            <span
              class={`kb-state-chip tone-${card().tone} ${
                card().column === "needs_you" && card().naturalColumn === "ready" ? "is-anchored" : ""
              }`}
            >
              <Show when={card().isSnoozed}>
                <IconClock size={10} />
              </Show>
              <span>{pill()}</span>
            </span>
          </Show>

          <Show when={card().provider || card().model}>
            <span class="kb-model-chip" title={`${card().provider} ${card().model}`.trim()}>
              <Show when={card().provider}>
                <ProviderIcon kind={card().provider} size={11} />
              </Show>
              <span>{shortModelName(card().model) || card().provider}</span>
            </span>
          </Show>

          <Show when={card().useWorktree || card().branch}>
            <span class="kb-branch-chip" title={card().branch || "Isolated worktree"}>
              <IconBranch size={10} />
              <span>{card().branch ? card().branch.slice(0, 16) : "wt"}</span>
            </span>
          </Show>
        </div>

        {/* Nested Sub-Items Tree (subagents, side chats, attached terminals/diffs/files) */}
        <Show when={card().subItems.length > 0}>
          <div class="kb-sub-tree">
            <For each={visibleSubs()} keyed={(s) => s.id}>
              {(sub) => {
                const isSubOpen = () =>
                  isPeeked() && props.peekCompanion?.id === sub().id;
                const isSubFocused = () =>
                  isSubOpen() && props.peekFocusSlot === "companion";
                return (
                  <div
                    class={`kb-sub-row kind-${sub().kind} tone-${sub().tone} ${
                      isSubOpen() ? "is-sub-open" : ""
                    } ${isSubFocused() ? "is-sub-focused" : ""}`}
                    title={`${sub().label} · click to open in split peek (Alt+H/L to cycle)`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const c = card();
                      const s = sub();
                      props.onOpenCompanion(
                        { kind: s.kind, id: s.id, parentId: c.id },
                        { kind: c.kind, id: c.id, openedColumn: c.column },
                      );
                    }}
                  >
                    <span class="kb-sub-branch" aria-hidden="true" />
                    <span
                      class={`kb-sub-glyph tone-${sub().tone} ${sub().isLive ? "is-live" : ""}`}
                    >
                      {subItemGlyph(sub().kind)}
                    </span>
                    <span class="kb-sub-label">{sub().label}</span>
                    <Show when={sub().unread}>
                      <span class="kb-sub-unread-dot" aria-label="Unread" />
                    </Show>
                    <Show when={sub().closable}>
                      <button
                        type="button"
                        class="kb-sub-close"
                        title="Close companion"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onDetachCompanion(card().id, sub().kind, sub().id);
                        }}
                      >
                        ×
                      </button>
                    </Show>
                  </div>
                );
              }}
            </For>
            <Show when={hiddenSubCount() > 0 || (subExpanded() && card().subItems.length > 3)}>
              <button
                type="button"
                class="kb-sub-more-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  const id = card().id;
                  setExpandedSubsByCard((prev) => ({ ...prev, [id]: !prev[id] }));
                }}
              >
                {subExpanded() ? "Show fewer" : `+${hiddenSubCount()} more`}
              </button>
            </Show>
          </div>
        </Show>

        {/* Contextual quick actions (urgent/draft always visible; quiet on Idle/Done until hover/select) */}
        <div
          class={`kb-card-actions ${
            card().kind === "draft" || isApproval() || card().isSnoozed ? "always-show" : "hover-quiet"
          }`}
        >
          <Show when={card().kind === "draft" && !card().draft?.launching}>
            <button
              type="button"
              class="kb-act-btn primary"
              title="Send & launch now"
              onClick={(e) => {
                e.stopPropagation();
                props.onLaunchDraft(card().id);
              }}
            >
              <IconPlay size={10} />
              <span>Send</span>
            </button>
            <button
              type="button"
              class="kb-act-btn subtle"
              title="Discard draft"
              onClick={(e) => {
                e.stopPropagation();
                props.onDiscardDraft(card().id);
              }}
            >
              <IconClose size={10} />
            </button>
          </Show>

          <Show when={card().kind === "run" && card().isSnoozed}>
            <button
              type="button"
              class="kb-act-btn primary"
              title="Wake snoozed thread"
              onClick={(e) => {
                e.stopPropagation();
                props.onWakeRun(card().id);
              }}
            >
              <IconPlay size={10} />
              <span>Wake</span>
            </button>
          </Show>

          <Show when={card().kind === "run" && isApproval()}>
            <button
              type="button"
              class="kb-act-btn warn"
              title="Approve pending step / tool (Alt+Y)"
              onClick={(e) => {
                e.stopPropagation();
                props.onApproveRun(card().id);
              }}
            >
              <IconCheck size={10} />
              <span>Approve</span>
            </button>
          </Show>

          <Show when={card().kind === "run" && card().column === "ready"}>
            <button
              type="button"
              class="kb-act-btn subtle"
              title="Mark Done (Alt+W)"
              onClick={(e) => {
                e.stopPropagation();
                props.onArchiveRun(card().id);
              }}
            >
              <IconCheck size={10} />
              <span>Done</span>
            </button>
          </Show>

          <Show when={card().kind === "run" && card().column === "done"}>
            <button
              type="button"
              class="kb-act-btn subtle"
              title="Restore to active board"
              onClick={(e) => {
                e.stopPropagation();
                props.onRestoreRun(card().id);
              }}
            >
              <IconRefresh size={10} />
              <span>Restore</span>
            </button>
          </Show>
        </div>
      </div>
    );
  };

  return (
    <div
      class={`kb-root ${compactCards() ? "kb-compact" : ""} ${props.peekTarget ? "has-peek" : ""} ${
        props.peekCompanion ? "has-split" : ""
      }`}
      tabindex={-1}
      ref={(el) => {
        rootRef = el;
      }}
      onPointerDown={handleRootPointerDown}
    >
      {/* Main board surface (stays live and visible when side-peek opens) */}
      <div
        class={`kb-main ${props.peekTarget ? "has-peek-open" : ""} ${
          peekPhase() === "open" && !peekAnimating() ? "has-peek-settled" : ""
        }`}
      >
        <header class="kb-topbar">
          <div class="kb-topbar-left">
            <div class="kb-brand">
              <IconHome size={14} />
              <span>Home</span>
            </div>

            <div class="kb-view-switch" role="tablist" aria-label="Home layout mode">
              <button
                type="button"
                role="tab"
                aria-selected="false"
                class="kb-view-btn"
                title="Switch Home to horizontal scrollable Strip"
                onClick={() => props.onSwitchToStrip()}
              >
                Strip
              </button>
              <button
                type="button"
                role="tab"
                aria-selected="true"
                class="kb-view-btn active"
                title="Home Kanban Board view"
              >
                <IconGrid size={11} />
                <span>Board</span>
              </button>
            </div>

            <div class="kb-ws-bar" role="group" aria-label="Filter by workspace">
              <button
                type="button"
                class={`kb-ws-chip ${props.workspaceFilter === null ? "active" : ""}`}
                onClick={() => props.onWorkspaceFilterChange(null)}
              >
                <span>All</span>
                <span class="kb-ws-cnt">
                  {snapshot().totalCounts.queued +
                    snapshot().totalCounts.working +
                    snapshot().totalCounts.needs_you +
                    snapshot().totalCounts.ready}
                </span>
              </button>
              <For each={snapshot().allWorkspaces} keyed={(w) => w}>
                {(w) => {
                  const isDropHover = () =>
                    dragState()?.active &&
                    dragState()?.hoverWs === w() &&
                    dragState()?.card.workspace !== w();
                  const accent = () => workspaceAccentIndex(w());
                  return (
                    <button
                      type="button"
                      data-kanban-ws={w()}
                      class={`kb-ws-chip ${props.workspaceFilter === w() ? "active" : ""} ${
                        isDropHover() ? "is-drop-target" : ""
                      }`}
                      title={`Filter to ${w() === HOME_WS ? "Home" : `/${w()}`} · right-click to manage · drop a card to move`}
                      onClick={() =>
                        props.onWorkspaceFilterChange(props.workspaceFilter === w() ? null : w())
                      }
                      onContextMenu={(e) => {
                        if (!props.onWorkspaceContextMenu) return;
                        e.preventDefault();
                        e.stopPropagation();
                        props.onWorkspaceContextMenu(e, w());
                      }}
                    >
                      <span class={`kb-ws-dot ws-accent-${accent()}`} />
                      <span>{w() === HOME_WS ? "Home" : w()}</span>
                      <Show when={(snapshot().workspaceCounts[w()] ?? 0) > 0}>
                        <span class="kb-ws-cnt">{snapshot().workspaceCounts[w()]}</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
              <button
                type="button"
                class="kb-ws-chip kb-ws-add-chip"
                title="Add workspace (open folder, create workspace, or clone repo)"
                aria-label="Add workspace"
                onClick={() =>
                  props.onAddWorkspace((newWs) => {
                    props.onWorkspaceFilterChange(newWs);
                  })
                }
              >
                <IconPlus size={11} />
              </button>
            </div>
          </div>

          <div class="kb-topbar-right">
            <div class="kb-search-wrap">
              <div class={`kb-search-box ${searchTokens().length > 0 ? "has-tokens" : ""}`}>
                <IconSearch size={12} />
                <For each={searchTokens()} keyed={(t) => t.raw}>
                  {(tok) => (
                    <span class="kb-search-pill">
                      <span>{tok().raw}</span>
                      <button
                        type="button"
                        class="kb-search-pill-x"
                        aria-label={`Remove ${tok().raw}`}
                        onClick={() =>
                          setSearchTokens((prev) => prev.filter((x) => x.raw !== tok().raw))
                        }
                      >
                        ×
                      </button>
                    </span>
                  )}
                </For>
                <input
                  ref={(el) => {
                    searchInputRef = el;
                  }}
                  type="text"
                  class="kb-search-input"
                  placeholder={searchTokens().length > 0 ? "Add filter…" : "Filter threads…"}
                  value={searchQuery()}
                  onFocus={() => {
                    setSearchFocused(true);
                    setSearchSugIdx(0);
                  }}
                  onInput={(e) => {
                    const ex = extractKanbanSearchTokens(e.currentTarget.value, searchTokens());
                    setSearchTokens(ex.tokens);
                    setSearchQuery(ex.remainingText);
                    setSearchSugIdx(0);
                  }}
                  onKeyDown={(e) => {
                    const sugs = searchSuggestions();
                    if (e.key === "Backspace" && !searchQuery() && searchTokens().length > 0) {
                      e.preventDefault();
                      setSearchTokens((prev) => prev.slice(0, -1));
                      return;
                    }
                    if (e.key === "ArrowDown" && sugs.length > 0) {
                      e.preventDefault();
                      setSearchSugIdx((i) => (i + 1) % sugs.length);
                      return;
                    }
                    if (e.key === "ArrowUp" && sugs.length > 0) {
                      e.preventDefault();
                      setSearchSugIdx((i) => (i - 1 + sugs.length) % sugs.length);
                      return;
                    }
                    if (e.key === "Tab" && sugs.length > 0) {
                      e.preventDefault();
                      const pick = sugs[Math.min(searchSugIdx(), sugs.length - 1)];
                      if (pick) applySearchSuggestion(pick.insert);
                      return;
                    }
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const rawFrag = searchQuery().trim();
                      if (sugs.length > 0 && rawFrag.includes(":")) {
                        const pick = sugs[Math.min(searchSugIdx(), sugs.length - 1)];
                        if (pick) {
                          applySearchSuggestion(pick.insert);
                          return;
                        }
                      }
                      openFirstMatchingCard();
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      if (searchQuery() || searchTokens().length > 0) {
                        clearAllSearch();
                      } else {
                        setSearchFocused(false);
                        e.currentTarget.blur();
                      }
                    }
                  }}
                />
                <Show when={searchQuery() || searchTokens().length > 0}>
                  <button
                    type="button"
                    class="kb-search-clear"
                    aria-label="Clear filter"
                    onClick={clearAllSearch}
                  >
                    ×
                  </button>
                </Show>
              </div>

              <Show when={searchSuggestions().length > 0}>
                <div class="kb-search-dropdown" role="listbox">
                  <For each={searchSuggestions()} keyed={(s) => s.id}>
                    {(sug, idx) => (
                      <button
                        type="button"
                        class={`kb-search-sug ${idx() === searchSugIdx() ? "active" : ""}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applySearchSuggestion(sug().insert);
                        }}
                      >
                        <span class="kb-search-sug-label">{sug().label}</span>
                        <span class="kb-search-sug-desc">{sug().desc}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>

            {/* Filter popover */}
            <div class="kb-topbar-menu-wrap">
              <button
                type="button"
                class={`kb-tool-btn ${filterMenuOpen() || activeFilterCount() > 0 ? "active" : ""}`}
                title="Filter threads by status, workspace, or provider"
                aria-haspopup="menu"
                aria-expanded={filterMenuOpen() ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  setViewMenuOpen(false);
                  setNewWsMenuOpen(false);
                  setWsMenuCardId(null);
                  setPeekWsMenuOpen(false);
                  setFilterMenuOpen((v) => !v);
                }}
              >
                <span>Filter</span>
                <Show when={activeFilterCount() > 0}>
                  <span class="kb-ws-cnt">{activeFilterCount()}</span>
                </Show>
                <IconChevronDown size={11} />
              </button>
              <Show when={filterMenuOpen()}>
                <div
                  class="kb-ws-popover kb-filter-popover"
                  role="menu"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div class="kb-ws-pop-head">Status</div>
                  {(
                    [
                      { value: "waiting", label: "Needs You" },
                      { value: "working", label: "Running" },
                      { value: "unread", label: "Unread" },
                      { value: "draft", label: "Drafts" },
                      { value: "snoozed", label: "Snoozed" },
                      { value: "failed", label: "Failed" },
                      { value: "done", label: "Done" },
                    ] as const
                  ).map((st) => (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={hasFilterToken("is", st.value) ? "true" : "false"}
                      class={`kb-ws-pop-item ${hasFilterToken("is", st.value) ? "active" : ""}`}
                      onClick={() => toggleFilterToken("is", st.value)}
                    >
                      <span class="kb-pop-label">{st.label}</span>
                      <Show when={hasFilterToken("is", st.value)}>
                        <IconCheck size={12} />
                      </Show>
                    </button>
                  ))}

                  <div class="kb-ws-pop-divider" />
                  <div class="kb-ws-pop-head">Workspace</div>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={props.workspaceFilter === null ? "true" : "false"}
                    class={`kb-ws-pop-item ${props.workspaceFilter === null ? "active" : ""}`}
                    onClick={() => props.onWorkspaceFilterChange(null)}
                  >
                    <span class="kb-pop-label">All workspaces</span>
                    <Show when={props.workspaceFilter === null}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                  <For each={workspaceListForMenu()} keyed={(w) => w}>
                    {(w) => (
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={props.workspaceFilter === w() ? "true" : "false"}
                        class={`kb-ws-pop-item ${props.workspaceFilter === w() ? "active" : ""}`}
                        onClick={() =>
                          props.onWorkspaceFilterChange(props.workspaceFilter === w() ? null : w())
                        }
                      >
                        <span class={`kb-ws-dot ws-accent-${workspaceAccentIndex(w())}`} />
                        <span class="kb-pop-label">{w() === HOME_WS ? "Home" : `/${w()}`}</span>
                        <Show when={props.workspaceFilter === w()}>
                          <IconCheck size={12} />
                        </Show>
                      </button>
                    )}
                  </For>

                  <Show when={availableProviders().length > 0}>
                    <div class="kb-ws-pop-divider" />
                    <div class="kb-ws-pop-head">Provider</div>
                    <For each={availableProviders()} keyed={(p) => p}>
                      {(prov) => (
                        <button
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={hasFilterToken("by", prov()) ? "true" : "false"}
                          class={`kb-ws-pop-item ${hasFilterToken("by", prov()) ? "active" : ""}`}
                          onClick={() => toggleFilterToken("by", prov())}
                        >
                          <span class="kb-pop-label">{prov()}</span>
                          <Show when={hasFilterToken("by", prov())}>
                            <IconCheck size={12} />
                          </Show>
                        </button>
                      )}
                    </For>
                  </Show>

                  <Show when={activeFilterCount() > 0 || searchQuery()}>
                    <div class="kb-ws-pop-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      class="kb-ws-pop-item"
                      onClick={() => {
                        clearAllSearch();
                        props.onWorkspaceFilterChange(null);
                        setFilterMenuOpen(false);
                      }}
                    >
                      <span class="kb-pop-label">Clear all filters</span>
                    </button>
                  </Show>
                </div>
              </Show>
            </div>

            {/* View options popover */}
            <div class="kb-topbar-menu-wrap">
              <button
                type="button"
                class={`kb-tool-btn ${viewMenuOpen() || groupByWs() || compactCards() ? "active" : ""}`}
                title="Board display options"
                aria-haspopup="menu"
                aria-expanded={viewMenuOpen() ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  setFilterMenuOpen(false);
                  setNewWsMenuOpen(false);
                  setWsMenuCardId(null);
                  setPeekWsMenuOpen(false);
                  setViewMenuOpen((v) => !v);
                }}
              >
                <span>View</span>
                <IconChevronDown size={11} />
              </button>
              <Show when={viewMenuOpen()}>
                <div
                  class="kb-ws-popover kb-view-popover"
                  role="menu"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div class="kb-ws-pop-head">Display</div>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={groupByWs() ? "true" : "false"}
                    class={`kb-ws-pop-item ${groupByWs() ? "active" : ""}`}
                    onClick={toggleGroupByWs}
                  >
                    <IconFolder size={12} />
                    <span class="kb-pop-label">Group by workspace</span>
                    <Show when={groupByWs()}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={showDone() ? "true" : "false"}
                    class={`kb-ws-pop-item ${showDone() ? "active" : ""}`}
                    onClick={toggleShowDone}
                  >
                    <IconCheck size={12} />
                    <span class="kb-pop-label">Show Done column</span>
                    <Show when={snapshot().doneTotal > 0}>
                      <span class="kb-ws-cnt">{snapshot().doneTotal}</span>
                    </Show>
                    <Show when={showDone()}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={compactCards() ? "true" : "false"}
                    class={`kb-ws-pop-item ${compactCards() ? "active" : ""}`}
                    onClick={toggleCompactCards}
                  >
                    <IconGrid size={12} />
                    <span class="kb-pop-label">Compact cards</span>
                    <Show when={compactCards()}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                  <Show when={props.onOpenWorkspaceSettings}>
                    <div class="kb-ws-pop-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      class="kb-ws-pop-item"
                      onClick={() => {
                        setViewMenuOpen(false);
                        props.onOpenWorkspaceSettings?.(props.workspaceFilter ?? undefined);
                      }}
                    >
                      <span class="kb-pop-label">Manage workspaces…</span>
                    </button>
                  </Show>
                </div>
              </Show>
            </div>

            <div class="kb-new-wrap">
              <div class="kb-new-group has-menu">
                <button
                  type="button"
                  class="kb-new-btn"
                  title={
                    props.workspaceFilter
                      ? `New thread in ${props.workspaceFilter === HOME_WS ? "Home" : `/${props.workspaceFilter}`} (Alt+N)`
                      : "New thread (Alt+N) — choose workspace inside or click ▾"
                  }
                  onClick={() => {
                    setNewWsMenuOpen(false);
                    props.onNewDraft(props.workspaceFilter ?? undefined);
                  }}
                >
                  <IconPlus size={12} />
                  <span>New</span>
                </button>
                <button
                  type="button"
                  class={`kb-new-caret-btn ${newWsMenuOpen() ? "open" : ""}`}
                  title="New thread in a specific workspace…"
                  aria-label="Choose workspace for new thread"
                  aria-haspopup="menu"
                  aria-expanded={newWsMenuOpen() ? "true" : "false"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setWsMenuCardId(null);
                    setPeekWsMenuOpen(false);
                    setNewWsMenuOpen((v) => !v);
                  }}
                >
                  <IconChevronDown size={11} />
                </button>
              </div>
              <Show when={newWsMenuOpen()}>
                <div
                  class="kb-ws-popover kb-new-ws-popover"
                  role="menu"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div class="kb-ws-pop-head">New chat in workspace</div>
                  <For each={workspaceListForMenu()} keyed={(w) => w}>
                    {(w) => (
                      <button
                        type="button"
                        role="menuitem"
                        class={`kb-ws-pop-item ${
                          (props.workspaceFilter ?? HOME_WS) === w() ? "active" : ""
                        }`}
                        onClick={() => {
                          setNewWsMenuOpen(false);
                          props.onNewDraft(w());
                        }}
                      >
                        <span class={`kb-ws-dot ws-accent-${workspaceAccentIndex(w())}`} />
                        <span>{w() === HOME_WS ? "Home" : `/${w()}`}</span>
                      </button>
                    )}
                  </For>
                  <div class="kb-ws-pop-divider" />
                  <button
                    type="button"
                    role="menuitem"
                    class="kb-ws-pop-item kb-ws-pop-add"
                    onClick={() => {
                      setNewWsMenuOpen(false);
                      props.onAddWorkspace((ws, dir) => props.onNewDraft(ws, dir));
                    }}
                  >
                    <IconPlus size={12} />
                    <span>Add workspace…</span>
                  </button>
                </div>
              </Show>
            </div>
          </div>
        </header>

        {/* Flat Column Board OR Workspace Swimlanes */}
        <Show
          when={!groupByWs()}
          fallback={
            <div class="kb-swimlanes-scroll">
              <div class="kb-swim-col-header-row">
                <For
                  each={KANBAN_COLUMNS.filter((c) => visibleColumns().includes(c.id))}
                  keyed={(c) => c.id}
                >
                  {(col) => (
                    <div class={`kb-swim-col-label col-${col().id}`}>
                      <span class={`kb-col-dot col-${col().id}`} />
                      <span>{col().label}</span>
                      <span class="kb-col-count">{snapshot().totalCounts[col().id]}</span>
                    </div>
                  )}
                </For>
              </div>
              <For each={swimlaneWorkspaces()} keyed={(w) => w}>
                {(ws) => {
                  const accent = () => workspaceAccentIndex(ws());
                  const wsDrop = () =>
                    dragState()?.active &&
                    dragState()?.hoverWs === ws() &&
                    dragState()?.card.workspace !== ws();
                  return (
                    <section
                      class={`kb-swimlane ${wsDrop() ? "is-drop-target" : ""}`}
                      data-kanban-ws={ws()}
                    >
                      <div
                        class="kb-swimlane-head"
                        onContextMenu={(e) => {
                          if (!props.onWorkspaceContextMenu) return;
                          e.preventDefault();
                          e.stopPropagation();
                          props.onWorkspaceContextMenu(e, ws());
                        }}
                      >
                        <span class={`kb-ws-dot ws-accent-${accent()}`} />
                        <span class="kb-swimlane-title">
                          {ws() === HOME_WS ? "Home" : `/${ws()}`}
                        </span>
                        <Show when={ws() !== HOME_WS && props.onWorkspaceContextMenu}>
                          <button
                            type="button"
                            class="kb-swimlane-add"
                            title={`Manage /${ws()}`}
                            aria-label={`Manage ${ws()}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onWorkspaceContextMenu?.(e, ws());
                            }}
                          >
                            ⋯
                          </button>
                        </Show>
                        <button
                          type="button"
                          class="kb-swimlane-add"
                          title={`New card in ${ws() === HOME_WS ? "Home" : `/${ws()}`}`}
                          onClick={() => props.onNewDraft(ws())}
                        >
                          <IconPlus size={11} />
                        </button>
                      </div>
                      <div class="kb-swimlane-cols">
                        <For
                          each={KANBAN_COLUMNS.filter((c) => visibleColumns().includes(c.id))}
                          keyed={(c) => c.id}
                        >
                          {(col) => {
                            const cards = createMemo(() =>
                              snapshot().byColumn[col().id].filter((c) => c.workspace === ws()),
                            );
                            const cellKey = () => `${ws()}:${col().id}`;
                            const cellLimit = createMemo(() => {
                              const base = swimCellLimits()[cellKey()] ?? SWIM_CELL_PAGE_SIZE;
                              const selId = props.selectedCardId;
                              if (selId) {
                                const selIdx = cards().findIndex((c) => c.id === selId);
                                if (selIdx >= base) return selIdx + 5;
                              }
                              return base;
                            });
                            const visibleCellCards = createMemo(() =>
                              cards().length > cellLimit() ? cards().slice(0, cellLimit()) : cards(),
                            );
                            const isHover = () =>
                              dragState()?.active &&
                              dragState()?.hoverCol === col().id &&
                              dragState()?.hoverWs === ws();
                            return (
                              <div
                                class={`kb-swim-cell col-${col().id} ${isHover() ? "is-drop-target" : ""}`}
                                data-kanban-col={col().id}
                                data-kanban-ws={ws()}
                              >
                                <For each={visibleCellCards()} keyed={(c) => c.id}>
                                  {(card) => renderCard(card)}
                                </For>
                                <Show when={cards().length > visibleCellCards().length}>
                                  <button
                                    type="button"
                                    class="kb-load-more-btn"
                                    onClick={() => {
                                      const k = cellKey();
                                      setSwimCellLimits((prev) => ({
                                        ...prev,
                                        [k]: (prev[k] ?? SWIM_CELL_PAGE_SIZE) + SWIM_CELL_PAGE_SIZE,
                                      }));
                                    }}
                                  >
                                    Show more ({cards().length - visibleCellCards().length} more)
                                  </button>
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
            </div>
          }
        >
          <div class="kb-columns-scroll">
            <For
              each={KANBAN_COLUMNS.filter((c) => visibleColumns().includes(c.id))}
              keyed={(c) => c.id}
            >
              {(col) => {
                const cards = () => snapshot().byColumn[col().id];
                const isDropHover = () =>
                  dragState()?.active &&
                  dragState()?.hoverCol === col().id &&
                  dragState()?.card.column !== col().id;
                const dropHint = () =>
                  dragState()?.active
                    ? describeDropAction(dragState()!.card, col().id, null)
                    : "";

                const isActiveCol = () => selectedColumnId() === col().id;

                return (
                  <section
                    class={`kb-column col-${col().id} ${
                      isActiveCol() ? "is-active-col" : ""
                    } ${
                      isDropHover() && dropHint() ? "is-drop-target" : ""
                    }`}
                    data-kanban-col={col().id}
                    aria-label={col().label}
                  >
                    <header class="kb-col-head">
                      <div class="kb-col-head-left">
                        <span
                          class={`kb-col-dot col-${col().id} ${
                            col().id === "needs_you" && snapshot().totalCounts.needs_you > 0
                              ? "is-attention"
                              : ""
                          }`}
                        />
                        <h3 class="kb-col-title">{col().label}</h3>
                        <span class="kb-col-count">
                          {col().id === "done"
                            ? snapshot().doneTotal
                            : snapshot().totalCounts[col().id]}
                        </span>
                      </div>
                      <Show when={col().id === "queued"}>
                        <button
                          type="button"
                          class="kb-col-add-btn"
                          title="Queue a new thread (Alt+N)"
                          onClick={() => props.onNewDraft(props.workspaceFilter ?? undefined)}
                        >
                          <IconPlus size={12} />
                        </button>
                      </Show>
                    </header>

                    <Show when={isDropHover() && dropHint()}>
                      <div class="kb-drop-banner">{dropHint()}</div>
                    </Show>

                    <KanbanColumnList
                      colId={col().id}
                      emptyText={col().emptyText}
                      cards={cards()}
                      compact={compactCards()}
                      expandedSubsByCard={expandedSubsByCard()}
                      selectedCardId={props.selectedCardId}
                      hideScrollIntoView={Boolean(
                        props.peekTarget &&
                          typeof window !== "undefined" &&
                          window.innerWidth <= 900,
                      )}
                      filterKey={boardFilterKey()}
                      doneTotal={snapshot().doneTotal}
                      onLoadMoreDone={() => setDoneLimit((n) => n + 25)}
                      onNewDraft={() => props.onNewDraft(props.workspaceFilter ?? undefined)}
                      renderCard={renderCard}
                    />
                  </section>
                );
              }}
            </For>
          </div>
        </Show>

        {/* Neovim-style `:` Colon Command Bar */}
        <Show when={colonOpen()}>
          <div class="kb-colon-bar" role="dialog" aria-label="Board command prompt">
            <span class="kb-colon-prefix">:</span>
            <input
              ref={(el) => {
                colonInputRef = el;
              }}
              type="text"
              class="kb-colon-input"
              placeholder="workspace, row#, new <ws>, filter <ws>, lanes, done, strip…"
              value={colonInput()}
              onInput={(e) => setColonInput(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  executeColonCommand();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setColonOpen(false);
                  setColonInput("");
                }
              }}
            />
            <span class="kb-colon-preview">
              {(() => {
                const it = colonIntent();
                if (it.kind === "strip") return "→ Switch Home to Strip";
                if (it.kind === "toggle_lanes") return "→ Toggle Swimlanes";
                if (it.kind === "toggle_done") return "→ Toggle Done column";
                if (it.kind === "clear_filters") return "→ Clear all filters";
                if (it.kind === "new_draft") {
                  const m = it.matches[0];
                  return `→ New draft in ${m ? (m.ws === HOME_WS ? "Home" : `/${m.ws}`) : "Home"}`;
                }
                if (it.kind === "filter_ws") {
                  const m = it.matches[0];
                  return m ? `→ Filter board: /${m.ws}` : "→ Show all workspaces";
                }
                const m = it.matches[0];
                return m
                  ? `→ Jump to ${m.ws === HOME_WS ? "Home" : `/${m.ws}`} (row ${m.rowNumber})`
                  : "No match";
              })()}
            </span>
          </div>
        </Show>
      </div>

      {/* Subtle depth scrim over board when side-peek is open (board stays interactive) */}
      <Show when={displayedTarget()}>
        <div
          class={`kb-peek-scrim ${peekPhase() === "open" ? "is-open" : ""} ${
            peekAnimating() ? "is-animating" : ""
          }`}
          aria-hidden="true"
        />
      </Show>

      {/* Right-hand Side-Peek Drawer (1 pane or 2-pane Split Peek) */}
      <Show when={displayedTarget()}>
        {(target) => {
          const card = () => peekCard();
          const ws = () => peekWorkspace();
          const wsAccent = () => workspaceAccentIndex(ws());
          const colList = () => peekColumnList();
          const colPos = () => {
            const c = card();
            if (!c) return -1;
            return colList().findIndex((x) => x.id === c.id);
          };
          const subItems = () => card()?.subItems ?? [];
          const hasSplit = () => Boolean(displayedCompanion());
          const peekRunId = createMemo(() => {
            const t = target();
            return t.kind === "run" ? t.id : "";
          });
          const peekDraftId = createMemo(() => {
            const t = target();
            return t.kind === "draft" ? t.id : "";
          });
          const drawerStyle = () => {
            const w = hasSplit() ? peekSplitWidthPx() : peekWidthPx();
            return w ? { width: `${w}px` } : undefined;
          };

          return (
            <aside
              class={`kb-peek-drawer ${hasSplit() ? "is-split" : ""} ${
                peekWide() ? "is-wide" : ""
              } ${peekPhase() === "open" ? "is-open" : ""} ${
                peekPhase() === "closing" ? "is-closing" : ""
              } ${peekAnimating() ? "is-animating" : ""} ${
                peekResizing() ? "is-resizing" : ""
              }`}
              style={drawerStyle()}
              aria-label="Thread side peek"
              aria-hidden={peekPhase() === "closing" ? "true" : undefined}
            >
              <div
                class="kb-peek-resize-handle"
                title="Drag to resize peek drawer · Double-click to reset"
                onPointerDown={startPeekResize}
                onDblClick={() => {
                  if (hasSplit()) setPeekSplitWidthPx(null);
                  else setPeekWidthPx(null);
                }}
              />
              <header class="kb-peek-bar">
                <div class="kb-peek-bar-left">
                  <Show when={colList().length > 1 && colPos() >= 0}>
                    <div class="kb-peek-stepper" role="group" aria-label="Step cards in column">
                      <button
                        type="button"
                        class="kb-peek-step-btn"
                        disabled={colPos() <= 0}
                        title="Previous card in column"
                        onClick={() => stepPeekCard(-1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        class="kb-peek-step-btn"
                        disabled={colPos() >= colList().length - 1}
                        title="Next card in column"
                        onClick={() => stepPeekCard(1)}
                      >
                        ↓
                      </button>
                    </div>
                  </Show>

                  <div class="kb-peek-ws-wrap">
                    <button
                      type="button"
                      class={`kb-ws-pill ws-accent-${wsAccent()}`}
                      title={
                        target().kind === "draft"
                          ? "Workspace · click to choose"
                          : "Workspace · click to move"
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        setNewWsMenuOpen(false);
                        setPeekWsMenuOpen((v) => !v);
                      }}
                    >
                      <span class={`kb-ws-dot ws-accent-${wsAccent()}`} />
                      <span>{ws() === HOME_WS ? "Home" : `/${ws()}`}</span>
                      <IconChevronDown size={10} class="kb-ws-pill-caret" />
                    </button>
                    <Show when={peekWsMenuOpen()}>
                      <div class="kb-ws-popover" onPointerDown={(e) => e.stopPropagation()}>
                        <div class="kb-ws-pop-head">
                          {target().kind === "draft" ? "Choose workspace" : "Move to workspace"}
                        </div>
                        <For each={workspaceListForMenu()} keyed={(w) => w}>
                          {(w) => (
                            <button
                              type="button"
                              class={`kb-ws-pop-item ${w() === ws() ? "active" : ""}`}
                              onClick={() => {
                                setPeekWsMenuOpen(false);
                                if (w() === ws()) return;
                                if (target().kind === "draft") {
                                  props.onRetargetDraft(target().id, w());
                                } else {
                                  props.onMoveRunWorkspace(target().id, ws(), w());
                                }
                              }}
                            >
                              <span class={`kb-ws-dot ws-accent-${workspaceAccentIndex(w())}`} />
                              <span>{w() === HOME_WS ? "Home" : `/${w()}`}</span>
                            </button>
                          )}
                        </For>
                        <div class="kb-ws-pop-divider" />
                        <button
                          type="button"
                          class="kb-ws-pop-item kb-ws-pop-add"
                          onClick={() => {
                            setPeekWsMenuOpen(false);
                            const cur = target();
                            const fromWs = ws();
                            props.onAddWorkspace((newWs, newDir) => {
                              if (newWs === fromWs && (!newDir || cur.kind !== "draft")) return;
                              if (cur.kind === "draft") {
                                props.onRetargetDraft(cur.id, newWs, newDir);
                              } else {
                                props.onMoveRunWorkspace(cur.id, fromWs, newWs);
                              }
                            });
                          }}
                        >
                          <IconPlus size={12} />
                          <span>Add workspace…</span>
                        </button>
                      </div>
                    </Show>
                  </div>

                  {/* Interactive Parent <-> Sub-item Rail Breadcrumb (synced with Alt+H / Alt+L) */}
                  <Show when={subItems().length > 0}>
                    <div class="kb-peek-rail" title="Use Alt+H / Alt+L to glide focus across parent and sub-items">
                      <button
                        type="button"
                        class={`kb-rail-pill ${
                          props.peekFocusSlot === "parent" || !props.peekCompanion ? "active" : ""
                        }`}
                        onClick={() => props.onFocusPeekSlot("parent")}
                      >
                        Main
                      </button>
                      <For each={subItems().slice(0, 4)} keyed={(s) => s.id}>
                        {(sub) => {
                          const isAct = () =>
                            props.peekCompanion?.id === sub().id &&
                            props.peekFocusSlot === "companion";
                          const isOpen = () => props.peekCompanion?.id === sub().id;
                          return (
                            <button
                              type="button"
                              class={`kb-rail-pill ${isAct() ? "active" : isOpen() ? "open" : ""}`}
                              title={sub().label}
                              onClick={() =>
                                props.onOpenCompanion({
                                  kind: sub().kind,
                                  id: sub().id,
                                  parentId: target().id,
                                })
                              }
                            >
                              <span>{subItemGlyph(sub().kind)}</span>
                              <span class="kb-rail-label">{sub().label}</span>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                </div>

                <div class="kb-peek-bar-right">
                  {/* Companion launchers (open right beside thread without leaving Home Board) */}
                  <Show when={target().kind === "run"}>
                    <div class="kb-peek-comp-tools">
                      <button
                        type="button"
                        class="kb-peek-btn icon"
                        title="Side chat in split peek (Alt+S)"
                        onClick={() => props.onSpawnCompanion("side")}
                      >
                        <IconBranch size={12} />
                      </button>
                      <button
                        type="button"
                        class="kb-peek-btn icon"
                        title="Terminal in split peek (Alt+T)"
                        onPointerEnter={() => {
                          if (props.onPreloadTerminal) props.onPreloadTerminal();
                          else void preloadXtermRuntime();
                        }}
                        onClick={() => props.onSpawnCompanion("term")}
                      >
                        <IconTerminal size={12} />
                      </button>
                      <button
                        type="button"
                        class="kb-peek-btn icon"
                        title="Diff in split peek (Alt+D)"
                        onClick={() => props.onSpawnCompanion("diff")}
                      >
                        <IconGitPr size={12} />
                      </button>
                      <button
                        type="button"
                        class="kb-peek-btn icon"
                        title="Files in split peek (Alt+P)"
                        onClick={() => props.onSpawnCompanion("files")}
                      >
                        <IconFileCode size={12} />
                      </button>
                    </div>
                  </Show>

                  <Show when={card()}>
                    {(c) => (
                      <Show when={c().kind === "run"}>
                        <button
                          type="button"
                          class="kb-peek-btn"
                          title={`Open in ${ws() === HOME_WS ? "Home Strip" : `/${ws()} strip`} (Alt+F)`}
                          onClick={() => props.onOpenInWorkspaceStrip(c())}
                        >
                          Strip ↗
                        </button>
                      </Show>
                    )}
                  </Show>

                  <Show when={target().kind === "run" && card()?.run}>
                    <Show
                      when={card()!.column === "done"}
                      fallback={
                        <button
                          type="button"
                          class="kb-peek-btn"
                          title="Mark Done (Alt+W)"
                          onClick={() => {
                            props.onArchiveRun(target().id);
                          }}
                        >
                          <IconCheck size={11} />
                          <span>Done</span>
                        </button>
                      }
                    >
                      <button
                        type="button"
                        class="kb-peek-btn"
                        title="Restore thread to active board"
                        onClick={() => props.onRestoreRun(target().id)}
                      >
                        <IconRefresh size={11} />
                        <span>Restore</span>
                      </button>
                    </Show>
                  </Show>

                  <button
                    type="button"
                    class="kb-peek-btn icon"
                    title={peekWide() ? "Standard peek width" : "Wider peek"}
                    onClick={() => {
                      setPeekWidthPx(null);
                      setPeekSplitWidthPx(null);
                      setPeekWide((v) => !v);
                    }}
                  >
                    {peekWide() ? "⤡" : "⤢"}
                  </button>

                  <button
                    type="button"
                    class="kb-peek-btn icon"
                    title="Close peek (Esc)"
                    onClick={() => props.onClosePeek()}
                  >
                    <IconClose size={13} />
                  </button>
                </div>
              </header>

              <div class={`kb-peek-split ${hasSplit() ? "is-two-pane" : ""}`}>
                <div
                  ref={(el) => {
                    peekParentPaneRef = el;
                  }}
                  class={`kb-peek-pane kb-peek-pane-parent ${
                    !hasSplit() || props.peekFocusSlot === "parent" ? "is-focused-pane" : ""
                  }`}
                  onMouseDown={() => {
                    if (props.peekFocusSlot !== "parent") props.onFocusPeekSlot("parent");
                  }}
                >
                  <Show
                    when={peekRunId()}
                    keyed
                    fallback={
                      <Show when={peekDraftId()} keyed>
                        {(draftId) => props.renderDraftPeek(draftId)}
                      </Show>
                    }
                  >
                    {(runId) => props.renderRunPeek(runId)}
                  </Show>
                </div>

                <Show when={displayedCompanion()}>
                  {(comp) => {
                    const isTermComp = () => comp().kind === "term";
                    return (
                      <div
                        class={`kb-peek-pane kb-peek-pane-companion ${
                          isTermComp() ? "is-term-companion" : ""
                        } ${props.peekFocusSlot === "companion" ? "is-focused-pane" : ""}`}
                        onMouseDown={() => {
                          if (props.peekFocusSlot !== "companion") props.onFocusPeekSlot("companion");
                        }}
                      >
                        <Show when={!isTermComp()}>
                          <div class="kb-comp-bar">
                            <span class="kb-comp-bar-label">
                              {subItemGlyph(comp().kind)}{" "}
                              {subItems().find((s) => s.id === comp().id)?.label || comp().kind}
                            </span>
                            <div class="kb-comp-bar-actions">
                              <span class="kb-comp-bar-hint">Alt+H/L</span>
                              <button
                                type="button"
                                class="kb-peek-btn icon"
                                title="Close companion split (Esc)"
                                onClick={() => props.onCloseCompanion(false)}
                              >
                                <IconClose size={12} />
                              </button>
                            </div>
                          </div>
                        </Show>
                        <div class="kb-comp-body">
                          {props.renderCompanionPeek(comp())}
                        </div>
                      </div>
                    );
                  }}
                </Show>
              </div>
            </aside>
          );
        }}
      </Show>

      {/* Pointer drag ghost */}
      <Show when={dragState()?.active ? dragState() : null}>
        {(st) => {
          const actionText = () => describeDropAction(st().card, st().hoverCol, st().hoverWs);
          return (
            <div
              class="kb-drag-ghost"
              style={{
                transform: `translate3d(${st().x + 12}px, ${st().y + 10}px, 0)`,
              }}
            >
              <div class="kb-drag-ghost-title">{st().card.title}</div>
              <Show when={actionText()}>
                <div class="kb-drag-ghost-action">{actionText()}</div>
              </Show>
            </div>
          );
        }}
      </Show>
    </div>
  );
}
