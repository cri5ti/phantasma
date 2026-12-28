// Several pictures of one place.
import assert from 'node:assert/strict';
import { gapsOf, sizeIn } from '../../src/core/resolve/report';
import { applySolved, solveScene } from '../../src/core/resolve/solve';
import { it } from '../each';
import { family } from './family';
import { across, around, facing, office } from './places';
import { box, camera, dice, length, photo, rect, room, TALL, world } from './world';

family('pictures/a cuboid from two sides', { off: [1, 2.5], lens: [3, 8] }, (d) => { const w = world(); box(w, 'a', [0, 0, 0], [1.4, 0.8, 0.9]); const a = d.in(0, 360); around(w, d, { slip: 1, id: 'p', from: a }); around(w, d, { slip: 1, id: 'q', from: a + d.in(30, 80) }); return w; });
family('pictures/an office from two places', { cases: 12, off: [2.5, 6], lens: [3, 8] }, (d) => { const w = world(); office(w); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said' }); photo(w, 'q', facing(d), { slip: 1, dice: d, beyond: 'said' }); return w; });
family('pictures/an office from three places', { cases: 10, off: [2.5, 6], lens: [3, 8] }, (d) => { const w = world(); office(w); for (const n of ['p', 'q', 'r']) photo(w, n, facing(d), { slip: 1, dice: d, beyond: 'said' }); return w; });
family('pictures/an office from its front and from its far corner', { cases: 12, off: [2.5, 6], lens: [3, 8] }, (d) => { const w = world(); office(w); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said' }); photo(w, 'q', across(d), { slip: 1, dice: d, beyond: 'said' }); return w; });
family('pictures/very different lenses, one of them portrait', { cases: 12, off: [2.5, 6], lens: [3, 10] }, (d) => { const w = world(); office(w); photo(w, 'p', facing(d, 18), { slip: 1, dice: d, beyond: 'said' }); photo(w, 'q', camera([d.in(1.5, 2.5), 0.3, 1.4], [2, 3.4, 0.8], d.in(26, 34)), { slip: 1, dice: d, beyond: 'said', size: TALL }); return w; });
family('pictures/what only the second one shows', { cases: 12, off: [2.5, 7], lens: [3, 10] }, (d) => { const w = world(); office(w); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said', only: ['floor', 'back', 'right', 'desk'] }); photo(w, 'q', facing(d), { slip: 1, dice: d, beyond: 'said', only: ['desk', 'cabinet', 'window', 'laptop', 'screen'] }); return w; });
family('pictures/they share a desk and nothing else', { off: [3, 8], lens: [4, 12] }, (d) => { const w = world(); box(w, 'desk', [0, 0, 0], [1.8, 0.8, 0.74], 0, { on: '@floor' }); box(w, 'left', [-1.2, 0, 0], [0.6, 0.6, 0.6], 0, { on: '@floor' }); box(w, 'right', [2.4, 0, 0], [0.6, 0.6, 0.6], 0, { on: '@floor' }); photo(w, 'p', camera([d.in(-1.2, 0.4), -2.6, d.in(1.3, 1.8)], [0.3, 0.4, 0.3], 24), { slip: 1, dice: d, only: ['desk', 'left'] }); photo(w, 'q', camera([d.in(1.4, 3), -2.6, d.in(1.3, 1.8)], [1.5, 0.4, 0.3], 24), { slip: 1, dice: d, only: ['desk', 'right'] }); return w; });
family('pictures/drawn by a model: each corner a little elsewhere', { cases: 12, off: [13, 32], lens: [12, 25] }, (d) => { const w = world(); office(w); photo(w, 'p', facing(d), { slip: 5, dice: d, beyond: 'said' }); photo(w, 'q', facing(d), { slip: 5, dice: d, beyond: 'said' }); return w; });
family('pictures/one draws the desk a third longer, the rest stays true', { cases: 12, odds: false, off: [12, 30], lens: [6, 20], check: (sc) => {
  const d = sc.shapes.find((s) => s.id === 'desk')!, l = ['p', 'q', 'r'].map((n) => sizeIn(sc, d, sc.shots.find((h) => h.id === n)!)).map((z) => (z ? z[0] / z[2] : null)), [p, q, r] = l;
  return !!p && !!q && !!r && !(r > 1.1 * Math.max(p, q)) && `the picture that drew it longer is not told apart: ${l.map((x) => x!.toFixed(2))}`;
} }, (d) => {
  const w = world(); room(w); box(w, 'desk', [1, 2.6, 0], [1.6, 0.8, 0.74], 0, { on: 'floor' }); rect(w, 'poster', 'upright', [1.4, 3.6, 1.2], [1.2, 0, 0], [0, 0, 0.8], { on: 'back' });
  const from = (x: number) => camera([x, d.in(-1.6, -1), d.in(1.4, 1.8)], [2, 3.2, 0.8], 20), o = { slip: 1, dice: d, beyond: 'said' as const };
  photo(w, 'p', from(d.in(0.8, 1.4)), o); photo(w, 'q', from(d.in(1.8, 2.4)), o);
  const other = world(); room(other); box(other, 'desk', [1, 2.6, 0], [2.13, 0.8, 0.74], 0, { on: 'floor' }); rect(other, 'poster', 'upright', [1.4, 3.6, 1.2], [1.2, 0, 0], [0, 0, 0.8], { on: 'back' });
  const c = from(d.in(2.6, 3.2)), h = photo(other, 'r', c, o); w.sc.shots.push(h); w.cams.set('r', c); for (const [k, v] of other.cut) w.cut.set(k, v);
  length(w, 'floor.2', 'floor.3'); return w;
});
it('pictures/the one that leads is followed, and one that counts less gives way', () => {
  for (let n = 1; n <= 3; n++) {
    const d = dice(n), from = [camera([d.in(0.8, 1.4), d.in(-1.6, -1), 1.6], [2, 3.2, 0.8], 20), camera([d.in(2.6, 3.2), d.in(-1.6, -1), 1.5], [2, 3.2, 0.8], 24)];
    // the second one draws the desk a tenth longer
    const [w, other] = [1.6, 1.76].map((long) => { const x = world(); room(x); box(x, 'desk', [1, 2.6, 0], [long, 0.8, 0.74], 0, { on: 'floor' }); return x; });
    photo(w, 'p', from[0], { beyond: 'said' }); w.sc.shots.push(photo(other, 'q', from[1], { beyond: 'said' }));
    /** how far the marks of each are from the scene, % of the picture: with more weight on one, the scene can only come nearer to that one */
    const miss = (...trust: (number | undefined)[]) => {
      const sc = structuredClone(w.sc); trust.forEach((t, i) => { if (t) sc.shots[i].trust = t; }); applySolved(sc, solveScene(sc));
      return sc.shots.map((s) => { const g = gapsOf(sc, s).filter((x) => !x.role).map((x) => x.gap); return Math.sqrt(g.reduce((a, x) => a + x * x, 0) / g.length); });
    };
    const even = miss(), ways: [string, number, number[]][] = [['the first leads', 0, miss(4)], ['the second counts less', 0, miss(undefined, 0.2)], ['the second leads', 1, miss(undefined, 4)], ['the first counts less', 1, miss(0.2)]];
    for (const [what, k, m] of ways) assert.ok(m[k] < 0.7 * even[k] && m[1 - k] > even[1 - k], `case ${n}, ${what}: its marks are ${m[k].toFixed(2)}% off and the other's ${m[1 - k].toFixed(2)}%; with neither first ${even[k].toFixed(2)} and ${even[1 - k].toFixed(2)}`);
  }
});
