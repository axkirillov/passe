#!/bin/sh
set -eu
cd "$(dirname "$0")"
set=$(mktemp -d)/icon.iconset
mkdir -p "$set"
render_icon() {
  case "$1" in
    16|32) source_svg="icon-$1.svg" ;;
    *) source_svg=icon.svg ;;
  esac
  rsvg-convert -w "$1" -h "$1" "$source_svg" -o "$2"
}
for size in 16 32 128 256 512; do
  render_icon "$size" "$set/icon_${size}x${size}.png"
  render_icon "$((size * 2))" "$set/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$set" -o icon.icns
cp "$set/icon_512x512@2x.png" icon.png
rm -r "$(dirname "$set")"
