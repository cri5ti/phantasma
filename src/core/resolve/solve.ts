// The scene resolver: from corners marked on pictures to cameras and a scene. Every plane is taken for a rectangle (or a flat
// four-cornered one), every cube for a cube: their right angles, seen in perspective, say where the camera stood and with what
// lens; a set length gives the scale. One picture is enough when a face is seen in perspective; more pictures of the same corners
// pin the rest down.
//
// Unknowns: a camera per picture (position, pan, tilt, roll, lens) and a position per point. What is known becomes residuals that
// a least-squares solve (lm.ts) makes small together: marks (in thousandths of the picture's width), the shapes' geometry (stiff:
// a rectangle stays one), set lengths (firm), and weak habits of pictures (no roll, a normal lens) that only decide what nothing
// else does. Generated pictures do not agree with each other: what does not fit is left as distance between a mark and where
// the scene puts it, which is what report.ts shows.
//
// A least-squares solve needs a start. A first picture gets one from its faces for a range of lenses (`firstCameras`), the points
// follow from a linear system once a camera is known (`placePoints`), and each further picture is placed by the points it
// shares (`resect`). Pure: no DOM.
import { basis, fromAxes, type FreeCam, type V3 } from '../freeCam';
import { bulgeOf, straight } from './bulge';
import { looks } from './look';
import { asOne, homeOf, shiftsOf } from './moved';
import { rideAlong } from './place';
import { isOut, openings, risesOf, rolesOf, saying, sideOf, softOf, spans, tellsWay, type Openings } from './open';
import { livePins } from './pins';
import { tiesOf } from './ties';
import { cholesky, cholSolve, costOf, solveLM, type Block } from './lm';
import { CUBE_FACES, FLOOR, edgesOf, facePts, flatPts, facesOf, linesOf, ownPoints, type PlaneShape, type PocScene, type Pt, type Shape, type Shot } from './types';

export const SENSOR = 36;
/** marks are measured in thousandths of the picture's width */
export const UNIT = 1000;
const STIFF = 3000, FIRM = 1000, NORMAL_LENS = 28;

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const dist = (a: V3, b: V3) => len(sub(a, b));
const Z: V3 = [0, 0, 1];

// ---- cameras as seven numbers: position, pan, tilt, roll, log of the focal length in picture widths ------------------------

/** a lens in mm is on the long side of the picture (as the 3D stage's AUTO sensor fit) */
const long = (s: Pick<Shot, 'w' | 'h'>) => Math.max(1, s.h / s.w);
export const focalOf = (lens: number, s: Pick<Shot, 'w' | 'h'>) => (lens / SENSOR) * long(s);
export const lensOf = (F: number, s: Pick<Shot, 'w' | 'h'>) => (F * SENSOR) / long(s);

export const camOf = (v: ArrayLike<number>, s: Pick<Shot, 'w' | 'h'>): FreeCam => ({
  pos: [v[0], v[1], v[2]], pan: v[3], tilt: v[4], roll: v[5], lens: lensOf(Math.exp(v[6]), s), shiftX: 0, shiftY: 0, sensorW: SENSOR, sensorH: 24, fit: 'AUTO', near: 0.02, far: 200,
});
const vecOf = (c: FreeCam, s: Pick<Shot, 'w' | 'h'>): number[] => [c.pos[0], c.pos[1], c.pos[2], c.pan, c.tilt, c.roll, Math.log(focalOf(c.lens, s))];

/** a mark from the picture's middle, x right and y down, both in picture widths: where a lens without bulge would have it */
export const centred = (m: Pt, s: Shot): Pt => straight([m[0] - 0.5, (m[1] - 0.5) * (s.h / s.w)], s, bulgeOf(s));

/** where camera `x[c…]` sees a point, in picture widths from the middle; what is behind it lands far away, not on the other side */
function see(x: ArrayLike<number>, c: number, X: number, Y: number, Zz: number, out: Float64Array) {
  const cp = Math.cos(x[c + 3]), sp = Math.sin(x[c + 3]), ct = Math.cos(x[c + 4]), st = Math.sin(x[c + 4]), cr = Math.cos(x[c + 5]), sr = Math.sin(x[c + 5]);
  const dx = X - x[c], dy = Y - x[c + 1], dz = Zz - x[c + 2];
  const r = cp * dx + sp * dy, u = sp * st * dx - cp * st * dy + ct * dz, z = -sp * ct * dx + cp * ct * dy + st * dz;
  const F = Math.exp(x[c + 6]), zz = z > 0.05 ? z : 0.05 * Math.exp(Math.max(-3, z / 0.05 - 1));
  out[0] = (F * (cr * r + sr * u)) / zz;
  out[1] = (-F * (cr * u - sr * r)) / zz;
}

/** how far a place on the picture (from its middle, in widths) is from the line two points of the scene lie on: also when one of them is behind the camera */
function beside(x: ArrayLike<number>, c: number, i: number, j: number, mx: number, my: number): number {
  const cp = Math.cos(x[c + 3]), sp = Math.sin(x[c + 3]), ct = Math.cos(x[c + 4]), st = Math.sin(x[c + 4]), cr = Math.cos(x[c + 5]), sr = Math.sin(x[c + 5]), F = Math.exp(x[c + 6]);
  const h = (k: number): V3 => { const dx = x[k] - x[c], dy = x[k + 1] - x[c + 1], dz = x[k + 2] - x[c + 2], r = cp * dx + sp * dy, u = sp * st * dx - cp * st * dy + ct * dz; return [F * (cr * r + sr * u), -F * (cr * u - sr * r), -sp * ct * dx + cp * ct * dy + st * dz]; };
  const l = cross(h(i), h(j));
  return (l[0] * mx + l[1] * my + l[2]) / (Math.hypot(l[0], l[1]) + 1e-9);
}

// ---- the problem -------------------------------------------------------------------------------------------------------------

export interface State { cams: Map<string, number[]>; pts: Map<string, V3> }
export interface Problem { x: Float64Array; cam: Map<string, number>; pt: Map<string, number>; blocks: Block[]; held: Set<number> }

const usable = (s: Shot, p: string) => !!s.marks[p] && !s.loose?.includes(p);
/** how much a mark counts where nothing else says how far an open plane reaches */
const WEAK = 0.03;
/** how much a distance put by hand counts: a shape's (nothing stands against it), a corner's (the marks and the camera do) */
export const PIN = { shape: 1000, corner: 1000 };
/** the edges of a shape by direction: for a plane the two sides, for a cube the two of its top and the uprights */
const CLASSES: Record<Shape['kind'], [number, number][][]> = {
  plane: [[[0, 1], [3, 2]], [[1, 2], [0, 3]]],
  cube: [[[0, 1], [3, 2], [4, 5], [7, 6]], [[1, 2], [0, 3], [5, 6], [4, 7]], [[0, 4], [1, 5], [2, 6], [3, 7]]],
};

/** what does not change what the picture shows (where the scene is, which way it faces, its size) is kept as it was */
export interface Gauge { anchor?: { p: string; at: V3 }; size?: { a: string; b: string; len: number }; square?: string; /** heights kept, by point */ level?: Map<string, number> }

/** the corners a shape stands on: under a cube, the lower side of an upright plane, all of a level one (by where they are now) */
export function feet(s: Shape, z: (p: string) => number): string[] {
  if (s.kind === 'cube') return s.pts.slice(4);
  return s.lie === 'upright' ? [...s.pts].sort((a, b) => z(a) - z(b)).slice(0, 2) : s.pts;
}

/** a wall whose foot is out of view: where it was marked to is not the floor */
const hangs = (o: Openings, s: Shape, ft: string[]) => s.kind === 'plane' && s.lie === 'upright' && !!o.get(s.id)?.includes(sideOf(s, ft[0], ft[1]));

/** `trusting`: every mark is taken at its word, also one that is far off (from a rough start all of them are; else one that is, is taken for a mistake) */
export function problem(sc: PocScene, st: State, gauge: Gauge, stiff = 1, trusting = false): Problem {
  const cam = new Map<string, number>(), pt = new Map<string, number>();
  let n = 0;
  for (const id of st.cams.keys()) { cam.set(id, n); n += 7; }
  for (const id of st.pts.keys()) { pt.set(id, n); n += 3; }
  const x = new Float64Array(n);
  for (const [id, v] of st.cams) x.set(v, cam.get(id)!);
  for (const [id, v] of st.pts) x.set(v, pt.get(id)!);
  const blocks: Block[] = [], held = new Set<number>();
  const S = STIFF * stiff, soft = trusting ? 1000 : 20;
  const uv = new Float64Array(2);
  const at = (ids: string[]) => ids.flatMap((p) => { const i = pt.get(p)!; return [i, i + 1, i + 2]; });

  const roles = rolesOf(sc), open = openings(sc), rises = risesOf(sc);
  for (const s of sc.shots) {
    const c = cam.get(s.id);
    if (c === undefined) continue;
    const ci = [0, 1, 2, 3, 4, 5, 6].map((k) => c + k);
    if (s.hold === 'camera') ci.forEach((i) => held.add(i));
    if (s.hold === 'lens') held.add(c + 6);
    const w = UNIT * Math.sqrt(s.trust ?? 1);
    for (const [p, m] of Object.entries(s.marks)) {
      const i = pt.get(p);
      if (i === undefined || !usable(s, p)) continue;
      const [mx, my] = centred(m, s);
      const role = roles.get(s.id)?.get(p);
      if (role === 'none') continue;
      const j = role && role !== 'weak' ? pt.get(role.line) : undefined, lax = role && role !== 'weak' && role.weak;
      if (j !== undefined) {
        // it is on the line of the side that is real: how far it is from where that line passes
        blocks.push({ idx: [...ci, i, i + 1, i + 2, j, j + 1, j + 2], n: 1, soft, f: (v, o) => { o[0] = w * beside(v, c, i, j, mx, my); } });
        if (!lax) continue;
      }
      const k = role ? w * WEAK : w;
      blocks.push({ idx: [...ci, i, i + 1, i + 2], n: 2, soft, f: (v, o) => { see(v, c, v[i], v[i + 1], v[i + 2], uv); o[0] = k * (uv[0] - mx); o[1] = k * (uv[1] - my); } });
    }
    // habits of pictures: a level horizon and a normal lens. Worth a thousandth of the picture for 3° and for a lens 1.6 times off
    const F0 = Math.log(focalOf(NORMAL_LENS, s));
    blocks.push({ idx: [c + 5, c + 6], n: 2, f: (v, o) => { o[0] = v[c + 5] / 0.052; o[1] = (v[c + 6] - F0) / 0.47; } });
  }

  const standing: number[] = []; // the heights of what stands on the floor: all the same
  const anySquare = sc.shapes.some((s) => isSquare(s) && s.pts.every((p) => pt.has(p)));
  for (const s of sc.shapes) {
    if (!s.pts.every((p) => pt.has(p))) continue;
    const q = s.pts.map((p) => pt.get(p)!);
    const square = isSquare(s) || (!anySquare && gauge.square === s.id);
    const V = (v: Float64Array, k: number): V3 => [v[q[k]], v[q[k] + 1], v[q[k] + 2]];
    if (s.kind === 'plane') {
      const P = [0, 1, 2, 3].map((k) => V(x, k));
      // which pair of sides goes up, for an upright one: by the shapes it shares them with, or as it stands now
      const vert = rises.get(s.id) ?? (Math.abs(unit(sub(P[1], P[0]))[2]) > Math.abs(unit(sub(P[2], P[1]))[2]) ? 0 : 1);
      blocks.push({
        idx: at(s.pts), n: 8,
        f: (v, o) => {
          const p0 = V(v, 0), p1 = V(v, 1), p2 = V(v, 2), p3 = V(v, 3);
          const L = (dist(p0, p2) + dist(p1, p3)) / 2 + 1e-6;
          const e1 = unit(add(sub(p1, p0), sub(p2, p3))), e2 = unit(add(sub(p3, p0), sub(p2, p1)));
          o.fill(0, 0, 8);
          if (s.skew) {
            const nn = unit(cross(sub(p2, p0), sub(p3, p1)));
            o[0] = (S * dot(nn, sub(p1, p0))) / L; o[1] = (S * dot(nn, sub(p2, p1))) / L;
            if (s.lie === 'level') { o[2] = S * nn[0]; o[3] = S * nn[1]; }
            if (s.lie === 'upright') { o[2] = S * nn[2]; if (square) o[3] = S * nn[0] * nn[1]; }
            return;
          }
          for (let k = 0; k < 3; k++) o[k] = (S * (p0[k] - p1[k] + p2[k] - p3[k])) / L;
          o[3] = S * dot(e1, e2);
          if (s.lie === 'level') { o[4] = S * e1[2]; o[5] = S * e2[2]; if (square) o[6] = S * e1[0] * e1[1]; }
          if (s.lie === 'upright') {
            const up = vert ? e2 : e1, side = vert ? e1 : e2;
            o[4] = S * up[0]; o[5] = S * up[1]; o[6] = S * side[2];
            if (square) o[7] = S * side[0] * side[1];
          }
        },
      });
    } else {
      blocks.push({
        idx: at(s.pts), n: 19,
        f: (v, o) => {
          const p = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => V(v, k));
          const a = sub(p[1], p[0]), b = sub(p[3], p[0]), c = sub(p[4], p[0]);
          const L = (len(a) + len(b) + len(c)) / 2 + 1e-6, na = unit(a), nb = unit(b), nc = unit(c);
          for (let k = 0; k < 3; k++) {
            o[k] = (S * (p[2][k] - p[1][k] - b[k])) / L; o[3 + k] = (S * (p[5][k] - p[1][k] - c[k])) / L;
            o[6 + k] = (S * (p[6][k] - p[2][k] - c[k])) / L; o[9 + k] = (S * (p[7][k] - p[3][k] - c[k])) / L;
          }
          o[12] = S * dot(na, nb); o[13] = S * dot(nb, nc); o[14] = S * dot(na, nc);
          o[15] = S * nc[0]; o[16] = S * nc[1]; o[17] = square ? S * na[0] * na[1] : 0;
          // (its first four corners are its top: seen from some sides one that hangs upside down under its foot would fit the marks as well)
          o[18] = c[2] > 0 ? (S * c[2]) / L : 0;
        },
      });
    }
    // a habit of things: none is a needle. It is worth next to nothing, and decides only between shapes that fit the marks alike (five corners of a cuboid
    // also fit one a hundred times as long, seen from its end)
    if (!open.has(s.id)) {
      const e = s.kind === 'cube' ? [[0, 1], [0, 3], [0, 4]] : [[0, 1], [0, 3]], l = (v: Float64Array, k: number) => Math.log(dist(V(v, e[k][0]), V(v, e[k][1])) + 1e-9);
      blocks.push({ idx: at([...new Set(e.flat())].map((k) => s.pts[k])), n: e.length - 1, f: (v, o) => { const a = l(v, 0); for (let k = 1; k < e.length; k++) o[k - 1] = (l(v, k) - (k > 1 ? (a + l(v, 1)) / 2 : a)) / 2.5; } });
    }
    if (s.on === FLOOR) { const ft = feet(s, (k) => x[pt.get(k)! + 2]); if (!hangs(open, s, ft)) for (const p of ft) standing.push(pt.get(p)! + 2); }
    const f = s.on ? facePts(sc, s.on) : null;
    if (f && f.every((p) => pt.has(p))) for (const p of s.kind === 'plane' ? s.pts : s.pts.slice(4)) if (!f.includes(p)) onFace(p, f);
  }
  function onFace(p: string, f: string[]) {
    const i = pt.get(p)!, q = f.map((k) => pt.get(k)!);
    blocks.push({
      idx: at([p, ...f]), n: 1,
      f: (v, o) => {
        const g = (k: number): V3 => [v[q[k]], v[q[k] + 1], v[q[k] + 2]];
        const a = g(0), c = g(2), nn = unit(cross(sub(c, a), sub(g(3), g(1))));
        o[0] = (S * dot(nn, sub([v[i], v[i + 1], v[i + 2]], mul(add(a, c), 0.5)))) / (dist(a, c) + 1e-6);
      },
    });
  }
  for (const p of sc.points) {
    const f = p.on ? facePts(sc, p.on) : null;
    if (f && pt.has(p.id) && f.every((k) => pt.has(k)) && !f.includes(p.id)) onFace(p.id, f);
  }
  const own = new Set(sc.rules?.some((r) => r.kind === 'on') ? ownPoints(sc) : []);
  for (const r of sc.rules ?? []) {
    if (r.kind === 'flat') {
      const f = facePts(sc, r.a), g = flatPts(sc, r.b);
      if (f && g && [...f, ...g].every((k) => pt.has(k))) for (const p of g) if (!f.includes(p)) onFace(p, f);
      continue;
    }
    if (r.kind === 'on') {
      const [a, b, p] = [...r.a, r.b].map((k) => pt.get(k));
      if (a === undefined || b === undefined || p === undefined) continue;
      const from = (v: Float64Array, q: number): V3 => [v[q] - v[a], v[q + 1] - v[a + 1], v[q + 2] - v[a + 2]], share = (v: Float64Array) => { const d = from(v, b); return dot(from(v, p), d) / (dot(d, d) + 1e-9); };
      blocks.push({ idx: at([...r.a, r.b]), n: 3, f: (v, o) => { const d = from(v, b), l = len(d) + 1e-6, m = cross(from(v, p), d); for (let k = 0; k < 3; k++) o[k] = (S * m[k]) / (l * l); } });
      // (one that no picture shows keeps its place along the side, until something says where it is)
      if (own.has(r.b) && !sc.shots.some((h) => usable(h, r.b))) { const t = share(x); blocks.push({ idx: at([...r.a, r.b]), n: 1, f: (v, o) => { o[0] = share(v) - t; } }); }
      continue;
    }
    const ends = [...r.a, ...r.b].map((p) => pt.get(p));
    if (ends.some((k) => k === undefined)) continue;
    const [a, b, c, d] = ends as number[], way = (v: Float64Array, p: number, q: number) => unit([v[q] - v[p], v[q + 1] - v[p + 1], v[q + 2] - v[p + 2]]);
    if (r.kind === 'square') blocks.push({ idx: at([...r.a, ...r.b]), n: 1, f: (v, o) => { o[0] = S * dot(way(v, a, b), way(v, c, d)); } });
    else blocks.push({ idx: at([...r.a, ...r.b]), n: 3, f: (v, o) => { const m = cross(way(v, a, b), way(v, c, d)); o[0] = S * m[0]; o[1] = S * m[1]; o[2] = S * m[2]; } });
  }
  for (const i of standing.slice(1)) { const j = standing[0]; blocks.push({ idx: [i, j], n: 1, f: (v, o) => { o[0] = S * (v[i] - v[j]); } }); }
  if (gauge.level) for (const [p, z] of gauge.level) { const i = pt.get(p); if (i !== undefined) blocks.push({ idx: [i + 2], n: 1, f: (v, o) => { o[0] = S * (v[i + 2] - z); } }); }
  for (const m of sc.measures) {
    const a = pt.get(m.a), b = pt.get(m.b), L = m.len;
    if (!L || a === undefined || b === undefined) continue;
    blocks.push({ idx: at([m.a, m.b]), n: 1, f: (v, o) => { o[0] = (FIRM * stiff * (Math.hypot(v[a] - v[b], v[a + 1] - v[b + 1], v[a + 2] - v[b + 2]) - L)) / L; } });
  }
  for (const g of livePins(sc)) {
    const c = cam.get(g.shot), a = pt.get(g.p), b = pt.get(g.q), k = Math.log(g.k), w = g.corner ? PIN.corner : PIN.shape;
    if (c === undefined || a === undefined || b === undefined) continue;
    blocks.push({ idx: [c, c + 1, c + 2, ...at([g.p, g.q])], n: 1, f: (v, o) => { const d = (i: number) => (v[i] - v[c]) ** 2 + (v[i + 1] - v[c + 1]) ** 2 + (v[i + 2] - v[c + 2]) ** 2 + 1e-9; o[0] = w * (Math.log(d(a) / d(b)) / 2 - k); } });
  }
  if (gauge.anchor && pt.has(gauge.anchor.p)) {
    const i = pt.get(gauge.anchor.p)!, [ax, ay, az] = gauge.anchor.at;
    blocks.push({ idx: [i, i + 1, i + 2], n: 3, f: (v, o) => { o[0] = 300 * (v[i] - ax); o[1] = 300 * (v[i + 1] - ay); o[2] = 300 * (v[i + 2] - az); } });
  }
  if (gauge.size && pt.has(gauge.size.a) && pt.has(gauge.size.b)) {
    const a = pt.get(gauge.size.a)!, b = pt.get(gauge.size.b)!, L = gauge.size.len;
    blocks.push({ idx: at([gauge.size.a, gauge.size.b]), n: 1, f: (v, o) => { o[0] = 300 * (Math.hypot(v[a] - v[b], v[a + 1] - v[b + 1], v[a + 2] - v[b + 2]) / L - 1); } });
  }
  return { x, cam, pt, blocks, held };
}

export const isSquare = (s: Shape) => !s.turned && (s.kind === 'cube' || (s.lie !== 'any' && !(s.skew && s.lie === 'level')));

export function stateOf(p: Problem): State {
  const cams = new Map<string, number[]>(), pts = new Map<string, V3>();
  for (const [id, i] of p.cam) cams.set(id, Array.from(p.x.subarray(i, i + 7)));
  for (const [id, i] of p.pt) pts.set(id, [p.x[i], p.x[i + 1], p.x[i + 2]]);
  return { cams, pts };
}

const refine = (sc: PocScene, st: State, g: Gauge, iters: number, stiff = 1, trusting = false): { st: State; cost: number } => {
  const p = problem(sc, st, g, stiff, trusting);
  const cost = solveLM(p.x, p.blocks, { iters, held: p.held });
  return { st: stateOf(p), cost };
};

// ---- a first camera from the faces of one picture ---------------------------------------------------------------------------

/** the square → picture map of a face with all four corners marked: its two sides' columns and its corner's (null: no such map) */
function faceMap(q: Pt[]): { a: V3; b: V3 } | null {
  const [p0, p1, p2, p3] = q;
  const sx = p0[0] - p1[0] + p2[0] - p3[0], sy = p0[1] - p1[1] + p2[1] - p3[1];
  const d1 = [p1[0] - p2[0], p1[1] - p2[1]], d2 = [p3[0] - p2[0], p3[1] - p2[1]];
  const det = d1[0] * d2[1] - d2[0] * d1[1];
  if (Math.abs(det) < 1e-9) return null;
  const g = (sx * d2[1] - d2[0] * sy) / det, h = (d1[0] * sy - sx * d1[1]) / det;
  return { a: [p1[0] - p0[0] + g * p1[0], p1[1] - p0[1] + g * p1[1], g], b: [p3[0] - p0[0] + h * p3[0], p3[1] - p0[1] + h * p3[1], h] };
}
/** the directions of a face's sides (corner 0→1 and 0→3) in the camera's space (x right, y down, z ahead) for a focal length */
function faceDirs(q: Pt[], F: number): { a: V3; b: V3 } | null {
  const m = faceMap(q);
  if (!m) return null;
  const a = unit([m.a[0] / F, m.a[1] / F, m.a[2]]), b = unit([m.b[0] / F, m.b[1] / F, m.b[2]]);
  // the nearest right-angled pair
  const s = unit(add(a, b)), d = unit(sub(a, b));
  return { a: mul(add(s, d), Math.SQRT1_2), b: mul(sub(s, d), Math.SQRT1_2) };
}
/** the focal length that makes a face's corners square (null: seen flat on, or not a rectangle for any) */
function faceFocal(q: Pt[]): number | null {
  const m = faceMap(q);
  if (!m) return null;
  const k = m.a[2] * m.b[2];
  if (Math.abs(k) < 1e-5) return null;
  const f2 = -(m.a[0] * m.b[0] + m.a[1] * m.b[1]) / k;
  return f2 > 0.04 && f2 < 60 ? Math.sqrt(f2) : null;
}

interface Seen { shape: Shape; lie: PlaneShape['lie']; q: Pt[]; square: boolean }
/** the faces of a picture with every corner marked */
function facesIn(sc: PocScene, s: Shot): Seen[] {
  const out: Seen[] = [], almost: Seen[] = [];
  for (const shape of sc.shapes) {
    if (shape.kind === 'plane' && shape.skew) continue;
    facesOf(shape).forEach(({ pts }, i) => {
      const gone = pts.findIndex((p) => !usable(s, p));
      if (gone >= 0) {
        if (pts.filter((p) => usable(s, p)).length < 3) return;
        const [a, b, c] = [1, 2, 3].map((k) => centred(s.marks[pts[(gone + k) % 4]], s)), q = pts.map((p, k): Pt => (k === gone ? [a[0] + c[0] - b[0], a[1] + c[1] - b[1]] : centred(s.marks[p], s)));
        if (Math.abs(area(q)) > 2e-5) almost.push({ shape, lie: shape.kind === 'plane' ? shape.lie : i < 2 ? 'level' : 'upright', q, square: isSquare(shape) });
        return;
      }
      const q = pts.map((p) => centred(s.marks[p], s));
      if (Math.abs(area(q)) < 2e-5) return;
      (pts.some((p) => isOut(s, p)) ? almost : out).push({ shape, lie: shape.kind === 'plane' ? shape.lie : i < 2 ? 'level' : 'upright', q, square: isSquare(shape) });
    });
  }
  return out.length ? out : almost; // (a hidden corner, guessed from the other three, or one that is only on its side's line is good enough to start from when there is no better)
}
const area = (q: Pt[]) => q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]; return s + p[0] * n[1] - n[0] * p[1]; }, 0) / 2;

/** cameras at the origin that would see the faces as they are marked, for one focal length: which way is up, then the room's axes */
function firstCamera(faces: Seen[], F: number, s: Shot): number[] | null {
  const dirs = faces.map((f) => ({ f, d: faceDirs(f.q, F) })).filter((x): x is { f: Seen; d: { a: V3; b: V3 } } => !!x.d);
  if (!dirs.length) return null;
  let up: V3 = [0, 0, 0];
  const sides: { h: V3; square: boolean }[] = [];
  for (const { f, d } of dirs) {
    let u: V3, h = d.a;
    if (f.lie === 'level') u = cross(d.a, d.b);
    else if (f.lie === 'upright') { const v = Math.abs(d.a[1]) > Math.abs(d.b[1]); u = v ? d.a : d.b; h = v ? d.b : d.a; } else continue;
    if (u[1] > 0) u = mul(u, -1);
    up = add(up, mul(u, Math.sqrt(Math.abs(area(f.q)))));
    sides.push({ h, square: f.square });
  }
  if (!sides.length) { up = [0, -1, 0]; sides.push({ h: dirs[0].d.a, square: true }); }
  up = unit(up);
  // the room's axes: along the first square face's side, evened out over the others (they are square to it: modulo a quarter turn)
  const ref = sides.find((x) => x.square) ?? sides[0];
  const x0 = unit(sub(ref.h, mul(up, dot(ref.h, up)))), y0 = cross(up, x0);
  let c = 0, si = 0;
  for (const { h, square } of sides) if (square || h === ref.h) { const t = 4 * Math.atan2(dot(h, y0), dot(h, x0)); c += Math.cos(t); si += Math.sin(t); }
  const t = Math.atan2(si, c) / 4;
  const X = add(mul(x0, Math.cos(t)), mul(y0, Math.sin(t))), Y = cross(up, X);
  const like: FreeCam = { pos: [0, 0, 0], pan: 0, tilt: 0, roll: 0, lens: lensOf(F, s), shiftX: 0, shiftY: 0, sensorW: SENSOR, sensorH: 24, fit: 'AUTO', near: 0.02, far: 200 };
  return vecOf(fromAxes([0, 0, 0], [X[2], Y[2], up[2]], [X[0], Y[0], up[0]], like), s);
}

const GRID = [13, 17, 21, 26, 32, 40, 52, 70, 100];

// ---- points from known cameras: a linear system ------------------------------------------------------------------------------

/** a shape can be placed when enough of its corners are marked in the pictures whose cameras are known (or are known already) */
function placeable(sc: PocScene, s: Shape, cams: Map<string, unknown>, known: Map<string, unknown>): boolean {
  const n = s.pts.filter((p) => known.has(p) || sc.shots.some((h) => cams.has(h.id) && usable(h, p))).length;
  return n >= (s.kind === 'plane' ? (s.skew ? 4 : 3) : 4);
}

/**
 * Where the points are that are not known yet. With the cameras known, a mark says which line its point is on, and a shape says
 * which way its edges run (read off the picture: a level edge lies where its line of sight meets level ground), so all of it is
 * linear. A group of shapes nothing ties to the rest is as far away as the rest, or as its own set lengths say.
 */
function placePoints(sc: PocScene, cams: Map<string, number[]>, known: Map<string, V3>, depth: number): Map<string, V3> {
  const shapes = sc.shapes.filter((s) => placeable(sc, s, cams, known));
  const want = new Map<string, number>(), roles = rolesOf(sc), open = openings(sc), rises = risesOf(sc);
  const ask = (p: string) => { if (!known.has(p) && !want.has(p)) want.set(p, want.size); };
  for (const s of shapes) s.pts.forEach(ask);
  const shapePts = new Set(shapes.flatMap((s) => s.pts));
  for (const p of sc.points) {
    if (shapePts.has(p.id) || known.has(p.id)) continue;
    const f = facePts(sc, p.on), seen = sc.shots.filter((h) => cams.has(h.id) && usable(h, p.id)).length;
    if ((f && seen && f.every((k) => known.has(k) || shapePts.has(k))) || seen > 1 || linesOf(sc, p.id).some((l) => l.every((k) => known.has(k) || shapePts.has(k)))) ask(p.id);
  }
  const n = want.size * 3;
  const out = new Map<string, V3>();
  if (!n) return out;
  const A = new Float64Array(n * n), b = new Float64Array(n);
  /** one equation: Σ kᵢ·pᵢ = c, for points known or not */
  const eq = (terms: [string, V3][], c: number, w: number) => {
    const cols: [number, number][] = [];
    for (const [p, k] of terms) {
      const at = known.get(p);
      if (at) c -= dot(k, at);
      else { const i = want.get(p)! * 3; cols.push([i, k[0]], [i + 1, k[1]], [i + 2, k[2]]); }
    }
    for (const [i, a] of cols) { b[i] += w * a * c; for (const [j, d] of cols) A[i * n + j] += w * a * d; }
  };
  const parent = new Map<string, string>([...want.keys()].map((p) => [p, p]));
  const root = (p: string): string => { let r = p; while (parent.get(r) !== r) r = parent.get(r)!; return r; };
  const tie = (ps: string[]) => { const u = ps.filter((p) => parent.has(p)); for (const p of u) parent.set(root(p), root(u[0])); };
  const fixed = new Set<string>(); // (groups tied to something known)

  const shotsIn = sc.shots.filter((h) => cams.has(h.id));
  const ray = new Map<string, { o: V3; d: V3 }[]>();
  const eyes = new Map(shotsIn.map((h) => [h.id, basis(camOf(cams.get(h.id)!, h))]));
  const sight = (h: Shot, p: string): V3 => {
    const v = cams.get(h.id)!, { f, r, u } = eyes.get(h.id)!, F = Math.exp(v[6]), [mx, my] = centred(h.marks[p], h);
    return unit(add(mul(f, F), add(mul(r, mx), mul(u, -my))));
  };
  for (const h of shotsIn) {
    const v = cams.get(h.id)!, o: V3 = [v[0], v[1], v[2]], { f, r, u } = eyes.get(h.id)!, F = Math.exp(v[6]);
    for (const p of want.keys()) {
      if (!usable(h, p)) continue;
      const [mx, my] = centred(h.marks[p], h), w = (h.trust ?? 1) * (roles.get(h.id)?.has(p) ? 0.01 : 1);
      const k1 = sub(mul(r, F), mul(f, mx)), k2 = sub(mul(u, -F), mul(f, my));
      eq([[p, k1]], dot(k1, o), w); eq([[p, k2]], dot(k2, o), w);
      if (!ray.has(p)) { ray.set(p, []); eq([[p, f]], dot(f, o) + depth, 1e-6); }
      ray.get(p)!.push({ o, d: sight(h, p) });
    }
  }
  const normals = new Map<string, V3[]>(); // a shape's edge directions, by class
  for (const s of shapes) {
    const cls = CLASSES[s.kind];
    /** the plane through the eye and an edge, by class */
    const looks = cls.map((es) => es.flatMap(([a, b]) => {
      const got: { n: V3; w: number }[] = [];
      // (where a corner out of view was marked says nothing of which way its other sides run)
      for (const h of shotsIn) if (usable(h, s.pts[a]) && usable(h, s.pts[b]) && tellsWay(h, s.pts[a], s.pts[b])) { const c = cross(sight(h, s.pts[a]), sight(h, s.pts[b])); if (len(c) > 1e-4) got.push({ n: unit(c), w: len(c) }); }
      if (known.has(s.pts[a]) && known.has(s.pts[b])) got.push({ n: unit(sub(known.get(s.pts[b])!, known.get(s.pts[a])!)), w: -1 });
      return got;
    }));
    let dirs: V3[] | null = null;
    /** the level direction a class of edges runs in, as an angle (and its weight) */
    const heading = (k: number, quarter: number): [number, number] => {
      let c = 0, si = 0;
      for (const { n: m, w } of looks[k]) { const d = w < 0 ? m : cross(m, Z); const l = Math.hypot(d[0], d[1]); if (l < 0.02) continue; const t = 2 * (Math.atan2(d[1], d[0]) - quarter); c += Math.cos(t) * Math.abs(w) * l; si += Math.sin(t) * Math.abs(w) * l; }
      return [c, si];
    };
    const flat = (pairs: [number, number][]): V3 => {
      const c = pairs.reduce((q, p) => q + p[0], 0), si = pairs.reduce((q, p) => q + p[1], 0);
      let t = Math.atan2(si, c) / 2;
      if (isSquare(s)) t = (Math.round(t / (Math.PI / 2)) * Math.PI) / 2;
      return [Math.cos(t), Math.sin(t), 0];
    };
    if (s.kind === 'cube' || (s.lie === 'level' && !s.skew)) { const h = flat([heading(0, 0), heading(1, Math.PI / 2)]); dirs = [h, [-h[1], h[0], 0], Z]; }
    else if (s.lie === 'upright' && !s.skew) {
      const lean = (k: number) => { const l = looks[k]; return l.length ? l.reduce((q, e) => q + (e.w < 0 ? 1 - Math.abs(e.n[2]) : Math.abs(e.n[2])), 0) / l.length : 0.5; };
      const v = rises.get(s.id) ?? (lean(0) < lean(1) ? 0 : 1);
      const h = flat([heading(1 - v, 0)]);
      dirs = v ? [h, Z] : [Z, h];
    } else if (!s.skew) {
      const h = shotsIn.find((x) => s.pts.every((p) => usable(x, p) && !isOut(x, p)));
      const v = h && cams.get(h.id)!, d = h && v ? faceDirs(s.pts.map((p) => centred(h.marks[p], h)), Math.exp(v[6])) : null;
      if (d && h) { const { f, r, u } = eyes.get(h.id)!; dirs = [d.a, d.b].map((c) => add(add(mul(r, c[0]), mul(u, -c[1])), mul(f, c[2]))); }
    }
    if (dirs) {
      normals.set(s.id, dirs);
      cls.forEach((es, k) => {
        const d = dirs![k], m1 = unit(cross(d, Math.abs(d[2]) < 0.9 ? Z : [1, 0, 0])), m2 = cross(d, m1);
        for (const [i, j] of es) for (const m of [m1, m2]) eq([[s.pts[j], m], [s.pts[i], mul(m, -1)]], 0, 1);
      });
    } else if (s.kind === 'plane' && s.lie === 'level') for (let k = 1; k < 4; k++) eq([[s.pts[k], Z], [s.pts[0], [0, 0, -1]]], 0, 1);
    tie(s.pts);
    if (s.pts.some((p) => known.has(p))) s.pts.forEach((p) => parent.has(p) && fixed.add(p));
  }
  const lay = (p: string, ref: string | undefined) => {
    const f = facePts(sc, ref);
    if (!f || !ref || (!want.has(p) && !known.has(p)) || !f.every((k) => want.has(k) || known.has(k))) return;
    const [id, k] = ref.split('#'), d = normals.get(id);
    let m: V3 | null = null;
    if (f.every((q) => known.has(q))) { const g = f.map((q) => known.get(q)!); m = unit(cross(sub(g[2], g[0]), sub(g[3], g[1]))); } else if (d) m = k === undefined ? cross(d[0], d[1]) : Number(k) < 2 ? Z : Number(k) % 2 ? d[0] : d[1];
    if (!m) return;
    eq([[p, m], [f[0], mul(m, -1)]], 0, 1);
    tie([p, ...f]);
    if (known.has(f[0])) fixed.add(p);
  };
  // what stands on the floor stands at one height
  let floor: string | null = null;
  for (const s of shapes) {
    if (s.on !== FLOOR) continue;
    // which end of an upright plane is its foot: the one lower on the picture
    const down = (p: string) => { const k = known.get(p); if (k) return k[2]; const h = shotsIn.find((q) => usable(q, p)); return h ? -h.marks[p][1] : NaN; };
    let ft = feet(s, down);
    if (s.kind === 'plane' && s.lie === 'upright') {
      const d = normals.get(s.id), v = d && Math.abs(d[0][2]) > 0.9 ? 0 : 1; // the side that goes up
      const ends = v ? [[0, 1], [3, 2]] : [[0, 3], [1, 2]];
      const low = ends.map((e) => { const y = e.map((i) => down(s.pts[i])).filter((q) => !Number.isNaN(q)); return y.length ? y.reduce((a, c) => a + c, 0) / y.length : 0; });
      ft = ends[low[0] < low[1] ? 0 : 1].map((i) => s.pts[i]);
    }
    if (hangs(open, s, ft)) continue;
    for (const p of ft) {
      if (floor === null) { floor = p; continue; }
      eq([[p, Z], [floor, [0, 0, -1]]], 0, 1);
      tie([p, floor]);
      if (known.has(floor)) fixed.add(p); else if (known.has(p)) fixed.add(floor);
    }
  }
  for (const s of shapes) if (s.on && s.on !== FLOOR) for (const p of s.kind === 'plane' ? s.pts : s.pts.slice(4)) lay(p, s.on);
  for (const p of sc.points) if (p.on) lay(p.id, p.on);
  for (const r of sc.rules ?? []) if (r.kind === 'flat') for (const p of flatPts(sc, r.b) ?? []) lay(p, r.a);
  for (const r of sc.rules ?? []) {
    if (r.kind !== 'on' || ![...r.a, r.b].every((p) => want.has(p) || known.has(p))) continue;
    const [a, b] = r.a, p = r.b, seen = shapePts.has(p) || sc.shots.some((h) => cams.has(h.id) && usable(h, p));
    if (seen) {
      // which way the side runs: as it is known, or as its shape's sides do
      let d: V3 | null = known.has(a) && known.has(b) ? unit(sub(known.get(b)!, known.get(a)!)) : null;
      for (const s of shapes) { const i = s.pts.indexOf(a), j = s.pts.indexOf(b), k = CLASSES[s.kind].findIndex((es) => es.some(([q, w]) => (q === i && w === j) || (q === j && w === i))); if (!d && k >= 0) d = normals.get(s.id)?.[k] ?? null; }
      if (!d) continue;
      const m = unit(cross(d, Math.abs(d[2]) < 0.9 ? Z : [1, 0, 0]));
      for (const q of [m, cross(d, m)]) eq([[p, q], [a, mul(q, -1)]], 0, 1);
    } else {
      const [P, Q, R] = [a, b, p].map((k) => sc.points.find((x) => x.id === k)?.pos), l = P && Q ? sub(Q, P) : null, t = P && R && l ? dot(sub(R, P), l) / (dot(l, l) || 1) : 0.5;
      for (const e of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as V3[]) eq([[p, e], [a, mul(e, t - 1)], [b, mul(e, -t)]], 0, 1);
    }
    tie([p, a, b]);
    if (known.has(a)) fixed.add(p); else if (known.has(p)) fixed.add(a);
  }
  for (let i = 0; i < n; i++) A[i * n + i] += 1e-11;
  if (!cholesky(A, n)) return out;
  cholSolve(A, n, b);
  for (const [p, i] of want) out.set(p, [b[i * 3], b[i * 3 + 1], b[i * 3 + 2]]);

  // set lengths: a free group is as big as they say (a similar scene, nearer or farther: it still covers the same marks)
  const eye = shotsIn[0] ? cams.get(shotsIn[0].id)! : [0, 0, 0], o: V3 = [eye[0], eye[1], eye[2]];
  const free = new Map<string, { logs: number[]; pts: string[] }>();
  for (const p of want.keys()) { const r = root(p); const g = free.get(r) ?? { logs: [], pts: [] }; g.pts.push(p); free.set(r, g); }
  for (const p of fixed) if (parent.has(p)) free.delete(root(p));
  // marks that disagree pull such a system toward nothing (all zeros fits any of them): each free group back to the usual distance
  for (const g of free.values()) {
    const seen = g.pts.flatMap((p) => { const h = shotsIn[0] && usable(shotsIn[0], p) ? shotsIn[0] : null; return h ? [dot(sub(out.get(p)!, o), eyes.get(h.id)!.f)] : []; });
    const k = depth / (seen.reduce((a, c) => a + c, 0) / (seen.length || 1));
    if (seen.length && Number.isFinite(k)) for (const p of g.pts) out.set(p, add(o, mul(sub(out.get(p)!, o), k)));
  }
  for (const m of sc.measures) if (m.len && out.has(m.a) && out.has(m.b) && root(m.a) === root(m.b)) free.get(root(m.a))?.logs.push(Math.log(m.len / (dist(out.get(m.a)!, out.get(m.b)!) + 1e-9)));
  const set = [...free.values()].filter((g) => g.logs.length);
  const all = set.map((g) => g.logs.reduce((a, c) => a + c, 0) / g.logs.length);
  const mid = all.length && !known.size ? all.reduce((a, c) => a + c, 0) / all.length : 0;
  for (const g of free.values()) {
    const k = Math.exp(g.logs.length ? g.logs.reduce((a, c) => a + c, 0) / g.logs.length : mid);
    if (Number.isFinite(k)) for (const p of g.pts) out.set(p, add(o, mul(sub(out.get(p)!, o), k)));
  }
  return out;
}

// ---- a further camera from known points ----------------------------------------------------------------------------------------

/** where a picture can have been taken, from the scene points marked on it, the likeliest first (none: too few of them, or nothing fits) */
function resect(sc: PocScene, s: Shot, pts: Map<string, V3>): { cam: number[]; cost: number }[] {
  const role = rolesOf(sc).get(s.id), ids = Object.keys(s.marks).filter((p) => pts.has(p) && usable(s, p) && !role?.has(p));
  // corners out of view of which it is known along which side they are: that side is seen
  const lines = Object.keys(s.marks).filter((p) => { const r = role?.get(p); return pts.has(p) && usable(s, p) && r && r !== 'weak' && r !== 'none' && pts.has(r.line); });
  const ways = looks(sc, s, s.hold === 'lens' && s.cam ? [focalOf(s.cam.lens, s)] : GRID.map((l) => focalOf(l, s))).slice(0, 6), few = 2 * ids.length + lines.length < (s.hold === 'lens' ? 6 : 8);
  // (with few of them the way it looks has to be read off its own edges, and they only say where it stood)
  if (ids.length < 2 || 2 * ids.length + lines.length < 5 || (few && !ways.length)) return [];
  const P = ids.map((p) => pts.get(p)!), M = ids.map((p) => centred(s.marks[p], s));
  const mid = mul(P.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / P.length);
  const spread = Math.sqrt(P.reduce((a, p) => a + dist(p, mid) ** 2, 0) / P.length);
  const mc: Pt = [M.reduce((a, m) => a + m[0], 0) / M.length, M.reduce((a, m) => a + m[1], 0) / M.length];
  const seen = Math.sqrt(M.reduce((a, m) => a + (m[0] - mc[0]) ** 2 + (m[1] - mc[1]) ** 2, 0) / M.length) + 1e-4;
  const lenses = s.hold === 'lens' && s.cam ? [s.cam.lens] : [16, 24, 35, 55, 90];
  const starts: number[][] = [], own: number[][] = [];
  const base: FreeCam = camOf([0, 0, 0, 0, 0, 0, 0], s);
  // from a face whose corners are all known: its sides in the camera's space are its sides in the scene
  for (const shape of sc.shapes) for (const { pts: q } of facesOf(shape)) {
    if (!q.every((p) => ids.includes(p))) continue;
    const m = q.map((p) => centred(s.marks[p], s)), self = faceFocal(m);
    for (const F of [...lenses.map((l) => focalOf(l, s)), ...(self && s.hold !== 'lens' ? [self] : [])]) {
      const d = faceDirs(m, F);
      if (!d) continue;
      const w = q.map((p) => pts.get(p)!), a = unit(sub(w[1], w[0])), nn = unit(cross(a, sub(w[3], w[0]))), bb = cross(nn, a), nc = cross(d.a, d.b);
      const row = (k: number): V3 => add(add(mul(a, d.a[k]), mul(bb, d.b[k])), mul(nn, nc[k]));
      const r = row(0), f = row(2);
      const cam = fromAxes([0, 0, 0], f, r, { ...base, lens: lensOf(F, s) });
      const at = stand(cam, F, P, M);
      if (at) starts.push(vecOf({ ...cam, pos: at }, s));
    }
  }
  // the way its own edges say it looks: that is up to a quarter turn
  for (const l of ways) for (let q = 0; q < 4; q++) {
    const cam = camOf([0, 0, 0, l.pan + (q * Math.PI) / 2, l.tilt, l.roll, Math.log(l.F)], s), at = stand(cam, l.F, P, M, lines.map((p) => ({ p: pts.get(p)!, q: pts.get((role!.get(p) as { line: string }).line)!, m: centred(s.marks[p], s) })));
    if (at) (l === ways[0] ? own : starts).push(vecOf({ ...cam, pos: at }, s));
  }
  if (!few && !ways.length) for (const l of lenses) for (let k = 0; k < 12; k++) for (const tilt of [0, -0.45]) {
    const F = focalOf(l, s), pan = (k * Math.PI) / 6, cam: FreeCam = { ...base, lens: l, pan, tilt };
    const at = stand(cam, F, P, M) ?? sub(mid, mul(basis(cam).f, (spread * F) / seen));
    starts.push(vecOf({ ...cam, pos: at }, s));
  }
  const one: PocScene = { ...sc, shapes: [], measures: [], pins: [], rules: [], points: [], shots: [s] };
  const go = (v: number[], iters: number, still = few) => {
    const p = problem(one, { cams: new Map([[s.id, v]]), pts: new Map([...ids, ...lines, ...lines.map((q) => (role!.get(q) as { line: string }).line)].map((q) => [q, pts.get(q)!])) }, {});
    for (const i of p.pt.values()) { p.held.add(i); p.held.add(i + 1); p.held.add(i + 2); }
    if (still) for (const i of [3, 4, 5, 6]) p.held.add(i);
    const cost = solveLM(p.x, p.blocks, { iters, held: p.held });
    return { cam: Array.from(p.x.subarray(0, 7)), cost };
  };
  starts.push(...own);
  if (!starts.length) return [];
  const part = 6 / starts.length;
  const tried = starts.map((v) => { step(part, 'Finding where the next picture was taken'); return go(v, 6); }).filter((r) => Number.isFinite(r.cost)).sort((a, b) => a.cost - b.cost).slice(0, 5).map((r) => { step(0.4, 'Finding where the next picture was taken'); return go(r.cam, 40); }).sort((a, b) => a.cost - b.cost);
  const out: typeof tried = [];
  const take = (r: { cam: number[]; cost: number }) => { if (Number.isFinite(r.cost) && out.every((o) => o.cam.some((v, i) => Math.abs(v - r.cam[i]) > 0.02))) out.push(r); };
  // a picture that shows a thing otherwise than the rest does would rather have an odd lens than say so: also as its own edges have it, whatever that costs
  const plain = few || !own.length ? null : own.map((v) => go(v, 12, true)).sort((a, b) => a.cost - b.cost)[0];
  if (tried[0]) take(tried[0]);
  if (plain) take(plain);
  tried.slice(1).forEach(take);
  return out;
}
/** where a camera that looks this way has to stand to see the points where they are marked (least squares; null: behind them) */
function stand(c: FreeCam, F: number, P: V3[], M: Pt[], along: { p: V3; q: V3; m: Pt }[] = []): V3 | null {
  const { f, r, u } = basis(c), A = new Float64Array(9), b = new Float64Array(3);
  P.forEach((p, i) => { for (const k of [sub(mul(r, F), mul(f, M[i][0])), sub(mul(u, -F), mul(f, M[i][1]))]) { const q = dot(k, p); for (let a = 0; a < 3; a++) { b[a] += k[a] * q; for (let e = 0; e < 3; e++) A[a * 3 + e] += k[a] * k[e]; } } });
  // a side that passes a place on the picture: the eye is in the plane of the two
  for (const { p, q, m } of along) { const k = cross(unit(sub(q, p)), add(add(mul(r, m[0]), mul(u, -m[1])), mul(f, F))), e = dot(k, p); for (let a = 0; a < 3; a++) { b[a] += k[a] * e; for (let g = 0; g < 3; g++) A[a * 3 + g] += k[a] * k[g]; } }
  for (let a = 0; a < 3; a++) A[a * 4] += 1e-9;
  if (!cholesky(A, 3)) return null;
  cholSolve(A, 3, b);
  const o: V3 = [b[0], b[1], b[2]];
  return P.filter((p) => dot(sub(p, o), f) > 0.02).length > P.length / 2 ? o : null;
}

// ---- the whole solve ----------------------------------------------------------------------------------------------------------

/** told how far a solve is (0 to 1) and what it is at: set while one runs */
export type Tick = (at: number, what: string) => void;
let step: (units: number, what: string) => void = () => {};
const ticking = (total: number, tick?: Tick) => { let done = 0; step = tick ? (n, what) => { done += n; tick(Math.min(0.99, done / total), what); } : () => {}; };

export interface Solved {
  st: State;
  cost: number;
  /** what moved the scene as a whole (a length was set: it grew about its anchor); the blocking built in it goes along */
  move: { k: number; from: V3; to: V3 };
}

const active = (sc: PocScene) => sc.shots.filter((s) => !s.off);
/** the scene with only the pictures a solution has a camera for: what is on others says nothing of where things are in it */
const placedIn = (sc: PocScene, st: { cams: Map<string, unknown> }): PocScene => (active(sc).every((s) => st.cams.has(s.id)) ? sc : { ...sc, shots: sc.shots.filter((s) => st.cams.has(s.id)) });
const solvedOf = (sc: PocScene): State => ({
  cams: new Map(active(sc).filter((s) => s.cam).map((s) => [s.id, vecOf(s.cam!, s)])),
  pts: new Map(sc.points.filter((p) => p.pos).map((p) => [p.id, p.pos!])),
});

const hasLength = (sc: PocScene, st: State) => sc.measures.some((m) => m.len && st.pts.has(m.a) && st.pts.has(m.b));

/** the two corners that say how large a shape is: across from each other (`far`: the number of the one across from the first), or the ends of an edge whose
 *  length is known when it runs on out of view */
export const longOf = (o: Openings, s: Shape, far: number): [string, string] => { const [i, j] = (o.has(s.id) && edgesOf(s).find(([a, b]) => spans(o, s, a, b))) || [0, far]; return [s.pts[i], s.pts[j]]; };

/** two corners that say how large the scene is: across a shape, or as much of it as is known (of the first shape that has such, or of what is tied to it) */
function firmest(sc: PocScene, st: State, s: Shape, soft: Set<string>): [string, string] {
  if (!soft.size) return longOf(new Map(), s, 2);
  const ties = tiesOf(sc), own = ties.get(s.pts[0]), all = [s, ...sc.shapes.filter((x) => x !== s && ties.get(x.pts[0]) === own)];
  const pair = (x: Shape): [string, string] | null => { const f = x.pts.filter((p) => !soft.has(p) && st.pts.has(p)); let best: [string, string] | null = null, d = 1e-4; for (const p of f) for (const q of f) { const l = dist(st.pts.get(p)!, st.pts.get(q)!); if (l > d * 1.0001) { d = l; best = [p, q]; } } return best; };
  for (const x of all) { const p = pair(x); if (p) return p; }
  return longOf(openings(sc), s, 2);
}

/** where the scene is held: the first shape that has a place, there; its size, when no length is set */
export function gaugeOf(sc: PocScene, st: State): Gauge {
  const s = sc.shapes.find((x) => x.pts.every((p) => st.pts.has(p)));
  if (!s) return {};
  const heldCam = sc.shots.some((h) => h.hold === 'camera' && st.cams.has(h.id));
  const g: Gauge = heldCam ? {} : { square: s.id }; // (a held camera says which way the room faces)
  // (of a shape that runs on out of view: a corner and a length that do not depend on how far it was marked)
  const soft = softOf(sc), first = s.pts.find((p) => !soft.has(p)) ?? s.pts[0], [a, b] = firmest(sc, st, s, soft);
  if (!heldCam) g.anchor = { p: first, at: st.pts.get(first)! };
  if (!hasLength(sc, st)) g.size = { a, b, len: dist(st.pts.get(a)!, st.pts.get(b)!) || 2 };
  return g;
}

/** fresh points put as far away as their pins say (a start: the solver holds them there) */
function reach(sc: PocScene, cams: Map<string, number[]>, fresh: Map<string, V3>, known: Map<string, V3>) {
  if (!sc.pins?.length) return;
  const ties = tiesOf(sc), at = (p: string) => fresh.get(p) ?? known.get(p);
  for (const g of livePins(sc, ties)) {
    const c = cams.get(g.shot), p = at(g.p), q = at(g.q), own = ties.get(g.p);
    if (g.corner || !c || !p || !q || [...known.keys()].some((x) => ties.get(x) === own)) continue;
    const e: V3 = [c[0], c[1], c[2]], k = (g.k * dist(q, e)) / (dist(p, e) || 1);
    if (Number.isFinite(k) && k > 0) for (const [x, v] of fresh) if (ties.get(x) === own) fresh.set(x, add(e, mul(sub(v, e), k)));
  }
}

/** add what is not in the state yet: points the known cameras see, then pictures that share points, and so on */
function grow(all: PocScene, st: State): { st: State; cost: number } {
  const shots = active(all), upTo = (cams: Map<string, unknown>): PocScene => placedIn(all, { cams });
  let cur = st, cost = Infinity;
  for (let round = 0; round <= shots.length; round++) {
    // (what a picture says that has no place yet says nothing of where things are now)
    const sc = upTo(cur.cams);
    const eye = [...cur.cams.values()][0], some = [...cur.pts.values()];
    const depth = eye && some.length ? some.reduce((a, p) => a + dist(p, [eye[0], eye[1], eye[2]]), 0) / some.length : 3;
    const more = placePoints(sc, cur.cams, cur.pts, depth);
    reach(sc, cur.cams, more, cur.pts);
    if (more.size) cur = { cams: cur.cams, pts: new Map([...cur.pts, ...more]) };
    if (more.size || round === 0) { const r = refine(sc, cur, gaugeOf(sc, cur), 25); cur = r.st; cost = r.cost; step(2, 'Fitting everything together'); }
    // corners put somewhere only because nothing says where they are do not say where the next picture was taken: it says where they are
    const soft = softOf(sc), firm = soft.size ? new Map([...cur.pts].filter(([p]) => !soft.has(p))) : cur.pts;
    const left = shots.filter((s) => !cur.cams.has(s.id)).map((s) => ({ s, n: Object.keys(s.marks).filter((p) => firm.has(p) && usable(s, p) && !isOut(s, p)).length })).sort((a, b) => b.n - a.n);
    let added = false;
    for (const { s } of left) {
      // (several places can fit what the two share: what else is on the picture says which)
      const more = upTo(new Map<string, unknown>([...cur.cams, [s.id, 1]])), tried = resect(more, s, firm).slice(0, 4).map((r) => {
        const cams = new Map([...cur.cams, [s.id, r.cam]]), next: State = { cams, pts: new Map([...cur.pts, ...placePoints(more, cams, firm, depth)]) };
        const got = refine(more, next, gaugeOf(more, next), 25);
        return lost(more, got.st, s) ? refine(more, got.st, gaugeOf(more, got.st), 40) : got;
        // (one whose marks fit nowhere is of another place, or they are not those corners: it would only pull the rest apart)
      }).filter((r) => Number.isFinite(r.cost) && !odd(more, r.st) && !lost(more, r.st, s)).sort((a, b) => a.cost - b.cost);
      if (!tried[0]) continue;
      cur = tried[0].st; cost = tried[0].cost; added = true;
      break;
    }
    if (!added) break;
  }
  return { st: cur, cost };
}

/** a scene from nothing but its marks */
function fromScratch(sc: PocScene): { st: State; cost: number } | null {
  const shots = active(sc);
  const held = shots.filter((s) => s.hold === 'camera' && s.cam);
  if (held.length) return grow(sc, { cams: new Map(held.map((s) => [s.id, vecOf(s.cam!, s)])), pts: new Map() });
  const some = (s: Shot) => (s.hold === 'lens' && s.cam ? [focalOf(s.cam.lens, s)] : GRID.map((l) => focalOf(l, s)));
  const seeds = shots.map((s) => ({ s, faces: facesIn(sc, s), ways: looks(sc, s, some(s)).slice(0, 8) })).filter((x) => x.faces.length || x.ways.length).sort((a, b) => b.faces.length - a.faces.length || (b.faces.length ? Math.abs(area(b.faces[0].q)) - Math.abs(area(a.faces[0].q)) : b.ways.length - a.ways.length));
  let best: { st: State; cost: number } | null = null;
  for (const { s, faces, ways } of seeds.slice(0, 2)) {
    const lenses = s.hold === 'lens' && s.cam ? [focalOf(s.cam.lens, s)] : [...GRID.map((l) => focalOf(l, s)), ...faces.map((f) => faceFocal(f.q)).filter((f): f is number => !!f).slice(0, 8)];
    const one: PocScene = { ...sc, shots: [s] };
    const tried = [...lenses.map((F) => firstCamera(faces, F, s)), ...ways.map((l) => [0, 0, 0, l.pan, l.tilt, l.roll, Math.log(l.F)])].flatMap((cam) => {
      if (!cam) return [];
      const cams = new Map([[s.id, cam]]), pts = placePoints(one, cams, new Map(), 3);
      if (!pts.size) return [];
      reach(one, cams, pts, new Map());
      const st: State = { cams, pts };
      step(1, 'Trying lenses');
      return [refine(one, st, gaugeOf(one, st), 12, 0.1, true)];
    }).filter((r) => Number.isFinite(r.cost)).sort((a, b) => a.cost - b.cost).slice(0, 4)
      .map((r) => { step(2, 'Refining the best of them'); return refine(one, r.st, gaugeOf(one, r.st), 40); }).sort((a, b) => a.cost - b.cost);
    if (!tried[0]) continue;
    const r = shots.length > 1 ? grow(sc, tried[0].st) : tried[0];
    // more pictures placed first, then what fits better
    if (!best || r.st.cams.size > best.st.cams.size || (r.st.cams.size === best.st.cams.size && r.cost < best.cost)) best = r;
  }
  return best;
}

/** turn and move a fresh solution so it lies on the scene as it was: a quarter turn about the vertical, and its size when no length is set */
function settle(sc: PocScene, st: State, was: State): State {
  const both = [...st.pts.keys()].filter((p) => was.pts.has(p));
  if (sc.shots.some((s) => s.hold === 'camera' && st.cams.has(s.id))) return st;
  if (both.length < 2) {
    if (hasLength(sc, st) || !st.pts.size) return st;
    // no length to go by: a size a room has, seen from three metres away
    const all = [...st.pts.values()], eyes = [...st.cams.values()];
    const k = 3 / (eyes.reduce((q, v) => q + all.reduce((t, p) => t + dist(p, [v[0], v[1], v[2]]), 0) / all.length, 0) / eyes.length);
    return Number.isFinite(k) ? { cams: new Map([...st.cams].map(([id, v]) => [id, [v[0] * k, v[1] * k, v[2] * k, ...v.slice(3)]])), pts: new Map([...st.pts].map(([id, p]) => [id, mul(p, k)])) } : st;
  }
  const mean = (m: Map<string, V3>) => mul(both.reduce((a, p) => add(a, m.get(p)!), [0, 0, 0] as V3), 1 / both.length);
  const a = mean(st.pts), b = mean(was.pts);
  const spread = (m: Map<string, V3>, c: V3) => Math.sqrt(both.reduce((q, p) => q + dist(m.get(p)!, c) ** 2, 0));
  const k = hasLength(sc, st) ? 1 : spread(was.pts, b) / (spread(st.pts, a) || 1);
  let best = 0, bd = Infinity;
  const spin = (p: V3, q: number): V3 => { const c = [1, 0, -1, 0][q], s = [0, 1, 0, -1][q]; return [c * p[0] - s * p[1], s * p[0] + c * p[1], p[2]]; };
  for (let q = 0; q < 4; q++) { const d = both.reduce((t, p) => t + dist(mul(spin(sub(st.pts.get(p)!, a), q), k), sub(was.pts.get(p)!, b)) ** 2, 0); if (d < bd) { bd = d; best = q; } }
  const go = (p: V3) => add(mul(spin(sub(p, a), best), k), b);
  return {
    cams: new Map([...st.cams].map(([id, v]) => { const [px, py, pz] = go([v[0], v[1], v[2]]); return [id, [px, py, pz, v[3] + (best * Math.PI) / 2, v[4], v[5], v[6]]]; })),
    pts: new Map([...st.pts].map(([id, p]) => [id, go(p)])),
  };
}

/**
 * Solve a scene. `quick` (a mark being dragged) goes a few steps on from what is solved; `warm` goes all the way from there and starts
 * from nothing only when that does not fit well; `full` always does both and keeps the better (what is there wins a tie, so nothing
 * jumps). null: not enough is marked yet.
 */
export function solveScene(all: PocScene, mode: 'quick' | 'warm' | 'full' | 'only-warm' = 'full', keep?: Gauge, o: { known?: Known; tick?: Tick; still?: Still } = {}): Solved | null {
  const one = asOne(homeOf(all)), sc = saying(one.sc), pics = active(sc).length, still = o.still && { ...o.still, p: one.twins.get(o.still.p) ?? o.still.p };
  ticking(2 + 2 * pics + (mode === 'quick' || mode === 'only-warm' ? 0 : Math.min(2, active(sc).filter((s) => Object.keys(s.marks).length > 2).length || 1) * (22 + 12 * (pics - 1))), o.tick);
  try { const q = solve(sc, mode, keep, o.known), r = q && still ? keepStill(sc, q, still) : q; if (r) for (const [p, as] of one.twins) { const at = r.st.pts.get(as); if (at) r.st.pts.set(p, [...at]); } return r; } finally { ticking(1); }
}
/** a camera that stays where it is on the floor's plan, with a point as far from it as it was: what is put right in a side view is the scene, not
 *  where it was seen from */
export interface Still { shot: string; at: V3; p: string; far: number }
function keepStill(sc: PocScene, r: Solved, w: Still): Solved {
  const c = r.st.cams.get(w.shot), p = r.st.pts.get(w.p);
  if (!c || !p || sc.shots.some((s) => s.hold === 'camera' && r.st.cams.has(s.id))) return r;
  const e: V3 = [c[0], c[1], c[2]], k = hasLength(sc, r.st) ? 1 : w.far / (dist(p, e) || w.far), t: V3 = [w.at[0] - k * e[0], w.at[1] - k * e[1], 0], go = (v: V3) => add(mul(v, k), t);
  return {
    cost: r.cost, move: { k: r.move.k * k, from: r.move.from, to: go(r.move.to) },
    st: { cams: new Map([...r.st.cams].map(([id, v]) => [id, [...go([v[0], v[1], v[2]]), ...v.slice(3)]])), pts: new Map([...r.st.pts].map(([id, v]) => [id, go(v)])) },
  };
}
/** what starting from nothing came to last time, and for which marks: pictures that do not agree never fit well, and trying again when nothing much
 *  has changed would come to the same. `odd`: with a lens there is hardly any of */
export interface Known { cost: number; marks: Record<string, Pt>; odd?: true }
const marksIn = (sc: PocScene): Record<string, Pt> => Object.fromEntries(active(sc).flatMap((s) => Object.entries(s.marks).filter(([p]) => !s.loose?.includes(p)).map(([p, m]) => [`${s.id} ${p}`, m])));
/** a lens nobody takes such a picture with: a solve that went on from something wrong ends there */
const odd = (sc: PocScene, st: State) => sc.shots.some((h) => { const v = st.cams.get(h.id), l = v && !h.hold ? lensOf(Math.exp(v[6]), h) : 28; return !(l > 9 && l < 300); });
export const knownOf = (sc: PocScene, r: Solved): Known => ({ cost: r.cost, marks: marksIn(saying(sc)), ...(odd(sc, r.st) ? { odd: true } : {}) });
/** how far the marks of corners that are seen are from where a solution has them, in thousandths of the picture's width */
function misses(sc: PocScene, st: State, pts?: string[], on?: string): number[] {
  const roles = rolesOf(sc), uv = new Float64Array(2), only = pts && new Set(pts);
  return active(sc).flatMap((h) => {
    const v = !on || h.id === on ? st.cams.get(h.id) : null;
    return v ? Object.entries(h.marks).flatMap(([p, m]) => { const q = st.pts.get(p); if (!q || (only && !only.has(p)) || !usable(h, p) || roles.get(h.id)?.has(p)) return []; const [mx, my] = centred(m, h); see(v, 0, q[0], q[1], q[2], uv); return [UNIT * Math.hypot(uv[0] - mx, uv[1] - my)]; }) : [];
  });
}
/** most of a picture's marks are far from where the scene has them: it is not placed, whatever its camera says */
const lost = (sc: PocScene, st: State, h: Shot): boolean => { const d = misses(sc, st, undefined, h.id).sort((a, b) => a - b); return d.length > 0 && d[d.length >> 1] > 60; };
/** is a solution that went on from the last one worth a start from nothing: it does not fit, or leaves out what could be solved */
export function doubtful(all: PocScene, r: { st: State; cost: number }, known?: Known): boolean {
  const sc = saying(all), marks = marksIn(sc), n = Object.keys(marks).length, was = known?.marks ?? {};
  // (a corner that was wrong and is put right: what fitted no better with it can fit well now. A hundredth of the picture is more than a touch)
  const same = !!known && n === Object.keys(was).length && Object.entries(marks).every(([k, m]) => was[k] && Math.hypot(m[0] - was[k][0], m[1] - was[k][1]) < 0.01);
  if (r.cost > (same ? Math.max(30 * n, 1.3 * known!.cost) : 6 * n)) return true;
  if (odd(sc, r.st) && !(same && known!.odd)) return true;
  // (one corner that is somewhere else altogether costs little: it is taken for a mistake)
  if (!same && Math.max(0, ...misses(placedIn(sc, r.st), r.st)) > 50) return true;
  if (active(sc).some((s) => !r.st.cams.has(s.id) && Object.keys(s.marks).length > 3)) return !same;
  return sc.shapes.some((s) => placeable(sc, s, new Map(active(sc).map((h) => [h.id, 1])), new Map()) && !s.pts.every((p) => r.st.pts.has(p)));
}

/** the shapes that went wrong while the scene was changed around them, the worst first: their marks are off, or they have no thickness left */
function strays(sc: PocScene, st: State): Shape[] {
  const open = openings(sc);
  return sc.shapes.flatMap((s) => {
    if (!s.pts.every((p) => st.pts.has(p))) return [];
    const off = misses(sc, st, s.pts), mean = off.reduce((a, d) => a + Math.min(400, d) ** 2, 0) / (off.length || 1);
    const e = edgesOf(s), l = (x: typeof e) => x.map(([i, j]) => dist(st.pts.get(s.pts[i])!, st.pts.get(s.pts[j])!)), thin = Math.min(...l(e.filter(([i, j]) => spans(open, s, i, j)))) < 0.002 * Math.max(...l(e));
    return off.length && (thin || mean > 6) ? [{ s, bad: thin ? Infinity : mean }] : [];
  }).sort((a, b) => b.bad - a.bad).map((x) => x.s);
}
/** …each placed again by its marks, and kept so where that fits better */
function lookAgain(sc: PocScene, was: { st: State; cost: number }): { st: State; cost: number } {
  let best = was;
  const seen = new Set<string>();
  // (one put right can show that another is wrong)
  for (let n = 0; n < 4; n++) {
    const s = strays(placedIn(sc, best.st), best.st).find((x) => !seen.has(x.id));
    if (!s) break;
    seen.add(s.id);
    const others = new Set(sc.shapes.flatMap((x) => (x === s ? [] : x.pts))), own = s.pts.filter((p) => !others.has(p));
    if (!own.length || own.length === best.st.pts.size) continue;
    const r = grow(sc, { cams: best.st.cams, pts: new Map([...best.st.pts].filter(([p]) => !own.includes(p))) });
    if (r.st.pts.size >= best.st.pts.size && r.cost < best.cost * 0.98 - 0.5) best = r;
  }
  return best;
}
function solve(sc: PocScene, mode: 'quick' | 'warm' | 'full' | 'only-warm', keep?: Gauge, known?: Known): Solved | null {
  const was = solvedOf(sc);
  let best: { st: State; cost: number } | null = null;
  if (was.cams.size && was.pts.size) {
    // what lost its marks or its shape is not part of the scene any more
    const live = new Set([...sc.shapes.flatMap((s) => s.pts), ...sc.points.filter((p) => p.on || linesOf(sc, p.id).length || active(sc).filter((s) => usable(s, p.id)).length > 1).map((p) => p.id)]);
    const st: State = { cams: was.cams, pts: new Map([...was.pts].filter(([p]) => live.has(p))) };
    if (st.pts.size) best = keep ? refine(sc, st, keep, 40) : mode === 'quick' ? refine(sc, st, gaugeOf(sc, st), 8) : grow(sc, st);
    if (best && !Number.isFinite(best.cost)) best = null;
    if (best && !keep && mode !== 'quick') best = lookAgain(sc, best);
  }
  if (mode !== 'only-warm' && (!best || mode === 'full' || (mode === 'warm' && doubtful(sc, best, known)))) {
    const raw = fromScratch(sc), cold = raw && lookAgain(sc, raw);
    if (cold && (!best || cold.st.cams.size > best.st.cams.size || (cold.st.cams.size === best.st.cams.size && cold.cost < best.cost * 0.97 - 0.5))) best = { st: settle(sc, cold.st, was), cost: cold.cost };
  }
  if (!best || !best.st.pts.size) return null;
  // (to the very end, so that solving it again moves nothing: next to no work where it is there already)
  const on = placedIn(sc, best.st);
  if (mode !== 'quick' && !keep) { const r = refine(on, best.st, gaugeOf(on, best.st), 40); if (r.cost <= best.cost) best = r; }

  // the lowest point is the floor (where a plane only runs on, it ends nowhere)
  const st = best.st, soft = softOf(on);
  const shapePts = sc.shapes.flatMap((s) => s.pts).filter((p) => st.pts.has(p)), firm = shapePts.filter((p) => !soft.has(p));
  const low = Math.min(...(firm.length ? firm : shapePts).map((p) => st.pts.get(p)![2]));
  const drop = (p: V3): V3 => [p[0], p[1], p[2] - low];
  const out: State = { cams: new Map([...st.cams].map(([id, v]) => [id, [v[0], v[1], v[2] - low, ...v.slice(3)]])), pts: new Map([...st.pts].map(([id, p]) => [id, drop(p)])) };
  // how the scene as a whole moved: up or down with its floor, or grown about its anchor when a length was set (a change that is a
  // similar scene, not a corner that was put right)
  const both = shapePts.filter((p) => was.pts.has(p));
  const move = { k: 1, from: [0, 0, low] as V3, to: [0, 0, 0] as V3 };
  if (both.length > 2) {
    const a = was.pts.get(both[0])!, b = out.pts.get(both[0])!;
    const sp = (m: Map<string, V3>, c: V3) => Math.sqrt(both.reduce((q, p) => q + dist(m.get(p)!, c) ** 2, 0));
    const k = sp(out.pts, b) / (sp(was.pts, a) || 1);
    const off = Math.sqrt(both.reduce((q, p) => q + dist(sub(out.pts.get(p)!, b), mul(sub(was.pts.get(p)!, a), k)) ** 2, 0));
    if (Number.isFinite(k) && Math.abs(k - 1) > 0.002 && off < 0.3 * Math.abs(k - 1) * sp(was.pts, a)) { move.k = k; move.from = a; move.to = b; }
  }
  return { st: out, cost: best.cost, move };
}

/** put a solution into the scene (an immer draft, or a copy of one's own): what was moved by hand stays that far from where it is solved */
export function applySolved(sc: PocScene, r: Solved | null) {
  const was = sc.objects.some((o) => o.on) ? { shapes: sc.shapes, points: sc.points.map((p) => ({ id: p.id, pos: p.pos })), objects: sc.objects.map((o) => ({ ...o })) } : null, grown = r?.move.k ?? 1;
  if (grown !== 1) for (const s of sc.shapes) if (s.moved) s.moved = mul(s.moved, grown);
  const by = shiftsOf(sc);
  for (const s of sc.shots) {
    if (s.off) continue;
    const v = r?.st.cams.get(s.id);
    if (v) s.cam = camOf(v, s); else if (s.hold !== 'camera') delete s.cam;
  }
  for (const p of sc.points) { const at = r?.st.pts.get(p.id), b = by.get(p.id); if (at) p.pos = b ? add(at, b) : at; else delete p.pos; }
  if (!r) return;
  const { k, from, to } = r.move;
  if (k === 1 && dist(from, to) < 1e-4) { if (was) rideAlong(sc, was, 1); return; }
  const go = (p: V3): V3 => add(mul(sub(p, from), k), to);
  for (const ob of sc.objects) { ob.pos = go(ob.pos); if (k !== 1) ob.scale = mul(ob.scale, k); }
  for (const a of sc.angles) a.cam = { ...a.cam, pos: go(a.cam.pos) };
  if (was) rideAlong(sc, was, k);
}

export { costOf, CUBE_FACES };
