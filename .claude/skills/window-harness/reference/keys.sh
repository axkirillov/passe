#!/bin/sh
set -e
set -m
mode="${1:-new}"
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
out="$(mktemp -d)"
home="$out/relayhome"

mkdir -p "$home/queue"
printf '# the agent needs you\n\nSomething arrived.\n' > "$out/arrived.md"

export RELAY_QUEUE_DIR="$home/queue"
export PASSE_HEADLESS=1
[ "$mode" = old ] && export PASSE_NOFIX=1

{
  sleep 1.5
  echo state
  sleep 8
  echo state
  echo quit
} | "$repo/bin/passe" > "$out/readings.ndjson" 2> "$out/pass.log" &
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

wait $pass 2>/dev/null || true
teardown

echo "--- readings ($mode) — one line per change, so nothing happening is silence ---"
cat "$out/readings.ndjson"

node -e '
const fs = require("node:fs");
const lines = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").filter(Boolean);
if (!lines.length) { console.log("\n--- no readings at all: passe never spoke. Read the log. ---"); process.exit(1); }
const readings = lines.map((l) => JSON.parse(l));
const at = readings.findIndex((r) => r.showing);
if (at === -1) { console.log("\n--- no document ever reached the pane: the relay never queued ---"); process.exit(1); }
// The arrival and every reading after it, minus the last — `quit` tears the window
// down, and a window on its way out holds nothing.
const after = readings.slice(at).filter((r) => r.up);
const want = [
  ["no overlay was ever opened", (r) => r.composing === false && r.exploring === false],
  ["the document pane holds the keys", (r) => r.views.doc && r.views.doc.keys === true],
  ["the fleet pane does not", (r) => r.views.fleet && r.views.fleet.keys === false],
];
console.log("\n--- the arrival: " + JSON.stringify(after[0]));
console.log("--- and " + (after.length - 1) + " reading(s) after it\n");
let bad = 0;
for (const [what, ok] of want) {
  const broke = after.findIndex((r) => !ok(r));
  if (broke === -1) { console.log("ok   " + what); continue; }
  bad++;
  console.log("FAIL " + what + "\n     gave up at reading " + broke + " past the arrival: " + JSON.stringify(after[broke]));
}
// Said, not asserted, and the same note headless.sh carries: relay focusing its own
// editor inside itself is correct. Here it is the pair that matters — `cm-content` with
// `keys:true` is a document somebody can actually type in, and `cm-content` with
// `keys:false` is exactly the bug, a caret sitting in a pane the keyboard cannot reach.
console.log("\nfor the record, the document pane ended at: " + JSON.stringify(after[after.length - 1].views.doc));
process.exit(bad ? 1 : 0);
' "$out/readings.ndjson" || echo "--- the round did not pass ---"

echo "--- readings: $out/readings.ndjson   passe: $out/pass.log ---"
