#!/usr/bin/env bash
# Read-only snapshot of the pedal's six controllers (global and per preset) into a file under traces/.
# The pedal sometimes answers a read with live level meters or a cut-off reply; this retries until both
# groups come back complete (three address rows each). Quit the app and VoidX first; needs the pedal on USB.
# usage: tools/ctl-snapshot.sh NAME   ->  traces/ctl-NAME.txt
set -euo pipefail
name="${1:?usage: tools/ctl-snapshot.sh NAME}"
cd "$(dirname "$0")/.."
mkdir -p traces
: > "traces/ctl-$name.txt"
for p in 'root\settings\misc' 'root\app\output\pst'; do
  ok=0
  for _ in 1 2 3 4 5 6 7 8; do
    out="$(cargo run -q -p stompctl -- tree "$p" 2>/dev/null || true)"
    if [ "$(printf '%s\n' "$out" | grep -c 'opt1_address')" -ge 3 ] && ! printf '%s\n' "$out" | grep -q '^_in0'; then ok=1; break; fi
  done
  [ "$ok" = 1 ] || { echo "no complete reply for $p after 8 tries" >&2; exit 1; }
  printf '%s\n' "$out" >> "traces/ctl-$name.txt"
done
echo "saved traces/ctl-$name.txt"
