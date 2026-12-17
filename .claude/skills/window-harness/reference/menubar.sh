#!/bin/sh
set -e
set -m
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../../.." && pwd)
out=$(mktemp -d)
mkdir -p "$out/queue"

[ -x "$out/axbar" ] || xcrun swiftc -O -o "$out/axbar" "$here/axbar.swift"

export RELAY_QUEUE_DIR="$out/queue"
export PASSE_HEADLESS=1

{
  sleep 3
  echo state
  sleep 5
  echo state
  sleep 3
  echo state
  echo quit
} | "$repo/bin/passe" > "$out/readings.ndjson" 2> "$out/pass.log" &
pass=$!

teardown() {
  kill -- -$pass 2>/dev/null || true
  sleep 1
  left=$(pgrep -g "$pass" 2>/dev/null | tr '\n' ' ')
  [ -n "$left" ] && kill -9 $left 2>/dev/null || true
}
trap teardown EXIT INT TERM

sleep 4
"$out/axbar" read "$pass" - > "$out/bar.tsv" 2> "$out/bar.err" || true
sleep 1
"$out/axbar" press "$pass" Task "Command Palette…" > "$out/press.log" 2>&1 || true

wait $pass 2>/dev/null || true
teardown

echo "--- the menus passe puts in the bar; the whole bar is asserted over ---"
grep -v '^Apple' "$out/bar.tsv" | grep -v '^Window > ' || true
if [ -s "$out/bar.err" ]; then cat "$out/bar.err"; fi
echo "--- the press ---"
cat "$out/press.log"
echo "--- the round ---"
cat "$out/readings.ndjson"

node -e '
const fs = require("node:fs");
const bar = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").filter(Boolean)
  .map((l) => { const [menu, item, chord, on, mark] = l.split("\t"); return { menu, item, chord, on, mark }; });
const readings = fs.readFileSync(process.argv[2], "utf8").trim().split("\n").filter(Boolean)
  .filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
const press = fs.readFileSync(process.argv[3], "utf8");

const item = bar.find((b) => b.item === "Command Palette…");
const before = readings[0];
const after = readings[readings.length - 1];
const chords = bar.filter((b) => b.chord !== "-");
const task = bar.filter((b) => b.menu === "Task").map((b) => b.item);

const want = [
  ["the Task menu holds task creation, configuration and maintenance", () =>
    JSON.stringify(task) === JSON.stringify(["New Task", "Inbox", "Command Palette…", "Workflows…", "Themes…", "Models…", "Prices…", "Settings…", "Token Usage…", "Update Pi", "Restart tmux Server…", "Install Update"])],
  ["Install Update is the bottom item", () => task.at(-1) === "Install Update"],
  ["the bar has a Task menu with Command Palette… on it", () => !!item && item.menu === "Task"],
  ["and its accelerator is cmd+p", () => item && item.chord === "cmd+p"],
  ["cmd+p is claimed once in the whole bar, by that item", () =>
    chords.filter((b) => b.chord === "cmd+p").length === 1],
  ["no menu anywhere carries cmd+o, cmd+r or cmd+shift+p", () =>
    !chords.some((b) => ["cmd+o", "cmd+r", "cmd+shift+p"].includes(b.chord))],
  ["Reload keeps its item and loses its key", () => {
    const r = bar.find((b) => b.item === "Reload");
    return !!r && r.chord === "-";
  }],
  ["nothing is open before the item is pressed", () => before && !before.paletting && !before.browsing],
  ["AXPress on the item reports success", () => /AXPress -> success/.test(press)],
  ["and the palette is up afterwards", () => after && after.paletting === true],
  ["and it holds the keys", () => after && after.views.palette && after.views.palette.keys === true],
];

let bad = 0;
console.log("");
for (const [name, ok] of want) {
  let got = false;
  try { got = !!ok(); } catch { got = false; }
  if (!got) bad++;
  console.log(`${got ? "ok  " : "FAIL"} ${name}`);
}
console.log(bad ? `\n${bad} failed` : "\nall ok");
process.exit(bad ? 1 : 0);
' "$out/bar.tsv" "$out/readings.ndjson" "$out/press.log"
