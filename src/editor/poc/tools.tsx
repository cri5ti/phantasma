// The tools that work the same over a picture and in the 3D view: drawing a box or an extruded polygon on what is under the pointer,
// pulling a face or a side out, and the gizmo of the selected object.
import React from 'react';
import { uid } from '../../core/project';
import { along, areaOf, axesOf, faceOfObject, hitScene, matrixOf, apply, onAxis, onPlane, turnBy, turnTo } from '../../core/resolve/objects';
import { add, cross, dist, dot, mul, sub, unit } from '../../core/resolve/solve';
import { sightOf } from '../../core/resolve/pins';
import { posOf } from '../../core/resolve/report';
import { facePts, type Obj, type PocScene, type Pt, type Shape, type V3 } from '../../core/resolve/types';
import { toast } from '../toast';
import { act, addObject, choose, editObject, extrudeEdge, extrudeFace, pc, viewNow, type Base, type Item, type Off } from './state';
import { pointsOf, type View } from './view';

const cm = (v: number) => Math.round(v * 100) / 100;
export const place = (b: Base, u: number, v: number, h = 0): V3 => add(add(add(b.o, mul(b.x, u)), mul(b.y, v)), mul(b.n, h));

/** where the pointer is on the plane being drawn on, on a solved corner when it is near one */
function onBase(v: View, sc: PocScene, b: Base, x: number, y: number): Pt | null {
  for (const p of posOf(sc).values()) {
    const q = v.px(p);
    if (q && Math.hypot(q[0] - x, q[1] - y) < 9 && Math.abs(dot(sub(p, b.o), b.n)) < 0.06) return [dot(sub(p, b.o), b.x), dot(sub(p, b.o), b.y)];
  }
  const r = v.ray(x, y), p = r && onPlane(r.o, r.d, b.o, b.n);
  return p ? [cm(dot(sub(p, b.o), b.x)), cm(dot(sub(p, b.o), b.y))] : null;
}
function baseAt(v: View, sc: PocScene, x: number, y: number): Base | null {
  const r = v.ray(x, y), hit = r && hitScene(sc, r.o, r.d);
  if (!hit) return null;
  const [bx, by] = along(hit.n);
  return { o: hit.at, x: bx, y: by, n: hit.n };
}

/** the solved corner nearest the pointer */
export function cornerAt(v: View, sc: PocScene, x: number, y: number): string | null {
  let best: string | null = null, bd = 12;
  for (const [id, p] of posOf(sc)) { const q = v.px(p), d = q ? Math.hypot(q[0] - x, q[1] - y) : 99; if (d < bd) { bd = d; best = id; } }
  return best;
}
/** measuring where there is no picture: from corner to corner */
export function measureAt(v: View, sc: PocScene, x: number, y: number) {
  const id = cornerAt(v, sc, x, y), u = pc.get();
  if (!id) { toast('Here a segment goes from corner to corner'); return; }
  if (u.draft?.kind !== 'measure') { pc.set({ draft: { kind: 'measure', from: id } }); return; }
  const a = u.draft.from;
  if (a === id) return;
  const had = sc.measures.find((m) => (m.a === a && m.b === id) || (m.a === id && m.b === a)), key = had?.id ?? uid('m');
  if (!had) act('Measure', (q) => { q.measures.push({ id: key, a, b: id }); });
  pc.set({ draft: null, sel: { kind: 'measure', id: key }, tool: 'select' });
}

/** the pointer went down with a drawing tool: true when it was used */
export function drawDown(v: View, x: number, y: number): boolean {
  const u = pc.get(), sc = viewNow();
  if (!sc || (u.tool !== 'box' && u.tool !== 'poly')) return false;
  const d = u.draft;
  if (d && (d.kind === 'box' || d.kind === 'poly' || d.kind === 'edge') && d.stage === 'height') { finishDraw(); return true; }
  if (!v.cam) { toast('This picture has no camera yet: mark a plane or a cuboid first, or draw in the 3D view'); return true; }
  if (u.tool === 'box') { const base = baseAt(v, sc, x, y); if (base) pc.set({ draft: { kind: 'box', base, a: [0, 0], b: [0, 0], h: 0, stage: 'base' }, busy: true }); return true; }
  if (d?.kind === 'poly') {
    const first = v.px(place(d.base, ...d.pts[0]));
    if (d.pts.length > 2 && first && Math.hypot(first[0] - x, first[1] - y) < 10) { closePoly(); return true; }
    const p = onBase(v, sc, d.base, x, y);
    if (p) pc.set({ draft: { ...d, pts: [...d.pts, p] } });
    return true;
  }
  const base = baseAt(v, sc, x, y);
  if (base) { const p = onBase(v, sc, base, x, y) ?? [0, 0]; pc.set({ draft: { kind: 'poly', base, pts: [p], h: 0, stage: 'base' } }); }
  return true;
}
// ---- pulling a face or a side out ------------------------------------------------------------------------------------------------------------

/** how long a metre along `n` looks here, as a share of one across the view, and which way it goes on the screen */
function leans(v: View, p: V3, n: V3): { l: number; u: Pt } {
  const s = v.scale(p) * 40, a = v.px(p), b = v.px(add(p, mul(n, s))), dx = a && b ? b[0] - a[0] : 0, dy = a && b ? b[1] - a[1] : 0, l = Math.hypot(dx, dy);
  return { l: l / 40, u: [dx / (l || 1), dy / (l || 1)] };
}
const END_ON = 0.2;
/** how far out the pointer has pulled along `n` from `grip`: up to a solved corner when it is on one */
function reach(v: View, sc: PocScene, grip: V3, n: V3, off: Off, x: number, y: number): number | null {
  if (Math.hypot(x - off.at[0], y - off.at[1]) > 14) for (const p of posOf(sc).values()) { const q = v.px(p), h = dot(sub(p, grip), n); if (q && Math.abs(h) > 0.02 && Math.hypot(q[0] - x, q[1] - y) < 7) return h; }
  if (off.flat) return cm(off.h + (off.at[1] - y) * v.scale(grip));
  const p = v.px(add(grip, mul(n, off.h))), r = p && v.ray(p[0] + x - off.at[0], p[1] + y - off.at[1]), h = r && onAxis(r.o, r.d, grip, n);
  return h === null ? null : cm(Math.max(-20, Math.min(20, h)));
}
/** start pulling a face out along the way it looks, into a cuboid that is marked or an object. `at`, `n`: where it was pressed, and which way it
 *  looks there */
export function pullFace(make: 'cuboid' | 'object', it: Item, at?: V3, n?: V3) {
  const sc = viewNow(), s = sc?.shapes.find((x) => x.id === it.id), o = sc?.objects.find((x) => x.id === it.id);
  if (!sc) return;
  const pos = posOf(sc), P = s ? facePts(sc, it.face ?? s.id)?.map((p) => pos.get(p)) : o && at && n ? faceOfObject(sc, o, at, n) : null;
  if (!P || P.length < 3 || !P.every(Boolean)) { toast(s ? 'Not solved yet' : 'Right-click the face of it that is to be pulled out'); return; }
  const Q = P as V3[], mid = mul(Q.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / Q.length), eye = s && sightOf(sc, s, pc.get().shot)?.cam?.pos;
  let up = Q.reduce((a, p, i) => add(a, cross(sub(p, mid), sub(Q[(i + 1) % Q.length], mid))), [0, 0, 0] as V3);
  up = unit(up);
  // out of a cuboid; of a plane, the side of it that was pressed, or that its picture shows
  const out = s?.kind === 'cube' ? sub(mid, mul(s.pts.reduce((a, p) => add(a, pos.get(p) ?? mid), [0, 0, 0] as V3), 1 / 8)) : n ?? (eye ? sub(eye, mid) : [0, 0, 1] as V3);
  if (dot(up, out) < 0) up = mul(up, -1);
  const x = unit(sub(Q[1], Q[0])), y = cross(up, x), color = s?.color ?? o?.color;
  pc.set({ tool: 'poly', gizmo: 'move', draft: { kind: 'poly', stage: 'height', h: 0, base: { o: Q[0], x, y, n: up }, pts: Q.map((p): Pt => [dot(sub(p, Q[0]), x), dot(sub(p, Q[0]), y)]), out: { make, ...(s ? { face: it.face ?? s.id } : {}), ...(color ? { color } : {}) }, grip: at ?? mid } });
}
/** the two ways a side can be pulled: up and level, or, of one that stands, along its shape and away from it */
function waysOut(s: Shape, a: string, A: V3, B: V3, pos: Map<string, V3>): V3[] {
  const e = unit(sub(B, A));
  let w: V3 = [0, 0, 1];
  if (Math.abs(e[2]) > 0.2) {
    const i = s.pts.indexOf(a), next = (s.kind === 'plane' ? [(i + 1) % 4, (i + 3) % 4] : i < 4 ? [(i + 1) % 4, i + 4] : [4 + ((i + 1) % 4), i - 4]).map((k) => pos.get(s.pts[k])).filter((p): p is V3 => !!p && dist(p, B) > 1e-6);
    if (next[0]) w = unit(sub(next[0], A));
  }
  w = unit(sub(w, mul(e, dot(w, e))));
  return [w, cross(e, w)];
}
/** start pulling a side of a shape out into a plane: which way, the pointer says */
export function pullEdge(it: Item, at?: V3) {
  const sc = viewNow(), s = sc?.shapes.find((x) => x.id === it.of), [a, b] = it.id.split('|'), pos = sc && posOf(sc), A = pos?.get(a), B = pos?.get(b);
  if (!sc || !s || !A || !B) { toast('Not solved yet'); return; }
  pc.set({ tool: 'poly', draft: { kind: 'edge', a, b, of: s.id, dirs: waysOut(s, a, A, B, pos!), dir: 0, h: 0, stage: 'height', grip: at ?? mul(add(A, B), 0.5) } });
}
/** the pointer moved while a face or a side is pulled out */
function pulled(v: View, sc: PocScene, x: number, y: number) {
  const d = pc.get().draft;
  if (d?.kind !== 'edge' && d?.kind !== 'poly') return;
  const grip = d.grip!;
  let off = d.off?.v === v ? d.off : null, dir = d.kind === 'edge' ? d.dir : 0;
  if (!off) off = { v, at: [x, y], h: d.h, flat: d.kind === 'poly' && leans(v, add(grip, mul(d.base.n, d.h)), d.base.n).l < END_ON };
  const dx = x - off.at[0], dy = y - off.at[1];
  if (d.kind === 'edge') {
    // the way that the pointer went, until the view is turned
    if (!off.h && Math.hypot(dx, dy) < 6) { pc.set({ draft: { ...d, h: 0, off } }); return; }
    const w = d.dirs.map((n) => leans(v, grip, n)), miss = w.map((k, i) => (k.l < END_ON ? 1e6 : Math.abs(dx * k.u[1] - dy * k.u[0]) * (i === dir ? 0.6 : 1)));
    if (!off.h) dir = miss[1] < miss[0] ? 1 : 0;
    off = { ...off, flat: w[dir].l < END_ON };
  }
  const h = reach(v, sc, grip, d.kind === 'edge' ? d.dirs[dir] : d.base.n, off, x, y);
  if (d.kind === 'edge') pc.set({ draft: { ...d, dir, h: h ?? d.h, off } }); else pc.set({ draft: { ...d, h: h ?? d.h, off } });
}
/** four corners with right angles */
const isRect = (p: Pt[]) => p.length === 4 && p.every((q, i) => { const a = p[(i + 3) % 4], b = p[(i + 1) % 4], u = [a[0] - q[0], a[1] - q[1]], w = [b[0] - q[0], b[1] - q[1]]; return Math.abs(u[0] * w[0] + u[1] * w[1]) < 0.02 * Math.hypot(u[0], u[1]) * Math.hypot(w[0], w[1]); });

export function drawMove(v: View, x: number, y: number, down: boolean) {
  const d = pc.get().draft, sc = viewNow();
  if (sc && v.cam && (d?.kind === 'edge' || (d?.kind === 'poly' && d.out))) { pulled(v, sc, x, y); return; }
  if (!d || !sc || !v.cam || (d.kind !== 'box' && d.kind !== 'poly')) return;
  if (d.stage === 'height') {
    const p = d.kind === 'box' ? place(d.base, ...d.b) : place(d.base, ...d.pts[d.pts.length - 1]), r = v.ray(x, y);
    const h = r && onAxis(r.o, r.d, p, d.base.n);
    if (h !== null) pc.set({ draft: { ...d, h: cm(Math.max(-20, Math.min(20, h))) } });
  } else if (d.kind === 'box' && down) { const p = onBase(v, sc, d.base, x, y); if (p) pc.set({ draft: { ...d, b: p } }); }
}
/** the pointer pulls a height, a face or a side out: it holds that already, and a click lets go */
export const drawing = () => { const d = pc.get().draft; return (d?.kind === 'box' || d?.kind === 'poly' || d?.kind === 'edge') && d.stage === 'height'; };
export function drawUp() {
  const d = pc.get().draft;
  if (d?.kind !== 'box' || d.stage !== 'base') return;
  if (Math.abs(d.b[0] - d.a[0]) < 0.02 || Math.abs(d.b[1] - d.a[1]) < 0.02) { pc.set({ draft: null, busy: false }); toast('Drag the box’s footprint, then move up and click for its height'); return; }
  pc.set({ draft: { ...d, stage: 'height' }, busy: false });
}
export function closePoly() {
  const d = pc.get().draft;
  if (d?.kind === 'poly' && d.pts.length > 2) pc.set({ draft: { ...d, stage: 'height' } });
}
/** a turn of a hundredth of a degree is the surface's solving error, not a turn */
const flat = (r: V3): V3 => [Math.abs(r[0]) < 2e-3 ? 0 : r[0], Math.abs(r[1]) < 2e-3 ? 0 : r[1], Math.abs(r[2]) < 2e-3 ? 0 : r[2]];
export function finishDraw() {
  const d = pc.get().draft;
  if (!d || (d.kind !== 'box' && d.kind !== 'poly' && d.kind !== 'edge')) return;
  const out = d.kind === 'edge' || (d.kind === 'poly' && !!d.out);
  if (out && Math.abs(d.h) < 0.005) return; // (not pulled anywhere yet)
  if (d.kind === 'edge') { extrudeEdge(d.a, d.b, d.of, mul(d.dirs[d.dir], d.h)); return; }
  if (d.kind === 'poly' && d.out?.make === 'cuboid') { extrudeFace(d.out.face!, mul(d.base.n, d.h)); return; }
  const h = Math.abs(d.h) < 0.005 ? 0.01 : d.h, color = d.kind === 'poly' && d.out?.color ? { color: d.out.color } : {};
  const { x, y, n } = d.base, up = h < 0 ? mul(n, -1) : n, yy = h < 0 ? mul(y, -1) : y; // (kept a right-handed frame when it goes in, not out)
  if (d.kind === 'box') {
    const mid = place(d.base, (d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2);
    addObject({ id: uid('s'), kind: 'box', size: [Math.abs(d.b[0] - d.a[0]), Math.abs(d.b[1] - d.a[1]), Math.abs(h)] }, { pos: mid, rot: flat(turnTo(x, yy, up)) });
  } else {
    if (Math.abs(areaOf(d.pts)) < 1e-4) { pc.set({ draft: null }); return; }
    if (d.out && isRect(d.pts)) {
      const [p, q, r, t] = d.pts;
      addObject({ id: uid('s'), kind: 'box', size: [Math.hypot(q[0] - p[0], q[1] - p[1]), Math.hypot(t[0] - p[0], t[1] - p[1]), Math.abs(h)] }, { pos: place(d.base, (p[0] + r[0]) / 2, (p[1] + r[1]) / 2), rot: flat(turnTo(x, yy, up)), ...color });
      return;
    }
    const c: Pt = [d.pts.reduce((a, p) => a + p[0], 0) / d.pts.length, d.pts.reduce((a, p) => a + p[1], 0) / d.pts.length];
    addObject({ id: uid('s'), kind: 'poly', pts: d.pts.map((p): Pt => [p[0] - c[0], (p[1] - c[1]) * (h < 0 ? -1 : 1)]), h: Math.abs(h) }, { pos: place(d.base, ...c), rot: flat(turnTo(x, yy, up)), ...color });
  }
}

/** what is being drawn, over either pane */
export const DrawGhost: React.FC<{ v: View; hover: Pt | null }> = ({ v, hover }) => {
  const d = pc.get().draft;
  if (d?.kind === 'edge') {
    const sc = viewNow(), pos = sc && posOf(sc), A = pos?.get(d.a), B = pos?.get(d.b), by = mul(d.dirs[d.dir], d.h);
    if (!A || !B) return null;
    return (
      <g className="pc-ghost">
        {([[A, B], [B, add(B, by)], [add(B, by), add(A, by)], [add(A, by), A]] as [V3, V3][]).map(([a, b], i) => { const s = v.seg(a, b); return s ? <polyline key={i} points={pointsOf(v.curve([s[0], s[1]], [s[2], s[3]]))} /> : null; })}
        {hover ? <text x={hover[0] + 14} y={hover[1] - 10}>{d.h ? `${Math.abs(d.h).toFixed(2)} m · click: done` : 'move the way it is to go'}</text> : null}
      </g>
    );
  }
  if (!d || (d.kind !== 'box' && d.kind !== 'poly')) return null;
  const foot: Pt[] = d.kind === 'box' ? [d.a, [d.b[0], d.a[1]], d.b, [d.a[0], d.b[1]]] : d.pts;
  const closed = d.kind === 'box' || d.stage === 'height';
  const lines: [V3, V3][] = [];
  foot.forEach((p, i) => {
    const n = foot[(i + 1) % foot.length];
    if (closed || i < foot.length - 1) { lines.push([place(d.base, ...p), place(d.base, ...n)]); if (d.stage === 'height') lines.push([place(d.base, ...p, d.h), place(d.base, ...n, d.h)]); }
    if (d.stage === 'height') lines.push([place(d.base, ...p), place(d.base, ...p, d.h)]);
  });
  const tail = d.kind === 'poly' && d.stage === 'base' && hover ? v.px(place(d.base, ...d.pts[d.pts.length - 1])) : null;
  const label = d.kind === 'poly' && d.out ? (Math.abs(d.h) < 0.005 ? 'move to pull it out' : `${Math.abs(d.h).toFixed(2)} m ${d.h < 0 ? 'in' : 'out'} · click: done`) : d.stage === 'height' ? `${Math.abs(d.h).toFixed(2)} m high` : d.kind === 'box' ? `${Math.abs(d.b[0] - d.a[0]).toFixed(2)} × ${Math.abs(d.b[1] - d.a[1]).toFixed(2)} m` : '';
  return (
    <g className="pc-ghost">
      {lines.map(([a, b], i) => { const s = v.seg(a, b); return s ? <polyline key={i} points={pointsOf(v.curve([s[0], s[1]], [s[2], s[3]]))} /> : null; })}
      {d.kind === 'poly' && d.stage === 'base' ? d.pts.map((p, i) => { const q = v.px(place(d.base, ...p)); return q ? <circle key={i} cx={q[0]} cy={q[1]} r={i ? 3 : 5} /> : null; }) : null}
      {tail && hover ? <line className="tail" x1={tail[0]} y1={tail[1]} x2={hover[0]} y2={hover[1]} /> : null}
      {label && hover ? <text x={hover[0] + 14} y={hover[1] - 10}>{label}</text> : null}
    </g>
  );
};

// ---- the gizmo -------------------------------------------------------------------------------------------------------------------

const AX: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const COL = ['#ff6464', '#6bd86b', '#6aa0ff'];
const NAMES = ['X', 'Y', 'Z'];
export interface Grab { id: string; from: Obj; kind: 'move' | 'turn' | 'size' | 'slide'; axis: number; t0: number; p0: V3 }

/** where the object is taken hold of: its middle, at half its height */
const heart = (sc: PocScene, o: Obj): V3 => { const s = sc.solids.find((x) => x.id === o.solid); return apply(matrixOf(o), 0, 0, s ? (s.kind === 'box' ? s.size[2] : s.h) / 2 : 0); };
const angleAbout = (v: View, c: V3, n: V3, x: number, y: number): number | null => {
  const r = v.ray(x, y), p = r && onPlane(r.o, r.d, c, n);
  if (!p) return null;
  const [a, b] = along(n), d = sub(p, c);
  return Math.atan2(dot(d, b), dot(d, a));
};

/** taken hold of at a handle (`x0`…: kind and axis) or on the selected object itself (`slide`) */
export function grab(v: View, sc: PocScene, id: string, handle: string, x: number, y: number): Grab | null {
  const o = sc.objects.find((k) => k.id === id), r = v.ray(x, y);
  if (!o || !r) return null;
  const c = heart(sc, o), axis = Number(handle.slice(1)) || 0, kind = ({ m: 'move', t: 'turn', s: 'size', b: 'slide' } as const)[handle[0] as 'm' | 't' | 's' | 'b'];
  const a = kind === 'size' && axis < 3 ? axesOf(o.rot)[axis] : AX[Math.min(2, axis)];
  if (kind === 'slide') { const h = hitScene(sc, r.o, r.d, { shapes: false, floor: false }), p = h?.obj === id ? h.at : c; return { id, from: o, kind, axis, t0: 0, p0: p }; }
  if (kind === 'turn') { const t = angleAbout(v, c, a, x, y); return t === null ? null : { id, from: o, kind, axis, t0: t, p0: c }; }
  if (kind === 'size' && axis === 3) { const q = v.px(c); return q ? { id, from: o, kind, axis, t0: Math.max(8, Math.hypot(x - q[0], y - q[1])), p0: c } : null; }
  const t = onAxis(r.o, r.d, c, a);
  return t === null ? null : { id, from: o, kind, axis, t0: t, p0: c };
}
/** the handle of the gizmo that is at a place */
export const gizAt = (el: Element) => el.closest('[data-giz]')?.getAttribute('data-giz') ?? null;
/** …and held: it is selected, and what follows is one undo step */
export function holdObject(v: View, sc: PocScene, id: string, handle: string, x: number, y: number): Grab | null {
  const g = grab(v, sc, id, handle, x, y);
  if (!g) return null;
  if (pc.get().sel?.id !== id) choose({ kind: 'object', id });
  pc.set({ busy: true });
  return g;
}
/** …and moved: Shift goes in steps (10 cm, 15°, a tenth). In a side view it stays on what it stands on until it is clearly lifted (`free`: at once) */
export function pull(v: View, g: Grab, x: number, y: number, step: boolean, free = false) {
  const r = v.ray(x, y);
  if (!r) return;
  const o = g.from, to = (n: number, s: number) => (step ? Math.round(n / s) * s : n);
  let next: Partial<Obj> | null = null;
  if (g.kind === 'slide') { const p = onPlane(r.o, r.d, g.p0, v.dir ?? [0, 0, 1]); if (p) { const up = v.dir ? to(p[2] - g.p0[2], 0.1) : 0, down = !!o.on && !free && Math.abs(up) < 12 * v.scale(g.p0); next = { pos: [o.pos[0] + to(p[0] - g.p0[0], 0.1), o.pos[1] + to(p[1] - g.p0[1], 0.1), o.pos[2] + (down ? 0 : up)], ...(down ? { on: o.on } : {}) }; } } else if (g.kind === 'move') {
    const t = onAxis(r.o, r.d, g.p0, AX[g.axis]);
    if (t !== null) next = { pos: add(o.pos, mul(AX[g.axis], to(t - g.t0, 0.1))) };
  } else if (g.kind === 'turn') {
    const t = angleAbout(v, g.p0, AX[g.axis], x, y);
    if (t !== null) next = { rot: turnBy(o.rot, AX[g.axis], to(t - g.t0, Math.PI / 12)) };
  } else if (g.axis === 3) { const q = v.px(g.p0); if (q) { const k = Math.max(0.05, to(Math.hypot(x - q[0], y - q[1]) / g.t0, 0.1)); next = { scale: mul(o.scale, k) }; } } else {
    const t = onAxis(r.o, r.d, g.p0, axesOf(o.rot)[g.axis]);
    if (t !== null) { const k = Math.max(0.02, to(t / (g.t0 || 1e-3), 0.1)), s: V3 = [...o.scale]; s[g.axis] *= k; next = { scale: s }; }
  }
  if (next) editObject(g.kind === 'turn' ? 'Turn an object' : g.kind === 'size' ? 'Scale an object' : 'Move an object', g.id, (k) => Object.assign(k, next), `poc-obj-${g.id}-${g.kind}`);
}

export const Gizmo: React.FC<{ v: View; sc: PocScene; id: string; mode: 'move' | 'turn' | 'size' }> = ({ v, sc, id, mode }) => {
  const o = sc.objects.find((x) => x.id === id);
  if (!o || o.hidden) return null;
  const c = heart(sc, o), q = v.px(c);
  if (!q) return null;
  const L = v.scale(c) * 74;
  if (mode === 'turn') return (
    <g className="pc-giz">
      {AX.map((n, i) => {
        const [a, b] = along(n), pts: string[] = [];
        for (let k = 0; k <= 48; k++) { const t = (k * Math.PI) / 24, p = v.px(add(c, add(mul(a, Math.cos(t) * L), mul(b, Math.sin(t) * L)))); if (p) pts.push(`${p[0].toFixed(1)},${p[1].toFixed(1)}`); }
        return <g key={i} data-giz={`t${i}`}><polyline className="fat" points={pts.join(' ')} /><polyline points={pts.join(' ')} stroke={COL[i]} /></g>;
      })}
    </g>
  );
  const axes = mode === 'size' ? axesOf(o.rot) : AX;
  return (
    <g className="pc-giz">
      {axes.map((a, i) => {
        const e = v.px(add(c, mul(a, L)));
        if (!e) return null;
        const l = Math.hypot(e[0] - q[0], e[1] - q[1]);
        if (l < 9) return null; // (seen end on: nothing to pull along)
        const ux = (e[0] - q[0]) / l, uy = (e[1] - q[1]) / l;
        return (
          <g key={i} data-giz={`${mode === 'size' ? 's' : 'm'}${i}`}>
            <line className="fat" x1={q[0]} y1={q[1]} x2={e[0]} y2={e[1]} /><line x1={q[0] + ux * 8} y1={q[1] + uy * 8} x2={e[0]} y2={e[1]} stroke={COL[i]} />
            {mode === 'size' ? <rect x={e[0] - 5} y={e[1] - 5} width={10} height={10} fill={COL[i]} /> : <polygon points={`${e[0] + ux * 11},${e[1] + uy * 11} ${e[0] - uy * 5},${e[1] + ux * 5} ${e[0] + uy * 5},${e[1] - ux * 5}`} fill={COL[i]} />}
            <text x={e[0] + ux * 18 - 3} y={e[1] + uy * 18 + 4} fill={COL[i]}>{NAMES[i]}</text>
          </g>
        );
      })}
      {mode === 'size' ? <g data-giz="s3"><circle cx={q[0]} cy={q[1]} r={7} className="mid" /></g> : <g data-giz="b0"><circle cx={q[0]} cy={q[1]} r={6} className="mid" /></g>}
    </g>
  );
};
