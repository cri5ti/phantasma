// What is under the pointer, told the same way in every pane: a corner or a side of a shape, a face of one, or an object. It is lit up with its
// name before it is clicked. A click selects it (Shift: with the rest), a drag moves it or, where nothing can be moved, selects the corners inside a rectangle, and the right button opens the menu of
// it (Menu.tsx). What can be moved, each pane says (`under`; the pointer and the keys: ../hands.ts).
import React from 'react';
import { apply, hitScene, matrixOf, meshOf } from '../../core/resolve/objects';
import { add, dist, dot, mul, sub, unit } from '../../core/resolve/solve';
import { edgesOf, facePts, facesOf, linesOf, ownPoints, type PocScene, type Pt, type Shape, type V3 } from '../../core/resolve/types';
import { choose, chooseAll, chosen, exists, nameOfItems, openMenu, pc, sameItem, shapeOfSel, takes, useChosen, usePc, type Item } from './state';
import { pointsOf, type View } from './view';

/** a pane, as far as picking goes */
export interface Aim {
  /** where a corner is in it, in pixels (null: not seen here) */
  spot: (p: string) => Pt | null;
  /** a side between two such places, as it is drawn */
  line: (a: Pt, b: Pt) => Pt[];
  /** the face or object at a pixel (`bare`: faces only, also where an object is drawn over them) */
  face: (x: number, y: number, bare?: boolean) => Under | null;
  /** a place in the scene, in pixels */
  px: (p: V3) => Pt | null;
  /** a corner, or a side near a pixel, is behind something */
  behind?: (p: string, q?: string, x?: number, y?: number, s?: Shape) => boolean;
  /** the place on a side nearest to a pixel: in the scene, and (`m`) on the picture */
  on?: (a: string, b: string, x: number, y: number) => { at?: V3; m?: Pt };
  /** of corners of the selected shape that lie behind each other here, the one that is meant */
  corner?: (x: number, y: number) => string | null;
}
export interface Under { it: Item; at?: V3; n?: V3; m?: Pt }

/** the place between two points that is nearest to a line of sight */
export function onSight(a: V3, b: V3, r: { o: V3; d: V3 }): V3 {
  const l = dist(a, b), u = unit(sub(b, a)), d = unit(r.d), w = sub(a, r.o), k = dot(u, d), t = 1 - k * k < 1e-6 ? 0 : (k * dot(w, d) - dot(w, u)) / (1 - k * k);
  return add(a, mul(u, Math.max(0, Math.min(l, t))));
}
const near = (l: Pt[], x: number, y: number) => {
  let d = Infinity;
  for (let i = 1; i < l.length; i++) { const [a, b] = [l[i - 1], l[i]], ux = b[0] - a[0], uy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / (ux * ux + uy * uy || 1))); d = Math.min(d, Math.hypot(a[0] + t * ux - x, a[1] + t * uy - y)); }
  return d;
};
const sideAt = (aim: Aim, a: string, b: string, x: number, y: number) => { const p = aim.spot(a), q = aim.spot(b); return p && q ? near(aim.line(p, q), x, y) : Infinity; };
const cornerAtPx = (aim: Aim, p: string, x: number, y: number) => { const q = aim.spot(p); return q ? Math.hypot(q[0] - x, q[1] - y) : Infinity; };

/** the corner, else the side, else the face or object at a pixel; `only` one of those, and then from farther off. Of what lies on each other,
 *  `first`'s comes first */
export function pickAt(sc: PocScene, aim: Aim, x: number, y: number, o: { only?: 'point' | 'edge' | 'face'; first?: Shape | null; of?: Shape[] } = {}): Under | null {
  // (a small shape keeps room between its corners and sides to be taken by a face)
  const room = (s: Shape) => { const q = s.pts.flatMap((p) => { const k = aim.spot(p); return k ? [k] : []; }), ext = (i: 0 | 1) => (q.length ? Math.max(...q.map((k) => k[i])) - Math.min(...q.map((k) => k[i])) : 0); return Math.min(ext(0), ext(1)); };
  const shapes = (o.of ?? sc.shapes).map((s) => ({ s, m: room(s) })), fore = (s: Shape) => (s.id === o.first?.id ? 5 : 0), best = <T extends { d: number }>(l: T[], ok: (c: T) => boolean) => l.sort((a, b) => a.d - b.d).find(ok);
  if (!o.only || o.only === 'point') {
    const own = o.first && aim.corner?.(x, y);
    if (own && o.first!.pts.includes(own)) return { it: { kind: 'point', id: own, of: o.first!.id } };
    // (and the points that are no corners, on sides and surfaces)
    const all: { p: string; s: Shape | null; m: number }[] = [...shapes.flatMap(({ s, m }) => s.pts.map((p) => ({ p, s, m }))), ...(o.of ? [] : ownPoints(sc).map((p) => ({ p, s: null, m: 99 })))];
    const c = best(all.map((c) => ({ ...c, r: cornerAtPx(aim, c.p, x, y) })).filter((c) => c.r < (o.only ? 16 : Math.min(9, Math.max(5, c.m / 3)))).map((c) => ({ ...c, d: c.r - (c.s ? fore(c.s) : 0) })), (k) => !aim.behind?.(k.p));
    if (c) return { it: { kind: 'point', id: c.p, ...(c.s ? { of: c.s.id } : {}) } };
  }
  if (!o.only || o.only === 'edge') {
    const c = best(shapes.flatMap(({ s, m }) => edgesOf(s).map(([i, j]) => ({ a: s.pts[i], b: s.pts[j], s, m, r: sideAt(aim, s.pts[i], s.pts[j], x, y) }))).filter((c) => c.r < (o.only ? 14 : Math.min(6, Math.max(2.5, c.m / 6)))).map((c) => ({ ...c, d: c.r - fore(c.s) })), (k) => !aim.behind?.(k.a, k.b, x, y, k.s));
    if (c) return { it: { kind: 'edge', id: `${c.a}|${c.b}`, of: c.s.id }, ...aim.on?.(c.a, c.b, x, y) };
  }
  return !o.only || o.only === 'face' ? aim.face(x, y) : null;
}

/** a side of a cuboid that its own faces hide: both that meet there look away */
export const backSide = (s: Shape | undefined, a: string, b: string, pos: Map<string, V3>, eye: V3 | undefined): boolean => {
  if (s?.kind !== 'cube' || !eye) return false;
  const P = s.pts.map((p) => pos.get(p));
  if (!P.every(Boolean)) return false;
  const mid = mul((P as V3[]).reduce((m, p) => add(m, p), [0, 0, 0] as V3), 1 / 8);
  return !facesOf(s).some((f) => { if (!f.pts.includes(a) || !f.pts.includes(b)) return false; const q = f.pts.map((p) => pos.get(p)!), c = mul(q.reduce((m, p) => add(m, p), [0, 0, 0] as V3), 1 / 4); return dot(sub(c, mid), sub(eye, c)) > 0; });
};
const holds = (q: Pt[], x: number, y: number) => { let c = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i][1] > y !== q[j][1] > y && x < ((q[j][0] - q[i][0]) * (y - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) c = !c; return c; };
/** the face at a pixel where the shapes lie drawn over each other, the last of them on top: over a picture, and in a side view */
export function faceOver(v: View, sc: PocScene, drawn: { s: Shape; q: (Pt | null)[]; bare?: boolean }[], x: number, y: number): Under | null {
  for (let i = drawn.length - 1; i >= 0; i--) {
    const { s, q, bare } = drawn[i], at = (p: string) => q[s.pts.indexOf(p)];
    const inside = !bare && facesOf(s).some((f) => { const k = f.pts.map(at); return k.every(Boolean) && holds(v.ring(k as Pt[]), x, y); });
    if (!inside && !edgesOf(s).some(([a, b]) => { const p = q[a], r = q[b]; return p && r && near(v.curve(p, r), x, y) < 5.5; })) continue;
    // which of its faces, where it is solved
    const r = v.ray(x, y), h = r && hitScene({ ...sc, shapes: [s] }, r.o, r.d, { objects: false, floor: false }), face = h?.face ?? (s.kind === 'plane' ? s.id : undefined);
    return { it: { kind: 'shape', id: s.id, ...(face ? { face } : {}) }, ...(h ? { at: h.at, n: h.n } : {}) };
  }
  return null;
}
/** the point on a side under the pointer, and the side it goes along (null: none, or it is on several). `at`: the place on it for a pixel, null: one looks
 *  along it */
export function pointAt(sc: PocScene, aim: Aim, v: View, pos: Map<string, V3>, x: number, y: number): { p: string; at: (x: number, y: number) => V3 | null } | null {
  let best: string | null = null, bd = 9;
  for (const p of ownPoints(sc)) { const d = cornerAtPx(aim, p, x, y); if (d < bd && linesOf(sc, p).length === 1 && !aim.behind?.(p)) { bd = d; best = p; } }
  const [a, b] = (best ? linesOf(sc, best)[0] : []).map((k) => pos.get(k));
  if (!best || !a || !b) return null;
  return { p: best, at: (x_, y_) => { const r = v.ray(x_, y_); return r && Math.abs(dot(unit(r.d), unit(sub(b, a)))) < 0.995 ? onSight(a, b, r) : null; } };
}
/** something drawn in a pane that is not a surface of the scene, by its `data-pick` */
export const otherAt = (el: Element): Item | null => { const [kind, id] = (el.closest('[data-pick]')?.getAttribute('data-pick') ?? '').split(':'); return (kind === 'measure' && pc.get().take === 'all') || (kind === 'angle' && takes('object')) ? { kind, id } : null; };

/** what is at a pixel, of the kind of thing that can be selected now (`PocUI.take`) */
function pickNow(sc: PocScene, aim: Aim, x: number, y: number, first?: Shape | null): Under | null {
  const t = pc.get().take;
  if (t === 'all') return pickAt(sc, aim, x, y, { first });
  if (t === 'point' || t === 'edge') return pickAt(sc, aim, x, y, { only: t, first });
  const u = aim.face(x, y, t === 'face');
  return !u || (t === 'face' ? !u.it.face : false) ? null : t === 'object' ? { ...u, it: { kind: u.it.kind, id: u.it.id } } : u;
}
/** what a click at a pixel selects. `shift`: to go with what is selected. A face goes with corners and sides too, objects only with their like */
export function targetAt(sc: PocScene, aim: Aim, x: number, y: number, shift: boolean): Under | null {
  const had = chosen().filter((q) => exists(sc, q)), last = had[had.length - 1] ?? null, mine = shapeOfSel(sc, last);
  if (!shift || pc.get().take !== 'all') return pickNow(sc, aim, x, y, mine);
  if (last?.kind === 'object') return pickAt(sc, aim, x, y, { only: 'face' });
  // (corners and sides are picked one after the other: where there is nothing else, from farther off)
  const more = last?.kind === 'point' || last?.kind === 'edge' ? last.kind : undefined;
  return pickAt(sc, aim, x, y, { first: more ? mine : null }) ?? (more ? pickAt(sc, aim, x, y, { only: more, first: mine }) : null);
}
/** what lights up at a pixel: what a click there selects, but for what is drawn over the scene (`other`), which shows that itself. A point is taken before
 *  that: a length ends on it, or runs over it */
export function litAt(sc: PocScene, aim: Aim, x: number, y: number, shift: boolean, other: Item | null): Item | null { const u = targetAt(sc, aim, x, y, shift); return !other || shift || u?.it.kind === 'point' ? u?.it ?? null : null; }
/** the pointer was pressed and let go in one place. `other`: something drawn there that is none of the scene's surfaces (a length, a camera) */
export function clicked(sc: PocScene, aim: Aim, x: number, y: number, e: { shiftKey: boolean; clientX: number; clientY: number }, menu: boolean, other?: Item | null) {
  const had = chosen().filter((q) => exists(sc, q)), last = had[had.length - 1] ?? null, mine = shapeOfSel(sc, last);
  if (menu) {
    // on something that is selected, of all that is
    const face = pc.get().take === 'all' ? aim.face(x, y) : null, now = pickNow(sc, aim, x, y, mine), on = had.find((q) => (q.kind === 'point' ? cornerAtPx(aim, q.id, x, y) < 11 : q.kind === 'edge' ? sideAt(aim, ...(q.id.split('|') as [string, string]), x, y) < 8 : false));
    const len = other?.kind === 'measure' ? sc.measures.find((m) => m.id === other.id) : null;
    const u: Under | null = on ? { it: on, ...(on.kind === 'edge' ? aim.on?.(...(on.id.split('|') as [string, string]), x, y) : {}) } : now?.it.kind === 'point' ? now : other ? { it: other, ...(len ? aim.on?.(len.a, len.b, x, y) : {}) } : had.length > 1 && face && had.some((q) => sameItem(q, face.it)) ? face : now;
    openMenu(u?.it ?? null, e.clientX, e.clientY, u);
    return;
  }
  const u = targetAt(sc, aim, x, y, e.shiftKey);
  if (e.shiftKey) { if (u) choose(u.it, true); } else choose((u?.it.kind === 'point' ? null : other) ?? u?.it ?? null);
}

/** a rectangle being drawn over a pane */
export interface Band { a: Pt; b: Pt }
/** what lies inside it, of what can be selected now: corners and points, or whole sides, faces or things. `ok`: the corners that count */
export const itemsIn = (sc: PocScene, aim: Aim, { a, b }: Band, ok: (p: string) => boolean = () => true): Item[] => {
  const x = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], y = [Math.min(a[1], b[1]), Math.max(a[1], b[1])], take = pc.get().take, got = new Map<string, Item>();
  const within = (q: Pt | null) => !!q && q[0] >= x[0] && q[0] <= x[1] && q[1] >= y[0] && q[1] <= y[1], all = (ps: string[]) => ps.every((p) => ok(p) && within(aim.spot(p)));
  if (take === 'all' || take === 'point') {
    for (const s of sc.shapes) for (const p of s.pts) if (!got.has(p) && all([p]) && !aim.behind?.(p)) got.set(p, { kind: 'point', id: p, of: s.id });
    for (const p of ownPoints(sc)) if (all([p]) && !aim.behind?.(p)) got.set(p, { kind: 'point', id: p });
  } else if (take === 'edge') {
    for (const s of sc.shapes) for (const [i, j] of edgesOf(s)) { const [p, q] = [s.pts[i], s.pts[j]], k = [p, q].sort().join('|'); if (got.has(k) || !all([p, q])) continue; const [m, n] = [aim.spot(p)!, aim.spot(q)!]; if (!aim.behind?.(p, q, (m[0] + n[0]) / 2, (m[1] + n[1]) / 2, s)) got.set(k, { kind: 'edge', id: `${p}|${q}`, of: s.id }); }
  } else if (take === 'face') {
    // (of a cuboid, one that is seen)
    for (const s of sc.shapes) for (const f of facesOf(s)) { if (got.has(s.id) || !all(f.pts)) continue; const q = f.pts.map((p) => aim.spot(p)!), u = s.kind === 'plane' ? null : aim.face(q.reduce((t, p) => t + p[0], 0) / 4, q.reduce((t, p) => t + p[1], 0) / 4, true); if (s.kind === 'plane' || u?.it.face === f.ref) got.set(s.id, { kind: 'shape', id: s.id, face: f.ref }); }
  } else {
    for (const s of sc.shapes) if (all(s.pts)) got.set(s.id, { kind: 'shape', id: s.id });
    for (const o of sc.objects) if (!o.hidden && linesOfObj(sc, o.id).every((p) => within(aim.px(p)))) got.set(o.id, { kind: 'object', id: o.id });
  }
  return [...got.values()];
};
/** the ends of an object's lines, two by two */
function linesOfObj(sc: PocScene, id: string): V3[] {
  const o = sc.objects.find((x) => x.id === id), sol = sc.solids.find((x) => x.id === o?.solid), out: V3[] = [];
  if (o && sol) { const l = meshOf(sol).lines, m = matrixOf(o); for (let i = 0; i < l.length; i += 3) out.push(apply(m, l[i], l[i + 1], l[i + 2])); }
  return out;
}
/** they are selected. `add`: with what is already (with corners: those, and the face they were picked with) */
export function takeBand(sc: PocScene, aim: Aim, band: Band, ok?: (p: string) => boolean, add = false) {
  const all = chosen().filter((q) => exists(sc, q)), kinds = pc.get().take === 'all' ? ['point', 'shape'] : ['point', 'edge', 'shape', 'object'];
  const had = add && (pc.get().take !== 'all' || all.some((q) => q.kind === 'point')) ? all.filter((q) => kinds.includes(q.kind)) : [], got = itemsIn(sc, aim, band, ok).filter((q) => !had.some((h) => sameItem(h, q)));
  if (got.length || !add) chooseAll([...had, ...got]);
}
export const BandBox: React.FC<{ sc: PocScene; aim: Aim; band: Band; ok?: (p: string) => boolean }> = ({ sc, aim, band: { a, b }, ok }) => {
  const side = (p: string, q: string) => aim.line(aim.spot(p)!, aim.spot(q)!), lit = (it: Item) => {
    if (it.kind === 'point') return <Lit key={it.id} c="hot" dot={aim.spot(it.id)} />;
    if (it.kind === 'edge') { const [p, q] = it.id.split('|'); return <Lit key={it.id} c="hot" lines={[side(p, q)]} />; }
    if (it.face) return <Lit key={it.id} c="hot thin" area={facePts(sc, it.face)!.map((p) => aim.spot(p)!)} />;
    if (it.kind === 'shape') { const s = sc.shapes.find((x) => x.id === it.id)!; return <Lit key={it.id} c="hot thin" lines={edgesOf(s).map(([i, j]) => side(s.pts[i], s.pts[j]))} />; }
    const l = linesOfObj(sc, it.id).map((p) => aim.px(p)!); return <Lit key={it.id} c="hot thin" lines={l.flatMap((p, i) => (i % 2 ? [] : [[p, l[i + 1]]]))} />;
  };
  return (
    <g className="pc-band">
      <rect x={Math.min(a[0], b[0])} y={Math.min(a[1], b[1])} width={Math.abs(a[0] - b[0])} height={Math.abs(a[1] - b[1])} />
      {itemsIn(sc, aim, { a, b }, ok).map(lit)}
    </g>
  );
};

/** a view of the scene in space, as an `Aim`. `solid`: what is behind something is not picked */
export function aimOf(v: View, sc: PocScene, pos: Map<string, V3>, solid: boolean): Aim {
  const seen = (at: V3) => { const e = v.cam!.pos, d = sub(at, e), l = dist(at, e), h = hitScene(sc, e, unit(d), { floor: false }); return !h || h.t > l * 0.985 - 0.004; };
  return {
    spot: (p) => { const at = pos.get(p); return at ? v.px(at) : null; },
    line: (a, b) => [a, b],
    on: (a, b, x, y) => { const p = pos.get(a), q = pos.get(b), r = v.ray(x, y); return p && q && r ? { at: onSight(p, q, r) } : {}; },
    px: v.px,
    face: (x, y, bare) => { const r = v.ray(x, y), h = r && hitScene(sc, r.o, r.d, { floor: false, ...(bare ? { objects: false } : {}) }); return !h ? null : h.obj ? { it: { kind: 'object', id: h.obj }, at: h.at, n: h.n } : { it: { kind: 'shape', id: h.face!.split('#')[0], face: h.face }, at: h.at, n: h.n }; },
    behind: solid && v.cam ? (p, q, x = 0, y = 0) => {
      const a = pos.get(p), b = q ? pos.get(q) : null;
      if (!a) return true;
      if (!b) return !seen(a);
      // the place on the side that is nearest to the line of sight
      return !seen(onSight(a, b, v.ray(x, y)!));
    } : undefined,
  };
}

/** something, over a pane: dark under its colour, so that it shows on any picture */
const Lit: React.FC<{ c: string; dot?: Pt | null; lines?: Pt[][]; area?: Pt[] | null }> = ({ c, dot, lines, area }) => (
  <g className={`pc-lit ${c}`}>
    {area ? <polygon points={pointsOf(area)} /> : null}
    {lines?.map((l, i) => <polyline key={`u${i}`} className="under" points={pointsOf(l)} />)}{lines?.map((l, i) => <polyline key={i} points={pointsOf(l)} />)}
    {dot ? <><circle className="under" cx={dot[0]} cy={dot[1]} r={8} /><circle cx={dot[0]} cy={dot[1]} r={8} /></> : null}
  </g>
);
/** what is selected, over a pane, and what a click would select (in the pane the pointer is in, with its name) */
export const Picked: React.FC<{ sc: PocScene; aim: Aim; v: View; pane: string }> = ({ sc, aim, v, pane }) => {
  const { items } = useChosen(sc), hot = usePc((s) => s.hot), named = usePc((s) => s.hotIn === pane);
  const side = (id: string): Pt[] | null => { const [a, b] = id.split('|').map((p) => aim.spot(p)); return a && b ? aim.line(a, b) : null; };
  const ring = (ps: string[] | null | undefined): Pt[] | null => { const q = ps?.map((p) => aim.spot(p)); return q?.every(Boolean) ? v.ring(q as Pt[]) : null; };
  const over = (it: Item): { el: React.ReactNode; at: Pt } | null => {
    const had = items.some((q) => sameItem(q, it)); // (it shows that it is selected)
    if (it.kind === 'point') { const q = aim.spot(it.id); return q && { el: had ? null : <Lit c="hot" dot={q} />, at: [q[0], q[1] - 16] }; }
    if (it.kind === 'edge') { const l = side(it.id); if (!l) return null; const m = l.length >> 1, a = l[m - 1], b = l[l.length % 2 ? m : m]; return { el: had ? null : <Lit c="hot" lines={[l]} />, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 10] }; }
    let lines: Pt[][] = [], area: Pt[] | null = null;
    if (it.kind === 'shape') {
      const s = sc.shapes.find((x) => x.id === it.id)!;
      lines = edgesOf(s).flatMap(([i, j]) => { const a = aim.spot(s.pts[i]), b = aim.spot(s.pts[j]); if (!a || !b || (s.kind === 'cube' && aim.behind?.(s.pts[i], s.pts[j], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, s))) return []; return [aim.line(a, b)]; });
      area = ring(facePts(sc, it.face ?? (s.kind === 'plane' ? s.id : undefined)));
    } else if (it.kind === 'object') {
      const o = sc.objects.find((x) => x.id === it.id)!, sol = sc.solids.find((x) => x.id === o.solid), l = sol && meshOf(sol).lines, m = matrixOf(o);
      if (l) for (let i = 0; i < l.length; i += 6) { const q = v.seg(apply(m, l[i], l[i + 1], l[i + 2]), apply(m, l[i + 3], l[i + 4], l[i + 5])); if (q) lines.push(v.curve([q[0], q[1]], [q[2], q[3]])); }
    }
    const all = area ?? lines.flat();
    if (!all.length) return null;
    const mid = (k: 0 | 1) => (Math.min(...all.map((q) => q[k])) + Math.max(...all.map((q) => q[k]))) / 2;
    return { el: <Lit c="hot thin" lines={had ? [] : lines} area={area} />, at: [mid(0), mid(1)] };
  };
  const now = hot && exists(sc, hot) ? over(hot) : null;
  return (
    <g className="pc-picked">
      {items.map((it) => {
        if (it.kind === 'edge') { const l = side(it.id); return l && <Lit key={it.id} c="sel" lines={[l]} />; }
        if (it.kind === 'point') { const q = aim.spot(it.id); return q && <Lit key={it.id} c="sel" dot={q} />; }
        // (a plane that is selected alone shows that by its outline)
        const face = it.kind === 'shape' ? it.face ?? (items.length > 1 ? it.id : null) : null, area = face && (items.length > 1 || face.includes('#')) ? ring(facePts(sc, face)) : null;
        return area && <Lit key={it.id} c="sel thin" area={area} />;
      })}
      {now?.el}
      {now && named ? <text className="pc-name-tag" x={now.at[0]} y={now.at[1]} textAnchor="middle">{nameOfItems(sc, [hot!])}</text> : null}
    </g>
  );
};
