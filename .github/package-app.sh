#!/bin/sh
set -eu

out="${1:?usage: package-app.sh <out-dir>}"
mkdir -p "$out"
out=$(cd "$out" && pwd)
version=$(node -p 'require("electron/package.json").version')
zip="electron-v$version-darwin-arm64.zip"
sum=$(node -p "require('electron/checksums.json')['$zip']")
work=$(mktemp -d)

curl -fsSL -o "$work/$zip" "https://github.com/electron/electron/releases/download/v$version/$zip"
printf '%s  %s\n' "$sum" "$work/$zip" | shasum -a 256 -c -

mkdir "$work/electron"
unzip -q "$work/$zip" -d "$work/electron"
app="$work/Passe.app"
mv "$work/electron/Electron.app" "$app"
python3 - "$app/Contents/Info.plist" <<'PY'
import plistlib
import sys
from pathlib import Path

plist = Path(sys.argv[1])
info = plistlib.loads(plist.read_bytes())
info["CFBundleName"] = info["CFBundleDisplayName"] = "Passe"
plist.write_bytes(plistlib.dumps(info))
PY

resources="$app/Contents/Resources"
mkdir "$resources/app"
printf '%s\n' '{"name":"passe","main":"../passe/dist/passe.cjs"}' > "$resources/app/package.json"

passe="$resources/passe"
mkdir -p "$passe/node_modules/node-pty/prebuilds"
cp -R bin dist agent "$passe/"
mkdir "$passe/src"
cp src/plugin-api.ts "$passe/src/"
mkdir "$passe/session-host"
git archive HEAD plugins/session-host/host | tar -x --strip-components=3 -C "$passe/session-host"
rm -rf "$passe/session-host/test"
mkdir "$passe/default-plugins"
git archive HEAD plugins | tar -x --strip-components=1 -C "$passe/default-plugins"
find "$passe/default-plugins" -name '*.test.*' -type f -delete
git ls-tree HEAD plugins/ | awk '$2 == "tree" { sub("plugins/", "", $4); print $4, $3 }' > "$passe/default-plugins/trees"
pty=$(cd node_modules/node-pty && pwd -P)
cp "$pty/package.json" "$passe/node_modules/node-pty/"
cp -R "$pty/lib" "$passe/node_modules/node-pty/"
cp -R "$pty/prebuilds/darwin-arm64" "$passe/node_modules/node-pty/prebuilds/"
cp assets/icon.icns "$app/Contents/Resources/electron.icns"
mkdir "$passe/node_modules/electron"
printf '%s\n' '{"name":"electron","main":"index.js"}' > "$passe/node_modules/electron/package.json"
printf '%s\n' 'module.exports = require("node:path").join(__dirname, "..", "..", "..", "..", "MacOS", "Electron");' > "$passe/node_modules/electron/index.js"

commit=$(git rev-parse HEAD)
(cd "$work" && zip -qry "$out/Passe-$(printf %.7s "$commit").zip" Passe.app)
rm -rf "$work"
