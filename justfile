set shell := ["bash", "-euo", "pipefail", "-c"]

default:
  @just --list

check:
  dcf check duet.dcf --schema schemas/providers.schema.dcf
  for f in workflows/*.dcf; do dcf check "$f" --schema schemas/workflow.schema.dcf; done
  dyn check .
  dyn vet .
  dyn check desktop
  dyn vet desktop
  cd web && bun run typecheck

test:
  dyn test .

build-web:
  cd web && bun run build

build-bin:
  mkdir -p build
  dyn build . --output build/duet.new
  mv -f build/duet.new build/duet

build-desktop:
  mkdir -p build
  dyn build desktop --output build/duet-desktop.new
  mv -f build/duet-desktop.new build/duet-desktop

build: build-web build-bin

build-all: build-web build-bin build-desktop

release: build-web
  mkdir -p build
  dyn build . --release --output build/duet
  dyn build desktop --release --output build/duet-desktop

serve port="4321": build
  ./build/duet serve --port {{port}}

desktop port="4321": build-all
  ./build/duet-desktop --port {{port}}

# Install duet + native GTK/WebKitGTK duet-desktop into ~/.local (app menu + icon)
install-desktop prefix=(env('HOME') / ".local"): build-all
  mkdir -p "{{prefix}}/bin" "{{prefix}}/share/applications" "{{prefix}}/share/duet" \
    "{{prefix}}/share/icons/hicolor/scalable/apps"
  install -m 755 build/duet build/duet-desktop "{{prefix}}/bin/"
  printf '%s\n' "$(pwd)" > "{{prefix}}/share/duet/root"
  sed "s|^Exec=duet-desktop|Exec={{prefix}}/bin/duet-desktop|" desktop/duet.desktop > "{{prefix}}/share/applications/duet.desktop"
  chmod 644 "{{prefix}}/share/applications/duet.desktop"
  install -m 644 web/public/icon.svg "{{prefix}}/share/icons/hicolor/scalable/apps/duet.svg"
  @command -v update-desktop-database >/dev/null && update-desktop-database "{{prefix}}/share/applications" 2>/dev/null || true
  @command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -f -t "{{prefix}}/share/icons/hicolor" 2>/dev/null || true
  @echo "Installed duet-desktop. Launch 'duet' from fuzzel / your app menu, or run duet-desktop."

# Install a systemd --user service so duet stays running automatically on login
install-service port="4321": build
  mkdir -p "$HOME/.config/systemd/user"
  printf '[Unit]\nDescription=duet Local Multi-Agent Orchestrator\nAfter=network-online.target\n\n[Service]\nType=simple\nWorkingDirectory=%s\nEnvironment="PATH=%s"\nExecStart=%s/build/duet serve --port %s\nRestart=on-failure\nRestartSec=2\n\n[Install]\nWantedBy=default.target\n' "$(pwd)" "$PATH" "$(pwd)" "{{port}}" > "$HOME/.config/systemd/user/duet.service"
  systemctl --user daemon-reload
  systemctl --user reset-failed duet.service 2>/dev/null || true
  systemctl --user enable duet.service
  @if systemctl --user is-active --quiet duet.service; then \
    systemctl --user restart duet.service; \
    echo "Updated & restarted duet.service at http://127.0.0.1:{{port}}"; \
  else \
    systemctl --user start duet.service; \
    echo "Installed & started duet.service at http://127.0.0.1:{{port}}"; \
  fi

dev-web:
  cd web && bun run dev

# Start the native iOS & Android Expo phone app (scan QR with Expo Go)
mobile:
  cd mobile && bun run start

check-mobile:
  cd mobile && bun run typecheck
