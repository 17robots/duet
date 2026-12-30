import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { type KeybindActionId, type KeybindMap, formatChord, getChord } from "./keybinds";
import { attachModalFocusTrap } from "./modalFocus";
import {
  MAX_PALETTE_RECENTS,
  rankPaletteItems,
  readRecentCommandIds,
  writeRecentCommandIds,
} from "./paletteSearch";
import type { InterfaceMode } from "./progressiveDisclosure";
import type {
  RunRecord,
  RunSearchHit,
  WorkflowFileInfo,
} from "./types";

export interface CommandPaletteProps {
  open: boolean;
  mode: "palette" | "threads";
  runs: RunRecord[];
  workflows: WorkflowFileInfo[];
  workspaces: string[];
  keybinds?: KeybindMap;
  onClose: () => void;
  onSelectRun: (run: RunRecord) => void;
  onSpawnDraft: (workflowName?: string, prefillPrompt?: string) => void;
  onSpawnSideChat: () => void;
  onSpawnTerminal: () => void;
  onToggleTerminalDrawer?: () => void;
  onSpawnFiles: () => void;
  onSpawnDiff: () => void;
  onSpawnPreview: () => void;
  onOpenSettings: () => void;
  onSwitchWorkspace: (ws: string) => void;
  onToggleOverview: () => void;
  onToggleRail?: () => void;
  onToggleActiveFilter?: () => void;
  onToggleThreadInfo?: () => void;
  onCycleWidth: () => void;
  onSettleAll?: () => void;
  onSnoozeFocused?: () => void;
  onRenameFocused?: () => void;
  onGoHome?: () => void;
  homeFeedScope?: "live" | "all";
  onToggleHomeFeedScope?: () => void;
  homeViewMode?: "strip" | "board";
  onToggleHomeViewMode?: () => void;
  onToggleCollapse?: () => void;
  onQuickLaunch?: () => void;
  onOpenProjectCreator?: () => void;
  onOpenImport?: () => void;
  onOpenConnect?: () => void;
  onReopenClosed?: () => void;
  onShowShortcuts?: () => void;
  onJumpAttention?: () => void;
  onApproveFocused?: () => void;
  onApproveAndNext?: () => void;
  onNavBack?: () => void;
  onNavForward?: () => void;
  onToggleMuteFocused?: () => void;
  onCopyFocusedLink?: () => void;
  onResetColumnWidth?: () => void;
  onTuckOtherColumns?: () => void;
  onOpenBroadcast?: () => void;
  onOpenSchedules?: () => void;
  onOpenUsageDashboard?: () => void;
  onOpenPrInbox?: () => void;
  onOpenIssues?: () => void;
  onOpenDevices?: () => void;
  onOpenThemeEditor?: () => void;
  onOpenDiagnostics?: () => void;
  onOpenSecrets?: () => void;
  onOpenGuestShare?: () => void;
  onCloneRepo?: () => void;
  onOpenWelcome?: () => void;
  interfaceMode?: InterfaceMode;
  onToggleInterfaceMode?: () => void;
  readerMode?: boolean;
  onToggleReaderMode?: () => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const [query, setQuery] = createSignal("");
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [searchHits, setSearchHits] = createSignal<RunSearchHit[]>([]);
  const [recentIds, setRecentIds] = createSignal<string[]>(readRecentCommandIds());
  const [showAllEmpty, setShowAllEmpty] = createSignal(false);
  let inputRef: HTMLInputElement | undefined;
  let dialogRef: HTMLDivElement | undefined;
  let listRef: HTMLDivElement | undefined;

  const recordRecent = (id: string) => {
    if (!id) return;
    const next = [id, ...recentIds().filter((x) => x !== id)].slice(0, MAX_PALETTE_RECENTS);
    setRecentIds(next);
    writeRecentCommandIds(next);
  };

  const kbHint = (action: KeybindActionId): string | undefined => {
    const ch = getChord(action, props.keybinds);
    return ch && ch.trim() ? formatChord(ch) : undefined;
  };

  createEffect(
    () => [props.open, props.mode] as const,
    ([open]) => {
      if (!open) return;
      setQuery("");
      setSelectedIdx(0);
      setSearchHits([]);
      setShowAllEmpty(false);
      setRecentIds(readRecentCommandIds());
      requestAnimationFrame(() => inputRef?.focus());
      const cleanup = attachModalFocusTrap(dialogRef, {
        initialFocus: () => inputRef ?? null,
      });
      return cleanup;
    },
  );

  // Reset selectedIdx when query changes (KB-1)
  createEffect(
    () => query(),
    () => {
      setSelectedIdx(0);
    },
  );

  // Live debounced SQLite full-text search across active + settled transcripts
  createEffect(
    () => ({ open: props.open, q: query().trim() }),
    ({ open, q }) => {
      if (!open || q.length < 2) {
        setSearchHits([]);
        return;
      }
      const timer = window.setTimeout(() => {
        void api
          .searchRuns(q)
          .then((hits) => {
            if (query().trim() === q) setSearchHits(hits);
          })
          .catch(() => setSearchHits([]));
      }, 170);
      return () => window.clearTimeout(timer);
    },
  );

  type PaletteItem = {
    id: string;
    group: string;
    title: string;
    sub: string;
    shortcut?: string;
    featured?: boolean;
    run: () => void;
  };

  const executeItem = (item: PaletteItem) => {
    recordRecent(item.id);
    item.run();
  };

  // Static actions + workflows + workspaces grouped into logical categories
  const baseItems = createMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [
      {
        id: "act-new",
        group: "Quick Actions",
        title: "New Chat",
        sub: "Opens a fresh chat column immediately to the right",
        shortcut: kbHint("newChat"),
        featured: true,
        run: () => {
          props.onClose();
          props.onSpawnDraft();
        },
      },
      {
        id: "act-side",
        group: "Quick Actions",
        title: "Open Side Chat",
        sub: "Branch a side conversation from the focused thread (or type /side)",
        shortcut: kbHint("sideChat"),
        run: () => {
          props.onClose();
          props.onSpawnSideChat();
        },
      },
      {
        id: "act-term-drawer",
        group: "Quick Actions",
        title: "Toggle / Focus Terminal",
        sub: "Focus the adjacent terminal column, or open one beside this thread",
        shortcut: kbHint("toggleTerminalDrawer"),
        run: () => {
          props.onClose();
          props.onToggleTerminalDrawer?.();
        },
      },
      {
        id: "act-term",
        group: "Quick Actions",
        title: "New Terminal Column",
        sub: "Opens a full-height interactive shell (native Dyn PTY) beside your chat",
        shortcut: kbHint("newTerminal"),
        featured: true,
        run: () => {
          props.onClose();
          props.onSpawnTerminal();
        },
      },
      {
        id: "act-files",
        group: "Quick Actions",
        title: "Open Files Viewer",
        sub: "Browse workspace files with syntax highlighting, inline Run, and Ask Chat",
        shortcut: kbHint("openFiles"),
        featured: true,
        run: () => {
          props.onClose();
          props.onSpawnFiles();
        },
      },
      {
        id: "act-diff",
        group: "Quick Actions",
        title: "Open PR & Diff View",
        sub: "Inspect local Git changes, recent commits, and GitHub Pull Requests",
        shortcut: kbHint("openDiff"),
        featured: true,
        run: () => {
          props.onClose();
          props.onSpawnDiff();
        },
      },
      {
        id: "act-preview",
        group: "Quick Actions",
        title: "Open Live Dev Preview",
        sub: "Preview localhost dev servers (5173, 3000, 8080…) with viewport presets",
        shortcut: kbHint("openPreview"),
        featured: true,
        run: () => {
          props.onClose();
          props.onSpawnPreview();
        },
      },
      {
        id: "act-settings",
        group: "Quick Actions",
        title: "Open Settings",
        sub: "Workspaces, providers & models, duet.dcf config, keybindings",
        shortcut: kbHint("openSettings"),
        featured: true,
        run: () => {
          props.onClose();
          props.onOpenSettings();
        },
      },
      {
        id: "act-overview",
        group: "Navigation",
        title: "Toggle Workspace Overview",
        sub: "Zoom out to inspect all workspaces and live columns",
        shortcut: kbHint("toggleOverview"),
        featured: true,
        run: () => {
          props.onClose();
          props.onToggleOverview();
        },
      },
      ...(props.onToggleRail
        ? [
            {
              id: "act-toggle-rail",
              group: "Navigation",
              title: "Toggle Workspace Navigator",
              sub: "Pin or hide the unified Workspace Navigator (hover left edge or hold Alt/Ctrl to peek)",
              shortcut: kbHint("toggleVerticalTabs"),
              run: () => {
                props.onClose();
                props.onToggleRail?.();
              },
            },
          ]
        : []),
      ...(props.onToggleActiveFilter
        ? [
            {
              id: "act-toggle-active-filter",
              group: "Navigation",
              title: "Toggle Active Threads Only Filter",
              sub: "Show only running, waiting, failed, or unread threads in Navigator & Overview",
              shortcut: kbHint("toggleInbox"),
              run: () => {
                props.onClose();
                props.onToggleActiveFilter?.();
              },
            },
          ]
        : []),
      ...(props.onToggleThreadInfo
        ? [
            {
              id: "act-toggle-thread-info",
              group: "Thread Actions",
              title: "Toggle Thread Info",
              sub: "Inspect PRs, non-empty side chats, and active subagents for the focused thread",
              shortcut: kbHint("toggleThreadInfo"),
              run: () => {
                props.onClose();
                props.onToggleThreadInfo?.();
              },
            },
          ]
        : []),
      {
        id: "act-width",
        group: "Layout & View",
        title: "Cycle Focused Column Width",
        sub: "1/3 → 1/2 → 2/3 → Full",
        shortcut: kbHint("cycleWidth"),
        run: () => {
          props.onClose();
          props.onCycleWidth();
        },
      },
      ...(props.onGoHome
        ? [
            {
              id: "act-go-home",
              group: "Navigation",
              title: "Jump to Home Row (No Workspace)",
              sub: "Workspace-free scratchpad & combined cross-repo strip",
              shortcut: kbHint("goHome"),
              run: () => {
                props.onClose();
                props.onGoHome?.();
              },
            },
          ]
        : []),
      ...(props.onToggleHomeFeedScope
        ? [
            {
              id: "act-toggle-home-feed-scope",
              group: "Layout & View",
              title:
                props.homeFeedScope === "all"
                  ? "Home Strip: Switch to Live Threads Only"
                  : "Home Strip: Show All Open Threads Together",
              sub:
                props.homeFeedScope === "all"
                  ? "Show only active, waiting, failed & unread threads on Home"
                  : "See every active open thread across all workspaces on one strip",
              shortcut: kbHint("toggleHomeFeedScope"),
              run: () => {
                props.onClose();
                props.onToggleHomeFeedScope?.();
              },
            },
          ]
        : []),
      ...(props.onToggleHomeViewMode
        ? [
            {
              id: "act-toggle-home-view-mode",
              group: "Layout & View",
              title:
                props.homeViewMode === "board"
                  ? "Home: Switch to Horizontal Strip"
                  : "Home: Switch to Kanban Board",
              sub:
                props.homeViewMode === "board"
                  ? "Return Home to the scrollable horizontal thread strip"
                  : "View all threads across workspaces as live auto-moving Kanban columns with side-peek chat",
              run: () => {
                props.onClose();
                props.onToggleHomeViewMode?.();
              },
            },
          ]
        : []),
      ...(props.onQuickLaunch
        ? [
            {
              id: "act-quick-launch",
              group: "Tools & Workspace",
              title: "New Race / Multi-Model Chat",
              sub: "Compare 2–3 models side-by-side on the same prompt",
              shortcut: kbHint("quickLaunch"),
              run: () => {
                props.onClose();
                props.onQuickLaunch?.();
              },
            },
          ]
        : []),
      ...(props.onOpenProjectCreator
        ? [
            {
              id: "act-project-creator",
              group: "Tools & Workspace",
              title: "Open or Create Workspace…",
              sub: "Pick an existing repo on disk or create a new workspace folder with git/jj",
              run: () => {
                props.onClose();
                props.onOpenProjectCreator?.();
              },
            },
          ]
        : []),
      ...(props.onOpenImport
        ? [
            {
              id: "act-import-apps",
              group: "Tools & Workspace",
              title: "Import from Other Apps…",
              sub: "Import workspaces, resumable threads & MCP servers from T3 Code, Claude Code, Codex, OpenCode, or files",
              run: () => {
                props.onClose();
                props.onOpenImport?.();
              },
            },
          ]
        : []),
      ...(props.onOpenConnect
        ? [
            {
              id: "act-connect-phone",
              group: "Tools & Workspace",
              title: "Duet Connect — Pair Phone & Live Sync…",
              sub: "Show Tailscale / LAN QR code, one-time pairing code & paired mobile devices",
              run: () => {
                props.onClose();
                props.onOpenConnect?.();
              },
            },
          ]
        : []),
      ...(props.onOpenUsageDashboard
        ? [
            {
              id: "act-usage-dashboard",
              group: "Tools & Workspace",
              title: "Usage & Rate-Limits Dashboard",
              sub: "Live 5h/7d quotas with even-pace markers, cache economics, charts & custom model pricing",
              run: () => {
                props.onClose();
                props.onOpenUsageDashboard?.();
              },
            },
          ]
        : []),
      ...(props.onOpenPrInbox
        ? [
            {
              id: "act-pr-inbox",
              group: "Tools & Workspace",
              title: "Pull Requests Inbox (All Workspaces)",
              sub: "Search, filter, saved views, stacked PRs, formal reviews & speed actions",
              run: () => {
                props.onClose();
                props.onOpenPrInbox?.();
              },
            },
          ]
        : []),
      ...(props.onOpenIssues
        ? [
            {
              id: "act-issues-browser",
              group: "Tools & Workspace",
              title: "Issues Browser & Tracker",
              sub: "Browse, filter, comment, edit labels/assignees & link issues to threads",
              run: () => {
                props.onClose();
                props.onOpenIssues?.();
              },
            },
          ]
        : []),
      ...(props.onOpenDevices
        ? [
            {
              id: "act-device-hub",
              group: "Tools & Workspace",
              title: "Mobile Device Hub (Emulators & ADB)",
              sub: "Live interactive Android/mobile stream, 3D frame, deep links, dark mode & logcat",
              run: () => {
                props.onClose();
                props.onOpenDevices?.();
              },
            },
          ]
        : []),
      ...(props.onToggleInterfaceMode
        ? [
            {
              id: "act-interface-mode",
              group: "Layout & View",
              title:
                props.interfaceMode === "full"
                  ? "Interface: Switch to Focused Mode (Calm Day-1 UI)"
                  : "Interface: Show All Power Tools (Full Mode)",
              sub:
                props.interfaceMode === "full"
                  ? "Tuck Kanban, Race, Worktrees, Workflows & Schedules out of everyday chrome"
                  : "Reveal Kanban Board, Race Arena, Worktrees, Workflows, Schedules & Secrets up front",
              run: () => {
                props.onClose();
                props.onToggleInterfaceMode?.();
              },
            },
          ]
        : []),
      ...(props.onToggleReaderMode
        ? [
            {
              id: "act-reader-mode",
              group: "Layout & View",
              title: props.readerMode ? "Reader Mode: Turn Off" : "Reader Mode: Distraction-Free Reading",
              sub: props.readerMode
                ? "Restore full header chrome & composer bar"
                : "Tuck composer, dim chrome & enable j/k, [/], g/G keyboard reading",
              shortcut: "Alt+Shift+R",
              run: () => {
                props.onClose();
                props.onToggleReaderMode?.();
              },
            },
          ]
        : []),
      ...(props.onOpenThemeEditor
        ? [
            {
              id: "act-theme-studio",
              group: "Tools & Workspace",
              title: "Visual Theme Studio & Typography",
              sub: "System Light/Dark sync, 2-color generator, live eyedropper, VS Code JSON import & local fonts",
              run: () => {
                props.onClose();
                props.onOpenThemeEditor?.();
              },
            },
          ]
        : []),
      ...(props.onOpenDiagnostics
        ? [
            {
              id: "act-diagnostics",
              group: "Tools & Workspace",
              title: "Diagnostics & System Resource Monitor",
              sub: "Live process tree (CPU/RAM/IO), SQLite VACUUM, worktree cleanup & CLI PATH installer",
              run: () => {
                props.onClose();
                props.onOpenDiagnostics?.();
              },
            },
          ]
        : []),
      ...(props.onOpenSecrets
        ? [
            {
              id: "act-secrets-vault",
              group: "Tools & Workspace",
              title: "Secrets Vault & 1Password (op://)",
              sub: "Manage 0600 write-only secrets and test 1Password secret resolution",
              run: () => {
                props.onClose();
                props.onOpenSecrets?.();
              },
            },
          ]
        : []),
      ...(props.onOpenGuestShare
        ? [
            {
              id: "act-guest-share",
              group: "Thread Actions",
              title: "Share Focused Thread with Guest…",
              sub: "Create a live read/moderated-reply link for a teammate",
              run: () => {
                props.onClose();
                props.onOpenGuestShare?.();
              },
            },
          ]
        : []),
      ...(props.onCloneRepo
        ? [
            {
              id: "act-clone-repo",
              group: "Tools & Workspace",
              title: "Clone Git Repository…",
              sub: "Clone a remote repo with submodules and register it as a workspace",
              run: () => {
                props.onClose();
                props.onCloneRepo?.();
              },
            },
          ]
        : []),
      ...(props.onOpenWelcome
        ? [
            {
              id: "act-welcome-wizard",
              group: "Tools & Workspace",
              title: "Welcome & Onboarding Wizard",
              sub: "Discover agent CLIs, add or clone workspaces, and import threads",
              run: () => {
                props.onClose();
                props.onOpenWelcome?.();
              },
            },
          ]
        : []),
      ...(props.onToggleCollapse
        ? [
            {
              id: "act-collapse-spine",
              group: "Layout & View",
              title: "Collapse / Expand Column",
              sub: "Minimize focused column to a slim vertical spine on the strip",
              shortcut: kbHint("toggleCollapse"),
              run: () => {
                props.onClose();
                props.onToggleCollapse?.();
              },
            },
          ]
        : []),
      ...(props.onReopenClosed
        ? [
            {
              id: "act-reopen-closed",
              group: "Thread Actions",
              title: "Reopen Last Closed Thread or Draft",
              sub: "Undo the most recent Alt+W close and pop it back into its strip",
              shortcut: kbHint("reopenClosed"),
              run: () => {
                props.onClose();
                props.onReopenClosed?.();
              },
            },
          ]
        : []),
      ...(props.onOpenBroadcast
        ? [
            {
              id: "act-broadcast",
              group: "Thread Actions",
              title: "Broadcast Prompt to Multiple Columns…",
              sub: "Fan out one prompt simultaneously to 2+ open agent columns",
              run: () => {
                props.onClose();
                props.onOpenBroadcast?.();
              },
            },
          ]
        : []),
      ...(props.onOpenSchedules
        ? [
            {
              id: "act-schedules",
              group: "Tools & Workspace",
              title: "Scheduled & Recurring Agent Jobs…",
              sub: "Manage automated background cron/interval agent runs",
              run: () => {
                props.onClose();
                props.onOpenSchedules?.();
              },
            },
          ]
        : []),
      ...(props.onApproveFocused
        ? [
            {
              id: "act-approve-focused",
              group: "Thread Actions",
              title: "Approve Waiting Gate in Focused Thread",
              sub: "Approve the active approval prompt without touching the mouse",
              shortcut: kbHint("approveFocused"),
              run: () => {
                props.onClose();
                props.onApproveFocused?.();
              },
            },
          ]
        : []),
      ...(props.onApproveAndNext
        ? [
            {
              id: "act-approve-next",
              group: "Thread Actions",
              title: "Approve Gate & Jump to Next Attention",
              sub: "Approve focused thread and immediately jump to the next waiting agent",
              shortcut: kbHint("approveAndNext"),
              run: () => {
                props.onClose();
                props.onApproveAndNext?.();
              },
            },
          ]
        : []),
      ...(props.onNavBack
        ? [
            {
              id: "act-nav-back",
              group: "Navigation",
              title: "Navigate Back to Previous Thread / Row",
              sub: "Step backward through your recent workspace & column visits",
              shortcut: kbHint("navBack"),
              run: () => {
                props.onClose();
                props.onNavBack?.();
              },
            },
          ]
        : []),
      ...(props.onNavForward
        ? [
            {
              id: "act-nav-forward",
              group: "Navigation",
              title: "Navigate Forward in Visit History",
              sub: "Step forward through your recent workspace & column visits",
              shortcut: kbHint("navForward"),
              run: () => {
                props.onClose();
                props.onNavForward?.();
              },
            },
          ]
        : []),
      ...(props.onToggleMuteFocused
        ? [
            {
              id: "act-mute-focused",
              group: "Thread Actions",
              title: "Mute / Unmute Focused Thread Notifications",
              sub: "Silence desktop alerts and completion chimes for the current thread",
              run: () => {
                props.onClose();
                props.onToggleMuteFocused?.();
              },
            },
          ]
        : []),
      ...(props.onCopyFocusedLink
        ? [
            {
              id: "act-copy-link",
              group: "Thread Actions",
              title: "Copy Deep-Link to Focused Thread",
              sub: "Copy a /?run=... URL that jumps directly to this thread",
              run: () => {
                props.onClose();
                props.onCopyFocusedLink?.();
              },
            },
          ]
        : []),
      ...(props.onResetColumnWidth
        ? [
            {
              id: "act-reset-width",
              group: "Layout & View",
              title: "Reset Focused Column Custom Width",
              sub: "Snap focused column back to its preset width",
              run: () => {
                props.onClose();
                props.onResetColumnWidth?.();
              },
            },
          ]
        : []),
      ...(props.onTuckOtherColumns
        ? [
            {
              id: "act-tuck-others",
              group: "Layout & View",
              title: "Tuck Other Columns in Current Row",
              sub: "Park every other column in this row to the Parked bucket",
              run: () => {
                props.onClose();
                props.onTuckOtherColumns?.();
              },
            },
          ]
        : []),
      ...(props.onShowShortcuts
        ? [
            {
              id: "act-shortcuts-cheatsheet",
              group: "Navigation",
              title: "Show Keyboard Shortcuts Cheatsheet",
              sub: "Quick 3-column reference of all live workspace & thread chords",
              shortcut: kbHint("showShortcuts"),
              run: () => {
                props.onClose();
                props.onShowShortcuts?.();
              },
            },
          ]
        : []),
      ...(props.onJumpAttention
        ? [
            {
              id: "act-jump-attention",
              group: "Navigation",
              title: "Jump to Next Thread Needing Attention",
              sub: "Cycle across workspaces to approval gates, failures, or finished runs",
              shortcut: kbHint("jumpAttention"),
              run: () => {
                props.onClose();
                props.onJumpAttention?.();
              },
            },
          ]
        : []),
      ...(props.onRenameFocused
        ? [
            {
              id: "act-rename-focused",
              group: "Thread Actions",
              title: "Rename Focused Thread",
              sub: "Edit the current thread's title inline",
              shortcut: kbHint("renameThread"),
              run: () => {
                props.onClose();
                props.onRenameFocused?.();
              },
            },
          ]
        : []),
      ...(props.onSnoozeFocused
        ? [
            {
              id: "act-snooze-focused",
              group: "Thread Actions",
              title: "Snooze Focused Thread",
              sub: "Tuck current thread away until a chosen time (press 1–5 for quick preset)",
              shortcut: kbHint("snoozeFocused"),
              run: () => {
                props.onClose();
                props.onSnoozeFocused?.();
              },
            },
          ]
        : []),
      ...(props.onSettleAll
        ? [
            {
              id: "act-settle-all",
              group: "Thread Actions",
              title: "Mark All Finished Threads Done",
              sub: "Move completed threads in this workspace to Done (skips pinned)",
              run: () => {
                props.onClose();
                props.onSettleAll?.();
              },
            },
          ]
        : []),
    ];

    for (const wf of props.workflows) {
      if (!wf.valid) continue;
      list.push({
        id: `wf-${wf.workflow.name}`,
        group: "Workflows (.dcf)",
        title: `Launch ${wf.workflow.name}`,
        sub: `${wf.workflow.steps.length} steps · ${wf.workflow.description}`,
        run: () => {
          props.onClose();
          props.onSpawnDraft(wf.workflow.name);
        },
      });
    }

    for (const ws of props.workspaces) {
      list.push({
        id: `ws-${ws}`,
        group: "Workspaces",
        title: `Switch to workspace / ${ws}`,
        sub: "Glide vertically to this workspace strip",
        run: () => {
          props.onClose();
          props.onSwitchWorkspace(ws);
        },
      });
    }

    return list;
  });

  const runItems = createMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = [];
    for (const r of props.runs) {
      if (r.thread_kind === "subagent") continue;
      out.push({
        id: `run-${r.id}`,
        group: r.archived ? "Done Threads" : "Threads",
        title: (r.title || "").trim() || r.prompt || r.workflow_name,
        sub: `${r.workspace || "main"} · ${r.workflow_name} · ${r.status.replace("_", " ")}${r.settle_note ? ` · ${r.settle_note}` : ""}${r.archived ? " · reopen" : ""}`,
        run: () => {
          props.onClose();
          props.onSelectRun(r);
        },
      });
    }
    return out;
  });

  const totalCatalogCount = createMemo(() => baseItems().length + runItems().length);

  const items = createMemo<PaletteItem[]>(() => {
    const q = query().trim();
    const threadsOnly = props.mode === "threads";
    const recents = recentIds();
    const runs = runItems();

    const fullPool: PaletteItem[] = threadsOnly ? runs : [...baseItems(), ...runs];

    if (!q) {
      if (threadsOnly) {
        const out = runs.slice(0, 60);
        if (props.onOpenImport) {
          out.push({
            id: "act-import-external-threads",
            group: "External Apps",
            title: "Import from T3 Code, Codex, Claude & OpenCode…",
            sub: "Scan and import threads from other local AI coding apps",
            run: () => {
              props.onClose();
              props.onOpenImport?.();
            },
          });
        }
        return out;
      }

      const byId = new Map<string, PaletteItem>();
      for (const it of fullPool) byId.set(it.id, it);

      const usedIds = new Set<string>();
      const out: PaletteItem[] = [];

      // 1. Recent section at the top when query is empty
      for (const rid of recents) {
        if (out.length >= 5) break;
        const found = byId.get(rid);
        if (!found || usedIds.has(found.id)) continue;
        usedIds.add(found.id);
        out.push({ ...found, group: "Recent" });
      }

      if (showAllEmpty()) {
        // Grouped full catalog when user explicitly clicks "Show all"
        const categoryOrder = [
          "Quick Actions",
          "Navigation",
          "Thread Actions",
          "Layout & View",
          "Tools & Workspace",
          "Workflows (.dcf)",
          "Workspaces",
          "Threads",
          "Done Threads",
        ];
        const buckets = new Map<string, PaletteItem[]>();
        for (const it of fullPool) {
          if (usedIds.has(it.id)) continue;
          const arr = buckets.get(it.group) ?? [];
          arr.push(it);
          buckets.set(it.group, arr);
        }
        for (const cat of categoryOrder) {
          const arr = buckets.get(cat);
          if (!arr) continue;
          const capped = cat === "Threads" || cat === "Done Threads" ? arr.slice(0, 15) : arr;
          for (const it of capped) {
            usedIds.add(it.id);
            out.push(it);
          }
          buckets.delete(cat);
        }
        for (const [, arr] of buckets) {
          for (const it of arr) {
            usedIds.add(it.id);
            out.push(it);
          }
        }
        return out;
      }

      // 2. Compact curated default view: featured quick actions + top threads + workflows + workspaces
      const featuredActions = baseItems().filter((it) => it.featured && !usedIds.has(it.id));
      for (const it of featuredActions.slice(0, 7)) {
        usedIds.add(it.id);
        out.push(it);
      }

      const activeThreads = runs.filter((it) => it.group === "Threads" && !usedIds.has(it.id));
      for (const it of activeThreads.slice(0, 5)) {
        usedIds.add(it.id);
        out.push(it);
      }

      const workflowItems = baseItems().filter(
        (it) => it.group === "Workflows (.dcf)" && !usedIds.has(it.id),
      );
      for (const it of workflowItems.slice(0, 4)) {
        usedIds.add(it.id);
        out.push(it);
      }

      const workspaceItems = baseItems().filter(
        (it) => it.group === "Workspaces" && !usedIds.has(it.id),
      );
      for (const it of workspaceItems.slice(0, 4)) {
        usedIds.add(it.id);
        out.push(it);
      }

      return out;
    }

    const filtered = rankPaletteItems(fullPool, q, recents, 50);

    // Append full-text SQLite transcript hits not already listed
    const seenIds = new Set(filtered.map((x) => x.id));
    for (const hit of searchHits()) {
      const id = `run-${hit.run.id}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      filtered.push({
        id,
        group: hit.run.archived ? "Transcript Match (Done)" : "Transcript Match",
        title: (hit.run.title || "").trim() || hit.run.prompt || hit.run.workflow_name,
        sub: `${hit.run.workspace || "main"} · ${hit.match_source}: ${hit.snippet}`,
        run: () => {
          props.onClose();
          props.onSelectRun(hit.run);
        },
      });
    }

    if (props.onOpenImport && q.length > 0) {
      filtered.push({
        id: "act-import-external-threads",
        group: "External Apps",
        title: "Import external threads (T3 Code, Codex, Claude, OpenCode)…",
        sub: "Open Importer to scan & import sessions from other local apps",
        run: () => {
          props.onClose();
          props.onOpenImport?.();
        },
      });
    }
    return filtered;
  });

  return (
    <Show when={props.open}>
      <div
        class="modal-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          ref={(el) => (dialogRef = el)}
          class="modal-card glass-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={props.mode === "threads" ? "Open Thread" : "Command Palette"}
        >
          <div class="palette-search-row">
            <span class="palette-icon" aria-hidden="true">⌘</span>
            <input
              ref={inputRef}
              class="palette-input"
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls="duet-palette-list"
              aria-activedescendant={
                items().length > 0
                  ? `duet-palette-opt-${Math.max(0, Math.min(selectedIdx(), items().length - 1))}`
                  : undefined
              }
              aria-label={props.mode === "threads" ? "Search threads and transcripts" : "Search commands, workflows, and threads"}
              placeholder={
                props.mode === "threads"
                  ? "Search active & done threads, or transcript text…"
                  : "Jump to thread, run command, launch .dcf workflow…"
              }
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                const list = items();
                if (e.key === "Escape") {
                  e.preventDefault();
                  props.onClose();
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  if (list.length > 0) {
                    const next = (selectedIdx() + 1) % list.length;
                    setSelectedIdx(next);
                    requestAnimationFrame(() => {
                      listRef?.querySelector<HTMLElement>(`[data-palette-idx="${next}"]`)?.scrollIntoView({ block: "nearest" });
                    });
                  }
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  if (list.length > 0) {
                    const next = (selectedIdx() - 1 + list.length) % list.length;
                    setSelectedIdx(next);
                    requestAnimationFrame(() => {
                      listRef?.querySelector<HTMLElement>(`[data-palette-idx="${next}"]`)?.scrollIntoView({ block: "nearest" });
                    });
                  }
                } else if (e.key === "Home") {
                  e.preventDefault();
                  if (list.length > 0) {
                    setSelectedIdx(0);
                    requestAnimationFrame(() => {
                      listRef?.querySelector<HTMLElement>('[data-palette-idx="0"]')?.scrollIntoView({ block: "nearest" });
                    });
                  }
                } else if (e.key === "End") {
                  e.preventDefault();
                  if (list.length > 0) {
                    const last = list.length - 1;
                    setSelectedIdx(last);
                    requestAnimationFrame(() => {
                      listRef?.querySelector<HTMLElement>(`[data-palette-idx="${last}"]`)?.scrollIntoView({ block: "nearest" });
                    });
                  }
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const idx = Math.max(0, Math.min(selectedIdx(), list.length - 1));
                  const picked = list[idx];
                  if (picked) executeItem(picked);
                }
              }}
            />
            <span class="kbd">ESC</span>
          </div>

          <div ref={(el) => (listRef = el)} id="duet-palette-list" class="palette-list" role="listbox">
            <For
              each={items()}
              keyed={(item) => item.id}
              fallback={<div class="palette-empty">No matching {props.mode === "threads" ? "threads" : "commands or threads"}.</div>}
            >
              {(item, idx) => {
                const showGroupHeader = () =>
                  !query().trim() && (idx() === 0 || items()[idx() - 1]?.group !== item().group);
                return (
                  <>
                    <Show when={showGroupHeader()}>
                      <div
                        class="menu-section-label"
                        style={idx() > 0 ? "margin-top:6px;padding-top:6px;border-top:1px solid var(--border);" : undefined}
                      >
                        {item().group}
                      </div>
                    </Show>
                    <button
                      type="button"
                      id={`duet-palette-opt-${idx()}`}
                      role="option"
                      aria-selected={selectedIdx() === idx() ? "true" : "false"}
                      data-palette-idx={idx()}
                      class={`palette-item ${selectedIdx() === idx() ? "active" : ""}`}
                      onMouseEnter={() => setSelectedIdx(idx())}
                      onClick={() => executeItem(item())}
                    >
                      <div class="palette-item-left">
                        <Show when={query().trim().length > 0}>
                          <span class="palette-group">{item().group}</span>
                        </Show>
                        <span class="palette-title">{item().title}</span>
                        <span class="palette-sub">{item().sub}</span>
                      </div>
                      <Show when={item().shortcut}>
                        <span class="kbd">{item().shortcut}</span>
                      </Show>
                    </button>
                  </>
                );
              }}
            </For>
          </div>
          <Show when={!query().trim() && props.mode === "palette" && !showAllEmpty() && totalCatalogCount() > items().length}>
            <div
              style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 14px;border-top:1px solid var(--border);font-size:11px;color:var(--text-muted);"
            >
              <span>Type to fuzzy-search all {totalCatalogCount()} commands, workflows &amp; threads</span>
              <button
                type="button"
                class="mini-btn"
                style="font-size:10.5px;padding:2px 8px;"
                onClick={() => {
                  setShowAllEmpty(true);
                  setSelectedIdx(0);
                  inputRef?.focus();
                }}
              >
                Browse all ({totalCatalogCount()})
              </button>
            </div>
          </Show>
          <Show when={!query().trim() && props.mode === "palette" && showAllEmpty()}>
            <div
              style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 14px;border-top:1px solid var(--border);font-size:11px;color:var(--text-muted);"
            >
              <span>Showing all grouped commands ({items().length})</span>
              <button
                type="button"
                class="mini-btn"
                style="font-size:10.5px;padding:2px 8px;"
                onClick={() => {
                  setShowAllEmpty(false);
                  setSelectedIdx(0);
                  inputRef?.focus();
                }}
              >
                Show compact
              </button>
            </div>
          </Show>
        </div>
      </div>
    </Show>
  );
}
