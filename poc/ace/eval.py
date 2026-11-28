"""Score a generated/separated stem against the stems it should (and shouldn't) match.

Usage: python eval.py <estimate.wav> <reference.wav> [<other.wav> ...]

For each file prints:
  SI-SDR    - waveform fidelity (dB). Punishes any phase change, so a generative model
              that re-synthesises the stem scores low even when it sounds right.
  wave corr - zero-lag waveform correlation.
  env corr  - correlation of 10 ms loudness envelopes: does it hit where the reference
              hits? The fairest single number for a generative model.
The first file after the estimate is the target; the rest show leakage (want ~0).
"""
import subprocess
import sys

import numpy as np


def load(path, sr=16000):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def trim(a, b):
    n = min(len(a), len(b))
    return a[:n] - a[:n].mean(), b[:n] - b[:n].mean()


def si_sdr(est, ref):
    est, ref = trim(est, ref)
    target = (est @ ref) / (ref @ ref + 1e-12) * ref
    return 10 * np.log10((target @ target) / ((est - target) @ (est - target) + 1e-12))


def wave_corr(est, ref):
    est, ref = trim(est, ref)
    return (est @ ref) / np.sqrt((est @ est) * (ref @ ref) + 1e-12)


def env_corr(est, ref, win=160):  # 10 ms at 16 kHz
    est, ref = trim(est, ref)
    n = len(est) // win
    e = np.sqrt((est[: n * win].reshape(n, win) ** 2).mean(1))
    r = np.sqrt((ref[: n * win].reshape(n, win) ** 2).mean(1))
    return np.corrcoef(e, r)[0, 1]


est = load(sys.argv[1])
for i, path in enumerate(sys.argv[2:]):
    ref = load(path)
    tag = "target" if i == 0 else "leak  "
    print(f"{tag} {path.rsplit('/', 1)[-1]:18s} SI-SDR {si_sdr(est, ref):7.2f} dB  "
          f"wave corr {wave_corr(est, ref):+.3f}  env corr {env_corr(est, ref):+.3f}")
