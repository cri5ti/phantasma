"""Pitch-class profile of a song, for key detection (src/core/tonality.ts).

Writes <out.json>: {version, audio, rate, n, chroma, energy} — chroma: base64 of n x 12 uint8 (CQT chroma of the
harmonic part, C..B, each frame scaled to its strongest class), energy: base64 of n uint8 (frame loudness, 0..255).

Usage: python chroma.py <audio> <out.json>
"""
import base64
import json
import os
import sys
import warnings

import numpy as np
import librosa

warnings.filterwarnings("ignore")

SR = 22050
HOP = 2048  # ~10.8 frames a second: plenty for a key per section


def main():
    audio, out = sys.argv[1], sys.argv[2]
    y, sr = librosa.load(audio, sr=SR, mono=True)
    h = librosa.effects.harmonic(y, margin=3.0)
    ch = librosa.feature.chroma_cqt(y=h, sr=sr, hop_length=HOP)  # 12 x n, each frame max-normalised
    rms = librosa.feature.rms(y=y, hop_length=HOP)[0]
    n = min(ch.shape[1], len(rms))
    ch, rms = ch[:, :n], rms[:n]
    e = rms / max(float(np.percentile(rms, 99.5)), 1e-9)
    c8 = np.round(np.clip(ch.T, 0, 1) * 255).astype(np.uint8)  # n x 12
    e8 = np.round(np.clip(e, 0, 1) * 255).astype(np.uint8)
    meta = {
        "version": 1,
        "audio": os.path.basename(audio),
        "rate": sr / HOP,
        "n": int(n),
        "chroma": base64.b64encode(c8.tobytes()).decode("ascii"),
        "energy": base64.b64encode(e8.tobytes()).decode("ascii"),
    }
    tmp = out + ".tmp"
    with open(tmp, "w") as f:
        json.dump(meta, f)
    os.replace(tmp, out)
    print(f"chroma: {n} frames at {sr / HOP:.2f}/s -> {out}")


if __name__ == "__main__":
    main()
