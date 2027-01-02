// Match areas: the grade that brings a few spots of one frame to the colours of spots in another frame (the same jacket,
// the same wall), from pairs of colours picked by hand. Where Match shot (matchShot.ts) goes by the whole picture, this
// goes by what the person says is the same thing.
//
// What it finds are settings of a Color correction: gain, offset and gamma per channel, saturation and hue. A few colours
// fit many grades, so of those it takes the one that does least harm to the rest: greys stay grey and skin stays skin unless
// a picked area says otherwise, and the picture changes no more than it has to. A jacket that is too strong a red is then
// toned down by the saturation, not by pulling the red out of everything.
import { gradeSpec } from '../comp/common';
import { gradePixels, type Rgb } from './matchShot';

export type Color = [number, number, number];
/** a spot of the frame to correct, and what it should look like (r, g, b in 0..1, as on screen) */
export interface ColorPair { from: Color; to: Color }

// ---- the areas, as they are kept on the effect (its `areas` setting) --------------------------------------------------

/** a circle on the frame: its centre as a share of the width and the height, its radius as a share of the height */
export interface Spot { x: number; y: number; r: number }
/** the same thing in both frames. `t`: seconds into the clip; `c`: the circle's colour there — the reference as it is shown, the
 *  clip to correct without this correction */
export interface AreaPair { ref: Spot & { clip: string; t: number; c: Color }; own: Spot & { t: number; c: Color } }
/** `light` false: each area keeps its own brightness */
export interface Areas { light: boolean; pairs: AreaPair[] }

/** an area picked in one of the two frames, before its counterpart in the other */
export interface FirstArea extends Spot { side: 'ref' | 'own'; clip: string; t: number; c: Color }

/** the areas an effect was matched by, or null when it wasn't (or they can't be read) */
export function readAreas(raw: unknown): Areas | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const a = JSON.parse(raw), num = (...v: unknown[]) => v.every((x) => typeof x === 'number' && Number.isFinite(x));
    const ok = (p: any, ref: boolean) => p && num(p.x, p.y, p.r, p.t) && Array.isArray(p.c) && p.c.length === 3 && num(...p.c) && (!ref || typeof p.clip === 'string');
    const pairs = (Array.isArray(a?.pairs) ? a.pairs : []).filter((p: any) => ok(p?.ref, true) && ok(p?.own, false)) as AreaPair[];
    return pairs.length ? { light: a.light !== false, pairs } : null;
  } catch { return null; }
}
export const writeAreas = (a: Areas) => JSON.stringify(a, (_, v) => (typeof v === 'number' ? +v.toFixed(4) : v));

/** the mean colour inside a circle of a picture (the part of it that is in the picture), or null when nothing is there */
export function spotColor(img: { data: ArrayLike<number>; width: number; height: number }, s: Spot): Color | null {
  const { data, width: w, height: h } = img, cx = s.x * w, cy = s.y * h, r = Math.max(s.r * h, 0.75), sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(h, cy + r); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(w, cx + r); x++) {
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r * r) continue;
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) sum[c] += data[i + c];
      n++;
    }
  }
  return n ? (sum.map((v) => v / n / 255) as Color) : null;
}

// ---- the fit ----------------------------------------------------------------------------------------------------------

/** sRGB (0..1) → OKLab: distances in it are about as large as they look */
export function okLab(r: number, g: number, b: number): Color {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/** how far apart two colours look, in steps of about the smallest difference one can see side by side */
export const colorGap = (a: Color, b: Color): number => labGap(okLab(...a), okLab(...b));
const labGap = (p: Color, q: Color) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 50;
/** what an area should become (OKLab): the other one's colour, or its hue and saturation at the brightness this one has */
function aimOf(p: ColorPair, light: boolean): Color {
  const to = okLab(...p.to);
  if (light) return to;
  const own = okLab(...p.from)[0], k = own / Math.max(to[0], 0.05);
  return [own, to[1] * k, to[2] * k];
}
/** how far an area that looks like `now` is from what it should become */
export const areaGap = (now: Color, p: ColorPair, light: boolean): number => labGap(okLab(...now), aimOf(p, light));

/** the wheels it turns: where each starts, how far a unit step goes, and its limits. (Little room below for the offset: it cuts off
 *  the channels a strong dark colour has least of, which shows as specks.) */
const WHEELS = [{ key: 'Gain', neutral: 1, unit: 0.3, min: 0.2, max: 2 }, { key: 'Off', neutral: 0, unit: 0.1, min: -0.03, max: 0.2 }, { key: 'Gamma', neutral: 1, unit: 0.3, min: 0.4, max: 2.2 }];
const SAT = { unit: 0.4, min: 0, max: 2.5 }, HUE = { unit: 12, min: -45, max: 45 };
/** the settings fitAreas may set (neutral ones it leaves out) */
export const FIT_KEYS = [...WHEELS.flatMap((w) => ['R', 'G', 'B'].map((c) => `g${c}${w.key}`)), 'gSat', 'gHue'];
/** the unknowns: each wheel's ring (all three channels together) and its colour (red and blue, green going the other way), then
 *  saturation and hue */
const P = WHEELS.length * 3 + 2;
const between = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
function settings(x: number[]): Record<string, number> {
  const out: Record<string, number> = {};
  WHEELS.forEach((w, i) => {
    const [ring, red, blue] = x.slice(i * 3, i * 3 + 3);
    [red, -(red + blue) / 2, blue].forEach((v, c) => { out[`g${'RGB'[c]}${w.key}`] = between(w.neutral + (ring + v) * w.unit, w.min, w.max); });
  });
  out.gSat = between(1 + x[P - 2] * SAT.unit, SAT.min, SAT.max);
  out.gHue = between(x[P - 1] * HUE.unit, HUE.min, HUE.max);
  return out;
}
/** how much these count beside a miss on the colour of an area: one on its brightness (the light differs from shot to shot, the
 *  jacket doesn't), a change to the rest of the picture, a tint on a grey or on skin, a change of their brightness, a setting away
 *  from neutral, and a wheel pushed towards a colour */
const BRIGHT = 0.35, REST = 0.1, TINT = 0.5, LIGHT = 0.06, SHY = 0.01, PUSH = 0.025;
/** how near a colour is to one of the picked ones (1 = the same tint, 0 = a clearly different one): there, the picked one decides */
const near = (c: Color, picked: Color[]) => Math.max(...picked.map((p) => Math.exp(-(((c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2) / 0.035 ** 2))));
const shy = Array.from({ length: P }, (_, i) => (i < WHEELS.length * 3 && i % 3 ? PUSH : SHY));
/** greys from dark to light, and skin from deep to fair */
const KEPT: Color[] = [[0.08, 0.08, 0.08], [0.2, 0.2, 0.2], [0.35, 0.35, 0.35], [0.5, 0.5, 0.5], [0.7, 0.7, 0.7], [0.9, 0.9, 0.9], [0.33, 0.22, 0.17], [0.5, 0.35, 0.29], [0.68, 0.5, 0.42], [0.85, 0.68, 0.59]];

/** solve A·x = b (small, positive definite) */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = i + 1; r < n; r++) { const k = M[r][i] / (M[i][i] || 1e-12); for (let c = i; c <= n; c++) M[r][c] -= k * M[i][c]; }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) x[i] = (M[i][n] - M[i].slice(i + 1, n).reduce((s, v, j) => s + v * x[i + 1 + j], 0)) / (M[i][i] || 1e-12);
  return x;
}

/** colours through a Color correction with these settings */
export function gradeColors(px: Rgb, params: Record<string, number>): Rgb {
  const spec = gradeSpec(params);
  return spec ? gradePixels(px, [spec]) : px;
}

/**
 * The Color correction settings (neutral ones left out) that bring every `from` as close to its `to` as one grade can.
 * `rest`: pixels of the whole frame to correct (a few hundred), which should change as little as possible.
 * `light` false: the colours only; each area keeps its own brightness, and takes the hue and the saturation of the other.
 */
export function fitAreas(pairs: ColorPair[], rest: Rgb, light = true): Record<string, number> {
  if (!pairs.length) return {};
  const N = pairs.length, G = KEPT.length, K = rest.length / 3, all = N + G + K, px = new Float32Array(all * 3);
  [...pairs.map((p) => p.from), ...KEPT].forEach((c, i) => px.set(c, i * 3));
  px.set(rest, (N + G) * 3);
  const want = pairs.map((p) => aimOf(p, light));
  for (let i = N; i < all; i++) want.push(okLab(px[i * 3], px[i * 3 + 1], px[i * 3 + 2]));
  /** the weights of a colour's brightness and of its tint */
  const picked = pairs.map((p) => okLab(...p.from));
  const weight = want.map((c, i) => (i < N ? [BRIGHT, 1] : i < N + G ? [LIGHT, TINT] : [REST, REST]).map((w) => (i < N ? w / Math.sqrt(N) : (w * (1 - near(c, picked))) / Math.sqrt(i < N + G ? G : K))));
  /** what is off: each area (L, a, b), the rest of the picture, and the settings themselves */
  const off = (x: number[]): Float64Array => {
    const out = gradeColors(px, settings(x)), r = new Float64Array(all * 3 + P);
    for (let i = 0; i < all; i++) {
      const c = okLab(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]);
      for (let j = 0; j < 3; j++) r[i * 3 + j] = (c[j] - want[i][j]) * weight[i][j ? 1 : 0];
    }
    for (let i = 0; i < P; i++) r[all * 3 + i] = x[i] * shy[i];
    return r;
  };
  const sum = (r: Float64Array) => r.reduce((s, v) => s + v * v, 0);
  // Levenberg–Marquardt: downhill along the slope of every setting at once, in shorter steps when one overshoots
  let x = new Array<number>(P).fill(0), r = off(x), err = sum(r), damp = 1e-3;
  for (let it = 0; it < 40; it++) {
    const J = x.map((_, i) => { const y = [...x]; y[i] += 0.02; const q = off(y); return q.map((v, k) => (v - r[k]) / 0.02); });
    const A = J.map((a) => J.map((b) => a.reduce((s, v, k) => s + v * b[k], 0))), g = J.map((a) => -a.reduce((s, v, k) => s + v * r[k], 0));
    let better = false;
    for (let t = 0; t < 8 && !better; t++) {
      const d = solve(A.map((row, i) => row.map((v, j) => (i === j ? v * (1 + damp) + 1e-9 : v))), g), y = x.map((v, i) => v + d[i]), q = off(y), e = sum(q);
      if (e < err) { better = true; const gain = (err - e) / err; x = y; r = q; err = e; damp = Math.max(1e-7, damp / 5); if (gain < 1e-4) return rounded(settings(x)); } else damp *= 6;
    }
    if (!better) break;
  }
  return rounded(settings(x));
}

/** without the settings that do next to nothing */
const rounded = (s: Record<string, number>) => Object.fromEntries(Object.entries(s).flatMap(([k, v]) => {
  const hue = k === 'gHue', still = hue || /Off$/.test(k) ? 0 : 1;
  return Math.abs(v - still) < (hue ? 0.15 : 0.003) ? [] : [[k, +v.toFixed(hue ? 1 : 3)]];
}));
