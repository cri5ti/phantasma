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
  /** per sample: the corners as above, then the quality 0..1 */
  data: number[];
}

const STRIDE = 9;

/** a loaded file is usable (anything else in the folder is ignored) */
export const isScreenFile = (f: unknown): f is ScreenFile => {
  const x = f as ScreenFile | null;
  return !!x && x.v === 1 && Array.isArray(x.data) && Array.isArray(x.quad) && x.quad.length === 8 && x.n > 0 && x.data.length >= x.n * STRIDE && x.dt > 0 && x.w > 0 && x.h > 0;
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

/**
 * Where the screen is at a source second, as the user placed it: `placed` are the corners (picture px, on the file's reference
 * frame) the user wants pinned: the tracked quad itself, or a refinement of it (corners dragged onto the real edges after
 * the track). A refinement is fixed in the screen's own plane, so it holds through every move of the camera.
 */
export function screenQuadAt(f: ScreenFile, placed: XY[] | null, ts: number, smooth = 0): XY[] | null {
  const now = cornersAt(f, ts, smooth).c;
  if (!placed || placed.every((p, i) => Math.abs(p[0] - f.quad[i * 2]) < 1e-6 && Math.abs(p[1] - f.quad[i * 2 + 1]) < 1e-6)) return now;
  const ref = homography4(UNIT, pairs(f.quad)), inv = ref && invert3(ref), cur = homography4(UNIT, now);
  if (!inv || !cur) return null;
  return placed.map((p) => project3(cur, project3(inv, p)));
}

/** the placed corners' plane coordinates for a picture point at a source second (the way back: a corner dragged on the frame) */
export function planePointAt(f: ScreenFile, ts: number, smooth: number, p: XY, placed: XY[] | null): XY | null {
  const now = cornersAt(f, ts, smooth).c;
  const cur = homography4(UNIT, now), inv = cur && invert3(cur);
  const ref = homography4(UNIT, pairs(f.quad));
  if (!inv || !ref) return null;
  return project3(ref, project3(inv, p));
}

/** the corners parameter: eight numbers as JSON, or none */
export function parseCorners(v: unknown): XY[] | null {
  if (typeof v !== 'string' || !v) return null;
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) && a.length === 8 && a.every(Number.isFinite) ? pairs(a) : null;
  } catch { return null; }
}
export const stringifyCorners = (c: XY[]) => JSON.stringify(c.flatMap((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]));
