#!/usr/bin/env bash
# Cut a test window from a folder of stems and build the POC inputs.
# Usage: prep.sh <stems-dir> [start-sec] [duration-sec]
# Writes out/inputs/: mix.wav, mix_no_drums.wav, drums.wav, bass.wav, vocals.wav
set -euo pipefail
STEMS="$1"; SS="${2:-28}"; T="${3:-30}"
OUT="$(dirname "$0")/out/inputs"; mkdir -p "$OUT"

cut() { ffmpeg -v error -y -ss "$SS" -t "$T" -i "$STEMS/$1" -c:a pcm_s16le "$OUT/$2"; }
cut "0 Lead Vocals.wav" vocals.wav
cut "2 Drums.wav"       drums.wav
cut "3 Bass.wav"        bass.wav

# Sum stems without normalisation (amix normalize=0) so levels match the real mix.
# No limiter: its lookahead delays the mix and breaks sample alignment with the stems.
mix() {
  local name="$1"; shift
  local args=() n=0
  for f in "$@"; do args+=(-ss "$SS" -t "$T" -i "$STEMS/$f"); n=$((n + 1)); done
  ffmpeg -v error -y "${args[@]}" -filter_complex "amix=inputs=$n:normalize=0" -c:a pcm_s16le "$OUT/$name"
  ffmpeg -v info -i "$OUT/$name" -af volumedetect -f null - 2>&1 | grep -o "max_volume: .*" | sed "s/^/  $name /"
}
ALL=("0 Lead Vocals.wav" "1 Backing Vocals.wav" "2 Drums.wav" "3 Bass.wav" "4 Keyboard.wav"
     "5 Percussion.wav" "6 Strings.wav" "7 Synth.wav" "8 Other.wav" "9 Brass.wav")
mix mix.wav "${ALL[@]}"
NO_DRUMS=(); for f in "${ALL[@]}"; do [[ "$f" == "2 Drums.wav" ]] || NO_DRUMS+=("$f"); done
mix mix_no_drums.wav "${NO_DRUMS[@]}"
ls -la "$OUT"
