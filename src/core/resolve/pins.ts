// Distances put by hand. One picture says on which line of sight a corner lies, not how far along it: a shape that nothing ties to the
// rest can be nearer and smaller, or farther and larger, and look the same. Dragged along that line in a side view, it stays where it was
// put. Such a statement is kept as a proportion: as seen from a picture's camera, `p` is `k` times as far away as `q`. So it still says the
// same when the scene is turned, moved or grown to a set length. A corner can be put too, against another one of its own shape: then
// the shape's proportions are what is stated, and the camera has to follow.
// Pure.
import type { V3 } from '../freeCam';
import { shiftsOf } from './moved';
import { softOf } from './open';
import { tiesOf } from './ties';
import { facePts, FLOOR, type Pin, type Obj, type PocScene, type Shape, type Shot } from './types';

const usable = (s: Shot, p: string) => !!s.marks[p] && !s.loose?.includes(p);
const far = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const along = (e: V3, p: V3, k: number): V3 => [e[0] + (p[0] - e[0]) * k, e[1] + (p[1] - e[1]) * k, e[2] + (p[2] - e[2]) * k];

/** the pins that count: a shape's as long as nothing else says how far away it is */
export function livePins(sc: PocScene, ties?: Map<string, string>): Pin[] {
  if (!sc.pins?.length) return [];
  const t = ties ?? tiesOf(sc);
  return sc.pins.filter((g) => t.has(g.p) && t.has(g.q) && sc.shots.some((s) => s.id === g.shot && !s.off) && (g.corner || t.get(g.p) !== t.get(g.q)));
}

const solved = (sc: PocScene, s: Shape) => s.pts.every((p) => sc.points.find((q) => q.id === p)?.pos);
/** the picture whose lines of sight a shape slides along: the open one, or one that has it */
export const sightOf = (sc: PocScene, s: Shape, open?: string | null): Shot | null => {
  const has = sc.shots.filter((h) => h.cam && !h.off && s.pts.some((p) => usable(h, p)));
  return has.find((h) => h.id === open) ?? has[0] ?? null;
};
/** can a shape slide: on its own (with what is tied to it); with the whole scene, whose size is open; or not at all: a set length says how large
 *  it is, and so how far away */
export function roomOf(sc: PocScene, shape: string, ties = tiesOf(sc)): 'free' | 'whole' | 'none' {
  const s = sc.shapes.find((x) => x.id === shape);
  if (!s || !solved(sc, s)) return 'none';
  const own = ties.get(s.pts[0]);
  if (sc.measures.some((m) => m.len && ties.get(m.a) === own)) return 'none';
  return sc.shapes.some((x) => solved(sc, x) && ties.get(x.pts[0]) !== own) ? 'free' : 'whole';
}
/** the pin that says how far away a shape is, if one does */
export function pinOf(sc: PocScene, shape: string, ties = tiesOf(sc)): Pin | null {
  const own = ties.get(sc.shapes.find((x) => x.id === shape)?.pts[0] ?? '');
  return livePins(sc, ties).find((g) => !g.corner && ties.get(g.p) === own) ?? null;
}

/** do something to the scene as it is solved: what was moved by hand is put back after */
function atHome(sc: PocScene, fn: () => void) {
  const by = shiftsOf(sc), go = (s: number) => { for (const p of sc.points) { const b = by.get(p.id); if (b && p.pos) p.pos = [p.pos[0] + s * b[0], p.pos[1] + s * b[1], p.pos[2] + s * b[2]]; } };
  go(-1); fn(); go(1);
}
/** the shape an object stands on, itself or on others that do */
const rootOf = (sc: PocScene, o: Obj): string | null => { const seen = new Set<string>(); for (let x: Obj | undefined = o; x?.on && !seen.has(x.id); ) { seen.add(x.id); if (!x.on.startsWith('obj:')) return x.on.split('#')[0]; const id: string = x.on.slice(4); x = sc.objects.find((q) => q.id === id); } return null; };

/**
 * A shape `k` times as far away as it is, seen from a picture, and so `k` times as large: it and what is tied to it. Changes `sc`.
 * Everything's place is told against the first shape's group, which the solver holds still: when that one is moved, it is the others
 * that are pinned to it. Objects that stand on it go along; others stay.
 */
export const slide = (sc: PocScene, shape: string, shot: string, k: number) => atHome(sc, () => slideHome(sc, shape, shot, k));
function slideHome(sc: PocScene, shape: string, shot: string, k: number) {
  const ties = tiesOf(sc), s = sc.shapes.find((x) => x.id === shape), eye = sc.shots.find((h) => h.id === shot)?.cam?.pos;
  const room = roomOf(sc, shape, ties);
  if (!s || !eye || room === 'none' || !(k > 0)) return;
  const e: V3 = [...eye], own = ties.get(s.pts[0])!;
  for (const p of sc.points) if (p.pos && (room === 'whole' || ties.get(p.id) === own)) p.pos = along(e, p.pos, k);
  for (const o of sc.objects) {
    const on = rootOf(sc, o), base = on ? sc.shapes.find((x) => x.id === on) : null;
    if (!base || (room !== 'whole' && ties.get(base.pts[0]) !== own)) continue;
    const b = base.moved ?? [0, 0, 0], at = along(e, [o.pos[0] - b[0], o.pos[1] - b[1], o.pos[2] - b[2]], k);
    o.pos = [at[0] + b[0], at[1] + b[1], at[2] + b[2]]; o.scale = [o.scale[0] * k, o.scale[1] * k, o.scale[2] * k];
  }
  if (room === 'whole') {
    // (the pictures' other cameras see it from where they did)
    for (const h of sc.shots) if (h.cam) h.cam = { ...h.cam, pos: along(e, h.cam.pos, k) };
    return;
  }
  const at = new Map(sc.points.filter((p) => p.pos).map((p) => [p.id, p.pos!]));
  const first = sc.shapes.find((x) => solved(sc, x))!, main = ties.get(first.pts[0])!;
  const mark = (x: Shape, h: Shot) => x.pts.find((p) => usable(h, p)) ?? x.pts[0];
  const ratio = (g: Pick<Pin, 'p' | 'q' | 'shot'>) => { const o = sc.shots.find((h) => h.id === g.shot)?.cam?.pos, p = at.get(g.p), q = at.get(g.q); return o && p && q ? far(p, o) / (far(q, o) || 1) : null; };
  const pins = new Map<string, Pin>(); // by the group that is put
  const put = (x: Shape, h: Shot) => { const g = { p: mark(x, h), q: mark(first, h), shot: h.id }, r = ratio(g); if (r) pins.set(ties.get(x.pts[0])!, { ...g, k: r }); };
  // what was put before stays where it is now
  for (const g of livePins(sc, ties)) { const r = g.corner ? null : ratio(g), o = ties.get(g.p)!; if (r && o !== main) pins.set(o, { ...g, k: r }); }
  if (own !== main) put(s, sc.shots.find((h) => h.id === shot)!);
  else for (const x of sc.shapes) { const g = ties.get(x.pts[0])!, h = g === main || pins.has(g) || !solved(sc, x) ? null : sightOf(sc, x, shot); if (h) put(x, h); }
  sc.pins = [...(sc.pins ?? []).filter((g) => g.corner), ...pins.values()];
}

/** the corner of its shape a corner is put against: the one farthest from it, of those not put themselves */
export function againstOf(sc: PocScene, p: string): string | null {
  const at = new Map(sc.points.filter((x) => x.pos).map((x) => [x.id, x.pos!])), me = at.get(p), s = sc.shapes.find((x) => x.pts.includes(p));
  if (!s || !me) return null;
  const all = s.pts.filter((q) => q !== p && at.has(q)), free = all.filter((q) => !sc.pins?.some((g) => g.corner && g.p === q));
  return (free.length ? free : all).sort((a, b) => far(at.get(b)!, me) - far(at.get(a)!, me))[0] ?? null;
}
/** a corner is `k` times as far away as another of its shape. Changes `sc`; the solver does the rest */
export function pinCorner(sc: PocScene, p: string, q: string, shot: string, k: number) {
  sc.pins = [...(sc.pins ?? []).filter((g) => !(g.corner && g.p === p)), { p, q, shot, k, corner: true }];
}
/** the lowest corner on the floor again, with everything else: after shapes have slid */
export const toFloor = (sc: PocScene) => atHome(sc, () => {
  const at = new Map(sc.points.map((p) => [p.id, p.pos])), soft = softOf(sc), own = sc.shapes.flatMap((s) => s.pts), firm = own.filter((p) => !soft.has(p)), z = (firm.length ? firm : own).flatMap((p) => { const v = at.get(p); return v ? [v[2]] : []; }), low = z.length ? Math.min(...z) : 0;
  if (Math.abs(low) < 1e-9) return;
  const go = (p: V3): V3 => [p[0], p[1], p[2] - low];
  for (const p of sc.points) if (p.pos) p.pos = go(p.pos);
  for (const h of sc.shots) if (h.cam) h.cam = { ...h.cam, pos: go(h.cam.pos) };
  for (const o of sc.objects) o.pos = go(o.pos);
  for (const a of sc.angles) a.cam = { ...a.cam, pos: go(a.cam.pos) };
});
