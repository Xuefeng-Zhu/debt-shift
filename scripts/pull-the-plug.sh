#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
delay=${1:-60}
[[ $delay =~ ^[1-9][0-9]*$ ]] || { echo 'Usage: scripts/pull-the-plug.sh [positive seconds]' >&2; exit 2; }
command -v setsid >/dev/null || { echo 'This demo requires setsid (util-linux).' >&2; exit 1; }
export DEBT_SHIFT_OPEN_PRS=0
# Own the whole group, including the CLI and any in-flight worker, not just npm.
setsid node --env-file-if-exists=.env --import tsx src/cli.ts night &
pid=$!
trap 'kill -TERM -- "-$pid" 2>/dev/null || true' EXIT
for ((i=0; i<delay; i++)); do
  if ! kill -0 "$pid" 2>/dev/null; then
    trap - EXIT
    wait "$pid"
    echo 'Night already finished. No crash simulated; try a shorter delay on a fresh night.' >&2
    exit 1
  fi
  sleep 1
done
echo "Sending SIGKILL to night process group $pid after ${delay}s"
kill -KILL -- "-$pid"
trap - EXIT
result=0
wait "$pid" || result=$?
[[ $result == 137 ]] || { echo "Unexpected exit $result" >&2; exit 1; }
echo 'Ledger after interruption:'
npm run status
echo 'Resuming the saved night:'
npm run night -- --resume
npm run status
