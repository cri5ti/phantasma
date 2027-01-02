// Colour wheels (src/core/wheels.ts): three numbers as a point and a master, and back.
import assert from 'node:assert/strict';
import { colourOf, fromDisc, masterOf, onDisc, valuesOf, type Rgb3 } from '../../src/core/wheels';
import { it } from '../each';

const near = (a: number[], b: number[], e = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} ≠ ${b}`));
const some: Rgb3[] = [[1, 1, 1], [1.2, 0.9, 1], [0.7, 1.1, 1.4], [0, 0.1, -0.1]];

it('wheel: values → master and colour → the same values', () => {
  for (const v of some) for (const n of [0, 1]) near(valuesOf(n, masterOf(v, n), colourOf(v)), v);
});
it('wheel: there and back over the disc, to its rim', () => {
  for (const v of some) { const c = colourOf(v), d = fromDisc(onDisc(c, 0.6), 0.6); near([d.x, d.y], [c.x, c.y]); }
  const far = onDisc({ x: 3, y: 4 }, 0.6); near([Math.hypot(far.x, far.y)], [1]);
  near([Math.hypot(...Object.values(fromDisc({ x: 3, y: 4 }, 0.6)))], [0.6]);
});
it('wheel: a push leaves the master alone and goes where it points', () => {
  const v = valuesOf(1, 0.1, fromDisc({ x: 0, y: 0.5 }, 0.6)); // up is towards red
  near([masterOf(v, 1)], [0.1]);
  assert.ok(v[0] > v[1] && v[0] > v[2], `${v}`);
});
it('wheel: finer near the centre', () => {
  const at = (r: number) => fromDisc({ x: r, y: 0 }, 1).x;
  assert.ok(at(0.11) - at(0.1) < (at(0.91) - at(0.9)) / 5);
});
