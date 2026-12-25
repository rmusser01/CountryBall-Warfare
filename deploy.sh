#!/bin/bash
set -euo pipefail

# Automates full verification, build, VPS deployment, service/Apache config sync,
# and live HTTPS + WSS smoke testing for https://rmusser.net/game/polandball/.
#
# Optional env overrides:
#   DEPLOY_SERVER=root@rmusser.net
#   DEPLOY_DIR=/opt/countryball-warfare
#   PUBLIC_ORIGIN=https://rmusser.net
#   VITE_BASE_PATH=/game/polandball/
#   NODE_VERSION=v22.14.0
#   SKIP_TESTS=1          # Skip local Vitest run (typecheck still runs)
#   DEPLOY_OVER_MATCHES=1 # Deploy even though matches are being played (players get a 30 s warning)

SERVER="${DEPLOY_SERVER:-root@rmusser.net}"
REMOTE_DIR="${DEPLOY_DIR:-/opt/countryball-warfare}"
PUBLIC_ORIGIN="${PUBLIC_ORIGIN:-https://rmusser.net}"
BASE_PATH="${VITE_BASE_PATH:-/game/polandball/}"
NODE_VERSION="${NODE_VERSION:-v22.14.0}"
SKIP_TESTS="${SKIP_TESTS:-0}"

# Normalize BASE_PATH to leading & trailing slash (e.g. /game/polandball/)
BASE_PATH="/${BASE_PATH#/}"
BASE_PATH="${BASE_PATH%/}/"
PUBLIC_URL="${PUBLIC_ORIGIN%/}${BASE_PATH}"
WS_URL="${PUBLIC_URL/#https:/wss:}"
WS_URL="${WS_URL/#http:/ws:}ws"

# A restart ends every match in progress, so stop unless told to go on.
check_live_matches() {
  local health matches
  health="$(ssh -o BatchMode=yes "$SERVER" "curl -sf --max-time 5 http://127.0.0.1:8787/healthz || true")"
  matches="$(printf '%s' "$health" | sed -n 's/.*"matches":\([0-9][0-9]*\).*/\1/p')"
  if [ -z "$matches" ]; then
    echo "Live matches: unknown (server not running, or older than this check)"
    return 0
  fi
  echo "Live matches: ${matches}"
  if [ "$matches" -gt 0 ] && [ "${DEPLOY_OVER_MATCHES:-0}" != "1" ]; then
    echo "Stopping: a restart would end them. Try again later, or run with DEPLOY_OVER_MATCHES=1." >&2
    exit 1
  fi
}

check_live_matches

echo "=== 1/6 Running test suite ==="
if [ "$SKIP_TESTS" != "1" ]; then
  npm test
else
  echo "Skipping npm test (SKIP_TESTS=1); typecheck still runs during build."
fi

echo "=== 2/6 Building production bundle (${BASE_PATH}) ==="
VITE_BASE_PATH="$BASE_PATH" npm run build

if [ ! -s dist/build-id.txt ]; then
  echo "dist/build-id.txt is missing or empty: the build made no build id" >&2
  exit 1
fi
BUILD_ID="$(cat dist/build-id.txt)"

# Again: tests and build take minutes, and a match may have started meanwhile.
check_live_matches

echo "=== 3/6 Ensuring VPS runtime & directories on ${SERVER} ==="
ssh -o BatchMode=yes "$SERVER" "set -e
  if [ ! -x /opt/node-v22/bin/node ]; then
    echo 'Installing Node ${NODE_VERSION} into /opt/node-v22 ...'
    curl -fsSL https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-x64.tar.xz -o /tmp/node.tar.xz
    rm -rf /opt/node-v22 /tmp/node-${NODE_VERSION}-linux-x64
    tar -xJf /tmp/node.tar.xz -C /tmp
    mv /tmp/node-${NODE_VERSION}-linux-x64 /opt/node-v22
    rm -f /tmp/node.tar.xz
  fi
  mkdir -p '${REMOTE_DIR}/dist' '${REMOTE_DIR}/dist-server' '${REMOTE_DIR}/data'
  chown -R www-data:www-data '${REMOTE_DIR}/data'
"

echo "=== 4/6 Syncing package files and installing prod deps on ${SERVER}:${REMOTE_DIR} ==="
rsync -avz package.json package-lock.json "${SERVER}:${REMOTE_DIR}/"
ssh -o BatchMode=yes "$SERVER" "set -e
  cd '${REMOTE_DIR}'
  PATH=/opt/node-v22/bin:\$PATH npm ci --omit=dev --no-audit --no-fund
  chown -R www-data:www-data '${REMOTE_DIR}/data'
"

echo "=== 5/6 Syncing bundle and configs, reloading systemd & Apache2 ==="
rsync -avz --delete dist-server/ "${SERVER}:${REMOTE_DIR}/dist-server/"
rsync -avz deploy/countryball-warfare.service "${SERVER}:/etc/systemd/system/countryball-warfare.service"
rsync -avz deploy/apache-polandball.conf "${SERVER}:/etc/apache2/conf-available/countryball-warfare-polandball.conf"
# dist goes last so a failed install can't strand new pages. New pages can still meet the old server for the few seconds between this rsync and the restart.
rsync -avz --delete dist/ "${SERVER}:${REMOTE_DIR}/dist/"
ssh -o BatchMode=yes "$SERVER" "set -e
  systemctl daemon-reload
  systemctl enable countryball-warfare >/dev/null 2>&1 || true
  systemctl restart countryball-warfare

  VHOST=/etc/apache2/sites-available/000-default-le-ssl.conf
  if [ -f \"\$VHOST\" ] && ! grep -q 'countryball-warfare-polandball.conf' \"\$VHOST\"; then
    cp -a \"\$VHOST\" \"\${VHOST}.bak-polandball\"
    sed -i 's|</VirtualHost>|Include /etc/apache2/conf-available/countryball-warfare-polandball.conf\n</VirtualHost>|' \"\$VHOST\"
  fi
  apache2ctl configtest
  systemctl reload apache2

  for i in 1 2 3 4 5; do
    if curl -sf http://127.0.0.1:8787/healthz >/dev/null; then
      break
    fi
    sleep 1
  done
  systemctl is-active --quiet countryball-warfare
  curl -sf http://127.0.0.1:8787/healthz
  echo ''
"

echo "=== 6/6 Live public HTTPS + WSS smoke test (${PUBLIC_URL}) ==="
curl -sfI "$PUBLIC_URL" >/dev/null
curl -sf "${PUBLIC_URL}healthz" | grep -q '"ok":true'
curl -sf "${PUBLIC_URL}api/library/maps" | grep -q '"items":'

node --input-type=module -e "
import WebSocket from 'ws';
const ws = new WebSocket('${WS_URL}');
const timer = setTimeout(() => { console.error('WSS smoke test timed out'); process.exit(1); }, 8000);
ws.on('open', () => ws.send(JSON.stringify({ type: 'create_room', playerName: 'DeployCheck', buildId: '${BUILD_ID}' })));
ws.on('message', (data) => {
  const msg = JSON.parse(data.toString());
  if (msg.type === 'session_assigned') {
    console.log('Live WSS OK: room ' + msg.roomCode + ' created & cleaned up');
    ws.send(JSON.stringify({ type: 'leave_room' }));
    clearTimeout(timer);
    ws.close();
    process.exit(0);
  }
  if (msg.type === 'error') {
    console.error('Live WSS refused: ' + msg.code + ' ' + msg.message);
    process.exit(1);
  }
});
ws.on('error', (err) => { console.error('Live WSS error:', err); process.exit(1); });
"

echo ""
echo "Deploy complete and verified live: ${PUBLIC_URL}"
