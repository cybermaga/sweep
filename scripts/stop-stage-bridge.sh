#!/bin/bash
# Stop the public HTTPS stage bridge and return QR generation to local LAN (:8445).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$ROOT"
if [ -f run/bridge.pid ]; then
  kill "$(cat run/bridge.pid)" 2>/dev/null || true
  rm -f run/bridge.pid
fi
rm -f run/public_bridge.url
echo "Stage bridge stopped; console returned to local LAN (:8445)."
