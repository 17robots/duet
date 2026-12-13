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
- **Rich Markdown & Live Diagrams (`web/src/markdown.tsx`)**
  - Full GFM (headings, tables, task lists, blockquotes, links), syntax-highlighted code blocks (`highlight.js`), live dark-themed **Mermaid diagrams** (`Diagram / Source / Copy`), and sanitized **SVG previews**.
- **Typed DCF Workflows & Native Session Resume (`config.dyn`, `providers.dyn`, `runner.dyn`)**
  - Parallel DAG execution with `{{input}}` and `{{steps.<id>.output}}` templates, inline approval gates, retries, cancellation (`process.terminate_tree`), per-turn model overrides, and native `--resume` / `codex exec resume` session continuity persisted in SQLite.

## Keybindings

| Action | Shortcut |
| --- | --- |
| Glide left / right across columns | `Alt+H` / `Alt+L` (or `Alt+←` / `Alt+→`) |
| Reorder focused column left / right | `Alt+Shift+H` / `Alt+Shift+L` |
| Switch vertical workspace up / down | `Alt+K` / `Alt+J` (or `Alt+↑` / `Alt+↓`) |
| Open new chat column right | `Alt+N` |
| Open native PTY terminal column right | `Alt+T` |
| Toggle single-thread Focus Mode | `Alt+F` (`Esc` to exit) |
| Toggle expanded-out Niri Overview | `Alt+O` (`Esc` to exit) |
| Cycle column width (`⅓` · `½` · `⅔` · `1`) | `Alt+R` |
| Stack right column into current / expel pane | `Alt+C` / `Alt+E` |
| Archive / close focused pane | `Alt+W` |
| Command Palette & DCF Lab | `Cmd/Ctrl+K` |
