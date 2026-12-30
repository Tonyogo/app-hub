#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GO_DIR="${ROOT_DIR}"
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

  echo "==> Syncing dist/ui and config/defaultConfig.json into internal/..."
  rm -rf "${ASSETS_DIST_DIR}"
  mkdir -p "${ASSETS_DIST_DIR}"
  cp -R "${ROOT_DIR}/dist/ui/." "${ASSETS_DIST_DIR}/"

  mkdir -p "$(dirname "${CONFIG_EMBED_PATH}")"
  cp "${ROOT_DIR}/config/defaultConfig.json" "${CONFIG_EMBED_PATH}"
}

resolve_ldflags() {
  local version commit build_time
  if [ -n "${RELEASE_VERSION:-}" ]; then
    version="${RELEASE_VERSION}"
  else
    version="$(git -C "${ROOT_DIR}" describe --tags --always --dirty 2>/dev/null || true)"
    if [ -z "$version" ]; then
      version="dev"
    fi
  fi
  commit="$(git -C "${ROOT_DIR}" rev-parse --short HEAD 2>/dev/null || echo "unknown")"
  build_time="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "-s -w -X main.version=${version} -X main.commit=${commit} -X main.buildTime=${build_time}"
}

build_target() {
  local goos="$1"
  local goarch="$2"
  local output_path="$3"
  local ldflags="$4"

  echo "--> Building ${goos}/${goarch} -> ${output_path}"
  (
    cd "${GO_DIR}"
    CGO_ENABLED=0 GOOS="${goos}" GOARCH="${goarch}" go build -trimpath -ldflags "${ldflags}" -o "${output_path}" ./cmd/app-hub
  )
}

package_target() {
  local goos="$1"
  local goarch="$2"
  local ldflags="$3"

  local bin_name="app-hub"
  if [ "$goos" = "windows" ]; then
    bin_name="app-hub.exe"
  fi

  local stage_dir="${RELEASE_DIR}/.staging/${goos}-${goarch}"
  rm -rf "${stage_dir}"
  mkdir -p "${stage_dir}"

  build_target "${goos}" "${goarch}" "${stage_dir}/${bin_name}" "${ldflags}"

  if [ "${KEEP_BINARIES:-0}" = "1" ]; then
    local bin_dir="${RELEASE_DIR}/.binaries/${goos}-${goarch}"
    mkdir -p "${bin_dir}"
    cp -p "${stage_dir}/${bin_name}" "${bin_dir}/${bin_name}"
  fi

  if [ "$goos" = "windows" ]; then
    local archive_name="app-hub-${goos}-${goarch}.zip"
    echo "--> Packaging ${archive_name}"
    (
      cd "${stage_dir}"
      zip -9 -q "${RELEASE_DIR}/${archive_name}" "${bin_name}"
    )
  else
    local archive_name="app-hub-${goos}-${goarch}.tar.gz"
    echo "--> Packaging ${archive_name}"
    (
      cd "${stage_dir}"
      COPYFILE_DISABLE=1 tar -czf "${RELEASE_DIR}/${archive_name}" "${bin_name}"
    )
  fi
}

generate_checksums() {
  echo "==> Generating release/SHA256SUMS.txt..."
  (
    cd "${RELEASE_DIR}"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum app-hub-*.tar.gz app-hub-*.zip > SHA256SUMS.txt
    else
      shasum -a 256 app-hub-*.tar.gz app-hub-*.zip > SHA256SUMS.txt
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
  build_target "${HOST_OS}" "${HOST_ARCH}" "${RELEASE_DIR}/${OUT_NAME}" "${LDFLAGS}"
  echo "Built release/${OUT_NAME}"
  exit 0
fi

if [ "$MODE" = "all" ]; then
  rm -rf "${RELEASE_DIR}/.staging" "${RELEASE_DIR}/.binaries" "${RELEASE_DIR}"/app-hub-* "${RELEASE_DIR}/SHA256SUMS.txt"
  if [ "${KEEP_BINARIES:-0}" = "1" ]; then
    mkdir -p "${RELEASE_DIR}/.binaries"
  fi
  package_target darwin amd64 "${LDFLAGS}"
  package_target darwin arm64 "${LDFLAGS}"
  package_target linux amd64 "${LDFLAGS}"
  package_target linux arm64 "${LDFLAGS}"
  package_target windows amd64 "${LDFLAGS}"
  rm -rf "${RELEASE_DIR}/.staging"
  generate_checksums
  echo "Cross-compilation complete. Artifacts in release/"
fi
