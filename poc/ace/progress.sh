#!/usr/bin/env bash
# Print one line of overall download progress: bytes, %, rate, ETA.
# Usage: progress.sh <interval-seconds>   (loops until ALL DONE appears in download.log)
cd "$(dirname "$0")/models"
TOTAL=2821706048
interval=${1:-30}
bytes() { find . -maxdepth 1 -name '*.gguf*' -exec stat -f%z {} + 2>/dev/null | awk '{s+=$1} END {print s+0}'; }
prev=$(bytes); t0=$(date +%s)
while :; do
  sleep "$interval"
  now=$(bytes); t=$(date +%s); dt=$((t - t0)); [[ $dt -lt 1 ]] && dt=1
  rate=$(( (now - prev) / dt ))
  pct=$(awk -v a="$now" -v b="$TOTAL" 'BEGIN{printf "%.1f", 100*a/b}')
  if [[ $rate -gt 0 ]]; then eta=$(( (TOTAL - now) / rate )); etas="$((eta / 60))m$((eta % 60))s"; else etas="?"; fi
  echo "$(date +%H:%M:%S) $((now / 1000000))/$((TOTAL / 1000000)) MB ($pct%) $(awk -v r="$rate" 'BEGIN{printf "%.2f", r/1e6}') MB/s ETA $etas"
  prev=$now; t0=$t
  grep -q "ALL DONE\|MISMATCH" ../download.log 2>/dev/null && { tail -1 ../download.log; exit 0; }
done
