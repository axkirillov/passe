#!/bin/sh
set -eu
set -m
repo=$(cd "$(dirname "$0")/../../../.." && pwd)
out=$(mktemp -d)
home=$out/relayhome
mkdir -p "$home/queue" "$home/sessions" "$out/row0" "$out/row1"
i=0
agents=""
while [ "$i" -lt 2 ]; do
  id="0000000$i-1111-2222-3333-44444444444$i"
  /bin/sh -c 'sleep 90; :' "claude --session-id $id" >/dev/null 2>&1 &
  pid=$!
  agents="$agents $pid"
  now=$(($(date +%s) * 1000))
  printf '{"pid":%s,"sessionId":"%s","cwd":"%s/row%s","name":"row%s","kind":"interactive","status":"idle","startedAt":%s,"statusUpdatedAt":%s}\n' "$pid" "$id" "$out" "$i" "$i" "$now" "$now" > "$home/sessions/$pid.json"
  i=$((i + 1))
done
export RELAY_QUEUE_DIR="$home/queue"
export PASSE_HEADLESS=1
{
  sleep 2
  echo 'menu 0'
  sleep 1
  echo "ask fleet (()=>{const n=[...document.querySelectorAll('#menu .item')].find(x=>x.textContent.includes('Notebook'));n?.click();return n?.textContent})()"
  sleep 5
  echo "ask doc document.body.innerText.slice(0,200)"
  echo 'menu 1'
  sleep 1
  echo "ask fleet (()=>{const n=[...document.querySelectorAll('#menu .item')].find(x=>x.textContent.includes('Notebook'));n?.click();return n?.textContent})()"
  sleep 5
  echo "ask doc document.body.innerText.slice(0,200)"
  echo quit
} | "$repo/bin/passe" > "$out/readings" 2> "$out/log" &
pass=$!
teardown() {
  kill -- -$pass 2>/dev/null || true
  for pid in $agents; do kill -- -$pid 2>/dev/null || true; done
  wait $pass $agents 2>/dev/null || true
}
trap teardown EXIT INT TERM
wait $pass 2>/dev/null || true
teardown
trap - EXIT INT TERM
node -e '
const fs = require("node:fs");
const lines = fs.readFileSync(process.argv[1], "utf8").trim().split("\n");
const docs = lines.filter((line) => line.startsWith("ASK doc ")).map((line) => JSON.parse(line.slice(8)));
const wants = [["the first row notebook opened", docs[0]?.includes("row0")], ["the second row notebook replaced it", docs[1]?.includes("row1")]];
let bad = 0;
for (const [label, ok] of wants) { console.log(`${ok ? "ok  " : "FAIL"} ${label}`); if (!ok) bad++; }
if (bad) {
  console.log(fs.readFileSync(process.argv[1], "utf8"));
  console.log(fs.readFileSync(process.argv[2], "utf8"));
}
process.exit(bad ? 1 : 0);
' "$out/readings" "$out/log"
