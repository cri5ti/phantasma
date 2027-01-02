// What has to be true of every solved scene, whatever was marked: it is made of what it says it is made of.
import { homeOf } from '../../src/core/resolve/moved';
import { softOf } from '../../src/core/resolve/open';
import { seenAt } from '../../src/core/resolve/report';
import { applySolved, solveScene } from '../../src/core/resolve/solve';
import { edgesOf, facePts, flatPts, FLOOR, type PocScene, type V3 } from '../../src/core/resolve/types';

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a: V3) => Math.hypot(...a), cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const deg = (a: V3, b: V3) => (Math.asin(Math.min(1, Math.abs(dot(a, b)) / (len(a) * len(b) || 1))) * 180) / Math.PI; // (off a right angle)

export interface Expect {
  /** lengths that were set do not agree with the marks or each other: they need not be kept */
  lengths?: false;
  /** it moves when it is solved again: said of what is known not to settle */
  still?: false;
}
/** what is wrong with a solved scene (nothing: it is sound) */
export function faults(all: PocScene, o: Expect = {}): string[] {
  const sc = homeOf(all), out: string[] = [], at = new Map(sc.points.filter((p) => p.pos).map((p) => [p.id, p.pos!]));
  const bad = (s: string) => { if (out.length < 6) out.push(s); };
  if (![...at.values()].every((p) => p.every(Number.isFinite))) return ['a corner is nowhere (not a number)'];
  const whole = sc.shapes.filter((s) => s.pts.every((p) => at.has(p))), all_ = [...at.values()], size = all_.length ? Math.max(...[0, 1, 2].map((k) => Math.max(...all_.map((p) => p[k])) - Math.min(...all_.map((p) => p[k])))) : 0;
  for (const h of sc.shots) if (h.cam) {
    const c = h.cam;
    if (![...c.pos, c.pan, c.tilt, c.roll, c.lens].every(Number.isFinite)) { bad(`${h.id}: its camera is not a number`); continue; }
    if (c.lens < 5 || c.lens > 600) bad(`${h.id}: a lens of ${c.lens.toFixed(0)} mm`);
    // (a corner that is seen is before the camera)
    for (const p of Object.keys(h.marks)) if (at.has(p) && h.out?.[p] === undefined && !h.loose?.includes(p) && !seenAt(c, h.w / h.h, at.get(p)!)) bad(`${p} is behind the camera of ${h.id}`);
  }
  for (const s of whole) {
    const P = s.pts.map((p) => at.get(p)!), e = edgesOf(s).map(([i, j]) => sub(P[j], P[i])), longest = Math.max(...e.map(len));
    if (longest < 1e-6 * size) { bad(`${s.name} has no size`); continue; }
    const apart = (i: number, j: number) => len(sub(P[i], P[j]));
    if (s.kind === 'plane') {
      const n = cross(sub(P[2], P[0]), sub(P[3], P[1])), flat = Math.abs(dot(n, sub(P[1], P[0]))) / (len(n) || 1) / longest;
      if (flat > 0.01) bad(`${s.name} is not flat`);
      const sides = [sub(P[1], P[0]), sub(P[3], P[0])];
      if (!s.skew) { if (Math.min(...sides.map(len)) > 0.02 * longest && deg(sides[0], sides[1]) > 0.6) bad(`${s.name} is not a rectangle (${deg(sides[0], sides[1]).toFixed(1)}° off)`); if (len(sub(sub(P[1], P[0]), sub(P[2], P[3]))) > 0.01 * longest) bad(`${s.name}: its opposite sides differ`); }
      if (s.lie === 'level' && Math.max(...P.map((p) => p[2])) - Math.min(...P.map((p) => p[2])) > 0.01 * longest) bad(`${s.name} is not level`);
      if (s.lie === 'upright' && len(n) > 1e-9 && Math.abs(n[2]) / len(n) > 0.01) bad(`${s.name} is not upright`);
    } else {
      const [a, b, c] = [sub(P[1], P[0]), sub(P[3], P[0]), sub(P[4], P[0])];
      for (const [u, v] of [[a, b], [b, c], [a, c]]) if (Math.min(len(u), len(v)) > 0.02 * longest && deg(u, v) > 0.6) bad(`${s.name} is not square (${deg(u, v).toFixed(1)}° off)`);
      if (apart(0, 1) && Math.abs(apart(0, 1) / apart(7, 6) - 1) > 0.02) bad(`${s.name}: its opposite sides differ`);
      if (P[4][2] > P[0][2] + 0.001 * longest) bad(`${s.name} is upside down`);
    }
    if (s.on && s.on !== FLOOR) { const f = facePts(sc, s.on)?.map((p) => at.get(p)); if (f?.every(Boolean)) { const F = f as V3[], n = cross(sub(F[2], F[0]), sub(F[3], F[1])), d = Math.max(...(s.kind === 'cube' ? P.slice(4) : P).map((p) => Math.abs(dot(n, sub(p, F[0]))) / (len(n) || 1))); if (d > 0.01 * size) bad(`${s.name} is ${((100 * d) / size).toFixed(1)}% of the scene off what it stands on`); } }
  }
  for (const r of sc.rules ?? []) {
    if (r.kind === 'flat') { const f = facePts(sc, r.a)?.map((p) => at.get(p)), g = flatPts(sc, r.b)?.map((p) => at.get(p)); if (f?.every(Boolean) && g?.every(Boolean)) { const F = f as V3[], n = cross(sub(F[2], F[0]), sub(F[3], F[1])), d = Math.max(...(g as V3[]).map((p) => Math.abs(dot(n, sub(p, F[0]))) / (len(n) || 1))); if (d > 0.01 * size) bad('what was said to be coplanar is not'); } continue; }
    if (r.kind === 'on') { const [a, b, p] = [...r.a, r.b].map((q) => at.get(q)), l = a && b ? len(sub(b, a)) : 0; if (a && b && p && l > 1e-6 && len(cross(sub(b, a), sub(p, a))) / l > 0.01 * size) bad('what was said to be on a side is not'); continue; }
    const [a, b, c, d] = [...r.a, ...r.b].map((p) => at.get(p));
    if (a && b && c && d) { const t = deg(sub(b, a), sub(d, c)); if ((r.kind === 'square' ? t : 90 - t) > 0.6) bad(`what was said to be ${r.kind === 'square' ? 'at right angles' : 'parallel'} is not`); }
  }
  if (o.lengths !== false) for (const m of sc.measures) { const a = at.get(m.a), b = at.get(m.b); if (m.len && a && b && Math.abs(len(sub(a, b)) / m.len - 1) > 0.02) bad(`${m.a}–${m.b} is ${len(sub(a, b)).toFixed(3)} m, set to ${m.len.toFixed(3)}`); }
  // (what a picture says that has no place says nothing of where things are)
  const soft = softOf({ ...sc, shots: sc.shots.filter((h) => h.cam) }), low = whole.flatMap((s) => s.pts.filter((p) => !soft.has(p)).map((p) => at.get(p)![2]));
  if (low.length && Math.abs(Math.min(...low)) > 1e-6) bad(`its lowest corner is at ${Math.min(...low).toFixed(3)} m, not on the floor`);
  if (o.still !== false && !out.length && at.size) {
    // solved again, nothing goes anywhere
    const again = structuredClone(all);
    applySolved(again, solveScene(again, 'only-warm'));
    const now = new Map(homeOf(again).points.map((p) => [p.id, p.pos])), far = Math.max(...[...at].map(([p, v]) => { const q = now.get(p); return q ? len(sub(q, v)) : Infinity; }));
    if (far > 0.005 * size) bad(`solved again, a corner moves by ${((100 * far) / size).toFixed(1)}% of the scene`);
  }
  return out;
}
