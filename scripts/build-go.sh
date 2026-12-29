#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GO_DIR="${ROOT_DIR}/go"
RELEASE_DIR="${ROOT_DIR}/release"
ASSETS_DIST_DIR="${GO_DIR}/internal/assets/dist"
CONFIG_EMBED_PATH="${GO_DIR}/internal/config/defaultConfig.json"

MODE="current"
SKIP_UI_BUILD=0

for arg in "$@"; do
  case "$arg" in
    --sync-only)
      MODE="sync"
      ;;
    --current)
      MODE="current"
      ;;
    --all)
      MODE="all"
      ;;
    --skip-ui-build)
      SKIP_UI_BUILD=1
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: $0 [--sync-only|--current|--all] [--skip-ui-build]" >&2
      exit 1
      ;;
  esac
done

sync_assets() {
  if [ "$SKIP_UI_BUILD" -eq 0 ] || [ ! -f "${ROOT_DIR}/dist/ui/index.html" ]; then
    echo "==> Building UI bundle (dist/ui)..."
    if [ ! -d "${ROOT_DIR}/ui/node_modules" ]; then
      npm --prefix "${ROOT_DIR}/ui" install --no-audit --no-fund
    fi
    npm --prefix "${ROOT_DIR}/ui" run build
  fi

  echo "==> Syncing dist/ui and config/defaultConfig.json into go/..."
  rm -rf "${ASSETS_DIST_DIR}"
  mkdir -p "${ASSETS_DIST_DIR}"
  cp -R "${ROOT_DIR}/dist/ui/." "${ASSETS_DIST_DIR}/"

  mkdir -p "$(dirname "${CONFIG_EMBED_PATH}")"
  cp "${ROOT_DIR}/config/defaultConfig.json" "${CONFIG_EMBED_PATH}"
}

resolve_ldflags() {
  local version commit build_time
  version="$(git -C "${ROOT_DIR}" describe --tags --always --dirty 2>/dev/null || true)"
  if [ -z "$version" ]; then
    version="$(node -e "console.log(require('${ROOT_DIR}/package.json').version || '1.0.0')" 2>/dev/null || echo "1.0.0")"
  fi
  commit="$(git -C "${ROOT_DIR}" rev-parse --short HEAD 2>/dev/null || echo "unknown")"
  build_time="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "-s -w -X main.version=${version} -X main.commit=${commit} -X main.buildTime=${build_time}"
}

build_target() {
  local goos="$1"
  local goarch="$2"
  local output_name="$3"
  local ldflags="$4"

  echo "--> Building ${goos}/${goarch} -> release/${output_name}"
  (
    cd "${GO_DIR}"
    CGO_ENABLED=0 GOOS="${goos}" GOARCH="${goarch}" go build -trimpath -ldflags "${ldflags}" -o "${RELEASE_DIR}/${output_name}" ./cmd/app-hub
  )
}

generate_checksums() {
  echo "==> Generating release/SHA256SUMS.txt..."
  (
    cd "${RELEASE_DIR}"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum app-hub-* > SHA256SUMS.txt
    else
      shasum -a 256 app-hub-* > SHA256SUMS.txt
    fi
  )
}

sync_assets

if [ "$MODE" = "sync" ]; then
  echo "Sync completed."
  exit 0
fi

mkdir -p "${RELEASE_DIR}"
LDFLAGS="$(resolve_ldflags)"

if [ "$MODE" = "current" ]; then
  HOST_OS="$(go env GOOS)"
  HOST_ARCH="$(go env GOARCH)"
  OUT_NAME="app-hub"
  if [ "$HOST_OS" = "windows" ]; then
    OUT_NAME="app-hub.exe"
  fi
  build_target "${HOST_OS}" "${HOST_ARCH}" "${OUT_NAME}" "${LDFLAGS}"
  echo "Built release/${OUT_NAME}"
  exit 0
fi

if [ "$MODE" = "all" ]; then
  rm -f "${RELEASE_DIR}"/app-hub-* "${RELEASE_DIR}/SHA256SUMS.txt"
  build_target darwin amd64 "app-hub-darwin-amd64" "${LDFLAGS}"
  build_target darwin arm64 "app-hub-darwin-arm64" "${LDFLAGS}"
  build_target linux amd64 "app-hub-linux-amd64" "${LDFLAGS}"
  build_target linux arm64 "app-hub-linux-arm64" "${LDFLAGS}"
  build_target windows amd64 "app-hub-windows-amd64.exe" "${LDFLAGS}"
  generate_checksums
  echo "Cross-compilation complete. Artifacts in release/"
fi
