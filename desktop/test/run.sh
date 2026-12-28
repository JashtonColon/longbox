#!/bin/bash
# Tests the desktop app on Linux with made-up comics and fake comic sites. Usage: bash test/run.sh
# Each run gets a new folder (printed first) and nothing is deleted.
# Needs: npm install, xvfb, imagemagick, openbox, rar, openssl, and pip: cairocffi pillow. LONGBOX_EXE=... tests a built app.
cd "$(dirname "$0")/.." || exit 1
W=$(mktemp -d /tmp/longbox-test-XXXXXX) || exit 1; echo "folder: $W"
export FAKE_PORT=${FAKE_PORT:-8443}
P=${PHONE:-$W/src/phone}
[ -d "$P/Comics" ] || python3 ../devtest/make_comics.py "$P" > /dev/null || exit 1
mkdir -p "$W/home/Documents"
cp -r "$P/Comics" "$W/home/Documents/Comics"; cp -r "$P/Download" "$W/home/Downloads"; cp "$P/Documents/Bank statement.pdf" "$W/home/Documents/"
node test/unit.js || exit 1
python3 test/fake_sites.py > "$W/sites.log" 2>&1 & S=$!; trap 'kill "$S"' EXIT; sleep 2
xvfb-run -a -s "-screen 0 1280x960x24" bash -c 'openbox & sleep 1; node test/app.js "$0" "$1"; r=$?; kill %1; exit $r' "$W/home" "$W/shots"
