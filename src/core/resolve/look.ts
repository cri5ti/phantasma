// Which way a camera looks, from how the edges on its picture run: an upright edge points to where up is, a level one of a shape that is square to the
// room along one of its two axes. No whole face is needed for it, so it also holds where walls run out of the picture. For a lens, every way of looking is
// tried on a grid and the likeliest are gone on from: a start for the solver (solve.ts), which has the last word. Pure.
import type { V3 } from '../freeCam';
import { risesOf, tellsWay } from './open';
import { centred, isSquare, lensOf } from './solve';
import type { PocScene, Pt, Shape, Shot } from './types';

/** an edge by the places of its ends, in picture widths from the middle */
type Edge = [Pt, Pt];
/** the edges of a shape by the way they run. `up`: those that go up; `a`, `b`: level ones, at right angles to each other */
interface Runs { up: Edge[]; a: Edge[]; b: Edge[]; square: boolean }

const SIDES: [number, number][][] = [[[0, 1], [3, 2]], [[1, 2], [0, 3]]];
const RIBS: [number, number][][] = [[[0, 4], [1, 5], [2, 6], [3, 7]], [[0, 1], [3, 2], [4, 5], [7, 6]], [[1, 2], [0, 3], [5, 6], [4, 7]]];

/** the ways a shape's edges can be read: of an upright plane that shares none it is not told which of its sides go up */
function readings(s: Shape, h: Shot, rises: Map<string, 0 | 1>): Runs[] {
  if (s.kind === 'plane' && (s.skew || s.lie === 'any')) return [];
  const has = (p: string) => !!h.marks[p] && !h.loose?.includes(p);
  const get = (es: [number, number][]): Edge[] => es.flatMap(([i, j]): Edge[] => (has(s.pts[i]) && has(s.pts[j]) && tellsWay(h, s.pts[i], s.pts[j]) ? [[centred(h.marks[s.pts[i]], h), centred(h.marks[s.pts[j]], h)]] : []));
  const square = isSquare(s);
  if (s.kind === 'cube') { const [up, a, b] = RIBS.map(get); return up.length + a.length + b.length ? [{ up, a, b, square }] : []; }
  const [p, q] = SIDES.map(get);
  if (!p.length && !q.length) return [];
  if (s.lie === 'level') return [{ up: [], a: p, b: q, square }];
  const both = [{ up: p, a: q, b: [], square }, { up: q, a: p, b: [], square }], k = rises.get(s.id);
  return k === undefined ? both : [both[k]];
}

/** past this (thousandths of the picture's width) an edge is simply wrong */
const CAP = 25 ** 2;

export interface Look { F: number; pan: number; tilt: number; roll: number; miss: number }

/** ways a picture can have been taken, the likeliest first: for each lens (`lenses`: focal lengths in picture widths) the best few. Empty: no edges to go by */
export function looks(sc: PocScene, h: Shot, lenses: number[], each = 2): Look[] {
  const rises = risesOf(sc), shapes = sc.shapes.map((s) => readings(s, h, rises)).filter((r) => r.length);
  const count = shapes.reduce((n, r) => n + r[0].up.length + r[0].a.length + r[0].b.length, 0);
  if (count < 3) return [];
  const out: Look[] = [];
  for (const F of lenses) {
    // an edge and the eye lie in one plane, and an edge's direction lies in it: how far it is out of it is how far the edge misses, in thousandths
    const flat = (e: Edge): V3 => { const [[a, b], [c, d]] = e; return [(b - d) * 1000, (c - a) * 1000, ((a * d - b * c) * 1000) / F]; };
    const set = shapes.map((rs) => rs.map((r) => ({ up: r.up.map(flat), a: r.a.map(flat), b: r.b.map(flat), square: r.square })));
    const cost = (pan: number, tilt: number, roll: number): number => {
      // the room's axes as the camera has them: x right, y down, z ahead
      const cp = Math.cos(pan), sp = Math.sin(pan), ct = Math.cos(tilt), st = Math.sin(tilt), cr = Math.cos(roll), sr = Math.sin(roll);
      const cam = (x: number, y: number, z: number): V3 => { const r = cp * x + sp * y, u = sp * st * x - cp * st * y + ct * z; return [cr * r + sr * u, -(cr * u - sr * r), -sp * ct * x + cp * ct * y + st * z]; };
      const U = cam(0, 0, 1), X = cam(1, 0, 0), Y = cam(0, 1, 0);
      const miss = (n: V3, d: V3) => { const v = n[0] * d[0] + n[1] * d[1] + n[2] * d[2]; return Math.min(CAP, v * v); };
      const sum = (l: V3[], d: V3) => { let t = 0; for (const n of l) t += miss(n, d); return t; };
      let all = 0;
      for (const rs of set) {
        let best = Infinity;
        for (const r of rs) {
          let c = sum(r.up, U);
          if (c >= best) continue;
          if (r.square) c += Math.min(sum(r.a, X) + sum(r.b, Y), sum(r.a, Y) + sum(r.b, X));
          else {
            // turned on its own: the way its longest level edge runs, and the others by it
            const l = [...r.a.map((n) => ({ n, a: true })), ...r.b.map((n) => ({ n, a: false }))].sort((p, q) => Math.hypot(...q.n) - Math.hypot(...p.n))[0];
            if (l) {
              const cr3 = (p: V3, q: V3): V3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]], w = cr3(U, l.n), k = Math.hypot(...w) || 1, d: V3 = [w[0] / k, w[1] / k, w[2] / k], e = cr3(U, d);
              c += sum(r.a, l.a ? d : e) + sum(r.b, l.a ? e : d);
            }
          }
          best = Math.min(best, c);
        }
        all += best;
      }
      // (pictures are taken level and about straight ahead, when nothing else says so)
      return all + (roll / 0.052) ** 2 + (tilt / 0.7) ** 2;
    };
    const D = Math.PI / 180, grid: Look[] = [];
    for (let t = -70; t <= 50; t += 5) for (let p = 0; p < 90; p += 4) grid.push({ F, pan: p * D, tilt: t * D, roll: 0, miss: cost(p * D, t * D, 0) });
    grid.sort((a, b) => a.miss - b.miss);
    const apart = (a: Look, b: Look) => { const d = Math.abs(a.pan - b.pan) % (Math.PI / 2); return Math.max(Math.min(d, Math.PI / 2 - d), Math.abs(a.tilt - b.tilt)); };
    const got: Look[] = [];
    const from: Look[] = [];
    for (const g of grid) { if (from.every((x) => apart(x, g) > 9 * D)) from.push(g); if (from.length >= 5) break; }
    for (const g of from) {
      const at = { ...g };
      for (let step = 3 * D; step > 0.02 * D; step *= 0.5) for (let again = 0, moved = true; moved && again < 12; again++) {
        moved = false;
        for (const [dp, dt, dr] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const c = cost(at.pan + dp * step, at.tilt + dt * step, at.roll + dr * step); if (c < at.miss) { at.pan += dp * step; at.tilt += dt * step; at.roll += dr * step; at.miss = c; moved = true; } }
      }
      if (Math.abs(at.roll) < 0.6 && got.every((x) => apart(x, at) > 3 * D)) got.push(at);
    }
    out.push(...got.sort((a, b) => a.miss - b.miss).slice(0, each));
  }
  // (a lens far from the usual is less likely)
  const odd = (l: Look) => (Math.log(lensOf(l.F, h) / 28) / 0.47) ** 2;
  return out.sort((a, b) => a.miss + odd(a) - b.miss - odd(b));
}
