// The parts the solver is made of, each on its own, against answers worked out by hand.
import assert from 'node:assert/strict';
import { basis, lookAt } from '../../src/core/freeCam';
import { bend, bulgeOf, unbend } from '../../src/core/resolve/bulge';
import { cholesky, cholSolve, covariance, solveLM, type Block } from '../../src/core/resolve/lm';
import { lieOf } from '../../src/core/resolve/lie';
import { looks } from '../../src/core/resolve/look';
import { homeOf } from '../../src/core/resolve/moved';
import { openings, reaches, risesOf, rolesOf, saying, softOf } from '../../src/core/resolve/open';
import { gapsOf, seenAt, seenOn } from '../../src/core/resolve/report';
import { camOf, centred, focalOf, gaugeOf, lensOf, problem, solveScene } from '../../src/core/resolve/solve';
import { tiesOf } from '../../src/core/resolve/ties';
import { readPoc, type PocScene, type Pt, type Shot, type V3 } from '../../src/core/resolve/types';
import { compare, lay, truth } from './judge';
import { office, facing } from './places';
import { box, camera, dice, LAND, length, photo, rect, room, TALL, world } from './world';
import { it } from '../each';

const near = (a: number, b: number, by: number, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} should be ${b} (± ${by})`);
const nearAll = (a: readonly number[], b: readonly number[], by: number, what = '') => a.forEach((x, i) => near(x, b[i], by, `${what}[${i}]`));

it('least squares: a linear system comes out exactly', () => {
  // 4x + y = 1, x + 3y = 2
  const A = Float64Array.from([4, 0, 1, 3]), b = Float64Array.from([1, 2]);
  assert.ok(cholesky(A, 2)); cholSolve(A, 2, b);
  nearAll([...b], [1 / 11, 7 / 11], 1e-12);
  assert.equal(cholesky(Float64Array.from([1, 0, 2, 1]), 2), false, 'one that has no answer is refused');
});
it('least squares: finds the bottom of a curved valley, and holds what is held', () => {
  const valley: Block[] = [{ idx: [0, 1], n: 2, f: (x, o) => { o[0] = 10 * (x[1] - x[0] * x[0]); o[1] = 1 - x[0]; } }];
  const x = Float64Array.from([-1.2, 1]);
  solveLM(x, valley, { iters: 200, tol: 1e-14 });
  nearAll([...x], [1, 1], 1e-4);
  const y = Float64Array.from([2, 0]);
  solveLM(y, valley, { iters: 200, held: new Set([0]), tol: 1e-14 });
  nearAll([...y], [2, 4], 1e-4, 'with x held at 2, y');
});
it('least squares: one wild reading does not pull the others when it may be wrong', () => {
  const read = [1, 1.01, 0.99, 1, 9], mean = (soft?: number) => { const x = Float64Array.from([0.5]); solveLM(x, read.map((r): Block => ({ idx: [0], n: 1, f: (v, o) => { o[0] = v[0] - r; }, ...(soft ? { soft } : {}) })), { iters: 100 }); return x[0]; };
  near(mean(), 2.6, 1e-6, 'taken at its word, the mean'); near(mean(0.1), 1, 0.02, 'doubted, the mean');
});
it('least squares: says what is not pinned down', () => {
  const cov = covariance(Float64Array.from([1, 1]), [{ idx: [0], n: 1, f: (x, o) => { o[0] = 10 * x[0]; } }]);
  near(cov(0, 0), 0.01, 1e-4); assert.ok(cov(1, 1) > 1e3, 'the second unknown is in no reading');
});

it('cameras: the solver and the stage see a point in one place', () => {
  const d = dice(1);
  for (let n = 0; n < 200; n++) {
    const size = d.pick([LAND, TALL]), c = camera([d.in(-3, 3), d.in(-4, 0), d.in(0.5, 2)], [d.in(-1, 1), 3, 1], d.in(15, 90), d.in(-10, 10), size), p: V3 = [d.in(-1, 1), d.in(2, 4), d.in(0, 2)];
    const s: Shot = { id: 's', src: '', ...size, marks: {} }, F = focalOf(c.lens, s), { f, r, u } = basis(c), v = p.map((x, k) => x - c.pos[k]) as V3, dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const m = seenAt(c, size.w / size.h, p)!, q = centred(m, s);
    nearAll(q, [(F * dot(v, r)) / dot(v, f), (-F * dot(v, u)) / dot(v, f)], 1e-6, 'place');
    near(lensOf(F, s), c.lens, 1e-9, 'lens');
    // …and so do the solver's own equations: at the truth, nothing is left over
    const sc: PocScene = { id: 'x', name: 'x', shots: [{ ...s, marks: { a: m } }], points: [{ id: 'a' }], shapes: [], measures: [], solids: [], objects: [], angles: [] };
    const pr = problem(sc, { cams: new Map([['s', [...c.pos, c.pan, c.tilt, c.roll, Math.log(F)]]]), pts: new Map([['a', p]]) }, {}), o = new Float64Array(8);
    pr.blocks[0].f(pr.x, o); nearAll([o[0], o[1]], [0, 0], 1e-3, 'left over'); // (in thousandths of the picture)
  }
});
it('cameras: seven numbers there and back', () => {
  const c = camera([1, 2, 3], [0, 5, 1], 35, 3), s = { w: 1000, h: 600 }, b = camOf([...c.pos, c.pan, c.tilt, c.roll, Math.log(focalOf(35, s))], s);
  nearAll([...b.pos, b.pan, b.tilt, b.roll, b.lens], [...c.pos, c.pan, c.tilt, c.roll, c.lens], 1e-9);
});
it('bulge: taken out and put back, a mark is where it was; a pulled line says how much', () => {
  const d = dice(2);
  for (let n = 0; n < 300; n++) { const m: Pt = [d.in(0, 1), d.in(0, 1)], b = d.in(-0.12, 0.28); nearAll(bend(unbend(m, LAND, b), LAND, b), m, 1e-9); }
  const b = 0.12, a: Pt = [0.05, 0.1], c: Pt = [0.95, 0.12], A = bend(a, LAND, b), C = bend(c, LAND, b), mid = bend([0.5, 0.11], LAND, b);
  near(bulgeOf({ ...LAND, marks: { a: A, c: C }, bows: [{ a: 'a', b: 'c', at: mid }] }), b, 0.002, 'the bulge read off a line');
});

it('the way a camera looks is read off the edges, without one whole face', () => {
  const d = dice(3);
  let good = 0;
  for (let n = 0; n < 40; n++) {
    const w = world(); office(w);
    const c = facing(d), h = photo(w, 'p', c, { beyond: 'said' });
    const best = looks(w.sc, h, [13, 17, 21, 26, 32, 40, 52].map((l) => focalOf(l, h))).slice(0, 8), turn = (a: number) => { const q = Math.PI / 2, x = ((a % q) + q) % q; return Math.min(x, q - x); };
    if (best.some((l) => turn(l.pan - c.pan) < 0.12 && Math.abs(l.tilt - c.tilt) < 0.12 && Math.abs(Math.log(lensOf(l.F, h) / c.lens)) < 0.3)) good++;
  }
  assert.ok(good >= 38, `one of the first eight should be near the true one: ${good} of 40`);
});

it('ties: what stands on, touches or shares corners is at one distance, what floats is not', () => {
  const w = world(); room(w, { walls: ['back'] }); box(w, 'desk', [1, 2, 0], [1, 1, 1], 0, { on: 'floor' }); box(w, 'cup', [1, 2, 1], [0.1, 0.1, 0.1], 0, { on: 'desk#0' }); box(w, 'lamp', [3, 2, 1], [0.1, 0.1, 0.1]);
  photo(w, 'p', camera([2, -2, 1.5], [2, 3, 1], 28));
  const t = tiesOf(w.sc), g = (p: string) => t.get(p);
  assert.equal(g('desk.0'), g('floor.0')); assert.equal(g('cup.0'), g('floor.0')); assert.equal(g('back.2'), g('floor.0')); assert.notEqual(g('lamp.0'), g('floor.0'));
  length(w, 'lamp.0', 'lamp.1'); assert.notEqual(tiesOf(w.sc).get('lamp.0'), g('floor.0'), 'a length on one of them only');
  length(w, 'desk.0', 'desk.1'); assert.equal(tiesOf(w.sc).get('lamp.0'), tiesOf(w.sc).get('desk.0'), 'lengths on both');
});

// floor (0 front left, 1 front right, 2 back right, 3 back left), back wall (floor 3 and 2, up), right wall (floor 2 and 1, up)
const corner = () => { const w = world(); room(w); for (const p of w.sc.points) p.pos = w.at.get(p.id); const h = photo(w, 'p', camera([1.5, -3, 1.5], [2, 3, 1], 20), { beyond: 'mark' }); return { w, h, out: (o: Record<string, string>) => { h.out = o; return w.sc; } }; };
it('out of view: nothing is, nothing is open', () => { const { w } = corner(); assert.equal(openings(w.sc).size, 0); assert.equal(softOf(w.sc).size, 0); assert.equal(rolesOf(w.sc).size, 0); });
it('out of view: a floor and a wall whose common edge runs out end in one place, said by one mark', () => {
  const { w, h, out } = corner(), top = w.sc.shapes[2].pts[2], back = w.sc.shapes[1].pts[2];
  const sc = out({ 'floor.0': 'floor.3', 'floor.1': 'floor.2', [top]: back });
  assert.deepEqual([...openings(sc)], [['floor', [0]], ['right', [1]]]);
  assert.equal(reaches(sc).length, 1); assert.deepEqual([...reaches(sc)[0].ends].sort(), ['floor.0', 'floor.1', top].sort());
  const full = Object.keys(h.out!).filter((p) => !rolesOf(sc).get('p')!.has(p));
  assert.equal(full.length, 1, `marks that say how far it goes: ${full}`);
});
it('out of view: a corner without a direction whose sides both end there is two unknowns', () => {
  const { w, out } = corner(), sc = out({ 'floor.0': '', 'floor.1': 'floor.2', 'floor.3': 'floor.2', [w.sc.shapes[2].pts[2]]: '', [w.sc.shapes[1].pts[3]]: w.sc.shapes[1].pts[2] });
  assert.deepEqual(openings(sc).get('floor'), [0, 3]); assert.equal(reaches(sc).length, 2);
  assert.ok(!Object.keys(saying(sc).shots[0].marks).includes('floor.0'), 'its mark says nothing');
});
it('out of view: a corner that another picture sees is known', () => {
  const { w, out } = corner(), sc = out({ 'floor.0': 'floor.3', 'floor.1': 'floor.2', [w.sc.shapes[2].pts[2]]: w.sc.shapes[1].pts[2] });
  photo(w, 'q', camera([2, 3.5, 1.5], [2, 0, 0.5], 18), { beyond: 'leave' });
  assert.equal(openings(sc).size, 0, 'the second picture shows the front corners');
});
it('out of view: what a corner hides in one direction it still shows in the other', () => {
  // the back wall's top is seen, its left end is not: how high it is, is known
  const { w, out } = corner(), [, , , left] = w.sc.shapes[1].pts, sc = out({ 'floor.3': 'floor.2', 'floor.0': '', [left]: w.sc.shapes[1].pts[2] });
  assert.deepEqual(openings(sc).get('back'), [3]); assert.deepEqual([...softOf(sc)].sort(), ['floor.0', 'floor.3', left].sort());
});
it('a side that runs on behind the camera is read by the part before it', () => {
  const w = world(); room(w); const h = photo(w, 'p', camera([2, 2, 1.5], [2.4, 3.6, 0.9], 18), { beyond: 'said' }), t = truth(w.sc, w);
  for (const g of gapsOf(t, t.shots[0])) if (h.out?.[g.point] === undefined || g.role) assert.ok(g.gap < 0.01, `${g.point} is ${g.gap.toFixed(2)}% off at the truth`);
  assert.ok(Object.keys(h.out ?? {}).length > 1);
});

it('at the truth, every kind of thing said costs nothing', () => {
  const w = world(); office(w); photo(w, 'p', camera([1.8, -1.5, 1.6], [2, 3.4, 0.8], 24)); photo(w, 'q', camera([0.4, -1.2, 1.7], [2.4, 3, 0.7], 30)); length(w, 'desk.0', 'desk.1');
  w.sc.rules = [{ id: 'a', kind: 'flat', a: 'back', b: ['desk.2', 'desk.3'] }, { id: 'b', kind: 'square', a: ['desk.0', 'desk.1'], b: ['floor.1', 'floor.2'] }, { id: 'c', kind: 'along', a: ['desk.0', 'desk.1'], b: ['floor.0', 'floor.1'] }];
  w.at.set('desk.2', [3, 3.6, 0.74]); w.at.set('desk.3', [1.2, 3.6, 0.74]); w.at.set('desk.6', [3, 3.6, 0]); w.at.set('desk.7', [1.2, 3.6, 0]);
  w.sc.shots.forEach((h) => { for (const p of ['desk.2', 'desk.3', 'desk.6', 'desk.7']) { const m = seenAt(w.cams.get(h.id)!, h.w / h.h, w.at.get(p)!); if (h.marks[p] && m) h.marks[p] = m; } });
  const t = truth(w.sc, w), st = { cams: new Map(t.shots.map((h) => [h.id, [...h.cam!.pos, h.cam!.pan, h.cam!.tilt, h.cam!.roll, Math.log(focalOf(h.cam!.lens, h))]])), pts: new Map(t.points.map((p) => [p.id, p.pos!])) };
  // (all but the habits: a normal lens, two unknowns; ordinary proportions, one or two lines over three or four corners)
  const habit = (b: Block) => (b.n === 2 && b.idx.length === 2) || (b.n === 1 && b.idx.length === 9) || (b.n === 2 && b.idx.length === 12);
  const pr = problem(t, st, gaugeOf(t, st)), o = new Float64Array(64);
  pr.blocks.forEach((b, i) => { b.f(pr.x, o); if (habit(b)) return; for (let k = 0; k < b.n; k++) assert.ok(Math.abs(o[k]) < 1e-3, `equation ${i}, line ${k}, over ${b.idx.length} unknowns: ${o[k]}`); });
});

it('a scene that is not one is read without failing', () => {
  for (const x of [null, 7, 'x', {}, { scenes: 5 }, { scenes: [null, {}, { id: 'a' }] }, { scenes: [{ id: 'a', shapes: [{ id: 's', kind: 'plane', pts: ['a', 'b'] }, { id: 't', kind: 'ball', pts: [] }], points: [{ id: 'a', pos: [1, NaN, 2] }], shots: [{ id: 'h', src: 1 }, { id: 'i', src: 'x', w: 10, h: 10, marks: { a: ['x', 1], zz: [0, 0] }, out: { a: 'zz' }, cam: { pos: 1 } }], pins: [{}], rules: [{ id: 'r', kind: 'flat', a: 'no', b: 3 }], objects: [{ id: 'o' }] }] }]) {
    const d = readPoc(x);
    for (const s of d.scenes) { assert.equal(solveScene(structuredClone(s)), null); homeOf(s); tiesOf(s); }
  }
});
it('the tests\' own measure: a scene turned, moved and grown is the same scene; one with a side 30% longer is not', () => {
  const w = world(); box(w, 'a', [0, 0, 0], [2, 1, 1]); photo(w, 'p', camera([3, -4, 2], [1, 0.5, 0.5], 30));
  const t = truth(w.sc, w), turn = (p: V3): V3 => [5 - 2 * p[1], 1 + 2 * p[0], 3 + 2 * p[2]];
  for (const p of t.points) p.pos = turn(p.pos!);
  assert.ok(compare(t, w).off < 1e-6); near(lay([[0, 0, 0], [1, 0, 0]], [[0, 0, 0], [0, 3, 0]]).k, 3, 1e-9);
  for (const p of t.points) if (['a.1', 'a.2', 'a.5', 'a.6'].includes(p.id)) p.pos = [p.pos![0], p.pos![1] + 1.2, p.pos![2]];
  assert.ok(compare(t, w).side > 5 && compare(t, w).off > 5);
});

it('the foot of a wall is level however steep it looks, and what goes up in one wall does so in the next', () => {
  const w = world(); room(w, { walls: ['back', 'right'] }); rect(w, 'door', 'upright', [1, 1, 0], [0.8, 0, 0], [0, 0, 2]);
  assert.deepEqual([...risesOf(w.sc)], [['back', 1], ['right', 1]]);
  const v = world(); rect(v, 'back', 'upright', [0, 3, 0], [4, 0, 0], [0, 0, 2.5]); assert.equal(risesOf(v.sc).size, 0);
  // (told by a cuboid it shares an edge with)
  box(v, 'a', [0, 2, 0], [1, 1, 2.5]); v.sc.shapes[0].pts[0] = 'a.7'; v.sc.shapes[0].pts[3] = 'a.3'; assert.deepEqual([...risesOf(v.sc)], [['back', 1]]);
});

it('gaps: a mark that is off by so many of the picture\'s dots is said to be that far off, up, down and sideways', () => {
  for (const size of [LAND, TALL]) {
    const w = world(); box(w, 'a', [0, 0, 0], [1.4, 0.8, 0.9]); const h = photo(w, 'p', camera([2.4, -3, 2], [0.7, 0.4, 0.4], 30, 0, size), { size });
    h.cam = w.cams.get('p')!; for (const q of w.sc.points) q.pos = w.at.get(q.id);
    const p = Object.keys(h.marks)[0], was = h.marks[p];
    for (const [x, y] of [[10, 0], [0, 10], [0, -10], [6, 8]]) {
      h.marks[p] = [was[0] + x / size.w, was[1] + y / size.h];
      const g = gapsOf(w.sc, h).find((q) => q.point === p)!;
      near(g.gap, (100 * 10) / size.w, 1e-6, `${size.w} × ${size.h}, off by ${x}, ${y}: %`);
    }
  }
});
it('a plane that is drawn first lies when it is a floor or a table, and stands when it is a wall or a window', () => {
  const wrong: string[] = []; let n = 0;
  for (let k = 1; k <= 40; k++) for (const known of [false, true]) {
    const d = dice(k), w = world(), deg = d.in(-40, 40), a = (deg * Math.PI) / 180;
    rect(w, 'wall', 'upright', [0, 0, d.in(0, 1)], [d.in(1, 2) * Math.cos(a), Math.sin(a), 0], [0, 0, d.in(0.8, 1.6)]);
    rect(w, 'table', 'level', [0.2, -1.4, d.in(0, 0.7)], [d.in(1, 2), 0, 0], [0, d.in(0.7, 1.2), 0]);
    const h = photo(w, 'p', camera([d.in(0, 1.6), d.in(-5, -4), d.in(1.5, 2.1)], [0.8, 0, 0.6], d.in(24, 40)), { slip: 1, dice: d }); if (known) h.cam = w.cams.get('p')!;
    for (const [s, lie] of [['wall', 'upright'], ['table', 'level']]) {
      const at = [0, 1, 2, 3].map((i) => h.marks[`${s}.${i}`] ?? null); if (at.some((x) => !x)) continue;
      n++; if (lieOf(h, at) !== lie) wrong.push(`${s} ${k}${known ? ', camera known' : ''}`);
    }
  }
  assert.ok(n > 120, `only ${n} planes were tried`); assert.ok(wrong.length <= 0.03 * n, `${wrong.length} of ${n} taken for the other: ${wrong.slice(0, 8).join('; ')}`);
});
