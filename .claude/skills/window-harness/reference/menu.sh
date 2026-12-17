#!/bin/sh
set -e
set -m
row="${1:-0}"
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../../.." && pwd)
out=$(mktemp -d)
home="$out/relayhome"
mkdir -p "$home/queue"

for tool in ax axpress alllayers; do
  [ -x "$out/$tool" ] || xcrun swiftc -O -o "$out/$tool" "$here/$tool.swift"
done

"$here/stage.sh" "$home" 3

export RELAY_QUEUE_DIR="$home/queue"
export PASSE_ROUND=1

{
  sleep 3
  echo "ask fleet [...document.querySelectorAll('[data-session]')].length"
  sleep 3
  echo "menu $row"
  sleep 4
  echo quit
} | "$repo/bin/passe" > "$out/readings.ndjson" 2> "$out/pass.log" &
pass=$!

teardown() {
  kill -- -$pass 2>/dev/null || true
  sleep 0.4
  pkill -9 -g $pass 2>/dev/null || true
  pkill -f "claude --session-id 0000000" 2>/dev/null || true
}
trap teardown EXIT INT TERM

"$out/alllayers" 20 "$pass" > "$out/layers.log" &
layers=$!

sleep 6.3
echo "--- the menu on row $row ---"
"$out/ax" menu "$pass"
echo "--- and what is in front, by pid — the human's own pass is also called Electron ---"
/tmp/passe-ax/frontpid 2>/dev/null || true

kill $layers 2>/dev/null || true
wait $pass 2>/dev/null || true
teardown

echo "--- the pane, and the round's own readings ---"
cat "$out/readings.ndjson"
echo "--- every window this pid put on a screen, any layer ---"
cat "$out/layers.log"
echo "--- out: $out ---"
