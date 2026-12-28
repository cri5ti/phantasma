// What a solved scene has to say: how far each mark is from where the scene puts it, how sure the solver can be of a lens or a size,
// sizes read off, and what would make the pictures agree. Pure.
import type { V3 } from '../freeCam';
import { toScreen, viewProj } from '../freeCam';
import { bend, bulgeOf } from './bulge';
import { covariance } from './lm';
import { borders, cutCorners, isOut, openings, putOut, rolesOf, saying, setSide, tellsWay, type Role } from './open';
import { homeOf } from './moved';
import { add, applySolved, centred, cross, dist, dot, feet, focalOf, gaugeOf, isSquare, len, lensOf, longOf, mul, problem, solveScene, sub, UNIT, unit, type State } from './solve';
import { edgesOf, faceName, facePts, flatPts, linesOf, ownPoints, type FreeCam, type PocScene, type Pt, type Rule, type Shape, type Shot } from './types';

export const posOf = (sc: PocScene): Map<string, V3> => new Map(sc.points.filter((p) => p.pos).map((p) => [p.id, p.pos!]));

/** a point of the scene in a camera's frame (0…1 from its top left), or null when it is behind the camera */
export function seenAt(cam: FreeCam, aspect: number, p: V3): Pt | null {
  const s = toScreen(viewProj(cam, aspect), p);
  return s.w > 0.02 ? [s.x, s.y] : null;
}

/** …and on a picture, bent as its lens does */
export function seenOn(s: Shot, p: V3, cam = s.cam): Pt | null {
  const m = cam ? seenAt(cam, s.w / s.h, p) : null;
  return m && bend(m, s, bulgeOf(s));
}

export interface MarkGap { shot: string; point: string; mark: Pt; at: Pt | null; /** how far apart, in % of the picture's width */ gap: number; loose: boolean; /** it is not a real corner's (open.ts) */ role?: Role }
export type Fit = 'good' | 'fair' | 'poor';
/** % of the picture's width: what still reads as a fit */
export const FAIR = 0.5, POOR = 1.5;
export const fitOf = (gap: number): Fit => (gap < FAIR ? 'good' : gap < POOR ? 'fair' : 'poor');

export function gapsOf(sc: PocScene, s: Shot): MarkGap[] {
  const pos = posOf(sc);
  if (!s.cam) return [];
  const aspect = s.w / s.h, vp = viewProj(s.cam, aspect), roles = rolesOf(sc).get(s.id), b = bulgeOf(s);
  return Object.entries(s.marks).flatMap(([point, mark]) => {
    const p = pos.get(point);
    if (!p) return [];
    const q = toScreen(vp, p), role = roles?.get(point), loose = !!s.loose?.includes(point);
    let at: Pt | null = q.w > 0.02 ? bend([q.x, q.y], s, b) : null;
    if (role) {
      // not a corner: only how far it is from the line of the side that is real, where lines are straight. Of a side that goes on behind the camera, the part before it
      const o = role !== 'weak' && role !== 'none' ? pos.get(role.line) : null, front = (x: V3, y: V3) => { const u = toScreen(vp, x), w = toScreen(vp, y); return u.w > 0.02 ? u : w.w > 0.1 ? toScreen(vp, add(y, mul(sub(x, y), (w.w - 0.05) / (w.w - u.w)))) : null; };
      const n = o && front(o, p), e = o && front(p, o);
      if (!n || !e) return [{ shot: s.id, point, mark, at: mark, gap: 0, loose, role }];
      const m = centred(mark, s), a: Pt = [n.x - 0.5, (n.y - 0.5) / aspect], d = [e.x - 0.5 - a[0], (e.y - 0.5) / aspect - a[1]], t = ((m[0] - a[0]) * d[0] + (m[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1);
      at = bend([a[0] + t * d[0] + 0.5, (a[1] + t * d[1]) * aspect + 0.5], s, b);
    }
    const gap = 100 * (at ? Math.hypot(at[0] - mark[0], (at[1] - mark[1]) / aspect) : 1);
    return [{ shot: s.id, point, mark, at, gap, loose, role }];
  });
}
export const rms = (v: number[]) => (v.length ? Math.sqrt(v.reduce((a, x) => a + x * x, 0) / v.length) : 0);

/** a shape's sides, in metres: width and depth (or height) of a plane; width, depth, height of a cube (null: not solved) */
export function sizeOf(sc: PocScene, s: Shape, pos = posOf(sc)): number[] | null {
  const P = s.pts.map((p) => pos.get(p));
  if (P.some((p) => !p)) return null;
  const q = P as V3[];
  return s.kind === 'cube' ? [dist(q[0], q[1]), dist(q[0], q[3]), dist(q[0], q[4])] : [(dist(q[0], q[1]) + dist(q[3], q[2])) / 2, (dist(q[1], q[2]) + dist(q[0], q[3])) / 2];
}
/** how far a shape is turned from the room's axes, in degrees (−45…45) */
export function turnOf(s: Shape, pos: Map<string, V3>): number | null {
  const P = s.pts.map((p) => pos.get(p));
  if (P.some((p) => !p)) return null;
  const q = P as V3[];
  const e = [sub(q[1], q[0]), sub(q[3], q[0])].map(unit).sort((a, b) => Math.abs(a[2]) - Math.abs(b[2]))[0];
  let a = (Math.atan2(e[1], e[0]) * 180) / Math.PI;
  a = ((((a + 45) % 90) + 90) % 90) - 45;
  return a;
}

export interface ShapeInfo { id: string; size: number[] | null; /** per picture: how far its corners are off, % of the width */ fit: Map<string, number>; /** its size is not pinned down: ± as a share of it */ slack: number }
export interface ShotInfo { id: string; solved: boolean; gap: number; /** ± mm of the lens for marks placed to 0.2 % of the width */ lensSlack: number | null; marks: number; missing: string | null }
export interface Report { shots: Map<string, ShotInfo>; shapes: Map<string, ShapeInfo>; scaled: boolean; solved: boolean; worst: number }

/** `deep`: also how sure it is (an inverse of the whole system: some milliseconds) */
export function report(sc: PocScene, deep = true): Report {
  const pos = posOf(sc);
  const shots = new Map<string, ShotInfo>(), shapes = new Map<string, ShapeInfo>();
  const gaps = new Map(sc.shots.map((s) => [s.id, gapsOf(sc, s)]));
  let cov: ((i: number, j: number) => number) | null = null;
  let pr: ReturnType<typeof problem> | null = null;
  const st: State = { cams: new Map(), pts: pos };
  for (const s of sc.shots) if (s.cam && !s.off) st.cams.set(s.id, [...s.cam.pos, s.cam.pan, s.cam.tilt, s.cam.roll, Math.log(focalOf(s.cam.lens, s))]);
  if (deep && st.cams.size && pos.size) {
    pr = problem(saying(sc), st, gaugeOf(sc, st));
    cov = covariance(pr.x, pr.blocks, pr.held);
  }
  const open = openings(sc);
  const SIGMA = 2; // marks placed to 2 / 1000 of the width
  let worst = 0;
  for (const s of sc.shots) {
    const g = gaps.get(s.id)!.filter((x) => !x.loose);
    const gap = rms(g.map((x) => x.gap));
    if (!s.off) for (const x of g) worst = Math.max(worst, x.gap);
    const ci = pr?.cam.get(s.id);
    const sl = cov && ci !== undefined ? Math.sqrt(Math.max(0, cov(ci + 6, ci + 6))) * SIGMA : null;
    const n = Object.keys(s.marks).length, shared = Object.keys(s.marks).filter((p) => pos.has(p)).length;
    shots.set(s.id, {
      id: s.id, solved: !!s.cam, gap, marks: n,
      lensSlack: sl === null || !s.cam || s.hold ? null : s.cam.lens * Math.min(9.99, Math.exp(sl) - 1),
      missing: s.cam ? null : s.off ? 'Left out of the solve' : !n ? 'Nothing marked yet' : pos.size && shared < 4 ? `Mark ${4 - shared} more corner${shared === 3 ? '' : 's'} that another picture has` : pos.size ? 'Its marks do not fit the other pictures: are they the same corners?' : 'Mark a whole plane (four corners)',
    });
  }
  for (const s of sc.shapes) {
    const size = sizeOf(sc, s, pos), fit = new Map<string, number>();
    for (const h of sc.shots) { const g = gaps.get(h.id)!.filter((x) => !x.loose && s.pts.includes(x.point)); if (g.length) fit.set(h.id, rms(g.map((x) => x.gap))); }
    let slack = 0;
    if (cov && pr && size) {
      // the spread of its longest diagonal: var(|a − b|) from the two points' covariance along the line between them
      const [a, b] = longOf(open, s, s.kind === 'cube' ? 6 : 2);
      const i = pr.pt.get(a), j = pr.pt.get(b), d = unit(sub(pos.get(a)!, pos.get(b)!)), L = dist(pos.get(a)!, pos.get(b)!);
      if (i !== undefined && j !== undefined) {
        let v = 0;
        for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) v += d[p] * d[q] * (cov(i + p, i + q) + cov(j + p, j + q) - cov(i + p, j + q) - cov(j + p, i + q));
        slack = (Math.sqrt(Math.max(0, v)) * SIGMA) / (L || 1);
      }
    }
    shapes.set(s.id, { id: s.id, size, fit, slack });
  }
  return { shots, shapes, scaled: sc.measures.some((m) => m.len && pos.has(m.a) && pos.has(m.b)), solved: pos.size > 0 && st.cams.size > 0, worst };
}

/**
 * The size a shape would have if only one picture counted: that picture's camera is kept, and the shape is solved again from its marks
 * there, staying as near to its place as they let it. What differs from the scene's size is what the picture drew differently.
 */
export function sizeIn(sc: PocScene, s: Shape, shot: Shot): number[] | null {
  if (!shot.cam || s.pts.some((p) => isOut(shot, p)) || s.pts.filter((p) => shot.marks[p] && !shot.loose?.includes(p)).length < (s.kind === 'cube' ? 4 : 3)) return null;
  const one: PocScene = structuredClone({ ...sc, shots: [{ ...shot, hold: 'camera' as const, off: false }], shapes: [{ ...s, on: undefined }], measures: [], points: sc.points.filter((p) => s.pts.includes(p.id)), pins: [], rules: [], objects: [], angles: [], solids: [] });
  // it stands as high as in the scene: with the camera known, that says how far away it is, and so how big
  const pos = posOf(sc), level = new Map(feet(s, (p) => pos.get(p)?.[2] ?? 0).filter((p) => pos.has(p)).map((p) => [p, pos.get(p)![2]]));
  const r = solveScene(one, 'quick', { level });
  if (!r) return null;
  applySolved(one, r);
  return sizeOf(one, one.shapes[0]);
}

export interface Hint { id: string; text: string; detail: string; action: string; gain: number }

/** planes with a side along the edge of every picture that shows it, or beyond it: cut off there most likely, so it is not a side of the thing itself */
export function cutOff(sc: PocScene): { shot: Shot; shape: Shape; sides: number[] }[] {
  return sc.shapes.flatMap((shape) => {
    if (shape.kind !== 'plane') return [];
    const told = (k: number) => { const a = shape.pts[k], b = shape.pts[(k + 1) % 4]; return sc.shots.filter((s) => !s.off && s.marks[a] && s.marks[b] && tellsWay(s, a, b)).map((s) => s.out?.[a] !== b && s.out?.[b] !== a && borders(s.marks[a], s.marks[b])); }; // (one that is said to run out of view along it is seen)
    const all = [0, 1, 2, 3].map(told), sides = [0, 1, 2, 3].filter((k) => all[k].length > 0 && all[k].every(Boolean));
    const shot = sc.shots.find((s) => !s.off && shape.pts.some((p) => s.marks[p]));
    return shot && sides.length && all.some((t) => t.includes(false)) ? [{ shot, shape, sides }] : [];
  });
}

/** two edges, each by its ends, as a rule keeps them */
const wayOf = (pos: Map<string, V3>, [a, b]: [string, string]): V3 | null => { const p = pos.get(a), q = pos.get(b); return p && q ? unit(sub(q, p)) : null; };
/** how far a rule is from being kept, in degrees, or for faces that are apart in metres (null: not solved) */
export function missedBy(sc: PocScene, r: Rule, pos = posOf(sc)): { deg: number; m: number } | null {
  if (r.kind === 'on') { const [a, b, p] = [...r.a, r.b].map((k) => pos.get(k)); return a && b && p ? { deg: 0, m: len(cross(sub(p, a), unit(sub(b, a)))) } : null; }
  if (r.kind !== 'flat') { const a = wayOf(pos, r.a), b = wayOf(pos, r.b); if (!a || !b) return null; const t = (Math.acos(Math.min(1, Math.abs(dot(a, b)))) * 180) / Math.PI; return { deg: r.kind === 'square' ? 90 - t : t, m: 0 }; }
  const f = facePts(sc, r.a)?.map((p) => pos.get(p)), g = flatPts(sc, r.b)?.map((p) => pos.get(p));
  if (!f?.every(Boolean) || !g?.every(Boolean)) return null;
  const F = f as V3[], G = g as V3[], n = unit(cross(sub(F[2], F[0]), sub(F[3], F[1]))), k = typeof r.b === 'string' ? unit(cross(sub(G[2], G[0]), sub(G[3], G[1]))) : n;
  return { deg: (Math.acos(Math.min(1, Math.abs(dot(n, k)))) * 180) / Math.PI, m: Math.max(...G.map((p) => Math.abs(dot(sub(p, F[0]), n)))) };
}
/** an edge as the panels name it */
export const edgeName = (sc: PocScene, a: string, b: string, not?: string) => { const s = [...sc.shapes].sort((x, y) => Number(x.id === not) - Number(y.id === not)).find((x) => edgesOf(x).some(([i, j]) => (x.pts[i] === a && x.pts[j] === b) || (x.pts[i] === b && x.pts[j] === a))); return s ? `${s.name}, side ${s.pts.indexOf(a) + 1}–${s.pts.indexOf(b) + 1}` : 'a line'; };
const cornerName = (sc: PocScene, p: string, not?: string) => { const l = sc.shapes.filter((s) => s.pts.includes(p)), s = l.find((x) => x.id !== not) ?? l[0]; return s ? `${s.name}, corner ${s.pts.indexOf(p) + 1}` : pointName(sc, p); };
/** a point that is no corner */
export const pointName = (sc: PocScene, p: string) => { const l = linesOf(sc, p)[0]; return l ? `a point on ${edgeName(sc, ...l)}` : 'a point'; };
export const ruleName = (sc: PocScene, r: Rule) => (r.kind === 'on' ? `${sc.shapes.some((s) => s.pts.includes(r.b)) ? cornerName(sc, r.b) : 'a point'} is on ${edgeName(sc, ...r.a)}` : r.kind === 'flat' ? typeof r.b === 'string' ? `${faceName(sc, r.b)} is flush with ${faceName(sc, r.a)}` : `${r.b.length > 1 ? edgeName(sc, r.b[0], r.b[1], r.a.split('#')[0]) : cornerName(sc, r.b[0], r.a.split('#')[0])} lies in the plane of ${faceName(sc, r.a)}` : `${edgeName(sc, ...r.a)} is ${r.kind === 'square' ? 'square to' : 'parallel to'} ${edgeName(sc, ...r.b)}`);

/** what a hint's id stands for: `cut` (sides the pictures cut off are open, and corners at a picture's edge out of view; `cut:free`: and the corners put by hand are free), `pins` (those corners are free), `rule:<rule>`, `turn|off|lie:<shape>`, `free:<picture>`, `mark:<picture>:<point>`, `pin:<point>`, `len:<measure>` (that length is not set), `shot:<shape>:<picture>` */
export function fixOf(id: string): (x: PocScene) => void {
  const letGo = (x: PocScene) => { x.pins = x.pins?.filter((g) => !g.corner); };
  const [kind, a, b] = id.split(':');
  const shape = (x: PocScene) => x.shapes.find((q) => q.id === a), loosen = (x: PocScene, shot: string, pts: (h: Shot) => string[]) => { const h = x.shots.find((q) => q.id === shot); if (h) h.loose = [...new Set([...(h.loose ?? []), ...pts(h)])]; };
  return {
    cut: (x: PocScene) => { for (const { shape: s, sides } of cutOff(x)) for (const k of sides) setSide(x, s, k, true); for (const { h, p, way } of cutCorners(x)) putOut(h, p, way.to); if (a) letGo(x); },
    pins: letGo,
    rule: (x: PocScene) => { x.rules = x.rules?.filter((r) => r.id !== a); },
    turn: (x: PocScene) => { const s = shape(x); if (s) s.turned = true; },
    off: (x: PocScene) => { const s = shape(x); if (s) delete s.on; },
    lie: (x: PocScene) => { const s = shape(x); if (s?.kind === 'plane') s.lie = s.lie === 'level' ? 'upright' : 'level'; },
    free: (x: PocScene) => { const h = x.shots.find((q) => q.id === a); if (h) delete h.hold; },
    mark: (x: PocScene) => loosen(x, a, () => [b]),
    len: (x: PocScene) => { const m = x.measures.find((q) => q.id === a); if (m) delete m.len; },
    pin: (x: PocScene) => { x.pins = x.pins?.filter((g) => !(g.corner && g.p === a)); },
    shot: (x: PocScene) => loosen(x, b, (h) => (shape(x)?.pts ?? []).filter((p) => h.marks[p])),
  }[kind] ?? (() => {});
}
/** what would make the marks agree better, best first */
export function hints(sc: PocScene): Hint[] { const g = hintSteps(sc); for (;;) { const r = g.next(); if (r.done) return r.value; } }
/** the same a try at a time: yields how far it is */
export function* hintSteps(all: PocScene): Generator<number, Hint[]> {
  const sc = homeOf(all); // (what was moved by hand is not what is asked about)
  const base = report(sc, false);
  if (!base.solved || base.worst < FAIR) return [];
  const total = (x: PocScene) => { let t = 0; for (const s of x.shots) if (!s.off) for (const g of gapsOf(x, s)) if (!g.loose) t += Math.min(g.gap, 10) ** 2; return t; };
  const was = total(sc), out: Hint[] = [], open = openings(sc);
  const shotName = (id: string) => { const i = sc.shots.findIndex((s) => s.id === id); return sc.shots[i]?.name || `picture ${i + 1}`; };
  interface Try { id: string; text: string; detail: (x: PocScene) => string; action: string; full?: boolean }
  const test = (t: Try) => {
    const x = structuredClone(sc);
    fixOf(t.id)(x);
    const r = solveScene(x, t.full ? 'full' : 'only-warm');
    if (!r) return;
    applySolved(x, r);
    if (x.shots.filter((s) => s.cam).length < sc.shots.filter((s) => s.cam).length) return;
    const gain = 1 - total(x) / (was || 1);
    if (gain > 0.4) out.push({ id: t.id, text: t.text, detail: t.detail(x), action: t.action, gain });
  };
  // a camera held off its marks: that comes before anything about the shapes, which would only be bent to follow it
  for (const s of sc.shots) if (s.hold === 'camera' && !s.off && (base.shots.get(s.id)?.gap ?? 0) > FAIR) { test({ id: `free:${s.id}`, text: `The camera of ${sc.shots.length > 1 ? shotName(s.id) : 'the picture'} is held off its marks`, detail: () => 'it was put there by hand', action: 'Release it' }); yield 0.1; }
  // then the picture's own edge taken for a thing's: everything else is bent by that too
  const cut = [...new Set([...cutOff(sc).map((c) => c.shape.name), ...cutCorners(sc).map((c) => c.way.s.name)])];
  const byHand = (sc.pins ?? []).filter((g) => g.corner).length, corners = `${byHand} corner${byHand > 1 ? 's' : ''}`;
  if (cut.length) {
    const text = `The picture cuts ${cut.length > 1 ? `${cut.slice(0, -1).join(', ')} and ${cut[cut.length - 1]}` : cut[0]} off`;
    yield 0.1;
    test({ id: 'cut', text, detail: () => 'the sides along its edge are not real ones, and bend the rest', action: 'Make those sides open', full: true });
    // (corners put by hand while those sides bent the scene hold it bent)
    // (unless it is those corners alone)
    if (!out.length && byHand) { yield 0.15; test({ id: 'pins', text, detail: () => '', action: '', full: true }); if (out.length) out.length = 0; else { yield 0.2; test({ id: 'cut:free', text, detail: () => `the sides along its edge are not real ones, and ${corners} put by hand hold${byHand > 1 ? '' : 's'} the scene the way they bent it`, action: `Open those sides, free the ${corners}`, full: true }); } }
  }
  // (where that explains nearly all of it, nothing else is to blame)
  if (out.some((h) => h.gain > 0.8 || h.id === 'cut:free')) return out;
  const tries: Try[] = [];
  const bad = [...base.shapes.values()].map((s) => ({ s: sc.shapes.find((x) => x.id === s.id)!, gap: Math.max(0, ...s.fit.values()), n: s.fit.size })).filter((x) => x.gap > FAIR / 2).sort((a, b) => b.gap - a.gap).slice(0, 5);
  for (const { s } of bad) {
    if (isSquare(s) && sc.shapes.filter(isSquare).length > 1) tries.push({ id: `turn:${s.id}`, text: `${s.name} looks turned`, detail: (x) => { const t = turnOf(x.shapes.find((q) => q.id === s.id)!, posOf(x)); return t === null ? '' : `about ${Math.abs(t).toFixed(0)}° off the room’s axes`; }, action: 'Let it turn' });
    if (s.on) tries.push({ id: `off:${s.id}`, text: `${s.name} does not lie on its surface`, detail: () => 'the marks fit better when it stands free', action: 'Let it stand free' });
    // (one that runs on out of view fits standing as well as lying)
    if (s.kind === 'plane' && !s.skew && s.lie !== 'any' && !open.has(s.id)) { const other = s.lie === 'level' ? 'upright' : 'level'; tries.push({ id: `lie:${s.id}`, text: `${s.name} looks ${other}`, detail: () => `it is set to ${s.lie}`, action: `Make it ${other}`, full: true }); }
  }
  // a corner that alone is off
  const marks = sc.shots.filter((s) => !s.off).flatMap((s) => gapsOf(sc, s)).filter((g) => !g.loose && g.gap > FAIR).sort((a, b) => b.gap - a.gap).slice(0, 4);
  const nameOf = (p: string) => { const s = sc.shapes.find((x) => x.pts.includes(p)); return s ? `corner ${s.pts.indexOf(p) + 1} of ${s.name}` : pointName(sc, p); }, own = new Set(ownPoints(sc));
  for (const g of marks) tries.push({ id: `mark:${g.shot}:${g.point}`, text: `In ${shotName(g.shot)}, ${nameOf(g.point)} is off`, detail: () => 'everything else agrees without it', action: 'Ignore this mark' });
  for (const g of sc.pins ?? []) if (g.corner) tries.push({ id: `pin:${g.p}`, text: `${nameOf(g.p)[0].toUpperCase()}${nameOf(g.p).slice(1)}, put by hand, does not fit`, detail: () => 'the marks say it is nearer or farther', action: 'Let it go' });
  if (byHand > 1) tries.push({ id: 'pins', text: `The ${corners} put by hand do not fit the marks`, detail: () => 'the marks say they are nearer or farther', action: 'Let them all go', full: true });
  // (one length alone only says how large it all is)
  const set = sc.measures.filter((m) => m.len);
  if (set.length > 1) for (const m of set) tries.push({ id: `len:${m.id}`, text: `The length set for ${edgeName(sc, m.a, m.b)} does not fit the rest`, detail: (x) => { const P = posOf(x), p = P.get(m.a), q = P.get(m.b); return p && q ? `it would be ${dist(p, q).toFixed(2)} m, not ${m.len!.toFixed(2)}` : ''; }, action: 'Clear that length' });
  // (that a point put on a side is on it, is what it is: its mark can be off)
  for (const r of sc.rules ?? []) if (r.kind !== 'on' || !own.has(r.b)) tries.push({ id: `rule:${r.id}`, text: `The marks do not agree that ${ruleName(sc, r)}`, detail: () => 'you said so', action: 'Drop that' });
  // a shape one picture drew differently
  if (sc.shots.filter((s) => s.cam && !s.off).length > 1) for (const { s, n } of bad) {
    if (n < 2) continue;
    const at = [...base.shapes.get(s.id)!.fit].sort((a, b) => b[1] - a[1])[0];
    tries.push({ id: `shot:${s.id}:${at[0]}`, text: `${s.name} is drawn differently in ${shotName(at[0])}`, detail: () => 'the pictures agree on the rest', action: 'Ignore it there' });
  }
  for (let i = 0; i < tries.length; i++) { yield i / tries.length; test(tries[i]); }
  // the smaller change first: a picture's whole shape is not to blame when one of its corners is
  const marksOut = out.filter((h) => h.id.startsWith('mark:'));
  for (const m of marksOut) {
    const [, shot, point] = m.id.split(':');
    const i = out.findIndex((h) => h.id.startsWith('shot:') && h.id.endsWith(`:${shot}`) && h.gain < m.gain + 0.1 && sc.shapes.find((s) => s.id === h.id.split(':')[1])?.pts.includes(point));
    if (i >= 0) out.splice(i, 1);
  }
  // one hint a shape is enough: the best of them
  const seen = new Set<string>();
  return out.sort((a, b) => b.gain - a.gain).filter((h) => { const [kind, x, y] = h.id.split(':'), k = kind === 'mark' ? sc.shapes.find((q) => q.pts.includes(y))?.id ?? y : x; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3);
}

/** the scene's box: [min, max] over the solved shapes (null: nothing solved) */
export function boxOf(sc: PocScene): [V3, V3] | null {
  const pos = posOf(sc), ps = sc.shapes.flatMap((s) => s.pts.map((p) => pos.get(p)).filter((p): p is V3 => !!p));
  if (!ps.length) return null;
  return [[0, 1, 2].map((k) => Math.min(...ps.map((p) => p[k]))) as V3, [0, 1, 2].map((k) => Math.max(...ps.map((p) => p[k]))) as V3];
}
export { add, edgesOf, lensOf, mul, UNIT };
