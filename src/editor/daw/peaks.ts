// A stem's waveform: min/max mipmaps for drawing and an RMS envelope for silence / tempo detection. Pure: it runs in
// the audio worker (background.ts).
import type { Envelope } from '../../core/daw';

/** min/max pairs per bucket of `spp` samples (mono: the mean of the channels), finest first */
export interface Peaks { sr: number; duration: number; levels: { spp: number; data: Float32Array }[]; env: Envelope }

const BASE_SPP = 64;

export function computePeaks(ch: Float32Array[], sr: number, duration: number): Peaks {
  const n = ch[0].length, nc = ch.length;
  const nb = Math.ceil(n / BASE_SPP);
  const d0 = new Float32Array(nb * 2);
  const hop = Math.round(sr / 100);
  const rms = new Float32Array(Math.floor(n / hop));
  let acc = 0, ai = 0, ac = 0;
  for (let b = 0; b < nb; b++) {
    let lo = 1, hi = -1;
    const end = Math.min(n, (b + 1) * BASE_SPP);
    for (let i = b * BASE_SPP; i < end; i++) {
      let v = ch[0][i];
      for (let c = 1; c < nc; c++) v += ch[c][i];
      v /= nc;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      acc += v * v;
      if (++ac === hop) { if (ai < rms.length) rms[ai++] = Math.sqrt(acc / hop); acc = 0; ac = 0; }
    }
    d0[b * 2] = lo; d0[b * 2 + 1] = hi;
  }
  const levels = [{ spp: BASE_SPP, data: d0 }];
  while (levels[levels.length - 1].data.length / 2 > 512) {
    const prev = levels[levels.length - 1].data, m = Math.ceil(prev.length / 2 / 4);
    const d = new Float32Array(m * 2);
    for (let i = 0; i < m; i++) {
      let lo = 1, hi = -1;
      for (let j = i * 4; j < Math.min(prev.length / 2, i * 4 + 4); j++) { lo = Math.min(lo, prev[j * 2]); hi = Math.max(hi, prev[j * 2 + 1]); }
      d[i * 2] = lo; d[i * 2 + 1] = hi;
    }
    levels.push({ spp: levels[levels.length - 1].spp * 4, data: d });
  }
  return { sr, duration, levels, env: { hop: hop / sr, rms } };
}
