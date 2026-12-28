// Corners out of view: a wall is rarely seen to its end. Its corners there are marked all the same, somewhere, and a picture says of each what
// its mark is worth (`Shot.out`): it lies on the line of a side that runs out of view (the other end of that side), or it says nothing ('').
// What follows from that: a plane's side, or a cuboid's face, is *open* when none of its corners says where it is. The shape runs on past it, how
// far is not known, and has to be something: one of the marks there counts in full, and the shape is drawn that far. Pure.
import type { V3 } from '../freeCam';
import { shiftsOf } from './moved';
import { tiesOf } from './ties';
import { CUBE_FACES, PLANE_EDGES, edgesOf, facePts, flatPts, type FaceRef, type PocScene, type Pt, type Shape, type Shot } from './types';

/** the number of a plane's side between two of its corners (−1: they are not next to each other) */
export const sideOf = (s: Shape, a: string, b: string): number => {
  const i = s.kind === 'plane' ? s.pts.indexOf(a) : -1, j = i < 0 ? -1 : s.pts.indexOf(b);
  return i < 0 || j < 0 ? -1 : (i + 1) % 4 === j ? i : (j + 1) % 4 === i ? j : -1;
};
const usable = (s: Shot, p: string) => !!s.marks[p] && !s.loose?.includes(p);
export const isOut = (h: Shot, p: string) => h.out?.[p] !== undefined && !!h.marks[p];
/** a corner that is out of view, and not along the side to `q` */
const denies = (h: Shot, p: string, q: string) => isOut(h, p) && h.out![p] !== q;
/** do the marks of two corners say which way the edge between them runs on a picture */
export const tellsWay = (h: Shot, a: string, b: string) => !denies(h, a, b) && !denies(h, b, a);
const none = (sc: PocScene) => !sc.shots.some((h) => h.out && Object.keys(h.out).length);

/** what bounds a shape: a plane's sides, a cuboid's faces, by their corners */
const bounds = (s: Shape): readonly number[][] => (s.kind === 'plane' ? PLANE_EDGES : CUBE_FACES);

const less = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** does what was said of side `k` say how far the shape reaches there: one of its corners lies in the plane of another shape's face (or, of a cuboid,
 *  that face is flush with it), the plane crosses the way the shape runs on, and the rest of the scene says where the plane is */
function met(sc: PocScene, s: Shape, k: number, open: Openings): boolean {
  const by = shiftsOf(sc), side = bounds(s)[k].map((i) => s.pts[i]), at = (p: string) => { const v = sc.points.find((q) => q.id === p)?.pos, b = v && by.get(p); return b ? less(v, b) : v; }, own = (f: FaceRef) => f.split('#')[0] === s.id;
  const [c, o] = edgesOf(s).map(([i, j]) => [s.pts[i], s.pts[j]]).map(([a, b]) => (side.includes(a) ? [a, b] : [b, a])).find(([a, b]) => side.includes(a) && !side.includes(b))!.map(at);
  const of = (e: FaceRef | string[], x: Shape) => (typeof e === 'string' ? e.split('#')[0] === x.id : e.every((p) => x.pts.includes(p)));
  return !!c && !!o && (sc.rules ?? []).some((r) => {
    if (r.kind !== 'flat') return false;
    const [ref, on] = own(r.a) ? (typeof r.b === 'string' ? [r.b, r.a] : [null, r.b]) : [r.a, r.b], f = ref && !own(ref) ? facePts(sc, ref) : null;
    if (!f || !flatPts(sc, on)?.some((p) => side.includes(p)) || open.get(ref!.split('#')[0])?.includes(Number(ref!.split('#')[1] ?? -1))) return false;
    const [p, q, t, w] = f.map(at);
    if (!p || !q || !t || !w) return false;
    const n = cross(less(t, p), less(w, q)), u = less(c, o);
    if (Math.abs(dot(n, u)) < 0.3 * Math.sqrt(dot(n, n) * dot(u, u))) return false;
    // (does anything tie the two but what was said of them)
    const to = sc.shapes.find((x) => x.id === ref!.split('#')[0])!, ties = tiesOf({ ...sc, rules: sc.rules!.filter((x) => x.kind !== 'flat' || !((of(x.a, s) && of(x.b, to)) || (of(x.a, to) && of(x.b, s)))) });
    return ties.get(f[0]) === ties.get(s.pts[0]);
  });
}

/** by shape: the sides (of a cuboid: the faces) past which it runs on, nobody knows how far. Shapes without any are not in it */
export type Openings = Map<string, number[]>;
/** how far shapes run on, once for each place where some end: all the corners that end there, and the edges that run there (corner and other end) */
export interface Reach { ends: Set<string>; runs: Set<string> }
const NOWHERE: { open: Openings; reach: Reach[] } = { open: new Map(), reach: [] };

/** the directions the sides of right-angled shapes run in: those of opposite sides are one, those of a side that two shapes share too. `way`: by shape and
 *  number of the pair of sides (`<shape>/0`), all that goes up is one with `UP` */
function headings(sc: PocScene) {
  const right = sc.shapes.filter((s) => !(s.kind === 'plane' && s.skew)), key = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);
  const forest = () => { const up = new Map<string, string>(), root = (x: string): string => { let r = x; for (let n = up.get(r); n !== undefined && n !== r; n = up.get(r)) r = n; up.set(x, r); return r; }; return { root, tie: (x: string, y: string) => { up.set(root(x), root(y)); } }; };
  // the directions sides run in
  const way = forest(), UP = '^';
  const edges = right.flatMap((s) => {
    const cls: [number, number][][] = s.kind === 'plane' ? [[[0, 1], [3, 2]], [[1, 2], [0, 3]]] : [[[0, 1], [3, 2], [4, 5], [7, 6]], [[1, 2], [0, 3], [5, 6], [4, 7]], [[0, 4], [1, 5], [2, 6], [3, 7]]];
    cls.forEach((es, k) => { for (const [i, j] of es) way.tie(key(s.pts[i], s.pts[j]), `${s.id}/${k}`); if (s.kind === 'cube' && k === 2) way.tie(`${s.id}/2`, UP); });
    return cls.map((es, k) => ({ s, k, es }));
  });
  // (which of an upright plane's sides go up: those it shares with one that is known, or those across from one that is known to be level)
  for (let n = 0; n < right.length + 1; n++) for (const s of right) {
    if (s.kind !== 'plane' || s.lie !== 'upright') continue;
    const d = [0, 1].map((k) => way.root(`${s.id}/${k}`)), up = way.root(UP), level = new Set(right.flatMap((x) => (x.kind === 'cube' ? [0, 1] : x.lie === 'level' ? [0, 1] : [0, 1].filter((k) => way.root(`${x.id}/${1 - k}`) === up)).map((k) => way.root(`${x.id}/${k}`))));
    if (d[0] !== up && d[1] !== up) for (const k of [0, 1]) if (level.has(d[k])) { way.tie(`${s.id}/${1 - k}`, UP); break; }
  }
  return { right, key, forest, way, edges, UP };
}
/** which pair of its sides goes up (0: 1–2 and 4–3, 1: 2–3 and 1–4), of the upright planes that others say it of: the foot of a wall is an edge of the floor,
 *  so it is level, however steep it looks */
export function risesOf(sc: PocScene): Map<string, 0 | 1> {
  const { right, way, UP } = headings(sc), up = way.root(UP), out = new Map<string, 0 | 1>();
  for (const s of right) if (s.kind === 'plane' && s.lie === 'upright') { const k = ([0, 1] as const).filter((q) => way.root(`${s.id}/${q}`) === up); if (k.length === 1) out.set(s.id, k[0]); }
  return out;
}

/**
 * What of the scene no picture shows the end of. A corner is where it is in three directions, and a picture can show it in two of them: a wall's foot that
 * runs out of view says how deep the room is there, not how wide. So each direction is kept apart: opposite sides of a rectangle run in one, sides that
 * two shapes share too, and two corners with a side between them are as far along every direction square to it. What is known of one is known of all of them.
 */
function ends(sc: PocScene): { open: Openings; reach: Reach[] } {
  if (none(sc)) return NOWHERE;
  const { right, key, forest, way, edges, UP } = headings(sc);
  const dirs = [...new Set(edges.map((e) => way.root(`${e.s.id}/${e.k}`)))], up = way.root(UP);
  const square = new Set(right.flatMap((s) => { const d = (s.kind === 'plane' ? [0, 1] : [0, 1, 2]).map((k) => way.root(`${s.id}/${k}`)); return d.flatMap((x) => d.filter((y) => y !== x).map((y) => `${x} ${y}`)); }));
  const level = new Set(right.flatMap((s) => (s.kind === 'cube' || s.lie === 'level' ? [0, 1] : s.lie === 'upright' ? [0, 1].filter((k) => way.root(`${s.id}/${1 - k}`) === up) : []).map((k) => way.root(`${s.id}/${k}`))));
  const across = (d: string, e: string) => d !== e && (square.has(`${d} ${e}`) || (d === up && level.has(e)) || (e === up && level.has(d)));
  // as far along a direction: the corners a side that is square to it joins
  const spot = forest(), at = (p: string, d: string) => `${p}|${d}`;
  for (const { s, k, es } of edges) { const e = way.root(`${s.id}/${k}`); for (const d of dirs) if (across(d, e)) for (const [i, j] of es) spot.tie(at(s.pts[i], d), at(s.pts[j], d)); }
  // what the pictures show of it
  const told = new Set<string>(), seen = new Set<string>(), mine = new Map<string, Set<string>>();
  for (const { s, k, es } of edges) for (const [i, j] of es) for (const p of [s.pts[i], s.pts[j]]) mine.set(p, (mine.get(p) ?? new Set()).add(way.root(`${s.id}/${k}`)));
  for (const h of sc.shots) if (!h.off) for (const p of Object.keys(h.marks)) {
    if (!usable(h, p)) continue;
    const to = isOut(h, p) ? h.out![p] : null, run = to ? way.root(key(p, to)) : null;
    if (to === null) seen.add(p);
    if (to !== '') for (const d of dirs) if (run === null || across(d, run)) told.add(spot.root(at(p, d)));
  }
  const out = (p: string) => sc.shots.some((h) => !h.off && isOut(h, p) && usable(h, p));
  const list = right.flatMap((s) => bounds(s).flatMap((b, k) => {
    const [i, j] = edgesOf(s).find(([x, y]) => b.includes(x) !== b.includes(y))!, d = way.root(key(s.pts[i], s.pts[j])), c = spot.root(at(s.pts[b[0]], d));
    // (a side none of whose corners is said to be out of view is simply not marked)
    return told.has(c) || !b.some((x) => out(s.pts[x])) ? [] : [{ s, k, c }];
  }));
  // …or that it was said to reach (which can say it of the next one)
  let left = list;
  const open = (l: typeof list): Openings => { const m: Openings = new Map(); for (const { s, k } of l) m.set(s.id, [...(m.get(s.id) ?? []), k]); return m; };
  for (let n = -1; n !== left.length; ) { n = left.length; const now = open(left), gone = new Set(left.filter(({ s, k }) => met(sc, s, k, now)).map((x) => x.c)); left = left.filter((x) => !gone.has(x.c)); }
  const by = new Map<string, Reach>();
  for (const { s, k, c } of left) {
    const r = by.get(c) ?? { ends: new Set<string>(), runs: new Set<string>() }, b = bounds(s)[k];
    b.forEach((i) => r.ends.add(s.pts[i]));
    for (const [i, j] of edgesOf(s)) if (b.includes(i) !== b.includes(j)) r.runs.add(b.includes(i) ? `${s.pts[i]} ${s.pts[j]}` : `${s.pts[j]} ${s.pts[i]}`);
    by.set(c, r);
  }
  const res = open(left);
  // without right angles a side is known by its own corners only
  for (const s of sc.shapes) if (s.kind === 'plane' && s.skew) {
    const o = [0, 1, 2, 3].filter((k) => { const ps = PLANE_EDGES[k].map((i) => s.pts[i]); return ps.some(out) && !ps.some((p, i) => seen.has(p) || sc.shots.some((h) => !h.off && usable(h, p) && h.out?.[p] === ps[1 - i])); });
    if (o.length) res.set(s.id, o);
    for (const k of o) by.set(`${s.id} ${k}`, { ends: new Set(PLANE_EDGES[k].map((i) => s.pts[i])), runs: new Set(PLANE_EDGES.flatMap(([i, j]) => { const b = PLANE_EDGES[k]; return b.includes(i) === b.includes(j) ? [] : [b.includes(i) ? `${s.pts[i]} ${s.pts[j]}` : `${s.pts[j]} ${s.pts[i]}`]; })) });
  }
  return { open: res, reach: [...by.values()] };
}
export const openings = (sc: PocScene): Openings => ends(sc).open;
/** is the edge between two corners (by number) on an open side or face: where it is, is not known */
export const edgeOpen = (o: Openings, s: Shape, i: number, j: number): boolean => !!o.get(s.id)?.some((k) => { const b = bounds(s)[k]; return b.includes(i) && b.includes(j); });
/** is an edge's length that of the thing itself: what is across its ends is known */
export const spans = (o: Openings, s: Shape, i: number, j: number): boolean => !o.get(s.id)?.some((k) => { const b = bounds(s)[k]; return b.includes(i) !== b.includes(j); });
/** no picture shows which way an edge runs, as one of its corners is out of view */
export const unseen = (sc: PocScene, a: string, b: string): boolean => {
  const on = sc.shots.filter((h) => !h.off && !tellsWay(h, a, b));
  return on.length > 0 && !sc.shots.some((h) => !h.off && usable(h, a) && usable(h, b) && tellsWay(h, a, b));
};

const skewed = (sc: PocScene) => new Set(sc.shapes.flatMap((s) => (s.kind === 'plane' && s.skew ? s.pts : [])));
/** the corners nothing says the place of: their shapes run on past them, nobody knows how far */
export function softOf(sc: PocScene): Set<string> {
  if (none(sc)) return new Set();
  const o = openings(sc), out = new Set(sc.shapes.flatMap((s) => (o.get(s.id) ?? []).flatMap((k) => bounds(s)[k].map((i) => s.pts[i]))));
  // (without right angles the other corners do not say where one is)
  for (const p of skewed(sc)) if (sc.shots.some((h) => !h.off && isOut(h, p)) && !sc.shots.some((h) => !h.off && usable(h, p) && !isOut(h, p))) out.add(p);
  return out;
}

/** what a mark says that is not simply a corner's. `line`: it lies on the line through that other corner and its own (`weak`: and hardly anything of
 *  where on it); `weak`: hardly anything (nothing else says how far the shape reaches); `none`: nothing */
export type Role = { line: string; weak?: true } | 'weak' | 'none';

/** how far shapes run on: see `ends` */
export const reaches = (sc: PocScene): Reach[] => ends(sc).reach;

/** by picture and point: the marks that say less than a corner's */
export function rolesOf(sc: PocScene): Map<string, Map<string, Role>> {
  const out = new Map<string, Map<string, Role>>();
  if (none(sc)) return out;
  const shots = sc.shots.filter((h) => !h.off), skew = skewed(sc);
  for (const h of sc.shots) out.set(h.id, new Map(Object.entries(h.out ?? {}).filter(([p]) => h.marks[p]).map(([p, to]): [string, Role] => [p, to ? { line: to, ...(skew.has(p) ? { weak: true } : {}) } : skew.has(p) ? 'weak' : 'none'])));
  for (const { ends, runs } of reaches(sc)) {
    // of the marks there that say along which of these sides they are, the one on the side that looks shortest: that is the farthest one, and it reaches
    // higher or farther in the scene. One only: two would each say where the end is
    const got = shots.map((h) => [...ends].flatMap((p) => { const to = isOut(h, p) ? h.out![p] : ''; return to && runs.has(`${p} ${to}`) && usable(h, p) ? [{ h, p, l: h.marks[to] ? Math.hypot(h.marks[p][0] - h.marks[to][0], ((h.marks[p][1] - h.marks[to][1]) * h.h) / h.w) : 9 }] : []; })).find((g) => g.length);
    if (got) { const g = got.sort((a, b) => a.l - b.l)[0]; out.get(g.h.id)!.delete(g.p); } else for (const p of ends) { const h = shots.find((x) => usable(x, p) && out.get(x.id)!.get(p) === 'none'); if (h) out.get(h.id)!.set(p, 'weak'); }
  }
  return out;
}
/** the scene without the marks that say nothing: what the solver works with */
export function saying(sc: PocScene): PocScene {
  const roles = rolesOf(sc);
  if (![...roles.values()].some((m) => [...m.values()].includes('none'))) return sc;
  return { ...sc, shots: sc.shots.map((h) => { const r = roles.get(h.id)!; return { ...h, marks: Object.fromEntries(Object.entries(h.marks).filter(([p]) => r.get(p) !== 'none')) }; }) };
}

// ---- saying so ---------------------------------------------------------------------------------------------------------------------------

/** a corner is out of view on a picture, along the side to `to` or ('') in no known direction; null: in view. Changes `h` */
export function putOut(h: Shot, p: string, to: string | null) {
  if (to === null) { if (h.out) delete h.out[p]; } else if (h.marks[p]) { h.out = { ...h.out, [p]: to }; h.loose = h.loose?.filter((q) => q !== p); }
  if (h.out && !Object.keys(h.out).length) delete h.out;
}
/** what is said of corners that are not there any more goes, and of a side that is not one any more only that the corner is out of view stays */
export function tidyOut(sc: PocScene) {
  const next = new Set(sc.shapes.flatMap((s) => edgesOf(s).flatMap(([i, j]) => [`${s.pts[i]} ${s.pts[j]}`, `${s.pts[j]} ${s.pts[i]}`])));
  for (const h of sc.shots) for (const [p, to] of Object.entries(h.out ?? {})) if (!h.marks[p]) putOut(h, p, null); else if (to && !next.has(`${p} ${to}`)) h.out![p] = '';
}
/** a plane's side is one it runs on past (`on`), or an edge one sees again, on every picture that has its corners. Changes `sc` */
export function setSide(sc: PocScene, s: Shape, k: number, on: boolean) {
  for (const [c, across, next] of [[k, (k + 1) % 4, (k + 3) % 4], [(k + 1) % 4, k, (k + 2) % 4]].map((x) => x.map((i) => s.pts[i]))) for (const h of sc.shots) {
    const now = isOut(h, c) ? h.out![c] : null;
    // (a corner between two such sides says nothing; of one that is back, its other side may still not be seen)
    if (!h.marks[c]) continue;
    if (on ? now === null || now === across : false) putOut(h, c, denies(h, next, c) ? '' : next);
    else if (!on && now !== null && now !== across) putOut(h, c, now === '' ? across : null);
  }
}
export interface Way { to: string; s: Shape; i: number; j: number }
const inFrame = (m: Pt | undefined) => !!m && m[0] >= 0 && m[0] <= 1 && m[1] >= 0 && m[1] <= 1;
/** the sides a corner that is out of view can be along, the likeliest first: they lead to a corner one sees. `also`: others that go out of view with it */
export function waysOf(sc: PocScene, h: Shot, p: string, also: string[] = []): Way[] {
  const out: (Way & { rank: number; l: number })[] = [], m = h.marks[p];
  for (const s of sc.shapes) for (const [i, j] of edgesOf(s)) {
    const to = s.pts[i] === p ? s.pts[j] : s.pts[j] === p ? s.pts[i] : null;
    if (!to || out.some((w) => w.to === to) || (!also.includes(to) && denies(h, to, p))) continue;
    const n = h.marks[to];
    // (one of the others only when there is nothing else: a side between two of them can still show its middle)
    out.push({ to, s, i, j, rank: also.includes(to) ? 3 : !n ? 2 : inFrame(n) && !borders(m, n) ? 0 : 1, l: n && m ? Math.hypot(m[0] - n[0], ((m[1] - n[1]) * h.h) / h.w) : 0 });
  }
  const best = out.some((w) => w.rank < 3) ? out.filter((w) => w.rank < 3) : out;
  return best.sort((a, b) => a.rank - b.rank || b.l - a.l).map(({ to, s, i, j }) => ({ to, s, i, j }));
}
/** a corner marked right where the picture ends, or just beyond it: the side it ends most likely goes on (`to`: along which one it is seen up to there) */
export const cutCorners = (sc: PocScene): { h: Shot; p: string; way: Way }[] => sc.shots.flatMap((h) => (h.off ? [] : Object.entries(h.marks).flatMap(([p, m]) => {
  if (isOut(h, p) || h.loose?.includes(p) || !from(m).some((d) => Math.abs(d) < SILL)) return [];
  const way = waysOf(sc, h, p)[0], n = way && h.marks[way.to];
  return n && inFrame(n) && !borders(m, n) ? [{ h, p, way }] : [];
})));
const NEAR = 0.045, SILL = 0.01, from = (m: Pt) => [m[0], 1 - m[0], m[1], 1 - m[1]];
/** both marks are along one edge of the picture, or both beyond it: what is between them is where the picture ends. (A side that starts inside and runs out
 *  across an edge is seen, up to there) */
export const borders = (a: Pt | undefined, b: Pt | undefined): boolean => { if (!a || !b) return false; const q = from(b); return from(a).some((d, e) => (d < SILL && q[e] < SILL) || (d > -SILL && d < NEAR && q[e] > -SILL && q[e] < NEAR)); };
