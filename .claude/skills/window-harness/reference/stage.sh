#!/bin/sh
set -e
home=$1
n=${2:-3}
mkdir -p "$home/sessions"
i=0
while [ "$i" -lt "$n" ]; do
  id="0000000$i-1111-2222-3333-44444444444$i"
  /bin/sh -c 'sleep 90; :' "claude --session-id $id" >/dev/null 2>&1 &
  pid=$!
  now=$(($(date +%s) * 1000))
  cat > "$home/sessions/$pid.json" <<JSON
{"pid": $pid, "sessionId": "$id", "cwd": "/Users/me/development/worktrees/passe/row$i",
 "name": "row$i", "kind": "interactive", "status": "idle",
 "startedAt": $now, "statusUpdatedAt": $now}
JSON
  echo "row$i pid=$pid id=$id" >&2
  i=$((i + 1))
done
