#!/bin/zsh
# Start an isolated QA pair from this source with fresh storage. Usage: scripts/qa_up.sh <console-port> <receiver-port> <data-dir> [ml]
set -e
SRC=${0:A:h:h}; CP=$1; RP=$2; DATA=$3; ML=${4:-noml}
mkdir -p "$DATA"
export SWEEP_DATA="$DATA" SWEEP_CONSOLE_PORT=$CP SWEEP_RECEIVER_PORT=$RP SWEEP_TLS_DIR=${SWEEP_TLS_DIR:-$SRC/run/tls} HF_HUB_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 NO_PROXY='*'
[ "$ML" = ml ] || export SWEEP_NO_ML=1
cd "$SRC"
nohup ${PYTHON:-python3} -m app.server > "$DATA/console.log" 2>&1 & echo $! > "$DATA/console.pid"
nohup ${PYTHON:-python3} -m app.receiver_server > "$DATA/receiver.log" 2>&1 & echo $! > "$DATA/receiver.pid"
