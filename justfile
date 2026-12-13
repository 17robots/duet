set shell := ["bash", "-euo", "pipefail", "-c"]

default:
  @just --list

check:
  dcf check duet.dcf --schema schemas/providers.schema.dcf
  for f in workflows/*.dcf; do dcf check "$f" --schema schemas/workflow.schema.dcf; done
  dyn check .
  dyn vet .
  cd web && bun run typecheck

test:
  dyn test .

build-web:
  cd web && bun run build

build-bin:
  mkdir -p build
  dyn build . --output build/duet

build: build-web build-bin

release: build-web
  mkdir -p build
  dyn build . --release --output build/duet

serve port="4321": build
  ./build/duet serve --port {{port}}

dev-web:
  cd web && bun run dev
