#!/bin/sh
set -e
set -m
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
relay="${RELAY_CHECKOUT:-$HOME/development/repos/axkirillov/relay}/dist/relay.js"
out="$(mktemp -d)"
home="$out/relayhome"
task="$out/task"

mkdir -p "$home/queue" "$task"
printf '# first\n\nThe task is on screen.\n' > "$out/first.md"
printf '# second\n\nThe same task, a new document.\n' > "$out/second.md"
printf '# third\n\nThe same task again.\n' > "$out/third.md"

export RELAY_QUEUE_DIR="$home/queue"
export PASSE_HEADLESS=1

mkfifo "$out/in"
"$repo/bin/passe" < "$out/in" > "$out/readings.ndjson" 2> "$out/pass.log" &
pass=$!
exec 3> "$out/in"

arrive() {
  ( cd "$task" && exec node "$relay" "$out/$1.md" > "$out/$1.out" 2>&1 ) &
  eval "$1=\$!"
}
say() { echo "$*" >&3; }
mark() { say "ask doc '$1'"; sleep 0.3; say state; sleep "${2:-1.5}"; }

teardown() {
  exec 3>&- 2>/dev/null || true
  kill -- -$pass ${first:+-$first} ${second:+-$second} ${third:+-$third} 2>/dev/null || true
  sleep 1
  left=$(pgrep -g "$pass${first:+,$first}${second:+,$second}${third:+,$third}" 2>/dev/null | tr '\n' ' ')
  if [ -n "$left" ]; then
    echo "--- round left $left running; -9 ---" >&2
    kill -9 $left 2>/dev/null || true
  fi
}
trap teardown EXIT INT TERM

sleep 1.5
arrive first
sleep 4
mark arrived
say 'press ctrl+`'
sleep 3
mark opened
say "ask terminal document.querySelector('.xterm-rows')?.innerText.trim().split('\\\\n')[0] ?? null"
say 'press ctrl+`'
mark swapped-back
say 'press ctrl+`'
mark swapped-in
arrive second
sleep 2
kill -- -$first 2>/dev/null || true
first=
sleep 3
mark second-in-terminal
say "focus doc"
mark doc-focused
arrive third
sleep 2
kill -- -$second 2>/dev/null || true
second=
sleep 3
mark third-arrived
say 'press ctrl+`'
mark swapped-in-again
say 'press cmd+w'
sleep 1.5
mark closed
say quit
wait $pass 2>/dev/null || true
teardown

echo "--- channel ---"
cat "$out/readings.ndjson"

node -e '
const fs = require("node:fs");
const lines = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").filter(Boolean);
const at = {};
let step = null;
for (const l of lines) {
  const ask = /^ASK doc "(.*)"$/.exec(l);
  if (ask) { step = ask[1]; continue; }
  if (!l.startsWith("{")) continue;
  const r = JSON.parse(l);
  if (step && !at[step]) at[step] = r;
}
const keys = (r, v) => !!(r && r.views[v] && r.views[v].keys);
const has = (r, v) => !!(r && r.views[v]);
const want = [
  ["the document has the keys on arrival", keys(at.arrived, "doc") && !has(at.arrived, "terminal")],
  ["⌃` opens a terminal with the keys", keys(at.opened, "terminal") && !keys(at.opened, "doc")],
  ["⌃` from the terminal hands the keys back", keys(at["swapped-back"], "doc") && !keys(at["swapped-back"], "terminal")],
  ["⌃` from the document takes them again", keys(at["swapped-in"], "terminal") && !keys(at["swapped-in"], "doc")],
  ["a document for the same task leaves the terminal the keys", !!at["second-in-terminal"] && at["second-in-terminal"].showing !== at["swapped-in"].showing && keys(at["second-in-terminal"], "terminal")],
  ["the document taking focus takes the keys", keys(at["doc-focused"], "doc") && !keys(at["doc-focused"], "terminal")],
  ["after that an arrival stays in the document", !!at["third-arrived"] && at["third-arrived"].showing !== at["doc-focused"].showing && keys(at["third-arrived"], "doc")],
  ["⌘W closes the terminal and the document has the keys", !has(at.closed, "terminal") && keys(at.closed, "doc")],
];
let bad = 0;
for (const [what, ok] of want) {
  if (!ok) bad++;
  console.log((ok ? "ok   " : "FAIL ") + what);
}
for (const [step, r] of Object.entries(at)) console.log("     " + step.padEnd(20) + JSON.stringify({ showing: r.showing, doc: r.views.doc, terminal: r.views.terminal }));
process.exit(bad ? 1 : 0);
' "$out/readings.ndjson" || echo "--- the round did not pass ---"

echo "--- readings: $out/readings.ndjson   passe: $out/pass.log ---"
