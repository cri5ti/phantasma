// The waveform scopes (src/core/scope.ts): where levels land, and the order the scope over time fills in.
import assert from 'node:assert/strict';
import { coarseFirst, gridColumn, LEVELS, paintWave, scopeWidth, timeColumn, timeGrid, waveCounts } from '../../src/core/scope';
import { it } from '../each';

// 2 × 4: the left column pure red, the right one mid grey
const px = new Uint8ClampedArray(Array.from({ length: 4 }, () => [255, 0, 0, 255, 128, 128, 128, 255]).flat());
const at = (img: Uint8ClampedArray, W: number, x: number, level: number) => [...img.slice(((LEVELS - 1 - level) * W + x) * 4, ((LEVELS - 1 - level) * W + x) * 4 + 3)];

it('scope: overlay puts each channel at its level, white where they agree', () => {
  const img = new Uint8ClampedArray(2 * LEVELS * 4); paintWave(waveCounts(px, 2, 4), 2, 4, false, img);
  const red = at(img, 2, 0, 255), dark = at(img, 2, 0, 0), grey = at(img, 2, 1, 128);
  assert.ok(red[0] > 200 && red[2] < 80, `${red}`); assert.ok(dark[2] > 200 && dark[1] > 200 && dark[0] < 130, `${dark}`); assert.ok(grey.every((v) => v > 200), `${grey}`);
  assert.deepEqual(at(img, 2, 1, 60), [0, 0, 0]);
});
it('scope: parade keeps the channels apart', () => {
  const W = scopeWidth(2, true), img = new Uint8ClampedArray(W * LEVELS * 4); paintWave(waveCounts(px, 2, 4), 2, 4, true, img);
  assert.ok(at(img, W, 0, 255)[0] > 200); assert.deepEqual(at(img, W, W - 2, 255), [0, 0, 0]); assert.ok(at(img, W, W - 2, 0)[2] > 200);
});
it('scope: a column over time has the levels of the whole picture', () => {
  const c = timeColumn(px), v = (level: number) => [...c.slice((LEVELS - 1 - level) * 3, (LEVELS - 1 - level) * 3 + 3)];
  assert.ok(v(255)[0] > 200 && v(128).every((x) => x > 200)); assert.deepEqual(v(200), [0, 0, 0]);
});
it('scope: fills coarse first, every column once', () => {
  for (const n of [1, 2, 3, 7, 160]) assert.deepEqual([...coarseFirst(n)].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
  assert.deepEqual(coarseFirst(9).slice(0, 2), [0, 8]);
});
it('scope over time: covers the view, within the composition, each frame in its own column', () => {
  for (const [a, b, total] of [[0, 6350, 6349], [100.4, 131.7, 6349], [6000, 7000, 6349], [0, 3, 1], [17, 18000, 20000]]) {
    const g = timeGrid(a, b, total, 200), n = g.frames.length;
    assert.ok(n >= 1 && n <= 201, `${n}`); assert.ok(g.from <= a && g.to >= Math.min(b, total)); assert.equal(g.to - g.from, n * g.step);
    g.frames.forEach((f, i) => { assert.ok(f >= 0 && f < total); assert.equal(gridColumn(g, f), i); });
  }
  assert.deepEqual(timeGrid(10, 14, 100, 200), { step: 1, frames: [10, 11, 12, 13], from: 10, to: 14 });
  assert.deepEqual(timeGrid(200, 300, 100, 200).frames, []);
});
it('scope over time: scrolling and zooming in keep the columns there are', () => {
  const at = (a: number, b: number) => timeGrid(a, b, 9000, 200), g = at(1000, 2000);
  const moved = at(1137, 2137), closer = at(1200, 1700);
  assert.equal(moved.step, g.step); assert.equal(closer.step, g.step / 2);
  assert.deepEqual(moved.frames.filter((f) => f <= 1990), g.frames.filter((f) => f >= moved.frames[0] && f <= 1990));
  assert.ok(g.frames.filter((f) => f >= 1204 && f <= 1696).every((f) => closer.frames.includes(f)));
});
