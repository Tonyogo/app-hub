#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "Usage: $0 <target-tag> <binaries-dir> <dist-dir>" >&2
  exit 1
fi

TAG="$1"
BINARIES_DIR_INPUT="$2"
DIST_DIR_INPUT="$3"

if [ -z "$TAG" ] || [ -z "$BINARIES_DIR_INPUT" ] || [ -z "$DIST_DIR_INPUT" ]; then
  echo "Usage: $0 <target-tag> <binaries-dir> <dist-dir>" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIN_FROM="${MIN_FROM:-v2.1.0}"
REPO="${REPO:-Tonyogo/app-hub}"
TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"

for tool in curl tar unzip go python3; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Error: required tool '$tool' is not installed or not in PATH" >&2
    exit 1
  fi
done

if [ ! -d "$BINARIES_DIR_INPUT" ]; then
  echo "Error: binaries directory does not exist: $BINARIES_DIR_INPUT" >&2
  exit 1
fi
if [ ! -d "$DIST_DIR_INPUT" ]; then
  echo "Error: dist directory does not exist: $DIST_DIR_INPUT" >&2
  exit 1
fi

BINARIES_DIR="$(cd "$BINARIES_DIR_INPUT" && pwd)"
DIST_DIR="$(cd "$DIST_DIR_INPUT" && pwd)"

WORK_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

TARGETS=(
  "darwin-amd64"
  "darwin-arm64"
  "linux-amd64"
  "linux-arm64"
  "windows-amd64"
)

archive_name_for_target() {
  local target="$1"
  if [ "$target" = "windows-amd64" ]; then
    echo "app-hub-${target}.zip"
  else
    echo "app-hub-${target}.tar.gz"
  fi
}

binary_name_for_target() {
  local target="$1"
  if [ "$target" = "windows-amd64" ]; then
    echo "app-hub.exe"
  else
    echo "app-hub"
  fi
}

# Clean any stale delta/manifest outputs in DIST_DIR before regenerating.
rm -f "${DIST_DIR}"/update-*.json "${DIST_DIR}/update-manifest.json" "${DIST_DIR}"/app-hub-*-to-*.bsz

# Query GitHub releases and select up to the last 3 stable releases matching MIN_FROM <= tag < TAG.
RELEASES_JSON="${WORK_DIR}/releases.json"
API_URL="https://api.github.com/repos/${REPO}/releases?per_page=100"

CURL_API_ARGS=(
  -fsSL
  -H "Accept: application/vnd.github+json"
  -H "User-Agent: app-hub-delta-generator"
)
if [ -n "$TOKEN" ]; then
  CURL_API_ARGS+=(-H "Authorization: Bearer ${TOKEN}")
fi

FROM_TAGS=()
if curl "${CURL_API_ARGS[@]}" -o "$RELEASES_JSON" "$API_URL"; then
  while IFS= read -r line; do
    if [ -n "$line" ]; then
      FROM_TAGS+=("$line")
    fi
  done < <(
    python3 - "$RELEASES_JSON" "$TAG" "$MIN_FROM" <<'PY'
import json
import re
import sys

releases_path, target_tag, min_from = sys.argv[1], sys.argv[2], sys.argv[3]

SEMVER_RE = re.compile(
    r'^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)'
    r'(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?'
    r'(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$'
)

def parse_semver(tag):
    m = SEMVER_RE.match(tag.strip())
    if not m:
        return None
    major, minor, patch = int(m.group(1)), int(m.group(2)), int(m.group(3))
    pre = m.group(4).split('.') if m.group(4) else []
    return (major, minor, patch, pre)

def cmp_pre(a, b):
    if not a and not b:
        return 0
    if not a:
        return 1
    if not b:
        return -1
    for ia, ib in zip(a, b):
        if ia == ib:
            continue
        na, nb = ia.isdigit(), ib.isdigit()
        if na and nb:
            return -1 if int(ia) < int(ib) else 1
        if na != nb:
            return -1 if na else 1
        return -1 if ia < ib else 1
    if len(a) == len(b):
        return 0
    return -1 if len(a) < len(b) else 1

def cmp_semver(a, b):
    for xa, xb in zip(a[:3], b[:3]):
        if xa != xb:
            return -1 if xa < xb else 1
    return cmp_pre(a[3], b[3])

target_sv = parse_semver(target_tag)
if target_sv is None:
    print(f"Error: target tag '{target_tag}' is not valid semver (expected vMAJOR.MINOR.PATCH)", file=sys.stderr)
    sys.exit(2)

min_sv = parse_semver(min_from)
if min_sv is None:
    print(f"Error: MIN_FROM '{min_from}' is not valid semver (expected vMAJOR.MINOR.PATCH)", file=sys.stderr)
    sys.exit(2)

with open(releases_path, 'r', encoding='utf-8') as f:
    releases = json.load(f)

if not isinstance(releases, list):
    sys.exit(0)

candidates = {}
for rel in releases:
    if not isinstance(rel, dict):
        continue
    if rel.get("draft") or rel.get("prerelease"):
        continue
    tag = str(rel.get("tag_name") or "").strip()
    sv = parse_semver(tag)
    if sv is None or sv[3]:
        # Ignore invalid or pre-release semver tags for stable delta baselines.
        continue
    if cmp_semver(sv, min_sv) >= 0 and cmp_semver(sv, target_sv) < 0:
        candidates[tag] = sv

ordered = sorted(candidates.items(), key=lambda item: (item[1][0], item[1][1], item[1][2]))
for tag, _ in ordered[-3:]:
    print(tag)
PY
  )
else
  echo "[WARN] Failed to query GitHub releases from ${API_URL}; continuing with full-only manifest." >&2
fi

if [ "${#FROM_TAGS[@]}" -eq 0 ]; then
  echo "==> No qualifying historical releases found in ${REPO} (MIN_FROM=${MIN_FROM}, target=${TAG})."
else
  echo "==> Selected historical baseline tags: ${FROM_TAGS[*]}"
fi

# Download and extract qualifying historical release binaries per target.
if [ "${#FROM_TAGS[@]}" -gt 0 ]; then
  for from_tag in "${FROM_TAGS[@]}"; do
  for target in "${TARGETS[@]}"; do
    archive_name="$(archive_name_for_target "$target")"
    bin_name="$(binary_name_for_target "$target")"
    url="https://github.com/${REPO}/releases/download/${from_tag}/${archive_name}"
    dl_dir="${WORK_DIR}/downloads/${from_tag}/${target}"
    mkdir -p "$dl_dir"
    archive_path="${dl_dir}/${archive_name}"

    if ! curl -fsSL -o "$archive_path" "$url"; then
      echo "[WARN] Skipping ${from_tag} (${target}): failed to download ${url}" >&2
      rm -rf "$dl_dir"
      continue
    fi

    extract_dir="${WORK_DIR}/extracted/${from_tag}/${target}"
    mkdir -p "$extract_dir"
    if [ "$target" = "windows-amd64" ]; then
      if ! unzip -q -o "$archive_path" -d "$extract_dir"; then
        echo "[WARN] Skipping ${from_tag} (${target}): failed to extract ${archive_name}" >&2
        rm -rf "$extract_dir"
        continue
      fi
    else
      if ! tar -xzf "$archive_path" -C "$extract_dir"; then
        echo "[WARN] Skipping ${from_tag} (${target}): failed to extract ${archive_name}" >&2
        rm -rf "$extract_dir"
        continue
      fi
    fi

    found_bin="$(find "$extract_dir" -maxdepth 3 -type f -name "$bin_name" | head -n 1 || true)"
    if [ -z "$found_bin" ]; then
      echo "[WARN] Skipping ${from_tag} (${target}): '${bin_name}' not found inside ${archive_name}" >&2
      rm -rf "$extract_dir"
      continue
    fi

    if [ "$found_bin" != "${extract_dir}/${bin_name}" ]; then
      mv "$found_bin" "${extract_dir}/${bin_name}"
    fi
    chmod +x "${extract_dir}/${bin_name}" 2>/dev/null || true
  done
done
fi

# Generate per-target metadata and binary delta patches via pure-Go cmd/bindelta.
for target in "${TARGETS[@]}"; do
  archive_name="$(archive_name_for_target "$target")"
  bin_name="$(binary_name_for_target "$target")"
  new_bin="${BINARIES_DIR}/${target}/${bin_name}"
  archive_path="${DIST_DIR}/${archive_name}"

  if [ ! -f "$new_bin" ]; then
    echo "Error: missing new binary for ${target}: ${new_bin}" >&2
    exit 1
  fi
  if [ ! -f "$archive_path" ]; then
    echo "Error: missing release archive for ${target}: ${archive_path}" >&2
    exit 1
  fi

  delta_args=()
  if [ "${#FROM_TAGS[@]}" -gt 0 ]; then
    for from_tag in "${FROM_TAGS[@]}"; do
      old_bin="${WORK_DIR}/extracted/${from_tag}/${target}/${bin_name}"
      if [ -f "$old_bin" ]; then
        delta_args+=("${from_tag}=${old_bin}")
      fi
    done
  fi

  echo "==> Running bindelta for ${target} (${#delta_args[@]} baseline(s))..."
  (
    cd "$ROOT_DIR"
    go run ./cmd/bindelta \
      -tag "$TAG" \
      -target "$target" \
      -new "$new_bin" \
      -archive "$archive_path" \
      -dist "$DIST_DIR" \
      ${delta_args[@]+"${delta_args[@]}"}
  )
done

echo "==> Merging per-target manifests into ${DIST_DIR}/update-manifest.json..."
(
  cd "$ROOT_DIR"
  go run ./cmd/bindelta -merge "$DIST_DIR"
)

echo "==> Delta generation complete for ${TAG}."
