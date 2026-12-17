#!/usr/bin/env bash
# Builds a Debian 12 (bookworm) arm64 sysroot for cross-compiling duet to
# linux-aarch64 with `dyn build --target aarch64-linux`.
#
# Usage: bash scripts/arm64_sysroot.sh DIR
#   Prints the DYN_LIBRARY_PATH to build with; run the result with `qemu-aarch64 -L DIR`.
set -euo pipefail

DIR="${1:?usage: arm64_sysroot.sh DIR}"
mkdir -p "$DIR"
DIR="$(cd "$DIR" && pwd)"
RUNTIME="$(command -v docker || command -v podman || true)"
[ -n "$RUNTIME" ] || { echo "arm64_sysroot: docker or podman is required" >&2; exit 1; }

PKGS="libc6 libc6-dev libgcc-s1 libsqlite3-0 libsqlite3-dev libssl3 libssl-dev \
zlib1g zlib1g-dev libbrotli1 libbrotli-dev libzstd1 libzstd-dev"

if [ ! -f "$DIR/usr/lib/aarch64-linux-gnu/libc.so" ]; then
  owner=""
  case "$RUNTIME" in *docker) owner="chown -R $(id -u):$(id -g) /out" ;; esac
  arm_pkgs=""
  for p in $PKGS; do arm_pkgs="$arm_pkgs $p:arm64"; done
  "$RUNTIME" run --rm --platform linux/amd64 -v "$DIR:/out" docker.io/library/debian:bookworm sh -c "
    set -e
    dpkg --add-architecture arm64
    apt-get -qq update >/dev/null
    cd /tmp
    apt-get -qq download $arm_pkgs >/dev/null
    for d in *.deb; do dpkg-deb -x \"\$d\" /out; done
    $owner
  " >&2
fi

LIB="$DIR/usr/lib/aarch64-linux-gnu"
# GNU ld scripts (libc.so, libm.so, ...) name absolute paths; point them into the sysroot.
for f in "$LIB"/*.so; do
  if [ ! -f "$f" ] || [ -L "$f" ]; then continue; fi
  grep -q 'GNU ld script' "$f" 2>/dev/null || continue
  sed -i -e "s#\([( ]\)/lib/#\1$DIR/lib/#g" -e "s#\([( ]\)/usr/lib/#\1$DIR/usr/lib/#g" "$f"
  # A second run must not prefix twice.
  sed -i -e "s#$DIR$DIR#$DIR#g" "$f"
done
# Absolute symlinks (libz.so -> /lib/aarch64-linux-gnu/...) must resolve inside the sysroot.
for l in "$LIB"/*.so; do
  [ -L "$l" ] || continue
  t="$(readlink "$l")"
  case "$t" in /*) [ -e "$DIR$t" ] && ln -sf "$DIR$t" "$l" ;; esac
done

echo "$LIB:$DIR/lib/aarch64-linux-gnu"
