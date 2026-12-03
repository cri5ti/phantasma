// Audio analysis of the DAW mix, in JS (the browser bounces the mix, so it analyses it too — no Python needed).
// A port of analyze/analyze.py's feature tracks with the same file layout (AnalysisMeta + bands.u8 / scalars.u8 /
// wave.i8 at 60 Hz). Beats, downbeats and sections aren't detected: they come from the DAW's tempo grid, which the
// user has already set exactly. Pure (no DOM), so node can run it too.
import type { AnalysisMeta } from './audio';

export const SR = 24000;
const RATE = 60, HOP = SR / RATE, N_FFT = 2048, N_BANDS = 48, WAVE_N = 128, WAVE_WIN = 1024;

export interface MixAnalysis { meta: AnalysisMeta; bands: Uint8Array; scalars: Uint8Array; wave: Int8Array }
export interface GridInfo { beats: number[]; downbeats: number[]; sections: { start: number; end: number; bpm: number; beatOffset: number }[]; tempo: number }

/** percentile of a sample of the values (exact enough for normalisation, and fast on millions of samples) */
function pct(a: ArrayLike<number>, ps: number[]): number[] {
  const step = Math.max(1, Math.floor(a.length / 400000));
  const s = new Float32Array(Math.ceil(a.length / step));
  for (let i = 0, j = 0; i < a.length; i += step) s[j++] = a[i];
  s.sort();
  return ps.map((p) => s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))]);
}
function norm(x: Float32Array, lo = 2, hi = 99.7, out = new Float32Array(x.length)) {
  const [a, b] = pct(x, [lo, hi]);
  const d = Math.max(b - a, 1e-9);
  for (let i = 0; i < x.length; i++) out[i] = Math.min(1, Math.max(0, (x[i] - a) / d));
  return out;
}
const powerDb = (x: Float32Array) => {
  let mx = -Infinity;
  const o = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) { o[i] = 10 * Math.log10(Math.max(x[i], 1e-10)); if (o[i] > mx) mx = o[i]; }
  for (let i = 0; i < o.length; i++) o[i] = Math.max(o[i], mx - 80);
  return o;
};
const u8 = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255);

// slaney mel scale + slaney-normalised triangles (librosa's defaults)
const hzToMel = (f: number) => (f < 1000 ? f / (200 / 3) : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27));
const melToHz = (m: number) => (m < 15 ? m * (200 / 3) : 1000 * Math.exp((m - 15) * (Math.log(6.4) / 27)));
function melBank(nBins: number) {
  const m0 = hzToMel(30), m1 = hzToMel(11000);
  const hz = Array.from({ length: N_BANDS + 2 }, (_, i) => melToHz(m0 + ((m1 - m0) * i) / (N_BANDS + 1)));
  return Array.from({ length: N_BANDS }, (_, b) => {
    const w = new Float32Array(nBins), en = 2 / (hz[b + 2] - hz[b]);
    let k0 = nBins, k1 = 0;
    for (let k = 0; k < nBins; k++) {
      const f = (k * SR) / N_FFT;
      w[k] = Math.max(0, Math.min((f - hz[b]) / (hz[b + 1] - hz[b]), (hz[b + 2] - f) / (hz[b + 2] - hz[b + 1]))) * en;
      if (w[k]) { k0 = Math.min(k0, k); k1 = k + 1; }
    }
    return { w, k0, k1 };
  });
}

/** in-place radix-2 FFT */
function fftFactory(n: number) {
  const rev = new Uint32Array(n), cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = -Math.sin((2 * Math.PI * i) / n); }
  return (re: Float32Array, im: Float32Array) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let s = 0; s < n; s += size) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step], si = sin[k * step], a = s + k, b = a + half;
          const tr = re[b] * c - im[b] * si, ti = re[b] * si + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  };
}

/** y: mono at SR (24 kHz). `yieldEvery` lets a UI breathe between chunks of frames. */
export async function analyzeMix(y: Float32Array, grid: GridInfo, yieldNow: () => Promise<void> = async () => {}): Promise<MixAnalysis> {
  const duration = y.length / SR;
  const nFrames = Math.ceil(duration * RATE) + 1;
  const nBins = N_FFT / 2 + 1;
  const half = N_FFT / 2;
  const nStft = 1 + Math.floor(y.length / HOP);
  const fft = fftFactory(N_FFT);
  const win = Float32Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT));
  const bank = melBank(nBins);
  const lo = (f: number) => Math.round((f * N_FFT) / SR);
  const ranges = [[20, 160], [160, 2500], [2500, 11000]].map(([a, b]) => [lo(a), lo(b)]);
  const mel = Array.from({ length: N_BANDS }, () => new Float32Array(nStft));
  const bandPow = ranges.map(() => new Float32Array(nStft));
  const cent = new Float32Array(nStft), rms = new Float32Array(nStft);
  const re = new Float32Array(N_FFT), im = new Float32Array(N_FFT), pw = new Float32Array(nBins);
  const at = (i: number) => { // reflect padding (librosa's centred STFT)
    if (i < 0) i = -i;
    if (i >= y.length) i = 2 * (y.length - 1) - i;
    return y[Math.max(0, Math.min(y.length - 1, i))];
  };
  for (let f = 0; f < nStft; f++) {
    const c = f * HOP;
    let sq = 0;
    for (let i = 0; i < N_FFT; i++) {
      const j = c - half + i;
      const v = j >= 0 && j < y.length ? y[j] : 0;
      sq += v * v; // rms is zero-padded, the STFT reflect-padded
      re[i] = at(j) * win[i]; im[i] = 0;
    }
    rms[f] = Math.sqrt(sq / N_FFT);
    fft(re, im);
    let num = 0, den = 0;
    for (let k = 0; k < nBins; k++) {
      pw[k] = re[k] * re[k] + im[k] * im[k];
      const mag = Math.sqrt(pw[k]);
      num += ((k * SR) / N_FFT) * mag; den += mag;
    }
    cent[f] = den > 0 ? num / den : 0;
    for (let b = 0; b < N_BANDS; b++) {
      const { w, k0, k1 } = bank[b];
      let s = 0;
      for (let k = k0; k < k1; k++) s += w[k] * pw[k];
      mel[b][f] = s;
    }
    ranges.forEach(([a, b], r) => { let s = 0; for (let k = a; k < b && k < nBins; k++) s += pw[k]; bandPow[r][f] = s + 1e-12; });
    if (f % 600 === 599) await yieldNow();
  }

  // bands: per-band normalised, blended with a global normalisation (keeps some of the spectral tilt)
  const melDb = mel.map(powerDb);
  const all = new Float32Array(N_BANDS * nStft);
  melDb.forEach((b, i) => all.set(b, i * nStft));
  const [g0, g1] = pct(all, [5, 99.9]);
  const bands = melDb.map((b) => { const n = norm(b); for (let i = 0; i < n.length; i++) n[i] = 0.7 * n[i] + 0.3 * Math.min(1, Math.max(0, (b[i] - g0) / Math.max(g1 - g0, 1e-9))); return n; });
  await yieldNow();

  // scalars
  const ampDb = new Float32Array(nStft);
  let mx = -Infinity;
  for (let i = 0; i < nStft; i++) { ampDb[i] = 20 * Math.log10(Math.max(rms[i] + 1e-9, 1e-5)); mx = Math.max(mx, ampDb[i]); }
  for (let i = 0; i < nStft; i++) ampDb[i] = Math.max(ampDb[i], mx - 80);
  const rmsN = norm(ampDb, 3, 99.8).map((v) => Math.pow(v, 1.3));
  const [bass, mid, high] = bandPow.map((b) => norm(powerDb(b), 3, 99.8));
  // onset strength: mean positive rise of the mel bands (librosa's spectral flux, on our 48 bands)
  const oenv = new Float32Array(nStft);
  for (let f = 1; f < nStft; f++) { let s = 0; for (let b = 0; b < N_BANDS; b++) s += Math.max(0, melDb[b][f] - melDb[b][f - 1]); oenv[f] = s / N_BANDS; }
  const [o99] = pct(oenv, [99.5]);
  const onset = oenv.map((v) => Math.min(1, Math.max(0, v / Math.max(o99, 1e-9))));
  const centN = norm(cent.map((v) => Math.log(v + 1)), 2, 98);
  const scal = [rmsN, bass, mid, high, onset, centN];

  const fit = (a: Float32Array, i: number) => a[Math.min(i, a.length - 1)];
  const bandsU8 = new Uint8Array(nFrames * N_BANDS), scalU8 = new Uint8Array(nFrames * 6);
  for (let i = 0; i < nFrames; i++) {
    for (let b = 0; b < N_BANDS; b++) bandsU8[i * N_BANDS + b] = u8(fit(bands[b], i));
    for (let s = 0; s < 6; s++) scalU8[i * 6 + s] = u8(fit(scal[s], i));
  }

  // oscilloscope windows
  const absY = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) absY[i] = Math.abs(y[i]);
  const peak = pct(absY, [99.9])[0] + 1e-9;
  const wave = new Int8Array(nFrames * WAVE_N);
  for (let i = 0; i < nFrames; i++) {
    for (let k = 0; k < WAVE_N; k++) {
      const j = i * HOP + Math.trunc(-WAVE_WIN / 2 + (WAVE_WIN * k) / (WAVE_N - 1));
      const v = j >= 0 && j < y.length ? y[j] / peak : 0;
      wave[i * WAVE_N + k] = Math.round(Math.max(-1, Math.min(1, v)) * 127);
    }
  }

  const sections = grid.sections.map((s) => {
    const a = Math.max(0, s.start), b = Math.min(duration, s.end);
    let e = 0, n = 0;
    for (let i = Math.floor(a * RATE); i < Math.max(Math.floor(b * RATE), Math.floor(a * RATE) + 1) && i < rmsN.length; i++) { e += rmsN[i]; n++; }
    return { start: +a.toFixed(3), end: +b.toFixed(3), bpm: s.bpm, alt: [], beatOffset: +s.beatOffset.toFixed(3), energy: +(n ? e / n : 0).toFixed(3) };
  });
  const meta: AnalysisMeta = {
    version: 1, audio: 'mix.wav', duration, rate: RATE, frames: nFrames, nBands: N_BANDS, waveN: WAVE_N,
    scalars: ['rms', 'bass', 'mid', 'high', 'onset', 'centroid'], files: { bands: 'bands.u8', scalars: 'scalars.u8', wave: 'wave.i8' },
    tempo: grid.tempo, beats: grid.beats.map((t) => +t.toFixed(4)), downbeats: grid.downbeats.map((t) => +t.toFixed(4)), sections,
  };
  return { meta, bands: bandsU8, scalars: scalU8, wave };
}
