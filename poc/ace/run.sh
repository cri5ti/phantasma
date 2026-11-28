#!/usr/bin/env bash
# Run one POC test: run.sh <request-name> <src-audio>
#   e.g. run.sh extract-drums out/inputs/mix.wav
# Output: out/<request-name>/<request-name>0.wav plus a log with timing and peak memory.
set -euo pipefail
cd "$(dirname "$0")"
name="$1"; src="$2"; shift 2
dir="out/$name"; mkdir -p "$dir"
cp "requests/$name.json" "$dir/$name.json"
# /usr/bin/time -l reports wall time and peak RSS (macOS).
/usr/bin/time -l acestep.cpp/build/ace-synth \
  --models models --src-audio "$src" --request "$dir/$name.json" "$@" \
  > "$dir/log.txt" 2>&1 || { echo "FAILED: see $dir/log.txt"; tail -20 "$dir/log.txt"; exit 1; }
grep -E "real|maximum resident" "$dir/log.txt" | sed 's/^ */  /'
ls -la "$dir"/*.wav
