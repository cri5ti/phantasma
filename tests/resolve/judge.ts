// What came of a solve, held against the truth. Two questions are kept apart: did the solver find the best scene for the marks (`lost`: the same marks,
// started from the truth, fit better), and is that scene the true one (what is off, once turned, moved and scaled onto it).
import { tiesOf } from '../../src/core/resolve/ties';
import { gapsOf } from '../../src/core/resolve/report';
import { covariance } from '../../src/core/resolve/lm';
import { applySolved, focalOf, gaugeOf, problem, solveScene } from '../../src/core/resolve/solve';
import { isOut, openings, reaches, rolesOf, saying, softOf, spans } from '../../src/core/resolve/open';
import { edgesOf, type PocScene, type V3 } from '../../src/core/resolve/types';
import { homeOf } from '../../src/core/resolve/moved';
import type { World } from './world';

const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const less = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mean = (l: V3[]): V3 => [0, 1, 2].map((k) => l.reduce((a, p) => a + p[k], 0) / l.length) as V3;

/** the turn about the vertical, the shift and the growth that lay one set of points onto another */
export function lay(from: V3[], onto: V3[], scale = true) {
  const a = mean(from), b = mean(onto);
  let c = 0, s = 0, va = 0, vb = 0;
  from.forEach((p, i) => { const x = p[0] - a[0], y = p[1] - a[1], u = onto[i][0] - b[0], v = onto[i][1] - b[1]; c += x * u + y * v; s += x * v - y * u; va += dist(p, a) ** 2; vb += dist(onto[i], b) ** 2; });
  const t = Math.atan2(s, c), k = scale ? Math.sqrt(vb / (va || 1)) : 1;
  const go = (p: V3): V3 => { const x = p[0] - a[0], y = p[1] - a[1]; return [b[0] + k * (Math.cos(t) * x - Math.sin(t) * y), b[1] + k * (Math.sin(t) * x + Math.cos(t) * y), b[2] + k * (p[2] - a[2])]; };
  return { go, k, t, size: Math.sqrt(vb / onto.length) };
}

export interface Verdict {
  /** everything drawn has a place, and every picture a camera */
  whole: boolean;
  /** the worst corner, % of the size of what it is tied to (each group laid onto the truth on its own: between groups nothing is known) */
  off: number;
  /** the worst side, % too long or too short */
  side: number;
  /** the worst lens, % */
  lens: number;
  /** the worst camera: how far from where it was, % of how far it is from the scene */
  cam: number;
  /** the worst mark, % of the picture's width */
  gap: number;
  cost: number;
  /** the cost when started from the truth */
  best: number;
  /** by how much the solver missed the best scene: 0 when it did not */
  lost: number;
  /** how much is off in the best scene there is for these marks */
  offBest: number;
  /** each lens again, as a multiple of what the slip of the hand must lead to (one standard deviation, by the equations at the truth): over many scenes these
   *  are around 0 and about 1 large, when the solver makes the best of the marks */
  odds: number[];
  ms: number;
}
/** how far off the lens of each picture has to be expected, as a logarithm, for marks that slip by `w.slip`: what no solver can do better than */
function expected(t: PocScene, w: World): Map<string, number> {
  const sc = saying(homeOf(t)), st = { cams: new Map(sc.shots.filter((h) => h.cam && !h.off).map((h) => [h.id, [...h.cam!.pos, h.cam!.pan, h.cam!.tilt, h.cam!.roll, Math.log(focalOf(h.cam!.lens, h))]])), pts: new Map(sc.points.filter((p) => p.pos).map((p) => [p.id, p.pos!])) };
  const pr = problem(sc, st, gaugeOf(sc, st)), cov = covariance(pr.x, pr.blocks, pr.held);
  return new Map([...pr.cam].map(([id, i]) => [id, w.slip * Math.sqrt(Math.max(0, cov(i + 6, i + 6)))]));
}
const err = (a: number, b: number) => 100 * Math.abs(Math.exp(Math.abs(Math.log(a / b))) - 1);

/** where the true corners are, a wall that runs out of view as long as it was marked: one of the marks at its end says so (null: none does) */
export function ends(sc: PocScene, w: World): Map<string, V3 | null> {
  const at = new Map<string, V3 | null>(w.at), roles = rolesOf(sc);
  for (const { ends, runs } of reaches(sc)) {
    const r = [...ends], full = r.flatMap((p) => sc.shots.filter((h) => !h.off && isOut(h, p) && runs.has(`${p} ${h.out![p]}`) && !roles.get(h.id)?.has(p)).map((h) => ({ p, v: w.cut.get(`${h.id} ${p}`) })))[0];
    const by = full?.v && w.at.has(full.p) ? less(full.v, w.at.get(full.p)!) : null;
    for (const p of r) { const v = at.get(p); at.set(p, by && v ? [v[0] + by[0], v[1] + by[1], v[2] + by[2]] : null); }
  }
  return at;
}
/** how a solved scene differs from the true one */
export function compare(sc: PocScene, w: World): Pick<Verdict, 'whole' | 'off' | 'side' | 'lens' | 'cam' | 'gap'> {
  const home = homeOf(sc), at = new Map(home.points.filter((p) => p.pos).map((p) => [p.id, p.pos!])), ties = tiesOf(home), groups = new Map<string, string[]>();
  const pts = [...new Set(home.shapes.flatMap((s) => s.pts))];
  const whole = pts.every((p) => at.has(p)) && sc.shots.every((h) => h.off || !!h.cam);
  const soft = softOf(home), open = openings(home), real = ends(home, w);
  for (const p of pts) if (at.has(p) && real.get(p)) { const g = ties.get(p)!; groups.set(g, [...(groups.get(g) ?? []), p]); }
  let off = 0, side = 0, lens = 0, cam = 0;
  const set = sc.measures.some((m) => m.len);
  let main: { l: ReturnType<typeof lay>; n: number } | null = null;
  for (const g of groups.values()) {
    const l = lay(g.map((p) => at.get(p)!), g.map((p) => real.get(p)!));
    if (!main || g.length > main.n) main = { l, n: g.length };
    for (const p of g) off = Math.max(off, (100 * dist(l.go(at.get(p)!), real.get(p)!)) / (l.size || 1));
    // (a set length says how large it all is)
    if (set && sc.measures.some((m) => m.len && g.includes(m.a))) off = Math.max(off, 100 * Math.abs(l.k - 1));
  }
  for (const s of home.shapes) for (const [i, j] of edgesOf(s)) {
    const a = at.get(s.pts[i]), b = at.get(s.pts[j]), g = ties.get(s.pts[i])!;
    if (!a || !b || !groups.has(g) || soft.has(s.pts[i]) || soft.has(s.pts[j]) || !w.at.has(s.pts[i]) || !w.at.has(s.pts[j]) || !spans(open, s, i, j)) continue;
    const l = lay(groups.get(g)!.map((p) => at.get(p)!), groups.get(g)!.map((p) => real.get(p)!));
    side = Math.max(side, err(l.k * dist(a, b), dist(w.at.get(s.pts[i])!, w.at.get(s.pts[j])!)));
  }
  for (const h of sc.shots) {
    const t = w.cams.get(h.id);
    if (!h.cam || !t || !main) continue;
    lens = Math.max(lens, err(h.cam.lens, t.lens));
    const mid = mean([...w.at.values()]);
    cam = Math.max(cam, (100 * dist(main.l.go(h.cam.pos), t.pos)) / (dist(mid, t.pos) || 1));
  }
  const gap = Math.max(0, ...home.shots.flatMap((h) => gapsOf(home, h).filter((g) => !g.loose).map((g) => g.gap)));
  return { whole, off, side, lens, cam, gap };
}

/** the scene as it truly is, for the solver to go on from (a wall that runs out of view as long as it was marked) */
export function truth(sc: PocScene, w: World): PocScene {
  const t = structuredClone(sc), real = ends(homeOf(sc), w);
  for (const p of t.points) p.pos = real.get(p.id) ?? w.at.get(p.id);
  for (const h of t.shots) if (!h.off && !(h.hold === 'camera')) { const c = w.cams.get(h.id); if (c) h.cam = { ...c }; }
  return t;
}
/** solve a scene and say what came of it (`sc` has the solution after) */
export function judge(sc: PocScene, w: World, solve: (x: PocScene) => ReturnType<typeof solveScene> = (x) => solveScene(x)): Verdict {
  const t0 = performance.now(), r = solve(sc), ms = performance.now() - t0;
  applySolved(sc, r);
  return { ...against(sc, w, r?.cost ?? Infinity), ms };
}
/** the same for one that is solved already: its cost is the one it settles at */
export function against(sc: PocScene, w: World, cost = solveScene(structuredClone(sc), 'only-warm')?.cost ?? Infinity): Omit<Verdict, 'ms'> {
  const t = truth(sc, w), b = solveScene(t, 'only-warm');
  applySolved(t, b);
  const best = b?.cost ?? Infinity;
  const odds: number[] = [];
  if (w.slip && b) { const e = expected(t, w); for (const h of sc.shots) { const c = w.cams.get(h.id), x = e.get(h.id); if (h.cam && c && x && !h.hold) odds.push(Math.log(h.cam.lens / c.lens) / Math.max(x, 0.002)); } }
  return { ...compare(sc, w), cost, best, lost: Math.max(0, cost - best), offBest: compare(t, w).off, odds };
}
export const say = (v: Omit<Verdict, 'ms'> & { ms?: number }) => `${v.whole ? '' : 'NOT WHOLE '}off ${v.off.toFixed(1)}% (best ${v.offBest.toFixed(1)}%) side ${v.side.toFixed(0)}% lens ${v.lens.toFixed(1)}% cam ${v.cam.toFixed(1)}% gap ${v.gap.toFixed(2)}% cost ${v.cost.toFixed(1)}/${v.best.toFixed(1)} lens ${v.odds.map((x) => `${x.toFixed(1)}σ`).join(' ')}`;
