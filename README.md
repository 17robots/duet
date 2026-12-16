# duet

A fluid, local-first multi-agent orchestrator built with **Dyn**, **DCF**, and **Solid 2.0** — styled after **niri**'s scrollable-tiling workspaces and **T3 Code**'s calm conversational threads.

`duet` wraps your subscription-backed CLI agents (`claude`, `codex`, `gemini`, `opencode`, `antigravity`), local/API HTTP models (`ollama` / OpenAI-compatible), native interactive PTY terminals, and an Expo iOS/Android companion app behind a single compiled Dyn binary.

## Quick Start

```sh
# Validate DCF schemas, Dyn backend & desktop shell, Solid 2.0 web UI, and Expo mobile app
deck run check

# Run Dyn unit tests
deck run test

# Build Solid 2.0 UI and native duet binary
deck run build

# Start the live server + UI at http://127.0.0.1:4321
deck run serve

# Or launch the native GTK/WebKitGTK desktop shell / Expo mobile app
deck run desktop
deck run mobile

# Run headless Chrome E2E verification suite against the running server
deck run e2e

# CLI usage
./build/duet providers
./build/duet workflows
./build/duet run demo-flow --input "Design a tiny HTTP cache"
./build/duet run --prompt "Summarize this repo" --provider codex
```

## Features

### Niri Scrollable-Tiling Compositor & Power-User Ergonomics
- **Infinite Horizontal Thread Strip & Vertical Workspaces (`web/src/App.tsx`)**: Full-height columns that never squish, organized into a pinned **Home** row (with live cross-repo filter chips) plus per-project workspaces (`Alt+J/K` or `Alt+1`–`9`).
- **Hold-`Alt` Spatial HUD & Topbar Auto-Peek**: Hold `Alt` to peek the auto-hidden top bar and reveal floating shortcut keycap badges across columns, sidebar rails, and topbar actions.
- **MRU Back / Forward (`Alt+-` / `Alt+=`) & One-Key Approval (`Alt+Y` / `Alt+Shift+Y`)**: Jump across recently focused threads like an IDE, approve the next pending step or live tool-approval card in a single keystroke, and track new replies via the unread `New` hairline divider.
- **Mouse & Trackpad Gestures**: Drag column right edges to resize continuously, double-click a column header to toggle Focus Mode (`Alt+F`), middle-click a header to close/archive, right-click any column header or sidebar thread for a native context menu, `Shift+Wheel` to pan horizontally, and drag files directly from the Files pane into any composer.
- **Turn Bookmarks, Cross-Agent Quotes & Deep Links**: Star (`★`) important turns in the scroll tick-rail and jump outline, quote any assistant turn into another column (`↪ Quote`), copy clickable `/?run=&turn=` deep links (rendered as inline Duet link chips inside markdown), and auto-fold long code blocks (40+ lines) with an inline `Wrap` toggle.
- **Multi-Column Broadcast (`Cmd/Ctrl+K → Broadcast`)**: Fan out one prompt simultaneously to selected open columns or the entire current workspace.
- **Expanded-Out Overview (`Alt+O`)**: Frameless zoomed-out workspace strips with proportional column widths, drag-and-drop reordering across columns & workspaces, and live status badges.

### Granular Permissions, Live Tool Approval & Audit Trail
- **4-Tier Policy (`Read-only` / `Ask` / `Accept Edits` / `Full Auto`) + Dangerous Command Guard (`web/src/PermissionsPanel.tsx`, `providers.dyn`)**: Configure global defaults and per-provider overrides (`allowed_tools`, `disallowed_tools`, Codex `sandbox`, extra CLI flags) in **Settings → General**.
- **Live Claude `PreToolUse` Hook (`duet hook-approve`)**: Intercepts Claude CLI tool calls before execution, applies the active policy and dangerous-command guard (`rm -rf`, `git push --force`, `git reset --hard`, `sudo`, etc.), pauses on an interactive card in the web/mobile UI (`Allow once`, `Allow for thread`, `Deny`), and supports 1-key `Alt+Y` approval.
- **Approval Audit Log & Instant Revocation (`GET /api/permissions/audit`, `POST /api/permissions/revoke`)**: Every hook decision is logged to `.duet/approval-audit.jsonl` and inspectable right inside Settings with one-click revocation of any active per-thread allowlist.

### Native Terminals, Files, Diff/VCS & Live Preview
- **Native PTY Terminal Columns (`terminals.dyn`, `web/src/TerminalPane.tsx`)**: Press `Alt+T` for a real shell (`std/process/pty` + `xterm.js`) with in-buffer search (`Ctrl+Shift+F` / `⌕`), one-click **`↗ Agent`** (sends selection or last 40 lines to the focused thread), and **`↻`** restart.
- **Files Viewer & Git / Jujutsu (`jj`) Diff Columns (`files.dyn`, `jj.dyn`, `web/src/DiffPane.tsx`)**: Press `Alt+P` to browse & run files inline; press `Alt+D` for unified diffs, per-file **`+ Stage` / `− Unstage` / `↺ Discard`**, GitHub PR & CI check inspection (`gh`), and full **Jujutsu (`jj`)** change graph, isolated workspaces, and reversible `jj op` rewinds.
- **Live Dev Preview (`Alt+V`) & Polyglot Code Lab (`Alt+B`)**: Preview local dev servers with `Full / 768 / 390` viewports, and execute runnable markdown code blocks inline (Dyn, DCF, TypeScript/Bun, Python, Rust, Go, C, Zig, Lua, Bash).

### Native Desktop Shell & Mobile Companion App
- **Native Linux Desktop (`desktop/linux.dyn`)**: Zero-Electron GTK 3 + WebKitGTK shell with persisted zoom (`Ctrl+=` / `Ctrl+-` / `Ctrl+0`), `F11` fullscreen, `Ctrl+R`/`F5` reload, and automatic external-browser link interception.
- **Expo Mobile Companion (`mobile/`)**: QR-paired iOS/Android client with live SSE streaming, Niri workspace switching & overview, quick copy chips, `Approve & Next`, and a dedicated **Controls & Schedules** sheet for changing permission policies, running/pausing scheduled jobs, and broadcasting prompts across active threads.

## Installation & Packaging

### Local User Install (`~/.local` + `systemd --user`)
```sh
# Install binaries, desktop launcher, and icon to ~/.local
deck run install-desktop

# Install and start the always-on duet.service on port 4321
deck run install-service
```

### Self-Contained Release Tarball
```sh
deck run package-tarball
# Produces dist/duet-linux-<arch>.tar.gz containing binaries, web/dist, schemas, workflows, and deploy/install.sh
```

### Arch Linux (`PKGBUILD`)
A ready-to-build Arch Linux package recipe is provided at [deploy/PKGBUILD](deploy/PKGBUILD):
```sh
cd deploy && makepkg -si
```

## Keybindings

| Action | Shortcut |
| --- | --- |
| Glide left / right across columns | `Alt+H` / `Alt+L` (or `Alt+←` / `Alt+→`) |
| Reorder focused column left / right | `Alt+Shift+H` / `Alt+Shift+L` |
| Switch vertical workspace up / down (or jump #1–9) | `Alt+K` / `Alt+J` (`Alt+1`–`9`) |
| Reorder active workspace up / down | `Alt+Shift+K` / `Alt+Shift+J` |
| Move focused column to workspace above / below | `Ctrl+Alt+K` / `Ctrl+Alt+J` |
| Jump Back / Forward in thread history (MRU) | `Alt+-` / `Alt+=` |
| Approve next pending step or live tool-approval card | `Alt+Y` (`Alt+Shift+Y` to reject) |
| Hold for spatial shortcut hints & topbar auto-peek | Hold `Alt` |
| Open new chat / side chat column right | `Alt+N` / `Alt+S` |
| Open Terminal / Files / PR & Diff / Preview / Code Lab | `Alt+T` / `Alt+P` / `Alt+D` / `Alt+V` / `Alt+B` |
| Terminal in-buffer search | `Ctrl+Shift+F` |
| Toggle single-thread Focus Mode / Niri Overview | `Alt+F` / `Alt+O` (`Esc` to exit) |
| Cycle column width (`⅓` · `½` · `⅔` · `1`) | `Alt+R` |
| Stack right column into current / expel pane | `Alt+C` / `Alt+E` |
| Archive / close focused pane | `Alt+W` |
| Command Palette / Settings / Shortcut Cheatsheet | `Cmd/Ctrl+K` / `Ctrl+,` (`Alt+,`) / `Alt+/` (`?`) |
