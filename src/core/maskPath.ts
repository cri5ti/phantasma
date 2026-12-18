// Path mask geometry: points with optional bézier handles (types.ts MaskPoint), cleaned from whatever a project holds,
// walked into polylines (for hit tests), split, and moved between the clip's space and the canvas.
import { baseAt, fmtVec, isAnimated, parseVec } from './params';
import type { MaskPoint, MaskShape, ParamMap } from './types';

export type Pt = [number, number];
const num = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const vec = (v: unknown): Pt | undefined => (Array.isArray(v) && num(v[0]) && num(v[1]) && (v[0] || v[1]) ? [v[0], v[1]] : undefined);

/** the points of a shape, whatever is stored: {x, y, i?, o?} or a bare [x, y]; anything unusable is dropped */
export function cleanPts(raw: unknown): MaskPoint[] {
  if (!Array.isArray(raw)) return [];
  const out: MaskPoint[] = [];
  for (const p of raw) {
    if (Array.isArray(p)) {
      if (num(p[0]) && num(p[1])) out.push({ x: p[0], y: p[1] });
    } else if (p && typeof p === 'object' && num((p as MaskPoint).x) && num((p as MaskPoint).y)) {
      const q = p as MaskPoint, pt: MaskPoint = { x: q.x, y: q.y };
      const i = vec(q.i), o = vec(q.o);
      if (i) pt.i = i;
      if (o) pt.o = o;
      out.push(pt);
    }
  }
  return out;
}

/** does the segment leaving point `a` for `b` bend? */
export const curved = (a: MaskPoint, b: MaskPoint) => !!(a.o || b.i);

/** the four bézier points of the segment a → b */
const bez = (a: MaskPoint, b: MaskPoint): [Pt, Pt, Pt, Pt] => [[a.x, a.y], [a.x + (a.o?.[0] ?? 0), a.y + (a.o?.[1] ?? 0)], [b.x + (b.i?.[0] ?? 0), b.y + (b.i?.[1] ?? 0)], [b.x, b.y]];
const mix = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** the path as a canvas path (ctx's transform applies), closed */
export function tracePath(ctx: Pick<CanvasRenderingContext2D, 'beginPath' | 'moveTo' | 'lineTo' | 'bezierCurveTo' | 'closePath'>, pts: MaskPoint[]) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (curved(a, b)) {
      const [, c1, c2] = bez(a, b);
      ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], b.x, b.y);
    } else ctx.lineTo(b.x, b.y);
  }
  ctx.closePath();
}

/** the path as SVG path data, each point passed through `map` (stage / camera space); open: not joined back to the first */
export function svgPath(pts: MaskPoint[], closed: boolean, map: (p: Pt) => Pt): string {
  if (!pts.length) return '';
  const [x0, y0] = map([pts[0].x, pts[0].y]);
  let d = `M${x0},${y0}`;
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) d += seg(pts[i], pts[(i + 1) % pts.length], map);
  return d + (closed ? 'Z' : '');
}
function seg(a: MaskPoint, b: MaskPoint, map: (p: Pt) => Pt): string {
  if (!curved(a, b)) { const [x, y] = map([b.x, b.y]); return `L${x},${y}`; }
  const [, c1, c2, e] = bez(a, b);
  const [x1, y1] = map(c1), [x2, y2] = map(c2), [x, y] = map(e);
  return `C${x1},${y1} ${x2},${y2} ${x},${y}`;
}

/** the path walked into straight pieces: each piece says which segment it is on and where (0…1) along it */
export interface Piece { a: Pt; b: Pt; seg: number; t0: number; t1: number }
export function flatten(pts: MaskPoint[], steps = 16): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const n = curved(a, b) ? steps : 1;
    const [p0, p1, p2, p3] = bez(a, b);
    let prev = p0;
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      const q: Pt = n === 1 ? p3 : [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
      out.push({ a: prev, b: q, seg: i, t0: (k - 1) / n, t1: t });
      prev = q;
    }
  }
  return out;
}

/** the corners of the flattened path (for inside tests) */
export const outline = (pts: MaskPoint[]): Pt[] => flatten(pts).map((p) => p.a);

/** a new point on segment `seg` at `t` (the curve keeps its shape); returns it with the neighbours' handles trimmed */
export function splitAt(pts: MaskPoint[], seg: number, t: number): MaskPoint[] {
  const n = pts.length, a = { ...pts[seg] }, b = { ...pts[(seg + 1) % n] };
  let mid: MaskPoint;
  if (!curved(a, b)) {
    const m = mix([a.x, a.y], [b.x, b.y], t);
    mid = { x: m[0], y: m[1] };
  } else {
    const [p0, p1, p2, p3] = bez(a, b);
    const q0 = mix(p0, p1, t), q1 = mix(p1, p2, t), q2 = mix(p2, p3, t), r0 = mix(q0, q1, t), r1 = mix(q1, q2, t), s = mix(r0, r1, t);
    const rel = (v: Pt, o: Pt): Pt | undefined => (Math.abs(v[0] - o[0]) < 1e-6 && Math.abs(v[1] - o[1]) < 1e-6 ? undefined : [v[0] - o[0], v[1] - o[1]]);
    mid = { x: s[0], y: s[1] };
    const mi = rel(r0, s), mo = rel(r1, s), ao = rel(q0, p0), bi = rel(q2, p3);
    if (mi) mid.i = mi;
    if (mo) mid.o = mo;
    if (ao) a.o = ao; else delete a.o;
    if (bi) b.i = bi; else delete b.i;
  }
  const out = pts.map((p) => ({ ...p }));
  out[seg] = a;
  out[(seg + 1) % n] = b;
  out.splice(seg + 1, 0, mid);
  return out;
}

/** smooth handles for point i: along the line between its neighbours, a third of the way to each */
export function smoothHandles(pts: MaskPoint[], i: number): Pick<MaskPoint, 'i' | 'o'> {
  const n = pts.length, p = pts[i], a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const lo = Math.hypot(b.x - p.x, b.y - p.y) / 3, li = Math.hypot(p.x - a.x, p.y - a.y) / 3;
  const r = (n: number) => Math.round(n * 10) / 10;
  return { i: [r(-ux * li), r(-uy * li)], o: [r(ux * lo), r(uy * lo)] };
}

/** the same path through a 2D matrix (points move; handles are offsets, so only turn / scale) */
export function transformPts(pts: MaskPoint[], m: { a: number; b: number; c: number; d: number; e: number; f: number }): MaskPoint[] {
  const lin = (v?: Pt): Pt | undefined => (v ? [m.a * v[0] + m.c * v[1], m.b * v[0] + m.d * v[1]] : undefined);
  return pts.map((p) => {
    const q: MaskPoint = { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
    const i = lin(p.i), o = lin(p.o);
    if (i) q.i = i;
    if (o) q.o = o;
    return q;
  });
}

/** is p inside the closed path? */
export function inside(p: Pt, pts: MaskPoint[]): boolean {
  const o = outline(pts);
  let hit = false;
  for (let i = 0, j = o.length - 1; i < o.length; j = i++) {
    const [xi, yi] = o[i], [xj, yj] = o[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** the closest point of the path's edge to p: its segment, where along it, how far, and the point itself */
export function nearestOnEdge(p: Pt, pts: MaskPoint[]): { seg: number; t: number; d: number; q: Pt } | null {
  let best: { seg: number; t: number; d: number; q: Pt } | null = null;
  for (const c of flatten(pts)) {
    const dx = c.b[0] - c.a[0], dy = c.b[1] - c.a[1], len2 = dx * dx + dy * dy;
    const at = len2 ? Math.max(0, Math.min(1, ((p[0] - c.a[0]) * dx + (p[1] - c.a[1]) * dy) / len2)) : 0;
    const q: Pt = [c.a[0] + dx * at, c.a[1] + dy * at];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (!best || d < best.d) best = { seg: c.seg, t: c.t0 + (c.t1 - c.t0) * at, d, q };
  }
  return best;
}

// ---- animated paths ---------------------------------------------------------------------------------------
// A shape's path can be keyframed: its mask keeps the keys in its params under `path_<shape id>`, each key one "vec:" string
// of the whole path (6 numbers a point: x, y, in-handle, out-handle). The params machinery then does the rest: easing between
// keys, the dopesheet, moving a clip's keys with it. Every key has the same points: adding or deleting a point does it in all.
// Without keys, the shape's own `pts` are the path.

export const pathKey = (shapeId: string) => `path_${shapeId}`;

export function encodePts(pts: MaskPoint[]): string {
  return fmtVec(pts.flatMap((p) => [p.x, p.y, p.i?.[0] ?? 0, p.i?.[1] ?? 0, p.o?.[0] ?? 0, p.o?.[1] ?? 0]));
}

export function decodePts(v: unknown): MaskPoint[] | null {
  const n = parseVec(v);
  if (!n.length || n.length % 6) return null;
  const out: MaskPoint[] = [];
  for (let k = 0; k < n.length; k += 6) {
    const p: MaskPoint = { x: n[k], y: n[k + 1] };
    if (n[k + 2] || n[k + 3]) p.i = [n[k + 2], n[k + 3]];
    if (n[k + 4] || n[k + 5]) p.o = [n[k + 4], n[k + 5]];
    out.push(p);
  }
  return out;
}

/** is the shape's path keyframed (at least one key)? */
export function pathKeys(shape: Pick<MaskShape, 'id'>, params: ParamMap | undefined) {
  const raw = params?.[pathKey(shape.id)];
  return isAnimated(raw) && raw.$k?.length ? raw.$k : null;
}

/** the shape's path at time t: between its keys, else its own points */
export function shapePts(shape: Pick<MaskShape, 'id' | 'pts'>, params: ParamMap | undefined, t: number): MaskPoint[] {
  if (pathKeys(shape, params)) {
    const pts = decodePts(baseAt(params![pathKey(shape.id)], t, ''));
    if (pts) return pts;
  }
  return cleanPts(shape.pts);
}
