// Match shot: grade a clip so it looks like another one (DaVinci's "Shot Match"), from pictures of both.
//
// What it finds is a primary grade in the clip's own Color correction, nothing hidden:
//   · Gain, Offset and Gamma — per channel `out = clamp(offset + gain · in) ^ (1 / gamma)`, the curve that carries the colour cast, the
//     black and white points and the midtones, fitted to the pairs (a pixel's rank in the clip → the value at the same
//     rank in the reference). A rank match is blind to where things are in the picture, so two shots of different
//     compositions of one scene match fine.
//   · Saturation — what is left of the colour strength once the curves are in.
// Everything works on the encoded (sRGB) values, the space the colour effects work in (the SVG filter is sRGB).
import type { GradeSpec } from '../comp/common';

/** interleaved r, g, b in 0..1 */
export type Rgb = Float32Array;

/** lift: added to the whole channel (the Offset wheel) */
export interface ChannelFit { gain: number; lift: number; gamma: number }

export interface Match {
  /** red, green, blue */
  channels: [ChannelFit, ChannelFit, ChannelFit];
  sat: number;
  /** mean distance of the clip's tones from the reference's, in % of the range: before and after the grade */
  before: number;
  after: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const LUMA = [0.2126, 0.7152, 0.0722];

// ---- the pictures ------------------------------------------------------------------------------------------------

/** the pixels of a picture that count: transparent ones and black bars (letterbox, pillarbox) left out */
export function picturePixels(img: { data: ArrayLike<number>; width: number; height: number }): Rgb {
  const { data, width: w, height: h } = img;
  const dark = (x: number, y: number) => { const i = (y * w + x) * 4; return data[i + 3] < 128 || Math.max(data[i], data[i + 1], data[i + 2]) <= 8; };
  const rowDark = (y: number) => { for (let x = 0; x < w; x++) if (!dark(x, y)) return false; return true; };
  const colDark = (x: number, y0: number, y1: number) => { for (let y = y0; y < y1; y++) if (!dark(x, y)) return false; return true; };
  let y0 = 0, y1 = h, x0 = 0, x1 = w;
  while (y0 < y1 - 1 && rowDark(y0)) y0++;
  while (y1 > y0 + 1 && rowDark(y1 - 1)) y1--;
  while (x0 < x1 - 1 && colDark(x0, y0, y1)) x0++;
  while (x1 > x0 + 1 && colDark(x1 - 1, y0, y1)) x1--;
  const out: number[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 128) continue;
      out.push(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    }
  }
  return Float32Array.from(out);
}

/** a colour through a transfer table per channel, in place */
function through(c: number[], tab: number[][]) {
  for (let ch = 0; ch < 3; ch++) {
    const v = tab[ch], x = clamp(c[ch], 0, 1) * (v.length - 1), j = Math.min(v.length - 2, Math.floor(x));
    c[ch] = v[j] + (x - j) * (v[j + 1] - v[j]);
  }
}

/** the pixels run through colour effects (the same maths as the SVG filter and the GPU: curves, hue / saturation, vibrance, tones) */
export function gradePixels(px: Rgb, specs: GradeSpec[]): Rgb {
  if (!specs.length) return px;
  const out = new Float32Array(px.length);
  const c = [0, 0, 0];
  const tabs = specs.map((s) => s.tables?.map((t) => t.split(' ').map(Number)) ?? null);
  const posts = specs.map((s) => s.post?.map((t) => t.split(' ').map(Number)) ?? null);
  const mats = specs.map((s) => s.matrix?.trim().split(/\s+/).map(Number) ?? null);
  for (let i = 0; i < px.length; i += 3) {
    c[0] = px[i]; c[1] = px[i + 1]; c[2] = px[i + 2];
    specs.forEach((s, k) => {
      const tab = tabs[k], m = mats[k];
      if (tab) through(c, tab);
      if (m) {
        const [r, g, b] = c;
        for (let ch = 0; ch < 3; ch++) c[ch] = clamp(m[ch * 5] * r + m[ch * 5 + 1] * g + m[ch * 5 + 2] * b + m[ch * 5 + 4], 0, 1);
      }
      if (s.vibrance) {
        const s2 = s.vibrance > 0 ? 2.2 : 0;
        const l = 0.213 * c[0] + 0.715 * c[1] + 0.072 * c[2];
        const chroma = Math.max(...c) - Math.min(...c);
        const w = clamp(Math.abs(s.vibrance) * (1 - chroma), 0, 1);
        for (let ch = 0; ch < 3; ch++) c[ch] += (clamp(l + s2 * (c[ch] - l), 0, 1) - c[ch]) * w;
      }
      if (posts[k]) through(c, posts[k]!);
    });
    out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2];
  }
  return out;
}

// ---- the fit -----------------------------------------------------------------------------------------------------

const Q = 48;

/** the values at Q evenly spread ranks of one channel (the extremes, a few stray pixels, left out) */
function ranks(px: Rgb, ch: number): number[] {
  const v = new Float32Array(px.length / 3);
  for (let i = 0; i < v.length; i++) v[i] = px[i * 3 + ch];
  v.sort();
  return Array.from({ length: Q }, (_, i) => v[Math.min(v.length - 1, Math.round((0.01 + (0.98 * i) / (Q - 1)) * (v.length - 1)))]);
}

const curve = (x: number, f: ChannelFit) => Math.pow(clamp(f.lift + f.gain * x, 0, 1), 1 / f.gamma);
const rangeOf = (f: ChannelFit): ChannelFit => ({ gain: clamp(f.gain, 0, 2), lift: clamp(f.lift, -0.5, 0.5), gamma: clamp(f.gamma, 0.2, 3) });

function fitChannel(x: number[], y: number[]): { fit: ChannelFit; err: number; before: number } {
  // squared error of the ranks, plus a little for a bent curve or a raised black: of the curves that fit about equally
  // (a picture of a few flat tones fits many) the gentlest wins
  const err = (f: ChannelFit) => {
    let s = 0;
    for (let i = 0; i < Q; i++) s += (curve(x[i], f) - y[i]) ** 2;
    return s / Q + 3e-4 * (Math.log(f.gamma) ** 2 + f.lift ** 2);
  };
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  const mx = mean(x), vx = mean(x.map((v) => (v - mx) ** 2));
  // the start: for each gamma, the straight line through the ranks seen through it (least squares), the best of them
  let best: ChannelFit = { gain: 1, lift: 0, gamma: 1 }, bestErr = Infinity;
  for (let k = 0; k < 64; k++) {
    const gamma = 0.25 * Math.pow(12, k / 63);
    const yg = y.map((v) => Math.pow(v, gamma)), my = mean(yg);
    const gain = vx > 1e-6 ? clamp(mean(x.map((v, i) => (v - mx) * (yg[i] - my))) / vx, 0, 2) : 1;
    const f = rangeOf({ gain, lift: my - gain * mx, gamma });
    const e = err(f);
    if (e < bestErr) { bestErr = e; best = f; }
  }
  // then straight on the real error: a pattern search that halves its steps when nothing improves
  const step = { gain: 0.05, lift: 0.02, gamma: 0.05 * best.gamma };
  for (let it = 0; it < 120 && step.gain > 1e-4; it++) {
    let moved = false;
    for (const k of ['gain', 'lift', 'gamma'] as const) {
      for (const d of [1, -1]) {
        const f = rangeOf({ ...best, [k]: best[k] + d * step[k] });
        const e = err(f);
        if (e < bestErr - 1e-12) { bestErr = e; best = f; moved = true; break; }
      }
    }
    if (!moved) { step.gain /= 2; step.lift /= 2; step.gamma /= 2; }
  }
  const before = mean(x.map((v, i) => Math.abs(v - y[i])));
  return { fit: best, err: mean(x.map((v, i) => Math.abs(curve(v, best) - y[i]))), before };
}

/** how strongly a picture's colours leave grey: the mean distance of a pixel from its own luma */
function chroma(px: Rgb): number {
  let s = 0;
  for (let i = 0; i < px.length; i += 3) {
    const l = LUMA[0] * px[i] + LUMA[1] * px[i + 1] + LUMA[2] * px[i + 2];
    s += Math.hypot(px[i] - l, px[i + 1] - l, px[i + 2] - l);
  }
  return s / (px.length / 3);
}

/** saturation s as Color correction applies it: each pixel moves from its luma by s */
function saturate(px: Rgb, s: number): Rgb {
  const out = new Float32Array(px.length);
  for (let i = 0; i < px.length; i += 3) {
    const l = LUMA[0] * px[i] + LUMA[1] * px[i + 1] + LUMA[2] * px[i + 2];
    for (let c = 0; c < 3; c++) out[i + c] = clamp(l + s * (px[i + c] - l), 0, 1);
  }
  return out;
}

/** the grade that makes `src` look like `ref` (pixels of each, `picturePixels`); null when either has none */
export function fitMatch(src: Rgb, ref: Rgb): Match | null {
  if (src.length < 3 * 16 || ref.length < 3 * 16) return null;
  const fits = [0, 1, 2].map((c) => fitChannel(ranks(src, c), ranks(ref, c)));
  const channels = fits.map((f) => f.fit) as Match['channels'];
  // saturation: what is still missing in the colour strength once the curves are in
  const curved = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) curved[i] = curve(src[i], channels[i % 3]);
  const want = chroma(ref);
  let sat = 1;
  for (let it = 0; it < 8; it++) {
    const got = chroma(saturate(curved, sat));
    if (got < 1e-4) break;
    sat = clamp(sat * (want / got) ** 0.8, 0, 3);
  }
  if (Math.abs(sat - 1) < 0.01) sat = 1;
  const pct = (a: number[]) => Math.round((100 * a.reduce((s, v) => s + v, 0)) / a.length * 10) / 10;
  return { channels, sat: Math.round(sat * 1000) / 1000, before: pct(fits.map((f) => f.before)), after: pct(fits.map((f) => f.err)) };
}

/** the Color correction settings for a match (neutral values left out) */
export function matchParams(m: Match): Record<string, number> {
  const out: Record<string, number> = {};
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  (['R', 'G', 'B'] as const).forEach((n, i) => {
    const f = m.channels[i];
    if (Math.abs(f.gain - 1) > 0.002) out[`g${n}Gain`] = r3(f.gain);
    if (Math.abs(f.lift) > 0.001) out[`g${n}Off`] = r3(f.lift);
    if (Math.abs(f.gamma - 1) > 0.002) out[`g${n}Gamma`] = r3(f.gamma);
  });
  if (m.sat !== 1) out.gSat = m.sat;
  return out;
}
