# duet

A fluid, local-first multi-agent orchestrator built with **Dyn**, **DCF**, and **Solid 2.0** — styled after **niri**'s scrollable-tiling workspaces and **T3 Code**'s calm conversational threads.

`duet` wraps your subscription-backed CLI agents (`claude`, `codex`, `gemini`), local/API HTTP models (`ollama` / OpenAI-compatible), and native interactive PTY terminals behind a single compiled Dyn binary.

## Quick Start

```sh
# Validate DCF schemas, Dyn backend, Solid 2.0 frontend, and Expo mobile app
deck run check

# Build the Solid 2.0 UI and native Dyn binary
deck run build

# Start the live server + UI at http://127.0.0.1:4321
deck run serve

# Or launch the native desktop app / Expo phone app
deck run desktop
deck run mobile

# Or drive runs directly from the CLI
./build/duet providers
./build/duet workflows
./build/duet run demo-flow --input "Design a tiny HTTP cache"
./build/duet run --prompt "Summarize this repo" --provider codex
```

## Features

- **Niri Scrollable-Tiling Thread Compositor (`web/src/App.tsx`)**
  - Infinite horizontal strip of full-height columns — threads never squish.
  - Vertical workspaces (`main`, `review`, or create any named workspace from `/ main`).
  - **Expanded-Out Overview (`Alt+O`)** — frameless zoomed-out workspace strips with true proportional widths, drag-and-drop reordering across columns & workspaces, and live status badges (`Running`, `Approval`, `Done`, `Failed`).
  - **Single-Thread Focus Mode (`Alt+F` / `⤢`)** — distraction-free centered reading & chatting view.
  - Vertical stacking inside columns (`Alt+C` consume / `Alt+E` expel), width cycling (`Alt+R`: `⅓ / ½ / ⅔ / 1`), persistent layout (`localStorage`), and clean thread archiving/reopening via `⌘K`.
- **Native Dyn PTY Terminal Columns (`terminals.dyn`, `web/src/TerminalPane.tsx`)**
  - Press `Alt+T` or `>_ Terminal` to open a real interactive shell (`std/process/pty` + `xterm.js`) right beside or stacked under any agent chat.
- **Rich Markdown, Live Diagrams & Inline Code Run (`web/src/markdown.tsx`, `lab.dyn`)**
  - Full GFM (headings, tables, task lists, blockquotes, links), syntax-highlighted code blocks (`highlight.js`), live dark-themed **Mermaid diagrams** (`Diagram / Source / Copy`), sanitized **SVG previews**, and inline **`▶ Run`** buttons on runnable code blocks (Dyn, DCF, TypeScript/Bun, Python, Rust, Go, C, Zig, Lua, Bash) powered by the polyglot **Code Lab** (`Alt+B`).
- **Files Viewer & PR / Git Diff Columns (`files.dyn`, `web/src/FilesPane.tsx`, `web/src/DiffPane.tsx`)**
  - Press `Alt+P` (`Files`) to browse the project tree, view syntax-highlighted files with line numbers, run runnable files inline, or click `Ask` to send a file to a chat.
  - Press `Alt+D` (`PR / Diff`) to inspect live working-tree / commit unified diffs, recent commits, and GitHub Pull Requests (`gh`), with a one-click `Review` button to hand diffs to an agent.
  - Press `Alt+V` (`Preview`) to open a live `localhost` dev preview column with `Full / 768 / 390` viewport presets and quick port chips.
- **Settings, Custom Keybinds, Per-Workspace Project Roots & Model Switcher (`web/src/SettingsModal.tsx`, `web/src/ModelPicker.tsx`, `web/src/keybinds.ts`)**
  - Bind each workspace to a project directory and reorder workspaces via `Alt+Shift+J/K` or Settings (`Alt+,` / `⚙`) — new Chats, Terminals, Files, and PR/Diff columns automatically open in that project.
  - Rebind any shortcut interactively in Settings → **Keybinds** (saved to `localStorage`), including workspace jump (`Alt+J/K`, `Alt+1–9`), workspace reorder (`Alt+Shift+J/K`), and moving a column across workspaces (`Ctrl+Alt+J/K`).
  - Unified provider-grouped model picker (`ModelPicker`) + **`EffortModePicker`** (`Default` / `Plan` / `Auto` mode and `Auto` / `Low` / `Medium` / `High` reasoning effort mapped to `--effort`, `--permission-mode plan`, `--dangerously-skip-permissions`, and Codex reasoning/sandbox flags).
  - **Agent-to-Agent Subagent Delegation (`/delegate`, `POST /api/runs/:id/delegate`, `duet delegate`)**: Agents receive `DUET_RUN_ID` + `DUET_URL` so they can spawn child subagents directly (or spawn them manually from `/delegate`). Subagents render as **collapsible/expandable inline cards** (`SubagentCard.tsx`) inside the parent chat with live status, task brief, activity log, full rich markdown, and one-click **`Open in column ↗`**.
  - **Side Chats (`Alt+S` / `/side`) with Minimize & Floating Dock**: Branch side chats right beside a parent thread with automatic parent context handoff, **`↵ Fold`** conclusions back into the parent, click **`—`** to minimize any side chat out of the strip, and browse/restore them anytime from the parent thread's **`⑂ N ▾`** header popover or the bottom-right **Floating Side Chats Dock**.
  - **Jujutsu (`jj`) & Git Integration (`jj.dyn`, `web/src/DiffPane.tsx`)**: Auto-detects `.jj/` colocated or native repositories (configurable under Settings → **VCS** with dedicated **Jujutsu (jj)** and **Git** subsections). Creates isolated per-thread workspaces via `jj workspace add` (falling back to `git worktree`), records pre-turn `jj` operation IDs for safe, reversible **`↺ jj op` rewind** (`jj op restore`), and renders a live **jj Change Graph** (`@` working copy, Change IDs, bookmarks, workspaces, unified diffs, and `+ jj new` / `Describe` / `Squash` / `Undo` / `Push` actions) inside `Alt+D`.
  - **Expandable Thinking & Commands Timeline (`web/src/ActivityWindow.tsx`, `providers.dyn`)**: Streams live thinking & commands in a subtle compact peek while running, auto-collapses into a quiet T3 Code-style **`Worked for X.Xs`** disclosure once done, and expands into a clean scrollable timeline of reasoning prose, shell commands (`$ ...` with hover `Copy`), and tool calls (`Read`/`Edit`/`Grep`).
  - **Curated Themes, Accent Overrides & Smooth Animations (`web/src/themes.ts`, Settings → Appearance)**: Instant switching across 6 themes (**Obsidian**, **Tokyo Night**, **Catppuccin Mocha**, **Rosé Pine**, **Nordic Frost**, **Daylight Paper** light mode) via Settings or `/theme <name>`, custom accent colors, font scale, and smooth Niri animations with `Smooth` / `Reduced` motion toggle.
  - **Auto-Discovery, Login Detection & Update Checker (`discovery.dyn`, Settings → Connections)**: Automatically locates installed agent & VCS binaries (`claude`, `codex`, `gemini`, `opencode`, `pi`, `ollama`, `jj`, `git`, `gh`, `dyn`, `dcf`) across `PATH` and user install dirs (`mise`, `~/.local/bin`, cargo, bun), detects active login/session state (without reading secrets), and checks npm / GitHub Releases with one-click **`Update`**.
  - **Usage / Rate-Limit Detection & Auto-Resume (`discovery.dyn`, `runner.dyn`, `ThreadColumn.tsx`)**: Automatically catches provider usage limits / HTTP 429s, parses reset durations, pauses the thread cleanly with a live **`Auto-resumes in …`** countdown + **`Resume Now`** / **`Switch & Resume`** controls, and resumes automatically in the background once the window resets.
  - **Live Token/Cost Accounting, External `duet.dcf` Hot-Reload, Webhooks, Crash Recovery & Direct SSE Streaming**: Tracks per-thread token usage & USD cost, watches `duet.dcf` for external editor saves, fires Webhooks on completion/failure/approval/rate-limit, cleans up isolated `jj`/`git` workspaces on archive when enabled, recovers orphaned running steps on restart, and streams HTTP provider responses (`stream: true`) + direct SSE UI delta updates.
  - **7-Section Settings & Connections Hub (`web/src/SettingsModal.tsx`, `server.dyn`)**: Organized into **General**, **Appearance**, **Workspaces**, **VCS**, **Connections**, **Schedules**, and **Keybinds**, plus an **Open Config ↗** footer action (`POST /api/config/open`) that opens `duet.dcf` directly in your system text editor. Add, toggle, and live-**`Test`** custom **AI Providers** (OpenRouter/Ollama/vLLM/custom CLIs), **MCP Servers** (`stdio` / `HTTP`, auto-injected via `--mcp-config`), **Remote Machines** (one-click **`SSH ↗`** native PTY terminal columns or remote `duet` peers), and **Webhooks**.
  - **Image Paste/Drop, Per-Turn Diff & Rewind, and Schedules**: Paste or drag-and-drop screenshots directly into the composer (`POST /api/uploads`), inspect per-turn working-tree diff snapshots with one-click **`↺ Rewind`**, and configure recurring scheduled runs + desktop notifications.
  - **`@file`**, **`/command`**, and **`/skill`** chat tagging (`MentionMenu.tsx`, `GET /api/skills`, `GET /api/commands`) supporting built-in slash commands, custom `.md` commands (`.claude/commands`, `.agents/commands`), and `SKILL.md` skills.
- **Typed DCF Workflows & Native Session Resume (`config.dyn`, `providers.dyn`, `runner.dyn`)**
  - Parallel DAG execution with `{{input}}` and `{{steps.<id>.output}}` templates, inline approval gates, retries, cancellation (`process.terminate_tree`), per-turn model overrides, and native `--resume` / `codex exec resume` session continuity persisted in SQLite.

## Keybindings

| Action | Shortcut |
| --- | --- |
| Glide left / right across columns | `Alt+H` / `Alt+L` (or `Alt+←` / `Alt+→`) |
| Reorder focused column left / right | `Alt+Shift+H` / `Alt+Shift+L` |
| Switch vertical workspace up / down (or jump #1–9) | `Alt+K` / `Alt+J` (`Alt+1`–`9`) |
| Reorder active workspace up / down | `Alt+Shift+K` / `Alt+Shift+J` |
| Move focused column to workspace above / below | `Ctrl+Alt+K` / `Ctrl+Alt+J` |
| Open new chat column right | `Alt+N` |
| Open Side Chat branched from focused thread | `Alt+S` (or `/side`) |
| Open native PTY terminal column right | `Alt+T` |
| Open Files Viewer column right | `Alt+P` |
| Open PR & Git Diff column right | `Alt+D` |
| Open Live Dev Preview column right | `Alt+V` |
| Open Polyglot Code Lab | `Alt+B` |
| Open Settings & Projects | `Alt+,` |
| Toggle single-thread Focus Mode | `Alt+F` (`Esc` to exit) |
| Toggle expanded-out Niri Overview | `Alt+O` (`Esc` to exit) |
| Cycle column width (`⅓` · `½` · `⅔` · `1`) | `Alt+R` |
| Stack right column into current / expel pane | `Alt+C` / `Alt+E` |
| Archive / close focused pane | `Alt+W` |
| Command Palette | `Cmd/Ctrl+K` |
