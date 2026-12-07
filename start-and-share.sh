#!/usr/bin/env bash
set -Eeuo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-3000}"
SERVER_PID=""
TUNNEL_PID=""

cleanup() {
  local code=$?
  trap - EXIT INT TERM
  if [[ -n "$TUNNEL_PID" ]] && kill -0 "$TUNNEL_PID" 2>/dev/null; then
    kill "$TUNNEL_PID" 2>/dev/null || true
    wait "$TUNNEL_PID" 2>/dev/null || true
  fi
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  exit "$code"
}
trap cleanup EXIT INT TERM

cd "$PROJECT_DIR"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js and npm are required. Install Node.js 18+ first."
  exit 1
fi

if [[ ! -d node_modules ]]; then
  echo "Installing dependencies..."
  npm install
fi

echo "Starting MochiWatch on port ${PORT}..."
PORT="$PORT" node server.js &
SERVER_PID=$!

READY=0
for _ in $(seq 1 40); do
  if curl --silent --fail "http://127.0.0.1:${PORT}/api/health" >/dev/null; then
    READY=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "MochiWatch failed to start. Check the npm output above."
    exit 1
  fi
  sleep 0.5
done

if [[ "$READY" -ne 1 ]]; then
  echo "MochiWatch did not become ready at http://127.0.0.1:${PORT}."
  exit 1
fi

echo ""
echo "Local site: http://localhost:${PORT}"
echo "Health check: http://localhost:${PORT}/api/health"
echo ""

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed, so the site is running locally only."
  echo "Install it from: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"
  echo "Then run: cloudflared tunnel --url http://127.0.0.1:${PORT}"
  while kill -0 "$SERVER_PID" 2>/dev/null; do sleep 1; done
  exit 0
fi

echo "Starting Cloudflare Quick Tunnel. Share the https://*.trycloudflare.com URL shown below."
cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:${PORT}"
