// Points on the sides of things: they stay on the side's line, take nothing from the rest, and are as good as corners for placing another picture.
import assert from 'node:assert/strict';
import { keepOnLines } from '../../src/core/resolve/lines';
import { missedBy, posOf, report, seenAt } from '../../src/core/resolve/report';
import { applySolved, solveScene } from '../../src/core/resolve/solve';
import { edgesOf, readPoc } from '../../src/core/resolve/types';
import { family } from './family';
import { DESK, facing } from './places';
import { box, camera, dice, photo, rect, room, world, type Dice, type V3, type World } from './world';
import { it } from '../each';

const aspect = (h: { w: number; h: number }) => h.w / h.h;
/** a point `t` of the way along a side, marked in every picture that has it in view (`slip`: by about this many thousandths of its width off) */
function dot(w: World, id: string, a: string, b: string, t: number, d?: Dice, slip = 0): V3 {
  const p = w.at.get(a)!, q = w.at.get(b)!, at = p.map((v, k) => v + (q[k] - v) * t) as V3;
  w.sc.points.push({ id }); w.at.set(id, at); (w.sc.rules ??= []).push({ id: `on-${id}`, kind: 'on', a: [a, b], b: id });
  for (const h of w.sc.shots) { const m = seenAt(w.cams.get(h.id)!, aspect(h), at); if (m && m.every((v) => v > 0.01 && v < 0.99)) h.marks[id] = [m[0] + (d ? d.in(-slip, slip) / 1000 : 0), m[1] + (d ? d.in(-slip, slip) / 1000 : 0)]; }
  return at;
}
const desk = (d: Dice) => { const w = world(); room(w); box(w, 'desk', ...DESK, 0, { on: 'floor' }); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said' }); return w; };
const along = (w: World, id: string, a: string, b: string) => { const P = posOf(w.sc), [p, q, r] = [a, b, id].map((k) => P.get(k)!); return Math.hypot(...r.map((v, k) => v - p[k])) / Math.hypot(...q.map((v, k) => v - p[k])); };
const off = (sc: World['sc']) => Math.max(0, ...sc.rules!.map((r) => missedBy(sc, r)?.m ?? Infinity));

family('lines/points on the sides of a room and a desk', { off: [2, 6], lens: [3, 9], check: (sc) => off(sc) > 1e-3 && `a point is ${(100 * off(sc)).toFixed(1)} cm off its side` }, (d) => {
  const w = desk(d); dot(w, 'q1', 'floor.3', 'floor.2', d.in(0.2, 0.8), d, 1); dot(w, 'q2', 'desk.0', 'desk.1', d.in(0.1, 0.9), d, 1); dot(w, 'q3', 'desk.1', 'desk.2', d.in(0.2, 0.8), d, 1);
  return w;
});
it('lines/a second picture is placed by points on sides', () => {
  const w = world(); rect(w, 'floor', 'level', [0, 0, 0], [4, 0, 0], [0, 3, 0]); rect(w, 'wall', 'upright', [0, 3, 0], [4, 0, 0], [0, 0, 2.5]); rect(w, 'top', 'level', [1, 1, 0.8], [1.6, 0, 0], [0, 0.9, 0]);
  photo(w, 'p', camera([0.6, -3.2, 1.7], [2, 1.6, 0.8], 28)); photo(w, 'q', camera([4.6, -2.4, 2.1], [1.6, 1.8, 0.6], 32));
  const q = w.sc.shots[1], keep = ['floor.3', 'top.1', 'top.2'];
  for (const p of Object.keys(q.marks)) if (!keep.includes(p)) { delete q.marks[p]; delete q.out?.[p]; }
  const few = structuredClone(w.sc); applySolved(few, solveScene(few)); assert.ok(!few.shots[1].cam, 'three corners alone are too few');
  dot(w, 'a', 'floor.3', 'floor.2', 0.3); dot(w, 'b', 'floor.0', 'floor.1', 0.6); dot(w, 'c', 'top.0', 'top.1', 0.5);
  applySolved(w.sc, solveScene(w.sc));
  assert.ok(w.sc.shots[1].cam, 'it has no camera');
  const at = posOf(w.sc), from = (e: V3, p: V3) => Math.hypot(e[0] - p[0], e[1] - p[1], e[2] - p[2]), size = from(at.get('floor.0')!, at.get('floor.1')!) / 4;
  for (const p of ['floor.0', 'floor.2', 'top.1']) assert.ok(Math.abs(from(w.sc.shots[1].cam!.pos, at.get(p)!) / size - from(w.cams.get('q')!.pos, w.at.get(p)!)) < 0.03, `it is not as far from ${p} as it was`);
});
it('lines/a point that no picture shows keeps its share of the side', () => {
  const w = desk(dice(3)); dot(w, 'q', 'desk.0', 'desk.1', 0.25); applySolved(w.sc, solveScene(w.sc));
  const was = along(w, 'q', 'desk.0', 'desk.1'); delete w.sc.shots[0].marks.q;
  w.sc.measures.push({ id: 'm', a: 'desk.0', b: 'desk.1', len: 3 }); applySolved(w.sc, solveScene(w.sc));
  assert.ok(Math.abs(along(w, 'q', 'desk.0', 'desk.1') - was) < 1e-3 && off(w.sc) < 1e-3);
});
it('lines/a mark stays on the side as it is drawn, and goes along with it', () => {
  const w = desk(dice(5)); dot(w, 'q', 'desk.0', 'desk.1', 0.4);
  const h = () => w.sc.shots[0].marks, share = () => { const [a, b, q] = [h()['desk.0'], h()['desk.1'], h().q]; return { t: Math.hypot(q[0] - a[0], q[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1]), off: Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) }; };
  const was = structuredClone(w.sc), t = share().t; h()['desk.1'] = [h()['desk.1'][0] + 0.05, h()['desk.1'][1] - 0.04]; keepOnLines(was, w.sc);
  assert.ok(share().off < 1e-6 && Math.abs(share().t - t) < 0.02, 'an end was moved');
  const then = structuredClone(w.sc); h().q = [h().q[0], h().q[1] + 0.1]; keepOnLines(then, w.sc); assert.ok(share().off < 1e-6, 'it was dragged off');
});
it('lines/what makes no sense is left out, and any two corners and a point do no harm', () => {
  const w = desk(dice(7)); dot(w, 'q', 'desk.0', 'desk.1', 0.4);
  const bad = JSON.parse(JSON.stringify(w.sc)); bad.rules.push({ id: 'z', kind: 'on', a: ['desk.0'], b: 'q' }, { id: 'y', kind: 'on', a: ['desk.0', 'desk.1'], b: ['q'] }, { id: 'x', kind: 'on', a: ['desk.0', 'desk.1'], b: 'desk.0' }, { id: 'v', kind: 'on' });
  assert.equal(readPoc({ scenes: [bad] }).scenes[0].rules!.length, 1);
  for (let n = 1; n <= 12; n++) {
    const d = dice(n), x = desk(d), ids = x.sc.points.map((p) => p.id);
    for (let k = d.int(1, 4); k > 0; k--) { const s = d.pick(x.sc.shapes), [i, j] = d.pick(edgesOf(s)), own = d.yes(), b = own ? `n${k}` : d.pick(ids); if (own) { x.sc.points.push({ id: b }); if (d.yes()) x.sc.shots[0].marks[b] = [d.next(), d.next()]; } (x.sc.rules ??= []).push({ id: `r${k}`, kind: 'on', a: [s.pts[i], s.pts[j]], b }); }
    const t = performance.now(), sc = readPoc({ scenes: [x.sc] }).scenes[0]; applySolved(sc, solveScene(sc)); applySolved(sc, solveScene(sc, 'quick')); report(sc);
    assert.ok(sc.points.every((p) => !p.pos || p.pos.every(Number.isFinite)) && sc.shots.every((h) => !h.cam || h.cam.pos.every(Number.isFinite)), `case ${n}: something is not a number`);
    assert.ok(performance.now() - t < 15000, `case ${n} took too long`);
  }
});
