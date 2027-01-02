// Putting things where they belong by hand: what goes along with a shape or an object that is moved, and what an object stands on. Only what stands on it
// (or lies in it) and shapes that share its corners go along; everything else stays where it is. Pure; the functions that move change `sc`.
import type { V3 } from '../freeCam';
import { uid } from '../project';
import { homeOf, madeOf } from './moved';
import { apply, matrixOf, meshOf, objectOf } from './objects';
import { roomOf } from './pins';
import { add, len, mul, sub } from './solve';
import { tiesOf } from './ties';
import { edgesOf, facePts, FLOOR, ownPoints, type FaceRef, type Obj, type PocScene, type Shape } from './types';

/** an object as something to stand on: `obj:<id>` */
export const OBJ = 'obj:';
const shapeIn = (ref: string | undefined) => (ref && ref !== FLOOR && !ref.startsWith(OBJ) ? ref.split('#')[0] : null);

/** a corner that shapes share becomes two in one place: some of the shapes (`go`) have the new one. What was told of one of their edges there goes along when it
 *  is not an edge of those that `stay`. Changes `sc` */
export function partCorner(sc: PocScene, p: string, go: string[], stay: string[], id: string) {
  const mine = sc.shapes.filter((s) => go.includes(s.id)), rest = sc.shapes.filter((s) => stay.includes(s.id)), from = sc.points.find((q) => q.id === p);
  if (!from) return;
  const edge = (o: string, l: Shape[]) => l.some((x) => edgesOf(x).some(([a, b]) => (x.pts[a] === p && x.pts[b] === o) || (x.pts[b] === p && x.pts[a] === o))), has = (o: string, l: Shape[]) => l.some((x) => x.pts.includes(o)), goes = (o: string) => has(o, mine) && !has(o, rest);
  sc.points.push({ ...from, id });
  for (const h of sc.shots) {
    if (h.marks[p]) h.marks[id] = [...h.marks[p]];
    if (h.loose?.includes(p)) h.loose.push(id);
    if (h.out?.[p] !== undefined) h.out[id] = h.out[p];
    for (const [q, o] of Object.entries(h.out ?? {})) if (o === p && goes(q)) h.out![q] = id;
    for (const w of [...(h.bows ?? [])]) { const o = w.a === p ? w.b : w.b === p ? w.a : null; if (!o || !edge(o, mine)) continue; if (edge(o, rest)) h.bows!.push({ ...w, a: id, b: o }); else { w.a = id; w.b = o; } }
  }
  for (const m of sc.measures) { if (m.a === p && goes(m.b)) m.a = id; else if (m.b === p && goes(m.a)) m.b = id; }
  for (const g of sc.pins ?? []) if (g.corner) { if (g.p === p && goes(g.q)) g.p = id; else if (g.q === p && goes(g.p)) g.q = id; }
  for (const u of sc.rules ?? []) for (const e of u.kind === 'on' ? [u.a] : u.kind !== 'flat' ? [u.a, u.b] : typeof u.b !== 'string' ? [u.b] : []) { if (e[0] === p && goes(e[1])) e[0] = id; else if (e[1] === p && goes(e[0])) e[1] = id; }
  for (const s of mine) s.pts = s.pts.map((q) => (q === p ? id : q));
}

/** what moves when a shape or an object does */
export function moving(sc: PocScene, of: { shape: string } | { obj: string }): { shapes: Set<string>; objs: Set<string> } {
  const shapes = new Set<string>('shape' in of ? [of.shape] : []), objs = new Set<string>('obj' in of ? [of.obj] : []), made = madeOf(sc);
  for (let n = -1; n !== shapes.size + objs.size; ) {
    n = shapes.size + objs.size;
    const inn = sc.shapes.filter((s) => shapes.has(s.id)), was = new Set(sc.objects.flatMap((o) => (o.from && objs.has(o.id) ? [o.from] : [])));
    // (one that was made into an object stays where it is solved: the object goes. What a thing stands on stays too, also when they share corners)
    for (const s of sc.shapes) { if (shapes.has(s.id) || made.has(s.id)) continue; const on = shapeIn(s.on); if (inn.some((x) => shapeIn(x.on) !== s.id && s.pts.some((p) => x.pts.includes(p))) || (on && (shapes.has(on) || was.has(on)))) shapes.add(s.id); }
    for (const o of sc.objects) { const on = shapeIn(o.on); if ((on && shapes.has(on)) || (o.on?.startsWith(OBJ) && objs.has(o.on.slice(OBJ.length)))) objs.add(o.id); }
  }
  return { shapes, objs };
}
const shift = (sc: PocScene, m: ReturnType<typeof moving>, by: V3) => {
  if (len(by) < 1e-12) return;
  // (corners shared with what stays: from here on there are two)
  const go = [...m.shapes], stay = sc.shapes.filter((s) => !m.shapes.has(s.id)).map((s) => s.id), theirs = new Set(sc.shapes.flatMap((s) => (m.shapes.has(s.id) ? [] : s.pts)));
  for (const p of new Set(sc.shapes.flatMap((s) => (m.shapes.has(s.id) ? s.pts : [])))) if (theirs.has(p)) { const id = uid('p'); partCorner(sc, p, go, stay, id); const q = sc.points.find((x) => x.id === id); if (q) q.same = q.same ?? p; }
  const pts = new Set<string>();
  for (const s of sc.shapes) if (m.shapes.has(s.id)) { const t = add(s.moved ?? [0, 0, 0], by); if (len(t) < 1e-7) delete s.moved; else s.moved = t; s.pts.forEach((p) => pts.add(p)); }
  const own = new Set(ownPoints(sc));
  for (const r of sc.rules ?? []) if (r.kind === 'on' && own.has(r.b) && r.a.every((p) => pts.has(p))) pts.add(r.b);
  for (const p of sc.points) if (p.pos && (pts.has(p.id) || (p.on && m.shapes.has(p.on.split('#')[0])))) p.pos = add(p.pos, by);
  for (const o of sc.objects) if (m.objs.has(o.id)) o.pos = add(o.pos, by);
};
/** a shape is `to` away from where it is solved (nothing: back there). Changes `sc` */
export function moveShape(sc: PocScene, id: string, to: V3) {
  const s = sc.shapes.find((x) => x.id === id);
  if (s) shift(sc, moving(sc, { shape: id }), sub(to, s.moved ?? [0, 0, 0]));
}
/** can a shape slide along its line of sight: how far away it is, is open, and nothing is tied to it that would not go along */
export function canSlide(sc: PocScene, id: string): boolean {
  const ties = tiesOf(sc), s = sc.shapes.find((x) => x.id === id);
  if (!s || roomOf(sc, id, ties) === 'none') return false;
  const own = ties.get(s.pts[0]), m = moving(sc, { shape: id }).shapes, made = madeOf(sc);
  return sc.shapes.every((x) => ties.get(x.pts[0]) !== own || m.has(x.id) || made.has(x.id));
}
/** shapes that share corners were moved alike: after corners were joined, or a shape was tied to a surface that is not where it is solved */
export function evenOut(sc: PocScene, first: string) {
  const s = sc.shapes.find((x) => x.id === first);
  if (!s) return;
  const pts = new Set(s.pts), done = new Set([s.id]);
  for (let n = 0; n !== done.size; ) { n = done.size; for (const x of sc.shapes) if (!done.has(x.id) && x.pts.some((p) => pts.has(p))) { done.add(x.id); x.pts.forEach((p) => pts.add(p)); if (s.moved) x.moved = [...s.moved]; else delete x.moved; } }
}

// ---- what an object stands on --------------------------------------------------------------------------------------------------------

/** the lowest and the highest of an object */
export function extent(sc: PocScene, o: Obj): [number, number] {
  const s = sc.solids.find((x) => x.id === o.solid), m = matrixOf(o), l = s ? meshOf(s).lines : null;
  if (!l) return [o.pos[2], o.pos[2]];
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < l.length; i += 3) { const z = apply(m, l[i], l[i + 1], l[i + 2])[2]; lo = Math.min(lo, z); hi = Math.max(hi, z); }
  return [lo, hi];
}
/** how high the surface is that something stands on (null: it is not level, or not there) */
export function heightOf(sc: PocScene, ref: string | undefined): number | null {
  if (!ref) return null;
  const at = (ps: string[]) => { const z = ps.flatMap((p) => { const q = sc.points.find((x) => x.id === p)?.pos; return q ? [q[2]] : []; }); return z.length === ps.length && z.length ? z.reduce((a, b) => a + b, 0) / z.length : null; };
  if (ref === FLOOR) { const f = sc.shapes.flatMap((s) => { const z = s.on === FLOOR ? s.pts.flatMap((p) => { const q = sc.points.find((x) => x.id === p)?.pos; return q ? [q[2] - (s.moved?.[2] ?? 0)] : []; }) : []; return z.length ? [Math.min(...z)] : []; }); return f.length ? f.reduce((a, b) => a + b, 0) / f.length : 0; }
  if (ref.startsWith(OBJ)) { const o = sc.objects.find((x) => x.id === ref.slice(OBJ.length)); return o ? extent(sc, o)[1] : null; }
  const s = sc.shapes.find((x) => x.id === ref.split('#')[0]);
  return s && (s.kind === 'cube' ? ref.endsWith('#0') : s.lie === 'level') ? at(facePts(sc, ref) ?? []) : null;
}
/** an object down (or up) onto what it stands on, with all that stands on it. Changes `sc` */
export function settleObj(sc: PocScene, id: string) {
  const o = sc.objects.find((x) => x.id === id), z = o && heightOf(sc, o.on);
  if (o && z !== null && z !== undefined) shift(sc, moving(sc, { obj: id }), [0, 0, z - extent(sc, o)[0]]);
}
/** what an object could stand on: the floor, level surfaces, the tops of cuboids and of other objects */
export function standsOn(sc: PocScene, o: Obj): string[] {
  const made = madeOf(sc), own = moving(sc, { obj: o.id });
  return [FLOOR, ...sc.shapes.flatMap((s): FaceRef[] => (made.has(s.id) || own.shapes.has(s.id) ? [] : s.kind === 'cube' ? [`${s.id}#0`] : s.lie === 'level' ? [s.id] : [])), ...sc.objects.flatMap((x) => (own.objs.has(x.id) ? [] : [`${OBJ}${x.id}`]))];
}
/** change an object, and what stands on it goes along. Put higher or lower than what it stands on, it stands there no longer; made larger or
 *  turned, it goes on standing there. Changes `sc` */
export function changeObject(sc: PocScene, id: string, fn: (o: Obj) => void) {
  const o = sc.objects.find((x) => x.id === id);
  if (!o) return;
  const was: V3 = [...o.pos], top = extent(sc, o)[1], on = o.on, look = JSON.stringify([o.rot, o.scale]), m = moving(sc, { obj: id });
  fn(o);
  const by = sub(o.pos, was), z = heightOf(sc, o.on);
  if (o.on && o.on === on && z !== null) {
    if (JSON.stringify([o.rot, o.scale]) !== look) o.pos = [o.pos[0], o.pos[1], o.pos[2] + z - extent(sc, o)[0]];
    else if (Math.abs(by[2]) > 1e-9 && Math.abs(extent(sc, o)[0] - z) > 1e-4) delete o.on;
  }
  m.objs.delete(id);
  shift(sc, m, [by[0], by[1], extent(sc, o)[1] - top]);
}
/** a shape becomes an object that stands where it is, on what it stood on; what stood on the shape stands on that. Its marks stay: they still say where
 *  the camera is. Changes `sc` */
export function makeObject(sc: PocScene, shape: string, ids: { obj: string; solid: string }): Obj | null {
  const s = sc.shapes.find((x) => x.id === shape), r = s && !madeOf(sc).has(shape) ? objectOf(sc, shape, ids) : null;
  if (!s || !r) return null;
  const under = shapeIn(s.on), base = under && sc.objects.find((o) => o.from === under);
  const o: Obj = { ...r.obj, name: s.name, from: s.id, ...(s.on ? { on: base ? `${OBJ}${base.id}` : s.on } : {}), ...(s.color ? { color: s.color } : {}), ...(s.tone !== undefined ? { tone: s.tone } : {}) };
  for (const x of sc.objects) if (shapeIn(x.on) === s.id) x.on = `${OBJ}${o.id}`;
  sc.solids.push(r.solid); sc.objects.push(o);
  settleObj(sc, o.id);
  return o;
}

/** objects that stand on something go where that goes when the scene is solved again: `was` is the scene before, `k` how much it grew. Changes `sc` */
export function rideAlong(sc: PocScene, was: Pick<PocScene, 'points' | 'shapes' | 'objects'>, k: number) {
  if (!sc.objects.some((o) => o.on && o.on !== FLOOR)) return;
  const mid = (x: Pick<PocScene, 'points' | 'shapes'>, ref: FaceRef): V3 | null => { const q = facePts(x, ref)?.map((p) => x.points.find((z) => z.id === p)?.pos); return q?.length && q.every(Boolean) ? mul(q.reduce((a, p) => add(a!, p!), [0, 0, 0] as V3)!, 1 / q.length) : null; };
  const done = new Map<string, boolean>();
  const go = (o: Obj): void => {
    if (done.has(o.id)) return;
    done.set(o.id, true);
    const old = was.objects.find((x) => x.id === o.id);
    if (!old || !o.on || o.on === FLOOR) return;
    let a: V3 | null, b: V3 | null;
    if (o.on.startsWith(OBJ)) { const id = o.on.slice(OBJ.length), n = sc.objects.find((x) => x.id === id); if (n) go(n); a = was.objects.find((x) => x.id === id)?.pos ?? null; b = n?.pos ?? null; } else { a = mid(was, o.on); b = mid(sc, o.on); }
    if (a && b) o.pos = add(b, mul(sub(old.pos, a), k));
  };
  sc.objects.forEach(go);
}
/** where the pictures show the thing an object was made of: they are thrown onto it as if it were still there (null: not made of a shape) */
export function pictured(sc: PocScene, o: Obj): Float32Array | null {
  const h = o.from ? objectOf(homeOf(sc), o.from, { obj: '', solid: '' }) : null;
  return h && matrixOf(h.obj);
}
