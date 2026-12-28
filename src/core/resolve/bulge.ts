// The bulge of a picture's lens: straight edges of the scene are arcs on the picture, more so the farther they run from its middle. One
// number says it all: how far the picture's corners are drawn in towards the middle, as a share of the way there (0.03: a wide lens;
// below 0 they are pushed out, as a long one may do). The solver never meets it: `straight` puts every mark where a lens without
// bulge would have it, and `bent` puts what the scene says back onto the picture. It is typed, or read off lines pulled onto the edges they
// should lie on (`Shot.bows`). Pure.
//
// The model is the division one (Fitzgibbon 2001): exact both ways, and a straight line comes out as an arc of a circle.
import type { Bow, Pt, Shot } from './types';

export const BULGE = { min: -0.15, max: 0.3 };
export type Size = Pick<Shot, 'w' | 'h'>;
/** the middle to a corner, squared, in picture widths */
const far2 = (s: Size) => (1 + (s.h / s.w) ** 2) / 4;

/** places from the picture's middle, in its widths: on the picture → through a lens without bulge */
export function straight([x, y]: Pt, s: Size, b: number): Pt {
  if (!b) return [x, y];
  const k = 1 / Math.max(0.15, 1 - (b * (x * x + y * y)) / far2(s));
  return [x * k, y * k];
}
/** …and back */
export function bent([x, y]: Pt, s: Size, b: number): Pt {
  if (!b) return [x, y];
  const k = 2 / (1 + Math.sqrt(Math.max(0, 1 + (4 * b * (x * x + y * y)) / far2(s))));
  return [x * k, y * k];
}
const inn = (m: Pt, s: Size): Pt => [m[0] - 0.5, ((m[1] - 0.5) * s.h) / s.w];
const out = (p: Pt, s: Size): Pt => [p[0] + 0.5, (p[1] * s.w) / s.h + 0.5];
/** the same for places on the picture (0…1 from its top left) */
export const unbend = (m: Pt, s: Size, b: number): Pt => (b ? out(straight(inn(m, s), s, b), s) : m);
export const bend = (m: Pt, s: Size, b: number): Pt => (b ? out(bent(inn(m, s), s, b), s) : m);

/** a straight edge of the scene between two places on the picture, as the lens draws it: `n` steps, ends included */
export function arcOf(a: Pt, c: Pt, s: Size, b: number, n = 24): Pt[] {
  if (!b) return [a, c];
  const p = straight(inn(a, s), s, b), q = straight(inn(c, s), s, b), pts: Pt[] = [a];
  for (let i = 1; i < n; i++) { const t = i / n; pts.push(out(bent([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], s, b), s)); }
  pts.push(c);
  return pts;
}

/** how far a place is beside the edge between two others, in picture widths, for a bulge (signed) */
function beside(a: Pt, c: Pt, at: Pt, s: Size, b: number): number {
  const p = straight(inn(a, s), s, b), q = straight(inn(c, s), s, b), m = inn(at, s), r = straight(m, s, b);
  const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-9, k = Math.hypot(m[0], m[1]) / (Math.hypot(r[0], r[1]) || 1e-9);
  return (((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / l) * (k || 1);
}
/** how much a tenth of bulge would bend the edge between two places, in picture widths: next to nothing for one through the middle */
export function bends(a: Pt, c: Pt, s: Size): number {
  const pts = arcOf(a, c, s, 0.1, 8);
  return Math.max(...pts.map((p) => Math.abs(beside(a, c, p, s, 0))));
}
/** an edge that bends less than this says nothing about the lens */
export const TELLS = 0.002;

export const sameEdge = (w: { a: string; b: string }, a: string, b: string) => (w.a === a && w.b === b) || (w.a === b && w.b === a);
type Bowed = Size & Pick<Shot, 'marks' | 'bulge' | 'bows'>;
/** the pulled lines that say something: both their ends are still marked */
export const bowsOf = (s: Bowed): Bow[] => (s.bows ?? []).filter((w) => s.marks[w.a] && s.marks[w.b]);
/** how far a pulled line passes from where it was pulled to, in % of the picture's width */
export const missOf = (s: Bowed, w: Bow): number => 100 * Math.abs(beside(s.marks[w.a], s.marks[w.b], w.at, s, bulgeOf(s)));

const memo = new WeakMap<object, { key: number[]; b: number }>();
/** a picture's bulge: as typed, or the one that lays the pulled lines where they were pulled to */
export function bulgeOf(s: Bowed): number {
  if (s.bulge !== undefined) return s.bulge;
  if (!s.bows?.length) return 0;
  const bows = bowsOf(s);
  if (!bows.length) return 0;
  // (kept by what it was worked out from: a scene being edited is changed in place)
  const key = [s.w, s.h, ...bows.flatMap((w) => [...s.marks[w.a], ...s.marks[w.b], ...w.at])], had = memo.get(s);
  if (had && had.key.length === key.length && had.key.every((v, i) => v === key[i])) return had.b;
  // (a line that hardly bends asks for a wild bulge at the slightest slip: a little is held against each)
  const cost = (b: number) => bows.reduce((t, w) => t + beside(s.marks[w.a], s.marks[w.b], w.at, s, b) ** 2, (0.002 * b) ** 2);
  const N = 45, step = (BULGE.max - BULGE.min) / N;
  let at = 0, least = Infinity;
  for (let i = 0; i <= N; i++) { const b = BULGE.min + i * step, c = cost(b); if (c < least) { least = c; at = b; } }
  let lo = Math.max(BULGE.min, at - step), hi = Math.min(BULGE.max, at + step);
  for (let i = 0; i < 28; i++) { const l = hi - (hi - lo) * 0.618034, h = lo + (hi - lo) * 0.618034; if (cost(l) < cost(h)) hi = h; else lo = l; }
  const b = (lo + hi) / 2;
  memo.set(s, { key, b });
  return b;
}
