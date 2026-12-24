// The musical key of a span of the song, from its chroma (analyze/chroma.py: 12 pitch classes per frame, plus the
// frame's loudness). Krumhansl–Kessler key profiles correlated with the loudness-weighted pitch-class sum of the span;
// the best of the 24 major / minor keys wins. Pure (the editor and the server can both use it).

export interface Chroma {
  /** frames per second */
  rate: number;
  n: number;
  /** n × 12 pitch-class levels 0..1 (C, C#, … B), frame by frame */
  pc: Float32Array;
  /** n loudness weights 0..1 */
  energy: Float32Array;
}

export interface Key {
  /** "A minor", "E♭ major" */
  name: string;
  tonic: number;
  mode: 'major' | 'minor';
  /** the profile correlation of the winner, −1..1 (above ~0.75: clear; below ~0.55: a guess) */
  confidence: number;
  /** a close second (often the relative major / minor) */
  alt?: string;
}

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export const keyName = (tonic: number, mode: 'major' | 'minor') => `${(mode === 'major' ? NAMES : MINOR_NAMES)[((tonic % 12) + 12) % 12]} ${mode}`;

const b64 = (s: string): Uint8Array => {
  if (typeof atob === 'function') return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  return new Uint8Array((globalThis as any).Buffer.from(s, 'base64'));
};

/** the JSON analyze/chroma.py writes → Chroma */
export function chromaFrom(j: { rate: number; n: number; chroma: string; energy: string }): Chroma {
  const c = b64(j.chroma), e = b64(j.energy);
  const n = Math.min(j.n, Math.floor(c.length / 12), e.length);
  const pc = new Float32Array(n * 12), energy = new Float32Array(n);
  for (let i = 0; i < n * 12; i++) pc[i] = c[i] / 255;
  for (let i = 0; i < n; i++) energy[i] = e[i] / 255;
  return { rate: j.rate, n, pc, energy };
}

function corr(a: number[], b: number[]) {
  const ma = a.reduce((s, x) => s + x, 0) / a.length, mb = b.reduce((s, x) => s + x, 0) / b.length;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** the key of t0..t1 (seconds); undefined when the span is silent or too short */
export function keyOf(ch: Chroma, t0: number, t1: number): Key | undefined {
  const f0 = Math.max(0, Math.floor(t0 * ch.rate)), f1 = Math.min(ch.n, Math.ceil(t1 * ch.rate));
  if (f1 - f0 < 4) return undefined;
  const sum = new Array(12).fill(0);
  let w = 0;
  for (let f = f0; f < f1; f++) {
    const e = ch.energy[f];
    w += e;
    for (let k = 0; k < 12; k++) sum[k] += ch.pc[f * 12 + k] * e;
  }
  if (w < 1e-3) return undefined;
  const scores: { tonic: number; mode: 'major' | 'minor'; r: number }[] = [];
  for (let t = 0; t < 12; t++) {
    const rot = (p: number[]) => p.map((_, i) => p[(i - t + 12) % 12]);
    scores.push({ tonic: t, mode: 'major', r: corr(sum, rot(MAJOR)) }, { tonic: t, mode: 'minor', r: corr(sum, rot(MINOR)) });
  }
  scores.sort((a, b) => b.r - a.r);
  const [best, second] = scores;
  return {
    name: keyName(best.tonic, best.mode), tonic: best.tonic, mode: best.mode, confidence: Math.round(best.r * 100) / 100,
    ...(second && second.r > best.r - 0.06 ? { alt: keyName(second.tonic, second.mode) } : {}),
  };
}
