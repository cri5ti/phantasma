// PCM WAV for the audio-only render: 16-bit (TPDF dither) or 24-bit, written in pieces so a long mix doesn't need a
// second copy of itself in memory.

export type WavBits = 16 | 24;

/** the largest absolute sample over all channels */
export function peakOf(ch: Float32Array[]): number {
  let peak = 0;
  for (const c of ch) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a; }
  return peak;
}

/** the WAV file as consecutive pieces (the first starts with the header); `gain` is applied to every sample */
export function* wavPieces(ch: Float32Array[], sr: number, bits: WavBits, gain = 1, frames = 1 << 18): Generator<Uint8Array> {
  const nc = ch.length, n = ch[0]?.length ?? 0, bytes = bits / 8, size = n * nc * bytes;
  const head = new DataView(new ArrayBuffer(44));
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) head.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); head.setUint32(4, 36 + size, true); str(8, 'WAVE');
  str(12, 'fmt '); head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, nc, true);
  head.setUint32(24, sr, true); head.setUint32(28, sr * nc * bytes, true); head.setUint16(32, nc * bytes, true); head.setUint16(34, bits, true);
  str(36, 'data'); head.setUint32(40, size, true);
  yield new Uint8Array(head.buffer);
  const max = bits === 16 ? 32767 : 8388607;
  for (let s = 0; s < n; s += frames) {
    const len = Math.min(frames, n - s);
    const out = new DataView(new ArrayBuffer(len * nc * bytes));
    let o = 0;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < nc; c++) {
        let v = ch[c][s + i] * gain * max;
        // 16-bit: the rounding error is made noise (triangular, ±1 step) instead of distortion that follows the music
        if (bits === 16) v += Math.random() - Math.random();
        const q = Math.max(-max - 1, Math.min(max, Math.round(v)));
        if (bits === 16) out.setInt16(o, q, true);
        else { out.setUint8(o, q & 255); out.setUint8(o + 1, (q >> 8) & 255); out.setUint8(o + 2, (q >> 16) & 255); }
        o += bytes;
      }
    }
    yield new Uint8Array(out.buffer);
  }
}
