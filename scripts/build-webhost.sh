#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$root"
npm run build
out=$(mktemp -d)
mkdir -p "$out/wally/public" "$out/wally/bin" "$out/wally/src" "$out/wally/seed" "$out/wally/fonts"
cp -a webhost/public/.htaccess webhost/public/index.php "$out/wally/public/"
cp -a apps/web/dist/. "$out/wally/public/"
cp -a webhost/bin/. "$out/wally/bin/"
cp -a webhost/src/. "$out/wally/src/"
cp -a webhost/fonts/. "$out/wally/fonts/"
mkdir -p "$out/wally/py"
cp -a webhost/py/. "$out/wally/py/"
rm -f "$out/wally/py/wally-dither" "$out/wally/py/_epaper_dither.so"
cp webhost/schema.sql webhost/config.example.php "$out/wally/"
php -r 'echo json_decode(file_get_contents("versions/releases.json"))->web, "\n";' > "$out/wally/version.txt"
cp -a seed/. "$out/wally/seed/"
rm -rf "$out/wally/public/fonts"
mkdir -p "$root/dist"
tar -C "$out" -czf "$root/dist/wally-webhost.tar.gz" wally
rm -rf "$out"
echo "$root/dist/wally-webhost.tar.gz"
