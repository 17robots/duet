#!/usr/bin/env bash
set -euo pipefail

# Portable installer for duet + duet-desktop (from a release tarball or repo checkout).
# Usage: ./deploy/install.sh [--prefix ~/.local] [--port 4321] [--no-service]

PREFIX="${HOME}/.local"
PORT="4321"
INSTALL_SERVICE=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix)
      if [[ $# -lt 2 ]]; then echo "error: --prefix requires a value" >&2; exit 1; fi
      PREFIX="$2"; shift 2 ;;
    --port)
      if [[ $# -lt 2 ]]; then echo "error: --port requires a value" >&2; exit 1; fi
      PORT="$2"; shift 2 ;;
    --no-service) INSTALL_SERVICE=0; shift ;;
    -h|--help)
      echo "Usage: $0 [--prefix ~/.local] [--port 4321] [--no-service]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

validate_safe_path() {
  local label="$1"
  local val="$2"
  if [[ -z "${val}" ]]; then
    echo "error: ${label} must not be empty" >&2
    exit 1
  fi
  if [[ "${val}" == *$'\n'* || "${val}" == *$'\r'* || "${val}" =~ [[:cntrl:]\"\'\`\\\%] ]]; then
    echo "error: ${label} contains disallowed characters (control characters, quotes, backslashes, or %)" >&2
    exit 1
  fi
}

PREFIX="${PREFIX/#\~/$HOME}"
validate_safe_path "--prefix" "${PREFIX}"

if ! [[ "${PORT}" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then
  echo "error: --port must be a valid TCP port (1-65535), got '${PORT}'" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

BIN_DUET="${ROOT_DIR}/build/duet"
BIN_DESKTOP="${ROOT_DIR}/build/duet-desktop"
[[ -x "${ROOT_DIR}/bin/duet" ]] && BIN_DUET="${ROOT_DIR}/bin/duet"
[[ -x "${ROOT_DIR}/bin/duet-desktop" ]] && BIN_DESKTOP="${ROOT_DIR}/bin/duet-desktop"

if [[ ! -x "${BIN_DUET}" ]]; then
  echo "error: duet binary not found at ${BIN_DUET}. Run 'deck run build-all' first." >&2
  exit 1
fi

mkdir -p "${PREFIX}/bin" "${PREFIX}/share/duet" "${PREFIX}/share/applications" "${PREFIX}/share/icons/hicolor/scalable/apps"

install -m 755 "${BIN_DUET}" "${PREFIX}/bin/duet"
if [[ -x "${BIN_DESKTOP}" ]]; then
  install -m 755 "${BIN_DESKTOP}" "${PREFIX}/bin/duet-desktop"
fi

# Install runtime assets if running from a tarball (or point root at checkout)
if [[ -d "${ROOT_DIR}/share/duet" ]]; then
  cp -a "${ROOT_DIR}/share/duet/." "${PREFIX}/share/duet/"
  printf '%s\n' "${PREFIX}/share/duet" > "${PREFIX}/share/duet/root"
  WORKDIR="${PREFIX}/share/duet"
else
  printf '%s\n' "${ROOT_DIR}" > "${PREFIX}/share/duet/root"
  WORKDIR="${ROOT_DIR}"
fi
validate_safe_path "WORKDIR" "${WORKDIR}"

if [[ -f "${ROOT_DIR}/desktop/duet.desktop" ]]; then
  DESKTOP_EXEC="${PREFIX}/bin/duet-desktop"
  if [[ "${DESKTOP_EXEC}" == *[[:space:]]* ]]; then
    DESKTOP_EXEC="\"${DESKTOP_EXEC}\""
  fi
  while IFS= read -r line || [[ -n "${line}" ]]; do
    if [[ "${line}" == "Exec=duet-desktop"* ]]; then
      printf 'Exec=%s%s\n' "${DESKTOP_EXEC}" "${line#Exec=duet-desktop}"
    else
      printf '%s\n' "${line}"
    fi
  done < "${ROOT_DIR}/desktop/duet.desktop" > "${PREFIX}/share/applications/duet.desktop"
  chmod 644 "${PREFIX}/share/applications/duet.desktop"
fi

ICON_SRC="${ROOT_DIR}/web/public/icon.svg"
[[ -f "${ROOT_DIR}/share/icons/duet.svg" ]] && ICON_SRC="${ROOT_DIR}/share/icons/duet.svg"
if [[ -f "${ICON_SRC}" ]]; then
  install -m 644 "${ICON_SRC}" "${PREFIX}/share/icons/hicolor/scalable/apps/duet.svg"
fi

command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "${PREFIX}/share/applications" 2>/dev/null || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "${PREFIX}/share/icons/hicolor" 2>/dev/null || true

if [[ "${INSTALL_SERVICE}" -eq 1 ]] && command -v systemctl >/dev/null 2>&1; then
  if systemctl --user show-environment >/dev/null 2>&1; then
    mkdir -p "${HOME}/.config/systemd/user" "${HOME}/.local/share/duet"
    DB_PATH="${DUET_DB:-${HOME}/.local/share/duet/duet.sqlite3}"
    validate_safe_path "DB_PATH" "${DB_PATH}"
    mkdir -p "$(dirname "${DB_PATH}")"
    SAFE_PATH="${PATH//\\/\\\\}"
    SAFE_PATH="${SAFE_PATH//\"/\\\"}"
    SAFE_PATH="${SAFE_PATH//$'\n'/}"
    SAFE_PATH="${SAFE_PATH//$'\r'/}"
    cat > "${HOME}/.config/systemd/user/duet.service" <<EOF
[Unit]
Description=duet Local Multi-Agent Orchestrator
After=network-online.target

[Service]
Type=simple
UMask=0077
WorkingDirectory=${WORKDIR}
Environment="PATH=${SAFE_PATH}"
ExecStart="${PREFIX}/bin/duet" serve --port ${PORT} --db "${DB_PATH}"
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    if systemctl --user is-active --quiet duet.service; then
      systemctl --user enable duet.service
      systemctl --user restart duet.service
      echo "Updated & restarted systemd user service: duet.service (http://127.0.0.1:${PORT}, db ${DB_PATH})"
    else
      systemctl --user enable --now duet.service
      echo "Installed & started systemd user service: duet.service (http://127.0.0.1:${PORT}, db ${DB_PATH})"
    fi
  else
    echo "Skipping systemd user service (no active systemd user session; pass --no-service to silence)." >&2
  fi
fi

echo "Installed duet into ${PREFIX}/bin"
