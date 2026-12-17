#!/bin/sh
set -e
set -m
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
out="$(mktemp -d)"
home="$out/relayhome"

mkdir -p "$home/queue"

export RELAY_QUEUE_DIR="$home/queue"
export PASSE_HEADLESS=1

{
  sleep 1.5
  echo state
  echo 'ask fleet "step 1 — nothing open, about to press cmd+shift+p"'
  sleep .6
  echo 'press cmd+shift+p'
  sleep .8
  echo state
  echo 'ask fleet "step 2 — now cmd+p"'
  sleep .6
  echo 'press cmd+p'
  sleep .8
  echo state
  echo 'ask palette "the palette can be asked: " + document.querySelectorAll(".row").length + " rows, at " + document.activeElement.id'
  echo 'ask fleet "step 3 — run notebooks, then escape"'
  sleep .6
  echo 'run notebooks'
  sleep 1.2
  echo state
  echo 'press escape'
  sleep .8
  echo state
  echo 'ask fleet "step 4 — run relays, tab, then escape"'
  sleep .6
  echo 'run relays'
  sleep 1.5
  echo state
  echo 'press tab'
  sleep .8
  echo state
  echo 'press escape'
  sleep .8
  echo state
  echo 'ask fleet "step 5 — ctrl+j runs the row the way enter does"'
  sleep .6
  echo 'press down'
  sleep .6
  echo 'press ctrl+j'
  sleep 1.2
  echo state
  echo quit
} | "$repo/bin/passe" > "$out/readings.ndjson" 2> "$out/pass.log" &
pass=$!

teardown() {
  kill -- -$pass 2>/dev/null || true
  sleep 1
  left=$(pgrep -g "$pass" 2>/dev/null | tr '\n' ' ')
  if [ -n "$left" ]; then
    echo "--- round left $left running; -9 ---" >&2
    kill -9 $left 2>/dev/null || true
  fi
}
trap teardown EXIT INT TERM

wait $pass 2>/dev/null || true
teardown

echo "--- the round, in order — ASK lines are the step markers ---"
cat "$out/readings.ndjson"

node -e '
const fs = require("node:fs");
const lines = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").filter(Boolean);
if (!lines.length) { console.log("\n--- passe never spoke. Read the log. ---"); process.exit(1); }

const steps = [];
let now = null;
for (const l of lines) {
  const step = l.match(/^ASK fleet "step (\d)/);
  if (step) { now = { n: Number(step[1]), readings: [] }; steps.push(now); continue; }
  if (!l.startsWith("{")) continue;
  const r = JSON.parse(l);
  if (now) now.readings.push(r);
  else steps.push({ n: 0, readings: [r] });
}
const of = (n) => steps.filter((s) => s.n === n).flatMap((s) => s.readings);
const last = (n) => of(n)[of(n).length - 1] ?? null;
const before = of(0)[of(0).length - 1];

const want = [
  ["nothing is open before a key is pressed", () => before && !before.paletting && !before.browsing && !before.listing],
  ["cmd+shift+p opens nothing at all", () => { const r = last(1) ?? before; return !r.paletting && !r.browsing; }],
  ["cmd+p opens the palette, through claimKeys", () => last(2) && last(2).paletting === true],
  ["and the palette holds the keys", () => last(2) && last(2).views.palette && last(2).views.palette.keys === true],
  ["a command hands off — the palette goes, the list comes up", () => { const r = of(3); return r.some((x) => x.browsing && !x.paletting); }],
  ["and that list’s escape comes back to the palette", () => last(3) && last(3).paletting === true && last(3).browsing === false],
  ["relays comes up the same way", () => of(4).some((x) => x.listing && !x.paletting)],
  ["tab does not close it — the scope key and the way back do not fight", () => {
    const r = of(4);
    const tabbed = r.slice(1, r.length - 1);
    return tabbed.length === 0 || tabbed.every((x) => x.listing === true);
  }],
  ["and escape after a tab still comes back to the palette", () => last(4) && last(4).paletting === true && last(4).listing === false],
  ["ctrl+j runs the highlighted row, as enter does", () => of(5).some((x) => x.browsing === true && x.paletting === false)],
];

let bad = 0;
console.log("");
for (const [name, ok] of want) {
  let got = false;
  try { got = !!ok(); } catch { got = false; }
  if (!got) bad++;
  console.log(`${got ? "ok  " : "FAIL"} ${name}`);
}
const asked = lines.filter((l) => l.startsWith("ASK palette"));
console.log("");
for (const a of asked) console.log(a);
if (!asked.length) { bad++; console.log("FAIL the palette view could not be asked anything"); }
console.log(bad ? `\n${bad} failed` : "\nall ok");
process.exit(bad ? 1 : 0);
' "$out/readings.ndjson"
