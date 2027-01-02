// The simplest there is: one thing on one picture, from all around.
import assert from 'node:assert/strict';
import { posOf } from '../../src/core/resolve/report';
import { applySolved, solveScene } from '../../src/core/resolve/solve';
import { family } from './family';
import { around } from './places';
import { faults } from './sound';
import { box, camera, length, photo, rect, TALL, world, type Dice, type World } from './world';
import { it } from '../each';

const cuboid = (d: Dice): World => { const w = world(); box(w, 'a', [0, 0, 0], [d.in(0.4, 2), d.in(0.4, 1.2), d.in(0.3, 1.5)]); return w; };
/** (one face alone does not say how deep it is: another test) */
const two = (w: World) => (Object.keys(w.sc.shots[0].marks).length > 4 ? w : null);
const level = (d: Dice): World => { const w = world(); rect(w, 'a', 'level', [0, 0, 0], [d.in(0.6, 3), 0, 0], [0, d.in(0.6, 3), 0]); return w; };
const upright = (d: Dice): World => { const w = world(); rect(w, 'a', 'upright', [0, 0, 0], [d.in(0.6, 3), 0, 0], [0, 0, d.in(0.6, 2.5)]); return w; };

family('single/a cuboid, marked exactly', { cases: 60, off: [0.1, 0.2, 2], lens: [0.3, 1], gap: 0.05 }, (d) => { const w = cuboid(d); around(w, d); return two(w); });
family('single/a cuboid, marked by hand', { cases: 60, off: [1, 2.5, 8], lens: [3, 8], gap: 0.5 }, (d) => { const w = cuboid(d); around(w, d, { slip: 1 }); return two(w); });
family('single/a cuboid, marked carelessly', { cases: 60, off: [3, 9, 25], lens: [8, 25] }, (d) => { const w = cuboid(d); around(w, d, { slip: 4 }); return two(w); });
family('single/a cuboid on a portrait picture', { off: [1, 2.5, 8], lens: [3, 8] }, (d) => { const w = cuboid(d); around(w, d, { slip: 1, size: TALL }); return two(w); });
family('single/a cuboid, one more corner hidden', { off: [1, 6, 12], lens: [3, 10] }, (d) => { const w = cuboid(d), h = around(w, d, { slip: 1 }), p = d.pick(Object.keys(h.marks)), n = Object.keys(h.marks).length; delete h.marks[p]; return n > 5 ? w : null; });
family('single/a cuboid, five corners only', { off: [1.5, 12, 25], lens: [5, 22] }, (d) => {
  // as it is drawn: a face and the far end of one edge. They say just enough and nothing twice, so a slip of the hand goes straight into the lens
  const w = cuboid(d), h = around(w, d, { slip: 1 }), faces = [[0, 1, 2, 3], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].filter((f) => f.every((i) => h.marks[`a.${i}`])), f = d.pick(faces), more = d.pick([0, 1, 2, 3, 4, 5, 6, 7].filter((i) => !f.includes(i) && h.marks[`a.${i}`]));
  if (more === undefined) return null;
  for (let i = 0; i < 8; i++) if (!f.includes(i) && i !== more) delete h.marks[`a.${i}`];
  return w;
});
family('single/a cuboid through a lens that bulges', { off: [1, 2.5, 8], lens: [3, 8] }, (d) => { const w = cuboid(d); around(w, d, { slip: 1, bulge: d.in(0.03, 0.2) }); return two(w); });
family('single/a cuboid from a tilted camera', { off: [1, 2.5, 8], lens: [3, 8] }, (d) => { const w = cuboid(d); around(w, d, { slip: 1, roll: d.in(-9, 9) }); return two(w); });
family('single/a cuboid with two sides set', { off: [1, 3, 10], lens: [3, 8] }, (d) => { const w = cuboid(d); around(w, d, { slip: 1 }); length(w, 'a.0', 'a.1'); length(w, 'a.1', 'a.2'); return two(w); });
family('single/a level plane, marked exactly', { cases: 60, off: [1, 5], lens: [2, 15], gap: 0.05 }, (d) => { const w = level(d); around(w, d, { up: [18, 45] }); return w; });
family('single/a level plane, marked by hand', { cases: 60, off: [2, 8], lens: [5, 25], gap: 0.3 }, (d) => { const w = level(d); around(w, d, { up: [18, 45], slip: 1 }); return w; });
family('single/an upright plane, marked exactly', { cases: 60, off: [1, 4], lens: [2, 12], gap: 0.05 }, (d) => { const w = upright(d); around(w, d, { from: d.pick([-90, 90]) + d.in(20, 60) * d.pick([-1, 1]), up: [2, 25] }); return w; });
family('single/an upright plane, marked by hand', { cases: 60, off: [2, 9], lens: [6, 30], gap: 0.3 }, (d) => { const w = upright(d); around(w, d, { from: d.pick([-90, 90]) + d.in(20, 60) * d.pick([-1, 1]), up: [2, 25], slip: 1 }); return w; });

it('single/a wall seen straight on says nothing of the lens, and gets a normal one', () => {
  for (const lens of [18, 28, 50]) {
    const w = world(); rect(w, 'a', 'upright', [0, 0, 0], [2, 0, 0], [0, 0, 1.4]); photo(w, 'p', camera([1, -4 * (lens / 28), 0.7], [1, 0, 0.7], lens));
    applySolved(w.sc, solveScene(w.sc));
    assert.deepEqual(faults(w.sc), []); const got = w.sc.shots[0].cam!.lens, P = posOf(w.sc), l = (a: string, b: string) => Math.hypot(...P.get(a)!.map((x, k) => x - P.get(b)![k]));
    assert.ok(got > 20 && got < 40, `a lens of ${got.toFixed(0)} mm`); assert.ok(Math.abs(l('a.0', 'a.1') / l('a.1', 'a.2') / (2 / 1.4) - 1) < 0.02, 'its proportions are those of the picture');
  }
});
it('single/a set length makes the scene that large, wherever it is measured', () => {
  for (const [a, b, i] of [['a.0', 'a.1', 0], ['a.1', 'a.2', 1], ['a.0', 'a.4', 2]] as const) {
    const w = world(), dims = [1.6, 0.8, 0.72]; box(w, 'a', [0, 0, 0], [dims[0], dims[1], dims[2]]); photo(w, 'p', camera([-1, -3, 1.9], [0.8, 0.4, 0.3], 30)); length(w, a, b);
    applySolved(w.sc, solveScene(w.sc));
    const P = posOf(w.sc), l = (p: string, q: string) => Math.hypot(...P.get(p)!.map((x, k) => x - P.get(q)![k]));
    [l('a.0', 'a.1'), l('a.1', 'a.2'), l('a.0', 'a.4')].forEach((x, k) => assert.ok(Math.abs(x / dims[k] - 1) < 0.005, `with side ${i + 1} set, side ${k + 1} is ${x.toFixed(3)} m, truly ${dims[k]}`));
  }
});
it('single/a cuboid of which one face is seen has that face right, and an ordinary depth', () => {
  for (const [x, z] of [[1.6, 0.7], [0.5, 1.2], [2, 2]]) {
    const w = world(); box(w, 'a', [0, 0, 0], [x, 0.8, z]); const h = photo(w, 'p', camera([-0.9, -2.6, z * 0.6], [x / 2, 0, z / 2], 26));
    for (const p of Object.keys(h.marks)) if (!['a.0', 'a.1', 'a.4', 'a.5'].includes(p)) delete h.marks[p];
    applySolved(w.sc, solveScene(w.sc));
    const P = posOf(w.sc), l = (p: string, q: string) => Math.hypot(...P.get(p)!.map((c, k) => c - P.get(q)![k])), face = l('a.0', 'a.1') / l('a.0', 'a.4'), deep = l('a.0', 'a.3') / Math.sqrt(l('a.0', 'a.1') * l('a.0', 'a.4'));
    assert.deepEqual(faults(w.sc), []); assert.ok(Math.abs(face / (x / z) - 1) < 0.02, `its face is ${face.toFixed(2)}, truly ${(x / z).toFixed(2)}`); assert.ok(deep > 0.3 && deep < 3, `it is ${deep.toFixed(1)} times as deep as it is wide and high`);
  }
});
it('single/too little to go by is no scene, not a wrong one', () => {
  const w = world(); box(w, 'a', [0, 0, 0], [1, 1, 1]); const h = photo(w, 'p', camera([3, -4, 2], [0.5, 0.5, 0.5], 30)), all = { ...h.marks };
  h.marks = {}; assert.equal(solveScene(w.sc), null); h.marks = { 'a.0': all['a.0'], 'a.1': all['a.1'] }; assert.equal(solveScene(w.sc), null);
  w.sc.shapes = []; h.marks = all; assert.equal(solveScene(w.sc), null);
});
