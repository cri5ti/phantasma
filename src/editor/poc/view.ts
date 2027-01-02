// A camera's frame on a pane, and what goes between the two: scene points to pixels, pixels to lines of sight and to places on the
// picture. The panes, the gizmo and the drawing tools all work through this, so they do the same over a picture and in the 3D view.
import { basis, rayThrough, toScreen, viewProj } from '../../core/freeCam';
import { arcOf, bend, unbend } from '../../core/resolve/bulge';
import { add, cross, dot, mul, sub, unit } from '../../core/resolve/solve';
import { wholeOf } from '../../core/resolve/moved';
import { matrixOf, meshOf } from '../../core/resolve/objects';
import { pictured } from '../../core/resolve/place';
import { edgeOpen, openings } from '../../core/resolve/open';
import { posOf } from '../../core/resolve/report';
import { CUBE_FACES, type FreeCam, type PocScene, type Pt, type V3 } from '../../core/resolve/types';
import { colorOf } from '../../core/resolve/tones';
import type { Item } from '../../render/blockout';

export interface Frame { x: number; y: number; w: number; h: number }
export interface View {
  cam: FreeCam | null;
  f: Frame;
  vp: Float32Array | null;
  /** a scene point in the pane's pixels (null: behind the camera, or no camera) */
  px: (p: V3) => Pt | null;
  /** a straight edge between two pixels as the picture's lens draws it: the pixels along it, ends included */
  curve: (a: Pt, b: Pt) => Pt[];
  /** …around a face */
  ring: (q: Pt[]) => Pt[];
  /** a segment, cut where it goes behind the camera */
  seg: (a: V3, b: V3) => [number, number, number, number] | null;
  ray: (x: number, y: number) => { o: V3; d: V3 } | null;
  /** pixels ↔ a place on the picture (0…1) */
  mark: (x: number, y: number) => Pt;
  at: (m: Pt) => Pt;
  /** a side view: which way it looks (its lines of sight are parallel) */
  dir?: V3;
  /** metres a pixel covers at a point */
  scale: (p: V3) => number;
}
const NEAR = 0.05;
/** `bulge`: the lens's, for a view that lies over a picture (src/core/resolve/bulge.ts) */
export function makeView(cam: FreeCam | null, f: Frame, bulge = 0): View {
  const aspect = f.w / Math.max(1, f.h), vp = cam ? viewProj(cam, aspect) : null;
  const at = (m: Pt): Pt => [f.x + m[0] * f.w, f.y + m[1] * f.h], mark = (x: number, y: number): Pt => [(x - f.x) / f.w, (y - f.y) / f.h];
  const to = (s: { x: number; y: number }): Pt => at(bend([s.x, s.y], f, bulge));
  // (a piece every 16 pixels, up to 40; zoomed in far, as many as keep it within a fraction of a pixel)
  const steps = (l: number) => Math.max(2, Math.ceil(Math.min(l / 16, Math.max(40, Math.sqrt(l) / 2))));
  const curve = (a: Pt, b: Pt): Pt[] => (bulge ? arcOf(mark(...a), mark(...b), f, bulge, steps(Math.hypot(a[0] - b[0], a[1] - b[1]))).map(at) : [a, b]);
  return {
    cam, f, vp, curve, mark, at,
    ring: (q) => q.flatMap((p, i) => curve(p, q[(i + 1) % q.length]).slice(0, -1)),
    px: (p) => { if (!vp) return null; const s = toScreen(vp, p); return s.w > NEAR ? to(s) : null; },
    seg: (a, b) => {
      if (!vp) return null;
      const wa = toScreen(vp, a).w, wb = toScreen(vp, b).w;
      if (wa < NEAR && wb < NEAR) return null;
      const cut = (bad: V3, good: V3, x: number, y: number): V3 => { const t = (NEAR * 1.01 - x) / (y - x); return [bad[0] + (good[0] - bad[0]) * t, bad[1] + (good[1] - bad[1]) * t, bad[2] + (good[2] - bad[2]) * t]; };
      const p = to(toScreen(vp, wa < NEAR ? cut(a, b, wa, wb) : a)), q = to(toScreen(vp, wb < NEAR ? cut(b, a, wb, wa) : b));
      return [p[0], p[1], q[0], q[1]];
    },
    ray: (x, y) => (cam ? rayThrough(cam, aspect, ...unbend(mark(x, y), f, bulge)) : null),
    scale: (p) => { if (!vp || !cam) return 0.01; const s = toScreen(vp, p); return (Math.max(NEAR, s.w) * 36) / (cam.lens * Math.max(f.w, f.h)); },
  };
}

// ---- side views ---------------------------------------------------------------------------------------------------------------

export type SideName = 'top' | 'front' | 'left' | 'right' | 'back' | 'bottom';
export const SIDES: { id: SideName; name: string; help: string }[] = [
  { id: 'top', name: 'Top', help: 'From above, the way the pictures look going up' }, { id: 'front', name: 'Front', help: 'From where the pictures were taken' },
  { id: 'left', name: 'Left', help: 'From the left of the pictures' }, { id: 'right', name: 'Right', help: 'From the right of the pictures' },
  { id: 'back', name: 'Back', help: 'From behind, towards the pictures’ cameras' }, { id: 'bottom', name: 'Bottom', help: 'From below' },
];
/** a side view's axes: right and up on the screen, and into it. The front is the side of the room the pictures were taken from:
 *  `quarter` turns from looking along +Y */
export function sideAxes(side: SideName, quarter: number): { r: V3; u: V3; d: V3 } {
  const c = [1, 0, -1, 0][((quarter % 4) + 4) % 4], s = [0, 1, 0, -1][((quarter % 4) + 4) % 4];
  const f: V3 = [-s, c, 0], r: V3 = [c, s, 0], Z: V3 = [0, 0, 1], neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
  return { top: { r, u: f, d: neg(Z) }, bottom: { r, u: neg(f), d: Z }, front: { r, u: Z, d: f }, back: { r: neg(r), u: Z, d: neg(f) }, left: { r: neg(f), u: Z, d: r }, right: { r: f, u: Z, d: neg(r) } }[side];
}
const DEEP = 60;
/** a side view of `w` × `h` pixels with `c` in its middle, `k` pixels to the metre */
export function makeSide({ r, u, d }: { r: V3; u: V3; d: V3 }, c: V3, k: number, w: number, h: number): View {
  const px = (p: V3): Pt => { const q = sub(p, c); return [w / 2 + dot(q, r) * k, h / 2 - dot(q, u) * k]; };
  const vp = new Float32Array(16), rows: [V3, number][] = [[r, (2 * k) / w], [u, (2 * k) / h], [d, 1 / DEEP]];
  rows.forEach(([a, s], i) => { for (let j = 0; j < 3; j++) vp[j * 4 + i] = a[j] * s; vp[12 + i] = -dot(a, c) * s; });
  vp[15] = 1;
  const eye: V3 = [c[0] - d[0] * DEEP, c[1] - d[1] * DEEP, c[2] - d[2] * DEEP];
  return {
    // (not a camera that could be taken over: only where the light comes from, and that there is one)
    cam: { pos: eye, pan: 0, tilt: 0, roll: 0, lens: 1000, shiftX: 0, shiftY: 0, sensorW: 36, sensorH: 24, fit: 'AUTO', near: 0.02, far: 200 },
    f: { x: 0, y: 0, w, h }, vp, dir: d, px, seg: (a, b) => [...px(a), ...px(b)], curve: (a, b) => [a, b], ring: (q) => q,
    ray: (x, y) => { const a = (x - w / 2) / k, b = (h / 2 - y) / k; return { o: [eye[0] + r[0] * a + u[0] * b, eye[1] + r[1] * a + u[1] * b, eye[2] + r[2] * a + u[2] * b], d }; },
    mark: (x, y) => [x / w, y / h], at: (m) => [m[0] * w, m[1] * h], scale: () => 1 / k,
  };
}

/** a camera as a pyramid: its eye and the corners of its frame, `d` metres ahead */
export function coneOf(c: FreeCam, aspect: number, d: number): V3[] {
  const { f, r, u } = basis(c), k = (36 / c.lens) * d * 0.5, w = aspect >= 1 ? k : k * aspect, h = aspect >= 1 ? k / aspect : k;
  return [c.pos, ...([[-1, 1], [1, 1], [1, -1], [-1, -1]] as const).map(([a, b]) => add(c.pos, add(mul(f, d), add(mul(r, a * w), mul(u, b * h)))))];
}
export const CONE: [number, number][] = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [2, 3], [3, 4], [4, 1]];

/** the picture fitted in a pane, zoomed `k` times about its middle and moved */
export function fitFrame(W: number, H: number, aspect: number, z: { k: number; x: number; y: number }, pad = 16): Frame {
  const w0 = Math.max(10, W - 2 * pad), h0 = Math.max(10, H - 2 * pad), w = (w0 / h0 > aspect ? h0 * aspect : w0) * z.k, h = w / aspect;
  return { x: (W - w) / 2 + z.x, y: (H - h) / 2 + z.y, w, h };
}

export const hex = (c: string | undefined, d: V3 = [0.7, 0.7, 0.72]): V3 => { const m = /^#([0-9a-f]{6})$/i.exec(c ?? ''); if (!m) return d; const n = parseInt(m[1], 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

/** what is selected (poc.css: --sel) */
const SEL: V3 = [1, 0.31, 0.85];
/** what the renderer draws of a scene: its solved shapes (`shapes`) and its objects. `bare`: no picture lies on them, so each has a colour to tell it by */
export function itemsOf(sc: PocScene, o: { shapes: boolean; alpha: number; bare?: boolean; sel?: ReadonlySet<string> }): Item[] {
  const items: Item[] = [];
  if (o.shapes) {
    const pos = posOf(sc), eye = sc.shots.find((s) => s.cam)?.cam?.pos, open = openings(sc);
    for (const s of sc.shapes) {
      const q = s.pts.map((p) => pos.get(p));
      if (q.some((p) => !p)) continue;
      const P = q as V3[], mid = P.reduce((a, p) => [a[0] + p[0] / P.length, a[1] + p[1] / P.length, a[2] + p[2] / P.length] as V3, [0, 0, 0] as V3);
      const t: number[] = [], l: number[] = [];
      for (const f of s.kind === 'cube' ? CUBE_FACES : [[0, 1, 2, 3]]) {
        let [a, b, c, d] = f.map((i) => P[i]);
        const n = unit(cross(sub(c, a), sub(d, b)));
        // outside faces out; a plane shows its face to the pictures' cameras
        if (dot(n, s.kind === 'cube' ? sub(a, mid) : eye ? sub(eye, a) : [0, 0, 1]) < 0) [b, d] = [d, b];
        t.push(...a, ...b, ...c, ...a, ...c, ...d);
        // (where it runs on out of view it has no line)
        f.forEach((i, k) => { if (!edgeOpen(open, s, i, f[(k + 1) % 4])) l.push(...P[i], ...P[f[(k + 1) % 4]]); });
      }
      const on = o.sel?.has(s.id), color = s.color ?? (o.bare ? colorOf(s) : undefined);
      items.push({ tris: new Float32Array(t), lines: new Float32Array(l), color: hex(color, s.kind === 'cube' ? [0.62, 0.68, 0.8] : [0.7, 0.72, 0.78]), ...(s.color ? { tint: 0.35 } : {}), alpha: 1, ...(s.moved ? { home: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -s.moved[0], -s.moved[1], -s.moved[2], 1]) } : {}), back: s.kind === 'cube' ? 1 : color ? 0.25 : 0.1, edge: on ? SEL : hex(color, [0.42, 0.55, 0.9]) });
    }
  }
  for (const ob of sc.objects) {
    const s = ob.hidden ? null : sc.solids.find((x) => x.id === ob.solid);
    if (!s) continue;
    const m = meshOf(s), on = o.sel?.has(ob.id), home = pictured(wholeOf(sc), ob);
    items.push({ tris: m.tris, lines: m.lines, m: matrixOf(ob), color: hex(colorOf(ob)), alpha: o.alpha, plain: ob.added, ...(home ? { home } : {}), edge: on ? SEL : [0.08, 0.09, 0.12] });
  }
  return items;
}

/** pixels as an SVG's `points` */
export const pointsOf = (q: Pt[]) => q.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

/** near and far as the thrown picture's depth map expects them */
export const camVp = (c: FreeCam, aspect: number) => viewProj({ ...c, near: 0.02, far: 200 }, aspect) as Float32Array;
