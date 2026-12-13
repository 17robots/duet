# duet

A fluid, local-first multi-agent orchestrator built with **Dyn**, **DCF**, and **Solid 2.0** — styled after **niri**'s scrollable-tiling workspaces and **T3 Code**'s calm conversational threads.

`duet` wraps your subscription-backed CLI agents (`claude`, `codex`, `gemini`), local/API HTTP models (`ollama` / OpenAI-compatible), and native interactive PTY terminals behind a single compiled Dyn binary.

## Quick Start

```sh
# Validate DCF schemas, Dyn backend, and Solid 2.0 frontend
just check

# Build the Solid 2.0 UI and native Dyn binary
just build

# Start the live server + UI at http://127.0.0.1:4321
just serve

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
  - Unified provider-grouped model picker (`ModelPicker`), **Side Chats (`Alt+S` / `/side`)** that branch right beside a parent thread with automatic parent context handoff and one-click **`↵ Fold`** back into the parent, plus **`@file`**, **`/command`**, and **`/skill`** chat tagging (`MentionMenu.tsx`, `GET /api/skills`, `GET /api/commands`) supporting built-in slash commands, custom `.md` commands (`.claude/commands`, `.agents/commands`), and `SKILL.md` skills.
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
