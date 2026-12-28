// Blocking: boxes and extruded polygons standing in the solved scene. An object is a place, a turn and a scale of a solid; objects that
// share a solid are instances (its size or outline changes all of them). Meshes, picking and the moves of the gizmo. Pure.
import type { V3 } from '../freeCam';
import { cdt } from '../cdt';
import { add, cross, dot, len, mul, sub, unit } from './solve';
import { facesOf, facePts, type FaceRef, type Obj, type PocScene, type Pt, type Solid } from './types';

/** triangles (xyz each) and the edges worth drawing, in the solid's own space: its base on z = 0, around the origin */
export interface Mesh { tris: Float32Array; lines: Float32Array }

const outline = (s: Solid): { pts: Pt[]; h: number } =>
  s.kind === 'poly' ? { pts: s.pts, h: s.h } : { pts: [[-s.size[0] / 2, -s.size[1] / 2], [s.size[0] / 2, -s.size[1] / 2], [s.size[0] / 2, s.size[1] / 2], [-s.size[0] / 2, s.size[1] / 2]], h: s.size[2] };

export const areaOf = (p: Pt[]) => p.reduce((a, q, i) => { const n = p[(i + 1) % p.length]; return a + q[0] * n[1] - n[0] * q[1]; }, 0) / 2;
const inside = (p: Pt[], x: number, y: number) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };

/** the triangles of a polygon's inside (indexes), whatever its shape */
export function fill(pts: Pt[]): [number, number, number][] {
  if (pts.length === 3) return [[0, 1, 2]];
  if (pts.length === 4 && convex(pts)) return [[0, 1, 2], [0, 2, 3]];
  try {
    const t = cdt(pts.flat(), pts.map((_, i) => [i, (i + 1) % pts.length] as [number, number])).tris;
    return t.filter(([a, b, c]) => a < pts.length && b < pts.length && c < pts.length && inside(pts, (pts[a][0] + pts[b][0] + pts[c][0]) / 3, (pts[a][1] + pts[b][1] + pts[c][1]) / 3));
  } catch { return pts.slice(2).map((_, i) => [0, i + 1, i + 2]); }
}
const convex = (p: Pt[]) => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length]; const k = Math.sign((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])); if (k && s && k !== s) return false; s ||= k; } return true; };

const memo = new WeakMap<Solid, Mesh>();
export function meshOf(s: Solid): Mesh {
  const had = memo.get(s);
  if (had) return had;
  const { pts: p0, h } = outline(s);
  const pts = areaOf(p0) < 0 ? [...p0].reverse() : p0;
  const lo = Math.min(0, h), hi = Math.max(0, h), t: number[] = [], l: number[] = [];
  for (const [a, b, c] of fill(pts)) {
    const ccw = areaOf([pts[a], pts[b], pts[c]]) > 0, q = ccw ? [a, b, c] : [a, c, b];
    for (const i of q) t.push(pts[i][0], pts[i][1], hi);
    for (const i of [q[0], q[2], q[1]]) t.push(pts[i][0], pts[i][1], lo);
  }
  pts.forEach((p, i) => {
    const n = pts[(i + 1) % pts.length];
    t.push(p[0], p[1], lo, n[0], n[1], lo, n[0], n[1], hi, p[0], p[1], lo, n[0], n[1], hi, p[0], p[1], hi);
    l.push(p[0], p[1], lo, n[0], n[1], lo, p[0], p[1], hi, n[0], n[1], hi, p[0], p[1], lo, p[0], p[1], hi);
  });
  const m = { tris: new Float32Array(t), lines: new Float32Array(l) };
  memo.set(s, m);
  return m;
}

/** an object's place as a column-major 4×4: scale, then turned about X, Y, Z, then moved */
export function matrixOf(o: Pick<Obj, 'pos' | 'rot' | 'scale'>): Float32Array {
  const [x, y, z] = axesOf(o.rot);
  return new Float32Array([...mul(x, o.scale[0]), 0, ...mul(y, o.scale[1]), 0, ...mul(z, o.scale[2]), 0, ...o.pos, 1]);
}
/** the object's own axes in the scene */
export function axesOf(r: V3): [V3, V3, V3] {
  const cx = Math.cos(r[0]), sx = Math.sin(r[0]), cy = Math.cos(r[1]), sy = Math.sin(r[1]), cz = Math.cos(r[2]), sz = Math.sin(r[2]);
  return [[cz * cy, sz * cy, -sy], [cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx], [cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx]];
}
/** the turn (about X, Y, Z) that gives these axes */
export function turnTo(x: V3, y: V3, z: V3): V3 {
  const cy = Math.hypot(x[0], x[1]);
  return cy > 1e-6 ? [Math.atan2(y[2], z[2]), Math.atan2(-x[2], cy), Math.atan2(x[1], x[0])] : [Math.atan2(-z[1], y[1]), Math.atan2(-x[2], cy), 0];
}
/** turned about an axis of the scene by an angle */
export function turnBy(r: V3, axis: V3, a: number): V3 {
  const k = unit(axis), c = Math.cos(a), s = Math.sin(a);
  const go = (v: V3) => add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
  const [x, y, z] = axesOf(r);
  return turnTo(go(x), go(y), go(z));
}
export const apply = (m: ArrayLike<number>, x: number, y: number, z: number): V3 => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

/** two directions along a surface that lies this way, square to each other: along the floor's X where that makes sense */
export function along(n: V3): [V3, V3] {
  const x = Math.abs(n[2]) > 0.9 ? unit(sub([1, 0, 0], mul(n, n[0]))) : unit(cross([0, 0, 1], n));
  return [x, cross(n, x)];
}

/** the outline of an object's face, in the scene: the one that lies where it was hit and looks that way */
export function faceOfObject(sc: PocScene, o: Obj, at: V3, n: V3): V3[] | null {
  const s = sc.solids.find((x) => x.id === o.solid);
  if (!s) return null;
  const { pts, h } = outline(s), m = matrixOf(o), low = pts.map((p) => apply(m, p[0], p[1], 0)), top = pts.map((p) => apply(m, p[0], p[1], h));
  const all = [low, top, ...pts.map((_, i) => { const k = (i + 1) % pts.length; return [low[i], low[k], top[k], top[i]]; })];
  // (of sides that lie in one plane, the one that was hit: the farthest inside)
  const off = (q: V3[]) => {
    const w = q.reduce((a, p, i) => add(a, cross(sub(p, q[0]), sub(q[(i + 1) % q.length], q[0]))), [0, 0, 0] as V3), u = unit(w);
    if (len(w) < 1e-9 || Math.abs(dot(u, n)) < 0.99) return Infinity;
    const [x, y] = along(u), flat = q.map((p): Pt => [dot(sub(p, at), x), dot(sub(p, at), y)]);
    return Math.abs(dot(sub(at, q[0]), u)) + (inside(flat, 0, 0) ? 0 : 0.01);
  };
  return all.map((q) => ({ q, d: off(q) })).filter((k) => k.d < 0.05).sort((a, b) => a.d - b.d)[0]?.q ?? null;
}

// ---- what is under the pointer -----------------------------------------------------------------------------------------------

export interface Hit { t: number; at: V3; n: V3; obj?: string; face?: FaceRef }

function triHit(o: V3, d: V3, a: V3, b: V3, c: V3): number | null {
  const e1 = sub(b, a), e2 = sub(c, a), p = cross(d, e2), det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return null;
  const s = sub(o, a), u = dot(s, p) / det;
  if (u < 0 || u > 1) return null;
  const q = cross(s, e1), v = dot(d, q) / det;
  if (v < 0 || u + v > 1) return null;
  const t = dot(e2, q) / det;
  return t > 1e-3 ? t : null;
}

/** the first surface a ray meets: objects, then the solved shapes' faces, then the floor (`floor`: also where nothing stands) */
export function hitScene(sc: PocScene, o: V3, d: V3, w: { objects?: boolean; shapes?: boolean; floor?: boolean; skip?: string } = {}): Hit | null {
  let best: Hit | null = null;
  const take = (t: number | null, n: V3, x: Partial<Hit>) => { if (t !== null && (!best || t < best.t)) best = { t, at: add(o, mul(d, t)), n: dot(n, d) > 0 ? mul(n, -1) : n, ...x }; };
  if (w.objects !== false) for (const ob of sc.objects) {
    if (ob.hidden || ob.id === w.skip) continue;
    const s = sc.solids.find((x) => x.id === ob.solid);
    if (!s) continue;
    const m = matrixOf(ob), t = meshOf(s).tris;
    for (let i = 0; i < t.length; i += 9) {
      const a = apply(m, t[i], t[i + 1], t[i + 2]), b = apply(m, t[i + 3], t[i + 4], t[i + 5]), c = apply(m, t[i + 6], t[i + 7], t[i + 8]);
      take(triHit(o, d, a, b, c), unit(cross(sub(b, a), sub(c, a))), { obj: ob.id });
    }
  }
  if (w.shapes !== false) {
    const pos = new Map(sc.points.map((p) => [p.id, p.pos]));
    for (const s of sc.shapes) for (const f of facesOf(s)) {
      const q = f.pts.map((p) => pos.get(p));
      if (q.some((p) => !p)) continue;
      const [a, b, c, e] = q as V3[], n = unit(cross(sub(c, a), sub(e, b)));
      take(triHit(o, d, a, b, c) ?? triHit(o, d, a, c, e), n, { face: f.ref });
    }
  }
  if (w.floor !== false && Math.abs(d[2]) > 1e-6) { const t = -o[2] / d[2]; if (t > 1e-3 && t < 1e4) take(t, [0, 0, 1], {}); }
  return best;
}

/** where a ray meets a plane (null: along it, or behind) */
export function onPlane(o: V3, d: V3, p: V3, n: V3): V3 | null {
  const k = dot(d, n);
  if (Math.abs(k) < 1e-6) return null;
  const t = dot(sub(p, o), n) / k;
  return t > 1e-3 ? add(o, mul(d, t)) : null;
}
/** how far along a line (from `p`, along the unit `a`) the ray passes nearest */
export function onAxis(o: V3, d: V3, p: V3, a: V3): number | null {
  const u = unit(d), b = dot(u, a), w = sub(p, o), k = 1 - b * b;
  if (k < 1e-4) return null;
  return (b * dot(u, w) - dot(a, w)) / k;
}

/** a solved shape as an object of its own: a cube its box, a plane a thin slab (null: not solved) */
export function objectOf(sc: PocScene, shape: string, ids: { obj: string; solid: string }): { obj: Obj; solid: Solid } | null {
  const s = sc.shapes.find((x) => x.id === shape);
  if (!s) return null;
  const q = s.pts.map((p) => sc.points.find((x) => x.id === p)?.pos);
  if (q.some((p) => !p)) return null;
  const P = q as V3[];
  if (s.kind === 'cube') {
    const up = unit(sub(P[0], P[4])), base = [4, 5, 6, 7].map((i) => P[i]);
    let x = sub(P[5], P[4]), y = sub(P[7], P[4]);
    if (dot(cross(x, y), up) < 0) [x, y] = [y, x];
    const size: V3 = [len(x), len(y), len(sub(P[0], P[4]))];
    return { solid: { id: ids.solid, kind: 'box', size }, obj: { id: ids.obj, name: s.name, solid: ids.solid, pos: mul(base.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 0.25), rot: turnTo(unit(x), unit(cross(up, x)), up), scale: [1, 1, 1] } };
  }
  const c = mul(P.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 0.25), n = unit(cross(sub(P[2], P[0]), sub(P[3], P[1])));
  const x = unit(sub(P[1], P[0])), y = cross(n, x);
  const pts = P.map((p): Pt => [dot(sub(p, c), x), dot(sub(p, c), y)]);
  return { solid: { id: ids.solid, kind: 'poly', pts, h: 0.02 }, obj: { id: ids.obj, name: s.name, solid: ids.solid, pos: c, rot: turnTo(x, y, n), scale: [1, 1, 1] } };
}
export { facePts };
