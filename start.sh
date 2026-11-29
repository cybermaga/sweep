#!/usr/bin/env bash
# SWEEP · one command for a fresh clone:  git clone https://github.com/cybermaga/sweep && cd sweep && ./start.sh
# Checks dependencies, installs them into ./.venv and ./node_modules, starts the coordinator console on
# http://127.0.0.1:8091 and opens it. Local speech packages and a model on :8092 enable spoken audio.
# SWEEP_NO_ML=1 plays the full seven-chapter visual demo with captions.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd -P)"
PORT="${SWEEP_CONSOLE_PORT:-8091}"
URL="http://127.0.0.1:$PORT"
say() { printf '\033[1;36m▸ %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# 1 · Python ≥ 3.12 (numpy ≥ 2.5 needs it)
PY="${PYTHON:-}"
if [ -z "$PY" ]; then
  for c in python3.13 python3.12 python3.14 python3.15 python3; do
    if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)' 2>/dev/null; then PY="$(command -v "$c")"; break; fi
  done
fi
[ -n "$PY" ] && "$PY" -c 'import sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null \
  || die "Python 3.12+ is required (macOS: brew install python@3.13)."
say "Python: $("$PY" --version)"

# 2 · Python packages in a local virtual environment
if [ ! -x .venv/bin/python ]; then say "Creating .venv"; "$PY" -m venv .venv; fi
VPY="$ROOT/.venv/bin/python"
STAMP=.venv/.requirements.sha256
WANT="$(shasum -a 256 requirements.txt | cut -d' ' -f1)"
if [ "$(cat "$STAMP" 2>/dev/null)" != "$WANT" ]; then                      # install only when requirements.txt changed
  say "Installing Python packages from requirements.txt (first run only)"
  "$VPY" -m pip install -q --upgrade pip
  "$VPY" -m pip install -q -r requirements.txt || die "pip install failed (see the message above)."
  echo "$WANT" > "$STAMP"
fi

# 3 · Browser libraries (three.js, QR codec) served by the console
command -v node >/dev/null 2>&1 && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' \
  || die "Node 18+ is required (macOS: brew install node)."
if [ ! -f node_modules/three/build/three.module.js ]; then
  command -v npm >/dev/null 2>&1 || die "npm is required once to fetch the browser libraries (macOS: brew install node)."
  say "Installing browser libraries (first run only)"
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null || die "npm ci failed."
fi

# 4 · Local model on :8092 (probed, never started/stopped)? Full mode only if it answers and the speech packages
#     (requirements-speech.txt, installed by you) are present. Never a cloud fallback, never an implicit weight download.
if [ "${SWEEP_NO_ML:-}" = 1 ]; then
  say "Caption mode selected. The full seven-chapter product demo is available."
elif curl -fsS --max-time 2 http://127.0.0.1:8092/health >/dev/null 2>&1 && "$VPY" -c 'import mlx_whisper, ptts' 2>/dev/null; then
  say "Local model on :8092 answers → full local speech + model mode"
  unset SWEEP_NO_ML
else
  say "Local speech or model unavailable. Starting the full visual demo with captions (SWEEP_NO_ML=1)."
  export SWEEP_NO_ML=1
fi

judge_links() {
  cat <<EOF
    Start screen ............ $URL/?screen=start
    60-second product demo .. $URL/?demo=1  (spoken audio with local ML; full 7-step visual + captions in SWEEP_NO_ML=1)
    Audit & Legal Pack ...... $URL/atlas/evidence.html
EOF
}

# 5 · Start the console (never kill anything that already listens)
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q '"chDB"'; then
    say "SWEEP is already running on port $PORT. Choose Watch the product demo to begin."
    judge_links
    exit 0
  fi
  die "Port $PORT is used by another program. Run: SWEEP_CONSOLE_PORT=8191 ./start.sh"
fi
T0=$(date +%s)
export SWEEP_CONSOLE_PORT="$PORT" SWEEP_DATA="${SWEEP_DATA:-$ROOT/data}" PYTHONDONTWRITEBYTECODE=1 HF_HUB_OFFLINE="${HF_HUB_OFFLINE:-1}"
mkdir -p "$SWEEP_DATA"
"$VPY" -m app.server > "$SWEEP_DATA/console.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true' INT TERM EXIT
for _ in $(seq 1 60); do
  curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break
  kill -0 $PID 2>/dev/null || { tail -20 "$SWEEP_DATA/console.log"; die "The console stopped while starting (log above)."; }
  sleep 1
done
curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 || die "The console did not answer on :$PORT."

say "Console healthy in $(( $(date +%s) - T0 )) s"
cat <<EOF

  SWEEP is running on this computer. Choose Watch the product demo to begin.
EOF
judge_links
cat <<EOF
    KALLE floor (39 rooms) .. Start screen → Open a drill
  Phones (voice radio) need the receiver on :8445 with a trusted certificate: scripts/prepare-tls.sh, see README.
  Log: $SWEEP_DATA/console.log · Stop: Ctrl+C

EOF
[ "${SWEEP_NO_OPEN:-0}" = 1 ] || { command -v open >/dev/null 2>&1 && open "$URL/?screen=start" || true; }
wait $PID
