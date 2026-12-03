# ACE-Step 1.5 stems POC

Local stem extract/generate via [acestep.cpp](https://github.com/ServeurpersoCom/acestep.cpp)
(GGML + Metal) and the ACE-Step 1.5 **base** DiT (the only variant that does extract/lego/complete).

## Setup (≈2.87 GB total, all git-ignored)
```
git clone --depth 1 --recurse-submodules --shallow-submodules https://github.com/ServeurpersoCom/acestep.cpp.git
(cd acestep.cpp && ./buildcpu.sh)        # macOS auto-enables Metal + Accelerate
./download.sh                            # resumable, sha256-checked; progress: ./progress.sh 60
./prep.sh "<stems dir>" 28 30            # 30 s test window -> out/inputs/
```
Models (`models/`): `acestep-v15-base-Q5_K_M.gguf` 1.70 GB, `Qwen3-Embedding-0.6B-Q8_0.gguf` 0.78 GB,
`vae-BF16.gguf` 0.34 GB. No LM needed: `ace-synth` runs extract/lego/complete DiT-only.

## Run / score
```
./run.sh extract-drums   out/inputs/mix.wav
./run.sh lego-drums      out/inputs/mix_no_drums.wav
./run.sh complete-vocals out/inputs/vocals.wav
../../.venv-flow/bin/python -I eval.py <output.wav> <target.wav> [<leak.wav> ...]
```

## Results so far (M2 Pro 32 GB, 30 s clip, 50 steps, guidance 1.0)
| Test | Wall time | Peak RAM | Verdict |
|---|---|---|---|
| extract drums from mix | 39 s (DiT 20 s) | 2.7 GB | **Works.** Env corr +0.74 vs real drums, ~0 leakage from bass/vocals/other, sample-aligned. Regenerated, not masked (SI-SDR −6.8 dB is expected). |
| lego drums onto mix w/o drums | 34 s | 2.7 GB | **Not locked to the song.** Onset tempo ≈81 vs song 141 (70.6 half-time), onset sync ~0. |
| complete (drums/bass/keys) around lead vocal | 32 s | 2.7 GB | **Same problem.** ≈74 BPM, weak sync to the vocal. |

Speed is fine for the DAW: about 1.1× real time, model load ≈12 s per run (avoid that with `ace-server --keep-loaded`).

## Next step
1. Re-run lego/complete with **`guidance_scale: 7.0`**. That's the official default for base
   (`acestep/inference.py`). acestep.cpp's preset uses 1.0, which turns CFG off, so the model
   probably ignores its conditioning. That's the most likely cause of the tempo drift.
2. If they still drift, try Q8_0 (+0.85 GB) to rule out quantization. Then try LM-generated
   codes (`acestep-5Hz-lm-0.6B-Q8_0`, 0.71 GB), since the official pipeline uses the LM for lego/complete.
3. Listen: `out/lego-drums/listen_lego_in_context.wav`, `out/complete-vocals/listen_complete_plus_vocal.wav`,
   `out/extract-drums/extract-drums0.wav`.
