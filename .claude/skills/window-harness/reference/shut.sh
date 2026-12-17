#!/bin/sh
# ⌃O closes the notebook and nothing else. Two arms, because a key that closes
# whatever is on screen would pass the first one on its own.
set -e
set -m
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"

arm() {
  mode="$1"
  out="$(mktemp -d)"
  home="$out/relayhome"
  mkdir -p "$home/queue" "$home/task/notebooks"

  if [ "$mode" = notebook ]; then
    doc="$home/task/notebooks/20260908-150420-a-probe.md"
  else
    doc="$out/arrived.md"
  fi
  printf '# the document\n\nSomething arrived.\n' > "$doc"

  export RELAY_QUEUE_DIR="$home/queue"
  export PASSE_HEADLESS=1

  {
    sleep 1.5
    echo state
    sleep 5
    echo state
    echo shut
    sleep 3
    echo state
    echo quit
  } | "$repo/bin/passe" > "$out/readings.ndjson" 2> "$out/pass.log" &
  pass=$!

  ( sleep 3; RELAY_QUEUE_DIR="$home/queue" node ~/development/repos/axkirillov/relay/dist/relay.js "$doc" \
      > "$out/relay.out" 2>&1 ) &
  relay=$!

  ( sleep 8.5
    pgrep -f "relay/dist/relay.js $doc" > "$out/still.txt" 2>&1 || : > "$out/still.txt"
    ls "$home/queue" > "$out/queue.txt" 2>&1 ) &

  teardown() {
    kill -- -$pass -$relay 2>/dev/null || true
    sleep 1
    left=$(pgrep -g "$pass,$relay" 2>/dev/null | tr '\n' ' ')
    [ -n "$left" ] && kill -9 $left 2>/dev/null || true
  }
  trap teardown EXIT INT TERM

  wait $pass 2>/dev/null || true
  sleep 1
  teardown
  trap - EXIT INT TERM

  echo "--- $mode: $(wc -l < "$out/readings.ndjson" | tr -d ' ') readings, relay left: $(cat "$out/still.txt" | tr '\n' ' ')"
  node -e '
    const fs = require("node:fs");
    const [file, still, queue, mode] = process.argv.slice(1);
    const readings = fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const at = readings.findIndex((r) => r.showing);
    if (at === -1) { console.log("FAIL no document ever reached the pane"); process.exit(1); }
    const after = readings[readings.length - 1];
    const alive = fs.readFileSync(still, "utf8").trim() !== "";
    const waiting = fs.readFileSync(queue, "utf8").trim() !== "";
    const want =
      mode === "notebook"
        ? [
            ["the pane is empty after the key", after.showing === null],
            ["the notebook relay is gone", !alive],
            ["and its ticket with it", !waiting],
          ]
        : [
            ["a plain document is still on screen", after.showing !== null],
            ["its relay is still waiting", alive],
            ["and its ticket is still in the line", waiting],
          ];
    let bad = 0;
    for (const [what, ok] of want) { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) bad++; }
    process.exit(bad ? 1 : 0);
  ' "$out/readings.ndjson" "$out/still.txt" "$out/queue.txt" "$mode" || echo "--- the $mode arm did not pass ---"
  echo "--- readings: $out/readings.ndjson   passe: $out/pass.log"
}

arm notebook
arm plain
