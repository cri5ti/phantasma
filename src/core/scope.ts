// Waveform scopes: what level (0–255) each part of a picture has, per channel. Pure: pixels in, pictures of the scope out.
// A scope picture is 256 rows high, white at the top; red, green and blue are added, so where they agree it is white.

export const LEVELS = 256;
const INK: [number, number, number][] = [[255, 58, 48], [52, 214, 92], [66, 110, 255]];

/** how many pixels of each column have each level: [channel · level · column] */
export function waveCounts(px: Uint8ClampedArray, w: number, h: number): Uint16Array {
  const out = new Uint16Array(3 * LEVELS * w), G = LEVELS * w, B = 2 * LEVELS * w;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    out[px[i] * w + x]++;
    out[G + px[i + 1] * w + x]++;
    out[B + px[i + 2] * w + x]++;
  }
  return out;
}

/** how bright a level is drawn by its share of the column (0–1) */
const glow = (share: number, gain: number) => 1 - Math.exp(-share * gain);

const PARADE_GAP = 6;
/** a scope's width in px for a picture of w columns */
export const scopeWidth = (w: number, parade: boolean) => (parade ? 3 * w + 2 * PARADE_GAP : w);

/** the waveform as a picture (RGBA, scopeWidth × 256): the channels over each other, or side by side (parade) */
export function paintWave(counts: Uint16Array, w: number, h: number, parade: boolean, out: Uint8ClampedArray) {
  const W = scopeWidth(w, parade), lut = new Float32Array(h + 1);
  for (let n = 0; n <= h; n++) lut[n] = glow(n / h, 40);
  out.fill(0);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  for (let c = 0; c < 3; c++) {
    const [r, g, b] = INK[c], at = parade ? c * (w + PARADE_GAP) : 0;
    for (let v = 0; v < LEVELS; v++) {
      let from = (c * LEVELS + v) * w, to = ((LEVELS - 1 - v) * W + at) * 4;
      for (let x = 0; x < w; x++, from++, to += 4) {
        const n = counts[from];
        if (!n) continue;
        const k = lut[n];
        out[to] += r * k; out[to + 1] += g * k; out[to + 2] += b * k; // (clamped by the array)
      }
    }
  }
}

/** a whole picture as one column of the scope over time: RGB per level, white first */
export function timeColumn(px: Uint8ClampedArray): Uint8ClampedArray {
  const n = px.length / 4, hist = new Uint32Array(3 * LEVELS), out = new Uint8ClampedArray(LEVELS * 3);
  for (let i = 0; i < px.length; i += 4) { hist[px[i]]++; hist[LEVELS + px[i + 1]]++; hist[2 * LEVELS + px[i + 2]]++; }
  for (let c = 0; c < 3; c++) for (let v = 0; v < LEVELS; v++) {
    const k = glow(hist[c * LEVELS + v] / n, 70), to = (LEVELS - 1 - v) * 3;
    if (k) for (let j = 0; j < 3; j++) out[to + j] += INK[c][j] * k;
  }
  return out;
}

/** the columns of the scope over time for a stretch of frames a–b, in a composition of `total` */
export interface TimeGrid { step: number; /** the frame each column shows */ frames: number[]; /** the stretch they cover, in frames */ from: number; to: number }
/** A column every `step` frames, at most `max` of them (and one). The steps are powers of two and count from frame 0, not
 *  from a: scrolling keeps the columns that stay in view, and zooming in keeps every one while it adds those between. */
export function timeGrid(a: number, b: number, total: number, max: number): TimeGrid {
  const lo = Math.max(0, a), hi = Math.min(total, b);
  if (!(hi > lo)) return { step: 1, frames: [], from: 0, to: 0 };
  let step = 1;
  while ((hi - lo) / step > max) step *= 2;
  // a column stands around its frame, so that a cut is at most half a column off
  const half = step >> 1, first = Math.floor((lo + half) / step), last = Math.ceil((hi + half) / step) - 1;
  return { step, frames: Array.from({ length: last - first + 1 }, (_, i) => Math.min(total - 1, (first + i) * step)), from: first * step - half, to: (last + 1) * step - half };
}
/** the column a frame falls in (outside 0 … n-1: in none) */
export const gridColumn = (g: TimeGrid, f: number) => Math.floor((f - g.from) / g.step);

/** 0 … n-1, ends and middle first, then ever finer: a scope filled in this order shows its shape early */
export function coarseFirst(n: number): number[] {
  const out: number[] = [], seen = new Set<number>();
  const take = (i: number) => { if (i >= 0 && i < n && !seen.has(i)) { seen.add(i); out.push(i); } };
  take(0); take(n - 1);
  for (let step = Math.ceil(n / 2); ; step = Math.ceil(step / 2)) { for (let i = step; i < n; i += step) take(i); if (step <= 1) break; }
  return out;
}
