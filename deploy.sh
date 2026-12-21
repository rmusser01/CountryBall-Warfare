#!/bin/bash
set -euo pipefail

SERVER="${DEPLOY_SERVER:-root@rmusser.net}"
REMOTE_DIR="${DEPLOY_DIR:-/opt/countryball-warfare}"
BASE_PATH="${VITE_BASE_PATH:-/game/polandball/}"

echo "=== Verifying (typecheck + tests) ==="
npm run typecheck
npm test

echo "=== Building production bundle (${BASE_PATH}) ==="
VITE_BASE_PATH="$BASE_PATH" npm run build

echo "=== Syncing artifacts to ${SERVER}:${REMOTE_DIR} ==="
ssh "$SERVER" "mkdir -p '${REMOTE_DIR}/dist' '${REMOTE_DIR}/dist-server' '${REMOTE_DIR}/data'"

rsync -avz --delete dist/ "${SERVER}:${REMOTE_DIR}/dist/"
rsync -avz --delete dist-server/ "${SERVER}:${REMOTE_DIR}/dist-server/"
rsync -avz package.json package-lock.json "${SERVER}:${REMOTE_DIR}/"

echo "=== Installing production dependencies & restarting service ==="
ssh "$SERVER" "set -e
  cd '${REMOTE_DIR}'
  PATH=/opt/node-v22/bin:\$PATH npm ci --omit=dev --no-audit --no-fund
  chown -R www-data:www-data '${REMOTE_DIR}/data'
  systemctl restart countryball-warfare
  sleep 1
  systemctl is-active countryball-warfare
  curl -sf http://127.0.0.1:8787/healthz
  echo ''
"

echo "Deploy complete: https://rmusser.net${BASE_PATH}"
