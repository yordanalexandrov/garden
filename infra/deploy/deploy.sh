#!/usr/bin/env bash
# Redeploy script for the Gardening Helper app on the VPS.
#
# Pulls latest code, builds the backend, applies pending database migrations,
# reloads it in pm2 via ecosystem.config.cjs, builds the frontend, and syncs the
# frontend build output to the static serving directory (e.g. nginx docroot).
#
# Usage: ./infra/deploy/deploy.sh
# Override the frontend target dir if needed:
#   FRONTEND_DEPLOY_DIR=/var/www/gardening-helper ./infra/deploy/deploy.sh
# Override the backend env file used to resolve DATABASE_URL for migrations:
#   BACKEND_ENV_FILE=/path/to/.env.production ./infra/deploy/deploy.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
BACKEND_DIR="$REPO_ROOT/backend"
FRONTEND_DIR="$REPO_ROOT/frontend"
ECOSYSTEM_FILE="$SCRIPT_DIR/ecosystem.config.cjs"
BACKEND_ENV_FILE="${BACKEND_ENV_FILE:-$BACKEND_DIR/.env}"

FRONTEND_DEPLOY_DIR="${FRONTEND_DEPLOY_DIR:-/var/www/gardening-helper-frontend}"
FRONTEND_BUILD_DIR="$FRONTEND_DIR/dist/frontend/browser"

echo "==> Pulling latest changes"
git -C "$REPO_ROOT" pull --ff-only

echo "==> Building backend"
cd "$BACKEND_DIR"
npm ci
npm run build

# Migrations run before the reload so the new code never starts against a schema
# it predates. The production opt-in is explicit rather than masking NODE_ENV.
# DATABASE_URL is resolved the same way the running app gets it: an exported
# value wins, then the pm2 env_file, then an env block inlined in the ecosystem
# file. Runs in a subshell so the sourced env cannot leak into later steps.
echo "==> Applying database migrations"
(
  if [ -z "${DATABASE_URL:-}" ] && [ -f "$BACKEND_ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$BACKEND_ENV_FILE"
    set +a
  fi

  if [ -z "${DATABASE_URL:-}" ]; then
    DATABASE_URL="$(node -p "require('$ECOSYSTEM_FILE').apps[0].env?.DATABASE_URL ?? ''")"
    export DATABASE_URL
  fi

  if [ -z "${DATABASE_URL:-}" ]; then
    echo "DATABASE_URL not found in the environment, $BACKEND_ENV_FILE, or $ECOSYSTEM_FILE" >&2
    exit 1
  fi

  NODE_ENV=production ALLOW_PRODUCTION_MIGRATIONS=true npm run db:migrate
)

echo "==> Reloading backend in pm2"
pm2 startOrReload "$ECOSYSTEM_FILE" --update-env
pm2 save

echo "==> Building frontend"
cd "$FRONTEND_DIR"
npm ci
npm run build -- --configuration production

echo "==> Syncing frontend build to $FRONTEND_DEPLOY_DIR"
sudo mkdir -p "$FRONTEND_DEPLOY_DIR"
sudo rsync -a --delete "$FRONTEND_BUILD_DIR/" "$FRONTEND_DEPLOY_DIR/"

echo "==> Deploy complete"
