#!/bin/sh
set -e
set -m
mode="${1:-new}"
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
out="$(mktemp -d)"
home="$out/relayhome"

mkdir -p "$home/queue"
printf '# the agent needs you\n\nSomething arrived while you were writing.\n' > "$out/arrived.md"

export RELAY_QUEUE_DIR="$home/queue"
export PASSE_PROBE=1
export PASSE_ROUND=1
[ "$mode" = old ] && export PASSE_NOFIX=1

{
  sleep 1.5
  echo composer
  sleep 13
  echo quit
} | "$repo/bin/passe" 2> "$out/probe.log" &
pass=$!

( sleep 4; RELAY_QUEUE_DIR="$home/queue" node ~/development/repos/axkirillov/relay/dist/relay.js "$out/arrived.md" \
    > "$out/relay.out" 2>&1 ) &
relay=$!

teardown() {
  kill -- -$pass -$relay 2>/dev/null || true
  sleep 1
  left=$(pgrep -g "$pass,$relay" 2>/dev/null | tr '\n' ' ')
  if [ -n "$left" ]; then
    echo "--- round left $left running; -9 ---" >&2
    kill -9 $left 2>/dev/null || true
  fi
}
trap teardown EXIT INT TERM

sleep 14
teardown

echo "--- probe ($mode) — the answer is the tick where showing first goes non-none ---"
grep '^probe' "$out/probe.log" | tail -22
echo "--- full log: $out/probe.log ---"
