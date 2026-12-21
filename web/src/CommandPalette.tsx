import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { api } from "./api";
import { type KeybindActionId, type KeybindMap, formatChord, getChord } from "./keybinds";
import { RichText } from "./markdown";
import { attachModalFocusTrap } from "./modalFocus";
import type {
  LabLanguageInfo,
  LabRunResponse,
  RunRecord,
  RunSearchHit,
  WorkflowFileInfo,
} from "./types";

const LAB_STARTERS: Record<string, string> = {
  dyn: `use "std/console"

fn fib(n: u64) u64 {
  if n <= 1 { return n }
  a: u64 = 0
  b: u64 = 1
  for _ in 1..n {
    next := a + b
    a = b
    b = next
  }
  return b
}

fn main() {
  for i in 0..10 {
    console.println("fib({}) = {}", i, fib(i))
  }
}`,
  dcf: `name = custom-check
description = "Draft a plan, run tests, then review"

steps = [
  {
    id = draft
    title = "Draft Plan"
    provider = claude
    prompt = "Outline a crisp plan for: {{input}}"
  }
  {
    id = test_env
    title = "Verify Repo"
    kind = shell
    needs = [draft]
    command = "git status --short"
  }
  {
    id = review
    title = "Cross-Review"
    provider = codex
    needs = [test_env]
    approval = true
    prompt = "Review this plan:\\n{{steps.draft.output}}"
  }
]`,
  ts: `const items = [1, 2, 3, 4, 5];
const squares = items.map((n) => ({ n, sq: n * n }));
console.log("Running on Bun:", Bun.version);
console.table(squares);`,
  python: `import sys

def fib(n: int) -> list[int]:
    a, b = 0, 1
    out = []
    for _ in range(n):
        out.append(a)
        a, b = b, a + b
    return out

print(f"Python {sys.version.split()[0]}:", fib(10))`,
  rust: `fn main() {
    let nums: Vec<u64> = (1..=8).map(|n| n * n).collect();
    println!("Squares: {:?}", nums);
}`,
  go: `package main

import "fmt"

func main() {
	sum := 0
	for i := 1; i <= 10; i++ {
		sum += i
	}
	fmt.Printf("Sum 1..10 = %d\\n", sum)
}`,
  c: `#include <stdio.h>

int main(void) {
  int sum = 0;
  for (int i = 1; i <= 10; i++) sum += i;
  printf("C sum 1..10 = %d\\n", sum);
  return 0;
}`,
  zig: `const std = @import("std");

pub fn main() void {
    std.debug.print("Hello from Zig!\\n", .{});
}`,
  lua: `local t = {}
for i = 1, 6 do
  t[i] = i * i
end
print("Lua squares:", table.concat(t, ", "))`,
  bash: `echo "Host: $(uname -srm)"
echo "Tools: dyn=$(dyn --version), dcf=$(dcf --version)"`,
  mermaid: `flowchart LR
  A[Code Lab] --> B{Language}
  B --> C[Dyn / DCF]
  B --> D[TS / Python / Lua]
  B --> E[Rust / Go / C / Zig]
  C --> F[Live Output]
  D --> F
  E --> F`,
};

export interface CommandPaletteProps {
  open: boolean;
  mode: "palette" | "lab";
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
  onOpenLab: (lang?: string) => void;
  onSettleAll?: () => void;
  onSnoozeFocused?: () => void;
  onGoHome?: () => void;
  homeFeedScope?: "live" | "all";
  onToggleHomeFeedScope?: () => void;
  onToggleCollapse?: () => void;
  onMinimizeToDock?: () => void;
  onQuickLaunch?: () => void;
  onOpenProjectCreator?: () => void;
  onOpenImport?: () => void;
  onOpenThreadPicker?: (initialQuery?: string, initialTab?: "all" | "working" | "settled" | "external") => void;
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
  onOpenArchiveVault?: () => void;
  onOpenGuestShare?: () => void;
  onCloneRepo?: () => void;
  onOpenRecentSwitcher?: () => void;
  onOpenWelcome?: () => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const [query, setQuery] = createSignal("");
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [searchHits, setSearchHits] = createSignal<RunSearchHit[]>([]);
  const [labLanguages, setLabLanguages] = createSignal<LabLanguageInfo[]>([]);
  const [activeLang, setActiveLang] = createSignal("dyn");
  const [sources, setSources] = createSignal<Record<string, string>>({ ...LAB_STARTERS });
  const [labResult, setLabResult] = createSignal<LabRunResponse | null>(null);
  const [running, setRunning] = createSignal(false);
  const [debouncedMermaid, setDebouncedMermaid] = createSignal(LAB_STARTERS.mermaid);
  let inputRef: HTMLInputElement | undefined;
  let dialogRef: HTMLDivElement | undefined;
  let listRef: HTMLDivElement | undefined;

  const kbHint = (action: KeybindActionId): string | undefined => {
    const ch = getChord(action, props.keybinds);
    return ch && ch.trim() ? formatChord(ch) : undefined;
  };

  createEffect(
    () => [props.open, props.mode] as const,
    ([open, mode]) => {
      if (!open) return;
      if (mode === "palette") {
        setQuery("");
        setSelectedIdx(0);
        setSearchHits([]);
        requestAnimationFrame(() => inputRef?.focus());
      }
      const cleanup = attachModalFocusTrap(dialogRef, {
        initialFocus: () => (mode === "palette" ? inputRef : null),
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
    () => ({ open: props.open && props.mode === "palette", q: query().trim() }),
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

  createEffect(
    () => props.open && props.mode === "lab",
    (openedLab) => {
      if (openedLab && labLanguages().length === 0) {
        void api
          .labLanguages()
          .then((list) => {
            setLabLanguages([
              ...list,
              {
                id: "mermaid",
                label: "Mermaid",
                ext: "mmd",
                tool: "mermaid",
                available: true,
                supports_check: false,
                detail: "Built-in live SVG renderer",
              },
            ]);
          })
          .catch(() => {});
      }
    },
  );

  const currentSource = () => sources()[activeLang()] ?? "";
  const setCurrentSource = (val: string) =>
    setSources((prev) => ({ ...prev, [activeLang()]: val }));

  // Debounce Mermaid diagram re-rendering so typing in Code Lab stays smooth
  createEffect(
    () => [props.open && props.mode === "lab" && activeLang() === "mermaid", sources().mermaid ?? ""] as const,
    ([isMermaid, src]) => {
      if (!isMermaid) return;
      const timer = window.setTimeout(() => {
        setDebouncedMermaid(src);
      }, 250);
      return () => window.clearTimeout(timer);
    },
  );

  const currentLangInfo = createMemo(
    () => labLanguages().find((l) => l.id === activeLang()) ?? null,
  );

  const runLab = async (mode: "run" | "check") => {
    if (activeLang() === "mermaid") return;
    setRunning(true);
    try {
      const res = await api.labRun(activeLang(), currentSource(), mode);
      setLabResult(res);
    } catch (err) {
      setLabResult({
        ok: false,
        exit_code: 1,
        timed_out: false,
        duration_ms: 0,
        stdout: "",
        stderr: err instanceof Error ? err.message : "Lab execution failed",
      });
    } finally {
      setRunning(false);
    }
  };

  const sendToAgent = () => {
    const lang = activeLang();
    const code = currentSource().trim();
    const res = labResult();
    let prompt = `Help me with this ${lang} snippet:\n\n\`\`\`${lang}\n${code}\n\`\`\``;
    if (res) {
      const out = (res.stdout || res.stderr || "").trim();
      if (out) {
        prompt += `\n\nLatest output (${res.ok ? "ok" : `exit ${res.exit_code}`}):\n\`\`\`\n${out}\n\`\`\``;
      }
    }
    props.onClose();
    props.onSpawnDraft("quick", prompt);
  };

  type PaletteItem = {
    id: string;
    group: string;
    title: string;
    sub: string;
    shortcut?: string;
    run: () => void;
  };

  // Static actions + workflows + workspaces separated from query filtering
  const baseItems = createMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [
      ...(props.onOpenThreadPicker
        ? [
            {
              id: "act-open-thread",
              group: "Actions",
              title: "Open Thread…",
              sub: "Search and open any Working, Settled, or External App thread (T3 Code, Codex, Claude)",
              shortcut: kbHint("openThread"),
              run: () => {
                props.onClose();
                props.onOpenThreadPicker?.("", "all");
              },
            },
          ]
        : []),
      {
        id: "act-new",
        group: "Actions",
        title: "New Chat",
        sub: "Opens a fresh chat column immediately to the right",
        shortcut: kbHint("newChat"),
        run: () => {
          props.onClose();
          props.onSpawnDraft();
        },
      },
      {
        id: "act-side",
        group: "Actions",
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
        group: "Actions",
        title: "Toggle Thread Terminal Drawer",
        sub: "Open or hide the collapsible T3-style terminal drawer inside the focused thread",
        shortcut: kbHint("toggleTerminalDrawer"),
        run: () => {
          props.onClose();
          props.onToggleTerminalDrawer?.();
        },
      },
      {
        id: "act-term",
        group: "Actions",
        title: "New Terminal Column",
        sub: "Opens a full-height interactive shell (native Dyn PTY) beside your chat",
        shortcut: kbHint("newTerminal"),
        run: () => {
          props.onClose();
          props.onSpawnTerminal();
        },
      },
      {
        id: "act-files",
        group: "Actions",
        title: "Open Files Viewer",
        sub: "Browse project files with syntax highlighting, inline Run, and Ask Chat",
        shortcut: kbHint("openFiles"),
        run: () => {
          props.onClose();
          props.onSpawnFiles();
        },
      },
      {
        id: "act-diff",
        group: "Actions",
        title: "Open PR & Diff View",
        sub: "Inspect local Git changes, recent commits, and GitHub Pull Requests",
        shortcut: kbHint("openDiff"),
        run: () => {
          props.onClose();
          props.onSpawnDiff();
        },
      },
      {
        id: "act-preview",
        group: "Actions",
        title: "Open Live Dev Preview",
        sub: "Preview localhost dev servers (5173, 3000, 8080…) with viewport presets",
        shortcut: kbHint("openPreview"),
        run: () => {
          props.onClose();
          props.onSpawnPreview();
        },
      },
      {
        id: "act-settings",
        group: "Actions",
        title: "Open Settings",
        sub: "Workspace project roots, providers & models, duet.dcf config, keybindings",
        shortcut: kbHint("openSettings"),
        run: () => {
          props.onClose();
          props.onOpenSettings();
        },
      },
      {
        id: "act-lab",
        group: "Actions",
        title: "Open Code Lab (All Languages)",
        sub: "Run & check Dyn, DCF, TypeScript, Python, Rust, Go, C, Zig, Lua, Bash, Mermaid",
        shortcut: kbHint("openLab"),
        run: () => props.onOpenLab(),
      },
      {
        id: "act-overview",
        group: "Actions",
        title: "Toggle Workspace Overview",
        sub: "Zoom out to inspect all workspaces and live columns",
        shortcut: kbHint("toggleOverview"),
        run: () => {
          props.onClose();
          props.onToggleOverview();
        },
      },
      ...(props.onToggleRail
        ? [
            {
              id: "act-toggle-rail",
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
        group: "Actions",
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
              group: "Actions",
              title: "Jump to Home Row (No Project)",
              sub: "Project-free scratchpad & combined cross-repo strip",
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
              group: "Actions",
              title:
                props.homeFeedScope === "all"
                  ? "Home Strip: Switch to Live Threads Only"
                  : "Home Strip: Show All Open Threads Together",
              sub:
                props.homeFeedScope === "all"
                  ? "Show only active, waiting, failed & unread threads on Home"
                  : "See every non-settled open thread across all workspaces on one strip (even done)",
              shortcut: kbHint("toggleHomeFeedScope"),
              run: () => {
                props.onClose();
                props.onToggleHomeFeedScope?.();
              },
            },
          ]
        : []),
      ...(props.onQuickLaunch
        ? [
            {
              id: "act-quick-launch",
              group: "Actions",
              title: "Quick Spin-Up Chat",
              sub: "Pick any row and spin up a new chat without leaving where you are",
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
              group: "Actions",
              title: "Open or Create Project…",
              sub: "Pick an existing repo on disk or create a new project folder with git/jj",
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
              group: "Actions",
              title: "Import from Other Apps…",
              sub: "Import projects, resumable threads & MCP servers from T3 Code, Claude Code, Codex, OpenCode, or files",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
              title: "Pull Requests Inbox (All Projects)",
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
              group: "Actions",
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
              group: "Actions",
              title: "Mobile Device Hub (Emulators & ADB)",
              sub: "Live interactive Android/mobile stream, 3D frame, deep links, dark mode & logcat",
              run: () => {
                props.onClose();
                props.onOpenDevices?.();
              },
            },
          ]
        : []),
      ...(props.onOpenThemeEditor
        ? [
            {
              id: "act-theme-studio",
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
              title: "Secrets Vault & 1Password (op://)",
              sub: "Manage 0600 write-only secrets and test 1Password secret resolution",
              run: () => {
                props.onClose();
                props.onOpenSecrets?.();
              },
            },
          ]
        : []),
      ...(props.onOpenArchiveVault
        ? [
            {
              id: "act-archive-vault",
              group: "Actions",
              title: "Archive Vault (Cold Storage)",
              sub: "Search, unarchive, or permanently delete archived threads",
              run: () => {
                props.onClose();
                props.onOpenArchiveVault?.();
              },
            },
          ]
        : []),
      ...(props.onOpenGuestShare
        ? [
            {
              id: "act-guest-share",
              group: "Actions",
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
              group: "Actions",
              title: "Clone Git Repository…",
              sub: "Clone a remote repo with submodules and register it as a workspace",
              run: () => {
                props.onClose();
                props.onCloneRepo?.();
              },
            },
          ]
        : []),
      ...(props.onOpenRecentSwitcher
        ? [
            {
              id: "act-recent-mru",
              group: "Actions",
              title: "Recent Threads Switcher (MRU)",
              sub: "Quickly jump between recently visited threads",
              run: () => {
                props.onClose();
                props.onOpenRecentSwitcher?.();
              },
            },
          ]
        : []),
      ...(props.onOpenWelcome
        ? [
            {
              id: "act-welcome-wizard",
              group: "Actions",
              title: "Welcome & Onboarding Wizard",
              sub: "Discover agent CLIs, add or clone projects, and import threads",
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
              group: "Actions",
              title: "Collapse / Expand Column Spine",
              sub: "Shrink focused column into a slim vertical spine on the strip",
              shortcut: kbHint("toggleCollapse"),
              run: () => {
                props.onClose();
                props.onToggleCollapse?.();
              },
            },
          ]
        : []),
      ...(props.onMinimizeToDock
        ? [
            {
              id: "act-minimize-dock",
              group: "Actions",
              title: "Park Thread",
              sub: "Tuck thread into Navigator's Parked bucket without settling or archiving it",
              shortcut: kbHint("minimizeToDock"),
              run: () => {
                props.onClose();
                props.onMinimizeToDock?.();
              },
            },
          ]
        : []),
      ...(props.onReopenClosed
        ? [
            {
              id: "act-reopen-closed",
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
              group: "Actions",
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
      ...(props.onSnoozeFocused
        ? [
            {
              id: "act-snooze-focused",
              group: "Actions",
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
              group: "Actions",
              title: "Settle All Finished Threads",
              sub: "Sweep completed threads in this workspace into Settled (skips pinned)",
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

  const items = createMemo<PaletteItem[]>(() => {
    const q = query().trim().toLowerCase();
    const list: PaletteItem[] = [...baseItems()];

    const runPool = q ? props.runs : props.runs.slice(0, 25);
    for (const r of runPool) {
      if (r.thread_kind === "subagent") continue;
      list.push({
        id: `run-${r.id}`,
        group: r.archived ? "Settled Threads" : "Threads",
        title: (r.title || "").trim() || r.prompt || r.workflow_name,
        sub: `${r.workspace || "main"} · ${r.workflow_name} · ${r.status.replace("_", " ")}${r.settle_note ? ` · ${r.settle_note}` : ""}${r.archived ? " · reopen" : ""}`,
        run: () => {
          props.onClose();
          props.onSelectRun(r);
        },
      });
    }

    if (!q) return list;

    const filtered = list
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.sub.toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q),
      )
      .slice(0, 50);

    // Append full-text SQLite transcript hits not already listed
    const seenIds = new Set(filtered.map((x) => x.id));
    for (const hit of searchHits()) {
      const id = `run-${hit.run.id}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      filtered.push({
        id,
        group: hit.run.archived ? "Transcript Match (Settled)" : "Transcript Match",
        title: (hit.run.title || "").trim() || hit.run.prompt || hit.run.workflow_name,
        sub: `${hit.run.workspace || "main"} · ${hit.match_source}: ${hit.snippet}`,
        run: () => {
          props.onClose();
          props.onSelectRun(hit.run);
        },
      });
    }

    if (props.onOpenThreadPicker && q.length > 0) {
      const rawQ = query().trim();
      filtered.push({
        id: "act-search-external-threads",
        group: "External Apps",
        title: `Search T3 Code, Codex, Claude & OpenCode for "${rawQ}"`,
        sub: "Open Thread switcher — import & open matching external threads in one click",
        shortcut: kbHint("openThread"),
        run: () => {
          props.onClose();
          props.onOpenThreadPicker?.(rawQ, "external");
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
        <Show
          when={props.mode === "palette"}
          fallback={
            <div
              ref={(el) => (dialogRef = el)}
              class="modal-card lab-card glass-dialog"
              role="dialog"
              aria-modal="true"
              aria-label="Code Lab"
            >
              <div class="modal-head">
                <div>
                  <div class="modal-title">Code Lab</div>
                  <div class="modal-sub">
                    {currentLangInfo()
                      ? `${currentLangInfo()!.label} · ${currentLangInfo()!.detail}`
                      : "Run and check snippets across all installed languages"}
                  </div>
                </div>
                <div style="display:flex; gap:6px; align-items:center;">
                  <button
                    type="button"
                    class="chrome-btn"
                    onClick={sendToAgent}
                    title="Open a new chat with this snippet & output"
                  >
                    Ask Chat →
                  </button>
                  <Show when={currentLangInfo()?.supports_check}>
                    <button
                      type="button"
                      class="chrome-btn"
                      disabled={running()}
                      onClick={() => void runLab("check")}
                    >
                      Check
                    </button>
                  </Show>
                  <Show when={activeLang() !== "mermaid"}>
                    <button
                      type="button"
                      class="primary-btn"
                      disabled={running() || !currentLangInfo()?.available}
                      onClick={() => void runLab("run")}
                    >
                      {running() ? "Running…" : "Run ⌘↵"}
                    </button>
                  </Show>
                  <button type="button" class="icon-btn" onClick={() => props.onClose()}>
                    Esc
                  </button>
                </div>
              </div>

              {/* Language selector strip */}
              <div class="lab-lang-strip">
                <For each={labLanguages()} keyed={(l) => l.id}>
                  {(lang) => (
                    <button
                      type="button"
                      class={`lab-lang-pill ${activeLang() === lang().id ? "active" : ""} ${lang().available ? "" : "dim"}`}
                      title={lang().detail}
                      onClick={() => {
                        setActiveLang(lang().id);
                        setLabResult(null);
                      }}
                    >
                      <span class={lang().available ? "t-dot ok" : "t-dot"} />
                      <span>{lang().label}</span>
                    </button>
                  )}
                </For>
              </div>

              {/* Editor + Live Output split */}
              <div class="lab-split">
                <textarea
                  class="dcf-editor lab-editor"
                  spellcheck={false}
                  value={currentSource()}
                  onInput={(e) => setCurrentSource(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      if (!running() && currentLangInfo()?.available && activeLang() !== "mermaid") {
                        void runLab("run");
                      }
                    }
                  }}
                />

                <div class="lab-output-pane">
                  <Show
                    when={activeLang() !== "mermaid"}
                    fallback={
                      <RichText
                        text={`\`\`\`mermaid\n${debouncedMermaid()}\n\`\`\``}
                      />
                    }
                  >
                    <Show
                      when={labResult()}
                      fallback={
                        <div class="lab-output-empty">
                          Press <strong>Run</strong> (<span class="kbd">⌘↵</span>) or{" "}
                          <strong>Check</strong> to execute with{" "}
                          <code>{currentLangInfo()?.tool || activeLang()}</code>.
                        </div>
                      }
                    >
                      {(res) => (
                        <div class="lab-output-wrap">
                          <div class="lab-output-head">
                            <span class={`status-pill ${res().ok ? "st-ok" : "st-err"}`}>
                              {res().timed_out
                                ? "Timed out"
                                : res().ok
                                  ? "✓ Passed"
                                  : `✕ Exit ${res().exit_code}`}
                            </span>
                            <span class="tp-tag">{res().duration_ms}ms</span>
                          </div>
                          <Show when={res().stdout}>
                            <pre class="lab-pre ok">{res().stdout}</pre>
                          </Show>
                          <Show when={res().stderr}>
                            <pre class="lab-pre err">{res().stderr}</pre>
                          </Show>
                          <Show when={!res().stdout && !res().stderr && res().ok}>
                            <div class="lab-output-empty">Completed with no output.</div>
                          </Show>
                        </div>
                      )}
                    </Show>
                  </Show>
                </div>
              </div>
            </div>
          }
        >
          <div
            ref={(el) => (dialogRef = el)}
            class="modal-card glass-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Command Palette"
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
                aria-label="Search commands, workflows, and threads"
                placeholder="Jump to thread, open Code Lab, launch .dcf workflow…"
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
                    if (picked) picked.run();
                  }
                }}
              />
              <span class="kbd">ESC</span>
            </div>

            <div ref={(el) => (listRef = el)} id="duet-palette-list" class="palette-list" role="listbox">
              <For
                each={items()}
                keyed={(item) => item.id}
                fallback={<div class="palette-empty">No matching commands or threads.</div>}
              >
                {(item, idx) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selectedIdx() === idx() ? "true" : "false"}
                    data-palette-idx={idx()}
                    class={`palette-item ${selectedIdx() === idx() ? "active" : ""}`}
                    onMouseEnter={() => setSelectedIdx(idx())}
                    onClick={() => item().run()}
                  >
                    <div class="palette-item-left">
                      <span class="palette-group">{item().group}</span>
                      <span class="palette-title">{item().title}</span>
                      <span class="palette-sub">{item().sub}</span>
                    </div>
                    <Show when={item().shortcut}>
                      <span class="kbd">{item().shortcut}</span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
}
