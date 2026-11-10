#!/usr/bin/env bash
set -e

# --- Helper: Ensure PM2 is available ---
ensure_pm2() {
  if [ -s "$HOME/.nvm/nvm.sh" ]; then
    # shellcheck disable=SC1090
    . "$HOME/.nvm/nvm.sh"
  fi
  if [ -s "$HOME/.bashrc" ]; then
    # shellcheck disable=SC1090
    . "$HOME/.bashrc"
  fi
  if [ -s "$HOME/.profile" ]; then
    # shellcheck disable=SC1090
    . "$HOME/.profile"
  fi

  if ! command -v pm2 >/dev/null 2>&1; then
    echo "PM2 not found in PATH. Attempting installation..."
    if npm install -g pm2; then
      echo "PM2 globally installed."
    elif command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
      sudo -n npm install -g pm2
    else
      echo "Global install failed; installing PM2 locally..."
      npm install pm2 --save-dev
    fi
  fi

  # Add local node_modules/.bin to PATH if present
  if [ -d "./node_modules/.bin" ]; then
    export PATH="$(pwd)/node_modules/.bin:$PATH"
  fi
}

ensure_pm2

echo "=== app-hub Local Deployment Pipeline ==="
echo "Working directory : $(pwd)"
echo "Node version      : $(node -v 2>/dev/null || echo 'not found')"
echo "NPM version       : $(npm -v 2>/dev/null || echo 'not found')"
echo "PM2 version       : $(pm2 -v 2>/dev/null || echo 'not found')"

# --- [1/5] Git Synchronization ---
echo "==> [1/5] Git Synchronization"
PREV_COMMIT=$(git rev-parse HEAD 2>/dev/null || echo "")
git fetch origin main --tags -f
git reset --hard origin/main
NEW_COMMIT=$(git rev-parse HEAD 2>/dev/null || echo "")

SHORT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
COMMIT_TITLE=$(git log -1 --pretty=%B 2>/dev/null | head -n 1 || echo "")
echo "Synced to commit: ${SHORT_COMMIT} (${COMMIT_TITLE})"

# --- [2/5] Smart Dependency Installation ---
echo "==> [2/5] Smart Dependency Installation"
NPM_FLAGS="--no-audit --no-fund --prefer-offline --include=dev"

ROOT_INSTALL_NEEDED=0
if [ ! -d "node_modules" ] || [ ! -f "node_modules/.bin/tsx" ] || [ ! -f "node_modules/.bin/tsc" ] || [ ! -d "node_modules/better-sqlite3" ]; then
  ROOT_INSTALL_NEEDED=1
elif [ -n "$PREV_COMMIT" ] && [ -n "$NEW_COMMIT" ] && [ "$PREV_COMMIT" != "$NEW_COMMIT" ]; then
  if git diff --name-only "$PREV_COMMIT" "$NEW_COMMIT" 2>/dev/null | grep -qE '^package(-lock)?\.json$'; then
    ROOT_INSTALL_NEEDED=1
  fi
fi

if [ "$ROOT_INSTALL_NEEDED" -eq 1 ]; then
  echo "Installing root dependencies (preserving better-sqlite3 build scripts)..."
  NODE_ENV=development npm install $NPM_FLAGS
else
  echo "Root dependencies up to date. Skipping install."
fi

UI_INSTALL_NEEDED=0
if [ ! -d "ui/node_modules" ] || [ ! -f "ui/node_modules/.bin/vite" ]; then
  UI_INSTALL_NEEDED=1
elif [ -n "$PREV_COMMIT" ] && [ -n "$NEW_COMMIT" ] && [ "$PREV_COMMIT" != "$NEW_COMMIT" ]; then
  if git diff --name-only "$PREV_COMMIT" "$NEW_COMMIT" 2>/dev/null | grep -qE '^ui/package(-lock)?\.json$'; then
    UI_INSTALL_NEEDED=1
  fi
fi

if [ "$UI_INSTALL_NEEDED" -eq 1 ]; then
  echo "Installing UI dependencies..."
  (cd ui && NODE_ENV=development npm install $NPM_FLAGS)
else
  echo "UI dependencies up to date. Skipping install."
fi

# --- [3/5] UI Build & TypeScript Verification ---
echo "==> [3/5] Building UI & Verifying TypeScript"
npm --prefix ui run build
npm run typecheck

# --- [4/5] PM2 Process Reload ---
echo "==> [4/5] Reloading PM2 Process"
PM2_BIN="pm2"
if ! command -v pm2 >/dev/null 2>&1; then
  if [ -x "./node_modules/.bin/pm2" ]; then
    PM2_BIN="./node_modules/.bin/pm2"
  else
    PM2_BIN="npx pm2"
  fi
fi

$PM2_BIN reload ecosystem.config.cjs --update-env || $PM2_BIN start ecosystem.config.cjs
$PM2_BIN status app-hub || true

# --- [5/5] Post-Deploy Health Check ---
echo "==> [5/5] Post-Deploy Health Check"
PORT="8787"
if [ -f ".env" ]; then
  EXTRACTED_PORT=$(grep -E '^\s*PORT=' .env | tail -n 1 | cut -d '=' -f2- | tr -d '\r"' | sed "s/^'//;s/'$//" | xargs)
  if [ -n "$EXTRACTED_PORT" ]; then
    PORT="$EXTRACTED_PORT"
  fi
fi

echo "Probing http://127.0.0.1:${PORT}/health..."
sleep 2

HEALTHY=0
for i in {1..5}; do
  RESPONSE=$(curl -fsSL -m 5 "http://127.0.0.1:${PORT}/health" 2>/dev/null || echo "")
  if echo "$RESPONSE" | grep -q '"status"[[:space:]]*:[[:space:]]*"ok"'; then
    HEALTHY=1
    echo "Health check passed on attempt $i (port ${PORT}): $RESPONSE"
    break
  fi
  echo "Attempt $i failed. Retrying in 1s..."
  sleep 1
done

if [ "$HEALTHY" -eq 1 ]; then
  echo "Deployment finished successfully!"
else
  echo "WARNING: Health check did not return status ok after 5 attempts."
  echo "Check application logs with: $PM2_BIN logs app-hub"
fi
