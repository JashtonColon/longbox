#!/bin/bash
# Runs every Longbox PC test in order on a fresh test phone. Usage: bash devtest/run_all.sh [/tmp/lb] [8124]
W=${1:-/tmp/lb}; P=${2:-8124}
cd "$(dirname "$0")/.."
pkill -f "DevServer $W/phone" 2>/dev/null; sleep 0.5
rm -rf "$W" && mkdir -p "$W"
python3 devtest/make_comics.py "$W/phone" >/dev/null || exit 1
javac -nowarn -d "$W/classes" src/com/longbox/reader/{Core,Book,Grab,Ads}.java devtest/DevServer.java devtest/GrabTest.java 2>&1 | grep -vE "^(Picked up|Note:)"
java -cp "$W/classes" DevServer "$W/phone" "$W/store" assets "$P" > "$W/server.log" 2>&1 & S=$!
sleep 2; fail=0
for t in test scraper_test update_test fixes_test features_test ads_test scroll_test; do
  echo "== $t"; timeout 900 python3 devtest/$t.py "$W" "$P" > "$W/$t.log" 2>&1 || fail=1
  grep -E "^FAIL|passed$|Error" "$W/$t.log" | head -20
done
for t in devtest/lists_*_test.js; do echo "== $t"; node "$t" | grep -E "^FAIL|of [0-9]+$|/[0-9]+$|ERR" || fail=1; done
echo "== GrabTest"; java -cp "$W/classes" GrabTest "$W/grab" 2>&1 | grep -E "FAIL|passed" | tail -3
kill $S; exit $fail
