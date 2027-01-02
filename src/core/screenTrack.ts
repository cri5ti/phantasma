// Screen tracking, the math: the analysis file (analyze/track_screen.py: the four corners of a screen on every frame of
// some footage), reading it at a time, and moving a placed quad through it. What the Screen pin effect is and how it reads
// the project lives in comp/effects/screen.ts.
import { invert3, project3, type Mat3, type XY } from './xform';

/** analyze/track_screen.py's result */
export interface ScreenFile {
  v: 1;
  /** the picture's size (px) */
  w: number; h: number;
  fps: number;
  /** source second of the first sample, and the step between samples */
  t0: number; dt: number; n: number;
  /** source second the screen was placed on (the whole screen shows there) */
  ref: number;
  /** the screen's corners on that frame: TL TR BR BL as x, y (picture px) */
  quad: number[];
  /** the screen's own edges on that frame, as corners: measured when the screen is one flat colour */
  edge?: number[];
  /** per sample: the corners as above, then the quality 0..1 */
  data: number[];
}

const STRIDE = 9;

/** a loaded file is usable (anything else in the folder is ignored) */
export const isScreenFile = (f: unknown): f is ScreenFile => {
  const x = f as ScreenFile | null;
  return !!x && x.v === 1 && Array.isArray(x.data) && Array.isArray(x.quad) && x.quad.length === 8 && x.n > 0 && x.data.length >= x.n * STRIDE && x.dt > 0 && x.w > 0 && x.h > 0 && (x.edge === undefined || (Array.isArray(x.edge) && x.edge.length === 8));
};

const UNIT: XY[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
const pairs = (a: ArrayLike<number>, o = 0): XY[] => [0, 1, 2, 3].map((i) => [a[o + i * 2], a[o + i * 2 + 1]] as XY);

/** the homography taking four points to four others (null when they are degenerate) */
export function homography4(src: XY[], dst: XY[]): Mat3 | null {
  // 8 unknowns (h33 = 1): for each pair two rows of A·h = b, solved by Gaussian elimination with pivoting
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const k = A[r][c] / A[c][c];
      if (k) for (let j = c; j < 9; j++) A[r][j] -= k * A[c][j];
    }
  }
  return [...A.map((row, i) => row[8] / row[i]), 1] as Mat3;
}

/** the corners at a source second: linear between samples, held before the first and after the last. `smooth` (frames, 0 = as measured) averages the frames around it, nearer and surer ones counting more; the reference frame stays as placed */
export function cornersAt(f: ScreenFile, ts: number, smooth = 0): { c: XY[]; q: number } {
  const x = Math.min(f.n - 1, Math.max(0, (ts - f.t0) / f.dt));
  const d = f.data;
  const raw = (x: number) => {
    const i = Math.floor(x), j = Math.min(f.n - 1, i + 1), k = x - i;
    const c = new Array<number>(8);
    for (let n = 0; n < 8; n++) c[n] = d[i * STRIDE + n] + (d[j * STRIDE + n] - d[i * STRIDE + n]) * k;
    return { c, q: k < 1e-8 ? d[i * STRIDE + 8] : Math.min(d[i * STRIDE + 8], d[j * STRIDE + 8]) };
  };
  const R = Math.floor(smooth);
  if (!(smooth > 0) || R < 1) { const r = raw(x); return { c: pairs(r.c), q: r.q }; }
  const refAt = (f.ref - f.t0) / f.dt;
  const blend = Math.min(1, Math.abs(x - refAt) / R);
  const here = raw(x);
  if (blend < 1e-8) return { c: pairs(here.c), q: here.q };
  const sigma = smooth / 2;
  let w = 0;
  const acc = new Array<number>(8).fill(0);
  for (let o = -R; o <= R; o++) {
    const u = x + o;
    if (u < 0 || u > f.n - 1) continue;
    const p = raw(u), k = Math.exp(-(o * o) / (2 * sigma * sigma)) * (0.1 + p.q);
    w += k;
    for (let n = 0; n < 8; n++) acc[n] += p.c[n] * k;
  }
  return { c: pairs(w > 0 ? acc.map((v, n) => here.c[n] + blend * (v / w - here.c[n])) : here.c), q: here.q };
}

/** the corners as the user placed them on one frame: that frame's source second, and TL TR BR BL in picture px */
export interface CornerKey { t: number; c: XY[] }

/** a placed corner set in the screen's own plane (the tracked corners are 0..1): null when the track is degenerate there */
function onPlane(f: ScreenFile, k: CornerKey, smooth: number): XY[] | null {
  const h = homography4(UNIT, cornersAt(f, frameOf(f, k), smooth).c), inv = h && invert3(h);
  return inv && k.c.map((p) => project3(inv, p));
}
/** a time stored with fewer decimals, back on the frame it was */
const onSample = (f: ScreenFile, t: number) => {
  const x = (t - f.t0) / f.dt, r = Math.round(x);
  return Math.abs(x - r) < 0.05 ? f.t0 + r * f.dt : t;
};
/** the frame a placing was made on: the one that showed at its time */
const frameOf = (f: ScreenFile, k: CornerKey) => f.t0 + Math.floor((k.t - f.t0) / f.dt + 0.05) * f.dt;

/**
 * Where the screen is at a source second. On every frame the user placed the corners on, they are exactly there, whatever the track
 * says. What a placing differs from the track by is fixed in the screen's own plane, so it holds through every move of the camera;
 * between two placed frames one passes into the other. With none placed: the track itself.
 */
export function screenQuadAt(f: ScreenFile, keys: CornerKey[], ts: number, smooth = 0): XY[] {
  const at = onSample(f, ts), now = cornersAt(f, at, smooth).c;
  if (!keys.length) return now;
  const i = keys.findIndex((k) => frameOf(f, k) > at + 1e-6);
  const a = keys[i < 0 ? keys.length - 1 : Math.max(0, i - 1)], b = i < 0 ? a : keys[i];
  const pa = onPlane(f, a, smooth), pb = a === b ? pa : onPlane(f, b, smooth), cur = homography4(UNIT, now);
  if (!pa || !pb || !cur) return now;
  const w = a === b ? 0 : Math.min(1, Math.max(0, (at - frameOf(f, a)) / (frameOf(f, b) - frameOf(f, a))));
  return pa.map((p, n) => project3(cur, [p[0] + (pb[n][0] - p[0]) * w, p[1] + (pb[n][1] - p[1]) * w]));
}

/** the screen's own edges at a source second, when the track measured them (a screen of one flat colour) */
export function edgesAt(f: ScreenFile, ts: number, smooth = 0): XY[] | null {
  return f.edge ? screenQuadAt(f, [{ t: f.ref, c: pairs(f.edge) }], ts, smooth) : null;
}

/** the corners parameter: a list of placed frames as JSON, each [source second, eight numbers]. Eight numbers alone are one placed
 *  frame, at `ref` */
export function parseCorners(v: unknown, ref: unknown = 0): CornerKey[] {
  if (typeof v !== 'string' || !v) return [];
  try {
    const a = JSON.parse(v);
    if (!Array.isArray(a)) return [];
    if (a.length === 8 && a.every(Number.isFinite)) return [{ t: Number(ref) || 0, c: pairs(a) }];
    return a.filter((k) => Array.isArray(k) && k.length === 9 && k.every(Number.isFinite)).map((k) => ({ t: k[0], c: pairs(k, 1) })).sort((x, y) => x.t - y.t);
  } catch { return []; }
}
const to = (n: number, d: number) => Math.round(n * d) / d;
export const stringifyCorners = (keys: CornerKey[]) => JSON.stringify([...keys].sort((a, b) => a.t - b.t).map((k) => [to(k.t, 1e5), ...k.c.flatMap((p) => [to(p[0], 100), to(p[1], 100)])]));

/** the placed frames with one put in, in place of what was placed on that frame (`near`: s) */
export const withKey = (keys: CornerKey[], key: CornerKey, near: number) => [...keys.filter((k) => Math.abs(k.t - key.t) >= near), key].sort((a, b) => a.t - b.t);
