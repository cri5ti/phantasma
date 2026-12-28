// Where a shape was put by hand. The solver says where it is by the marks and what it is tied to; dragged from there in a side view, it keeps the
// way it was moved (`Shape.moved`), on top of that. The solver never sees it, so nothing else goes along and nothing undoes it. A point's `pos` is
// where it is with that; `homeOf` is the scene as the solver has it. Also which shapes became objects. Pure.
import type { V3 } from '../freeCam';
import { ownPoints, type PocScene, type Rule, type Shape } from './types';

/** by point: how far it was moved by hand. Shapes that share corners go together, and carry the same; a point on a face, or on a side, goes with that */
export function shiftsOf(sc: Pick<PocScene, 'shapes' | 'points' | 'rules'>): Map<string, V3> {
  const m = new Map<string, V3>();
  for (const s of sc.shapes) if (s.moved) for (const p of s.pts) if (!m.has(p)) m.set(p, s.moved);
  if (m.size) for (const p of sc.points) { const s = p.on && !m.has(p.id) ? sc.shapes.find((x) => x.id === p.on!.split('#')[0]) : null; if (s?.moved) m.set(p.id, s.moved); }
  if (m.size && sc.rules?.some((r) => r.kind === 'on')) { const own = new Set(ownPoints(sc)); for (const r of sc.rules) if (r.kind === 'on' && own.has(r.b) && !m.has(r.b) && m.has(r.a[0]) && m.has(r.a[1])) m.set(r.b, m.get(r.a[0])!); }
  return m;
}
/** the scene as it is solved, with nothing moved by hand (the same one when nothing is) */
export function homeOf(sc: PocScene): PocScene {
  if (!sc.shapes.some((s) => s.moved)) return sc;
  const by = shiftsOf(sc);
  return {
    ...sc, shapes: sc.shapes.map((s): Shape => { if (!s.moved) return s; const { moved: _, ...x } = s; return x as Shape; }),
    points: sc.points.map((p) => { const b = by.get(p.id); return b && p.pos ? { ...p, pos: [p.pos[0] - b[0], p.pos[1] - b[1], p.pos[2] - b[2]] as V3 } : p; }),
  };
}

/** the scene for the solver: corners that were one until a shape was moved off are one there. `twins`: which stands for which */
export function asOne(sc: PocScene): { sc: PocScene; twins: Map<string, string> } {
  const twins = new Map<string, string>(), has = new Set(sc.points.map((p) => p.id)), like = (a: string, b: string) => sc.shots.every((h) => { const p = h.marks[a], q = h.marks[b]; return (!p && !q) || (!!p && !!q && p[0] === q[0] && p[1] === q[1] && h.out?.[a] === h.out?.[b] && h.loose?.includes(a) === h.loose?.includes(b)); });
  for (const p of sc.points) if (p.same && has.has(p.same) && !sc.points.find((q) => q.id === p.same)!.same && like(p.id, p.same)) twins.set(p.id, p.same);
  if (!twins.size) return { sc, twins };
  const to = (p: string) => twins.get(p) ?? p, two = (e: [string, string]): [string, string] => [to(e[0]), to(e[1])], less = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([p]) => !twins.has(p)));
  return { twins, sc: {
    ...sc, points: sc.points.filter((p) => !twins.has(p.id)), shapes: sc.shapes.map((s) => ({ ...s, pts: s.pts.map(to) })), measures: sc.measures.map((m) => ({ ...m, a: to(m.a), b: to(m.b) })),
    shots: sc.shots.map((h) => ({ ...h, marks: less(h.marks), ...(h.loose ? { loose: h.loose.filter((p) => !twins.has(p)) } : {}), ...(h.out ? { out: Object.fromEntries(Object.entries(less(h.out)).map(([p, q]) => [p, q && to(q)])) } : {}), ...(h.bows ? { bows: h.bows.map((w) => ({ ...w, a: to(w.a), b: to(w.b) })) } : {}) })),
    ...(sc.pins ? { pins: sc.pins.map((g) => ({ ...g, p: to(g.p), q: to(g.q) })).filter((g) => g.p !== g.q) } : {}),
    ...(sc.rules ? { rules: sc.rules.map((r): Rule => (r.kind === 'flat' ? { ...r, b: typeof r.b === 'string' ? r.b : [...new Set(r.b.map(to))] } : r.kind === 'on' ? { ...r, a: two(r.a), b: to(r.b) } : { ...r, a: two(r.a), b: two(r.b) })) } : {}),
  } };
}

/** the shapes that were made into an object: they say nothing but where their marks are, which still tells where the camera is */
export const madeOf = (sc: Pick<PocScene, 'objects'>): Set<string> => new Set(sc.objects.flatMap((o) => (o.from ? [o.from] : [])));
const seen = new WeakMap<PocScene, PocScene>(), whole = new WeakMap<PocScene, PocScene>();
/** the scene to look at and to pick from: without them */
export function seenOf(sc: PocScene): PocScene {
  const made = madeOf(sc);
  if (!made.size) return sc;
  let s = seen.get(sc);
  if (!s) {
    const shapes = sc.shapes.filter((x) => !made.has(x.id)), left = new Set(shapes.flatMap((x) => x.pts)), gone = new Set(sc.shapes.flatMap((x) => (made.has(x.id) ? x.pts.filter((p) => !left.has(p)) : [])));
    for (const r of sc.rules ?? []) if (r.kind === 'on' && r.a.some((p) => gone.has(p)) && !left.has(r.b)) gone.add(r.b);
    for (const m of sc.measures) { gone.delete(m.a); gone.delete(m.b); }
    s = { ...sc, shapes, points: sc.points.filter((p) => !gone.has(p.id)), shots: sc.shots.map((h) => ({ ...h, marks: Object.fromEntries(Object.entries(h.marks).filter(([p]) => !gone.has(p))) })) };
    seen.set(sc, s); whole.set(s, sc);
  }
  return s;
}
/** …and all of it again */
export const wholeOf = (sc: PocScene): PocScene => whole.get(sc) ?? sc;
