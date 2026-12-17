#!/bin/sh
set -e
set -m
mode="${1:-new}"
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
out="$(mktemp -d)"
home="$out/relayhome"

mkdir -p "$home/queue"
printf '# the first one back\n\nThe line had run dry.\n' > "$out/first.md"
printf '# the one behind it\n\nQueued while the first was up.\n' > "$out/second.md"

export RELAY_QUEUE_DIR="$home/queue"
export PASSE_HEADLESS=1
[ "$mode" = old ] && export PASSE_NOFIX=1

{
  sleep 1.5
  echo state
  sleep 12
  echo state
  echo quit
} | "$repo/bin/passe" > "$out/readings.ndjson" 2> "$out/pass.log" &
pass=$!

( sleep 3; RELAY_QUEUE_DIR="$home/queue" node ~/development/repos/axkirillov/relay/dist/relay.js "$out/first.md" \
    > "$out/first.out" 2>&1 ) &
one=$!
( sleep 6; RELAY_QUEUE_DIR="$home/queue" node ~/development/repos/axkirillov/relay/dist/relay.js "$out/second.md" \
    > "$out/second.out" 2>&1 ) &
two=$!
( sleep 9; kill -- -$one 2>/dev/null || true ) &
sweep=$!

teardown() {
  kill -- -$pass -$one -$two -$sweep 2>/dev/null || true
  sleep 1
  left=$(pgrep -g "$pass,$one,$two" 2>/dev/null | tr '\n' ' ')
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
const r = lines.map((l) => JSON.parse(l));
// Every distinct document the pane held, in order. Two of them is the round happening.
const docs = [];
for (const x of r) if (x.showing && docs[docs.length - 1] !== x.showing) docs.push(x.showing);
const first = r.findIndex((x) => x.showing === docs[0]);
const second = docs[1] === undefined ? -1 : r.findIndex((x) => x.showing === docs[1]);
console.log("\n--- documents the pane held: " + JSON.stringify(docs));
let bad = 0;
const say = (ok, what, note) => { if (!ok) bad++; console.log((ok ? "ok   " : "FAIL ") + what + (note ? "\n     " + note : "")); };

if (first === -1) { console.log("--- no document ever reached the pane: the relay never queued ---"); process.exit(1); }
const before = r[first - 1];
console.log("--- before the first: " + JSON.stringify(before));
console.log("--- the first:        " + JSON.stringify(r[first]));
say(before && before.up === true && before.showing === null,
    "the window was already up, holding the empty page",
    "which is the buried-window case: up, and nothing waiting");
say(before && before.surfaced === 0, "and had never come forward");
say(r[first].surfaced > (before ? before.surfaced : 0),
    "the first one back brought passe forward",
    "surfaced " + (before && before.surfaced) + " -> " + r[first].surfaced);

if (second === -1) {
  say(false, "a second document reached the pane", "the queue-behind half of the round did not happen");
} else {
  console.log("--- the second:       " + JSON.stringify(r[second]));
  say(r[second].surfaced === r[first].surfaced,
      "the one behind it did not",
      "surfaced " + r[first].surfaced + " -> " + r[second].surfaced);
  say(r[second].views.doc && r[second].views.doc.keys === true,
      "and the keys still went to it");
}
process.exit(bad ? 1 : 0);
' "$out/readings.ndjson" || echo "--- the round did not pass ---"

echo "--- readings: $out/readings.ndjson   passe: $out/pass.log ---"
