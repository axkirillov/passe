#!/bin/sh
# ⌘K over a session's own document: the card, its letters, esc, and the discard path.
set -e
set -m
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
out="$(mktemp -d)"
home="$out/relayhome"
mkdir -p "$home/queue" "$home/sessions" "$home/task"

relayjs="$HOME/development/repos/axkirillov/relay/dist/relay.js"
export HOME="$out/home"
tree="$HOME/development/worktrees/probe/dirty"
mkdir -p "$HOME/development/worktrees/probe"
git init -q "$out/origin"
git -C "$out/origin" commit -q --allow-empty -m root
git -C "$out/origin" worktree add -q -b dirty "$tree"
printf 'one\n' > "$tree/a.txt"
printf 'two\n' > "$tree/b.txt"

id=00000000-1111-2222-3333-444444444440
doc="$out/question.md"
printf '# a question\n\nAnswer me.\n' > "$doc"
second="$out/second.md"
printf '# a second question\n\nStill here.\n' > "$second"

cat > "$out/tmux" <<SH
#!/bin/sh
echo "\$*" >> "$out/tmux.log"
case "\$1" in
  list-panes) [ -f "$out/killed" ] || printf '%s\t%s\t%s\t%s\n' "$id:@1.%1" "\$(cat "$out/pid")" "$tree" "$(date +%s)" ;;
  kill-session) : > "$out/killed" ;;
esac
SH
chmod +x "$out/tmux"
export PASSE_TMUX="$out/tmux"
export RELAY_QUEUE_DIR="$home/queue"
export PASSE_HEADLESS=1

RELAYJS="$relayjs" /bin/sh -c 'sleep 3; node "$RELAYJS" "$1"; echo "first exited $?"; sleep 5; node "$RELAYJS" "$2"; sleep 60; :' "claude --session-id $id" "$doc" "$second" \
  > "$out/session.out" 2>&1 &
session=$!
echo "$session" > "$out/pid"
now=$(($(date +%s) * 1000))
cat > "$home/sessions/$session.json" <<JSON
{"pid": $session, "sessionId": "$id", "cwd": "$tree", "name": "dirty", "kind": "interactive", "tmux": "$id:@1.%1",
 "status": "idle", "startedAt": $now, "statusUpdatedAt": $now}
JSON

step() { echo "ask fleet \"step $1\""; sleep .4; }
card() { echo 'ask actions document.hidden ? "hidden" : document.body.innerText.replace(/\s+/g, " ")'; }

{
  sleep 1.5
  step 0
  echo 'press cmd+k'
  sleep .8
  echo state
  sleep 3.5
  step 1
  echo state
  echo 'press cmd+k'
  sleep 1.2
  echo state
  card
  sleep .4
  step 2
  echo 'press escape'
  sleep .8
  echo state
  step 3
  echo 'press cmd+k'
  sleep .8
  echo 'press t'
  sleep 1.5
  echo state
  card
  sleep .4
  step 4
  echo 'press escape'
  sleep .8
  echo state
  card
  sleep .4
  step 5
  echo 'press p'
  sleep 4
  echo state
  echo 'ask fleet document.body.innerText.replace(/\s+/g, " ").slice(-160)'
  sleep 3
  step 6
  echo state
  echo 'press cmd+k'
  sleep 1.2
  card
  sleep .4
  step 7
  echo 'press t'
  sleep 1.5
  echo 'press down'
  sleep .4
  echo 'press enter'
  sleep 3
  echo state
  echo 'ask fleet document.body.innerText.replace(/\s+/g, " ").slice(-160)'
  sleep .6
  echo quit
} | "$repo/bin/passe" > "$out/readings.ndjson" 2> "$out/pass.log" &
pass=$!

teardown() {
  kill -- -$pass -$session 2>/dev/null || true
  sleep 1
  left=$(pgrep -g "$pass,$session" 2>/dev/null | tr '\n' ' ')
  [ -n "$left" ] && kill -9 $left 2>/dev/null || true
}
trap teardown EXIT INT TERM

wait $pass 2>/dev/null || true
teardown

echo "--- out: $out"
cat "$out/readings.ndjson" | cut -c1-400
echo "--- session"
cat "$out/session.out"
echo "--- tmux calls"
cat "$out/tmux.log" 2>/dev/null | sort | uniq -c
echo "--- worktree"
[ -d "$tree" ] && { echo "still there:"; git -C "$tree" status --short; } || echo "gone"
echo "--- pass.log tail"
tail -15 "$out/pass.log"
