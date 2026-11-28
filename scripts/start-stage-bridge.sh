#!/bin/bash
# Public HTTPS stage bridge (zero CA setup on audience/judge phones) -> local https://127.0.0.1:8445.
# All STT/SLM/TTS/chDB processing stays 100% on this Mac (:8091 / :8092).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$ROOT"
mkdir -p run
LOGS="${SWEEP_LOGS:-$HOME/Library/Application Support/SWEEP/logs}"
mkdir -p "$LOGS"
CF="${CLOUDFLARED:-$(command -v cloudflared || echo /opt/homebrew/bin/cloudflared)}"

if [ -f run/bridge.pid ] && kill -0 "$(cat run/bridge.pid)" 2>/dev/null && [ -f run/public_bridge.url ]; then
  URL="$(cat run/public_bridge.url)"
  if curl -fsS --max-time 4 "$URL/receive" >/dev/null 2>&1; then
    echo "Stage bridge already active: $URL"
    exit 0
  fi
  kill "$(cat run/bridge.pid)" 2>/dev/null || true
fi

rm -f run/public_bridge.url "$LOGS/bridge.log"
nohup "$CF" tunnel --no-autoupdate --url https://127.0.0.1:8445 --no-tls-verify > "$LOGS/bridge.log" 2>&1 &
echo $! > run/bridge.pid

for _ in $(seq 1 30); do
  URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOGS/bridge.log" | head -n 1 || true)"
  if [ -n "$URL" ]; then
    echo "$URL" > run/public_bridge.url
    break
  fi
  sleep 1
done

if [ ! -f run/public_bridge.url ]; then
  echo "Failed to obtain public bridge URL; see $LOGS/bridge.log" >&2
  exit 1
fi

URL="$(cat run/public_bridge.url)"
sleep 4
for _ in $(seq 1 20); do
  if curl -fsS --max-time 4 "$URL/receive" >/dev/null 2>&1; then
    echo "PUBLIC_STAGE_URL=$URL"
    exit 0
  fi
  sleep 1
done
echo "PUBLIC_STAGE_URL=$URL (DNS propagating)"
