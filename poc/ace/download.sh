#!/usr/bin/env bash
# Fetch the ACE-Step 1.5 GGUF set used by the POC (~2.82 GB total).
# Resumable: re-run after an interruption and curl continues from the .part file.
# Each file is SHA-256 checked against the Hugging Face LFS hash before it is kept.
set -euo pipefail
cd "$(dirname "$0")/models"

REPO="https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF/resolve/main"
FILES=(
  "vae-BF16.gguf 337420928 0599862ac5d15cd308e1d2e368373aea6c02e25ebd1737ad4a4562a0901b0ef8"
  "Qwen3-Embedding-0.6B-Q8_0.gguf 784144960 972f23255e46adfe744a0eb9a0039f3c63988f65753b0968d776e8b27168c321"
  "acestep-v15-base-Q5_K_M.gguf 1700140160 b7a5c6d1b0729ab8630c96fabc14a47640a708e9bddff60666d8d07279aa57a7"
)

for entry in "${FILES[@]}"; do
  read -r name size sha <<<"$entry"
  if [[ -f "$name" ]]; then echo "have  $name"; continue; fi
  echo "fetch $name ($((size / 1000000)) MB)"
  for attempt in 1 2 3 4 5; do
    curl -fL --retry 5 --retry-delay 5 -C - -sS -o "$name.part" "$REPO/$name" && break
    echo "  retry $attempt for $name"; sleep 5
  done
  got=$(stat -f%z "$name.part")
  [[ "$got" == "$size" ]] || { echo "SIZE MISMATCH $name: $got != $size"; exit 1; }
  echo "  verifying sha256..."
  [[ "$(shasum -a 256 "$name.part" | cut -d' ' -f1)" == "$sha" ]] || { echo "HASH MISMATCH $name"; exit 1; }
  mv "$name.part" "$name"
  echo "done  $name"
done
echo "ALL DONE"
