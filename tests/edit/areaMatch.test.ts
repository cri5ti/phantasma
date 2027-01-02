// Matching a clip to another by picked areas (core/areaMatch.ts): known changes put on a picture have to come off again, and
// what nobody picked has to stay as it is.
import assert from 'node:assert/strict';
import { it as test } from '../each';
import { colorGap, fitAreas, gradeColors, okLab, readAreas, spotColor, writeAreas, type Areas, type Color } from '../../src/core/areaMatch';

const of = (r: number, g: number, b: number): Color => [r / 255, g / 255, b / 255];
const SPOT = { jacket: of(62, 21, 25), skin: of(129, 101, 89), wall: of(132, 121, 108), grey: of(128, 128, 128), dark: of(28, 27, 26), leaf: of(70, 96, 52), sky: of(120, 150, 190) };
type Name = keyof typeof SPOT;
/** a picture: every spot in shade and in light */
const picture = Float32Array.from(Object.values(SPOT).flatMap((c) => [0.5, 0.8, 1, 1.3].flatMap((k) => c.map((v) => Math.min(1, v * k)))));
const one = (c: Color, g: Record<string, number>) => [...gradeColors(Float32Array.from(c), g)] as Color;
const apart = (a: Float32Array, b: Float32Array) => { let d = 0; for (let i = 0; i < a.length; i += 3) d += colorGap([a[i], a[i + 1], a[i + 2]], [b[i], b[i + 1], b[i + 2]]); return d / (a.length / 3); };
/** the picture with `change` on it, matched back to what it was by these spots */
function undo(change: Record<string, number>, spots: Name[], light = true) {
  const bad = gradeColors(picture, change), fit = fitAreas(spots.map((n) => ({ from: one(SPOT[n], change), to: SPOT[n] })), bad, light);
  return { fit, before: apart(bad, picture), after: apart(gradeColors(bad, fit), picture), gaps: spots.map((n) => [colorGap(one(SPOT[n], change), SPOT[n]), colorGap(one(one(SPOT[n], change), fit), SPOT[n])]) };
}

for (const [name, change] of Object.entries<Record<string, number>>({ warm: { gTemp: 30 }, 'green and dark': { gTintGM: -35, gExposure: -0.3 }, 'too strong': { gSat: 1.5 }, pale: { gSat: 0.6, gRGamma: 1.2, gGGamma: 1.2, gBGamma: 1.2 } })) {
  test(`three areas take a change off the whole picture: ${name}`, () => {
    const r = undo(change, ['jacket', 'skin', 'wall']);
    assert.ok(r.after < r.before * 0.5, `${r.before.toFixed(2)} → ${r.after.toFixed(2)} ${JSON.stringify(r.fit)}`);
    for (const [was, is] of r.gaps) assert.ok(is < Math.max(0.6, was * 0.4), `${was.toFixed(2)} → ${is.toFixed(2)}`);
  });
}
test('a red that is too strong is toned down without tinting greys and skin', () => {
  const bright = of(130, 21, 31), fit = fitAreas([{ from: bright, to: SPOT.jacket }], picture);
  assert.ok(colorGap(one(bright, fit), SPOT.jacket) < 0.8);
  const tint = (c: Color) => { const o = okLab(...c); return Math.hypot(o[1], o[2]) / o[0]; };
  for (const v of [0.2, 0.5, 0.8]) assert.ok(tint(one([v, v, v], fit)) < 0.02, `grey ${v}: ${one([v, v, v], fit)}`);
  const hue = (c: Color) => { const o = okLab(...c); return (Math.atan2(o[2], o[1]) * 180) / Math.PI; };
  assert.ok(Math.abs(hue(one(SPOT.skin, fit)) - hue(SPOT.skin)) < 12);
  assert.ok(Math.min(...one(bright, fit)) > 0.03, 'no channel is cut off');
});
test('a grey area with a cast decides what grey is', () => {
  const r = undo({ gTemp: 30 }, ['grey']);
  assert.ok(r.gaps[0][1] < r.gaps[0][0] * 0.3, JSON.stringify(r.gaps));
});
test('without brightness an area keeps its own, and takes the colour', () => {
  const dark = of(60, 20, 24), red = of(150, 24, 36), fit = fitAreas([{ from: red, to: dark }], picture, false), now = okLab(...one(red, fit)), was = okLab(...red);
  assert.ok(Math.abs(now[0] - was[0]) < 0.03, `${was[0]} → ${now[0]}`);
  const sat = (o: number[]) => Math.hypot(o[1], o[2]) / o[0];
  assert.ok(Math.abs(sat(now) - sat(okLab(...dark))) < 0.03);
});
test('areas that already match change nothing, and no areas neither', () => {
  assert.deepEqual(fitAreas([{ from: SPOT.skin, to: SPOT.skin }, { from: SPOT.wall, to: SPOT.wall }], picture), {});
  assert.deepEqual(fitAreas([], picture), {});
});
test('the colour of a circle is the mean inside it, also at the edge of the picture', () => {
  const w = 40, h = 20, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(x < 20 ? [200, 0, 0, 255] : [0, 100, 0, 255], (y * w + x) * 4);
  const img = { data, width: w, height: h }, near = (c: Color | null, to: Color) => assert.ok(c && c.every((v, i) => Math.abs(v - to[i]) < 0.02), `${c}`);
  near(spotColor(img, { x: 0.25, y: 0.5, r: 0.3 }), of(200, 0, 0));
  near(spotColor(img, { x: 0.5, y: 0.5, r: 0.4 }), of(100, 50, 0));
  near(spotColor(img, { x: 0, y: 0, r: 0.2 }), of(200, 0, 0));
  near(spotColor(img, { x: 0.9, y: 0.5, r: 0.0001 }), of(0, 100, 0));
  assert.equal(spotColor(img, { x: 2, y: 0.5, r: 0.1 }), null);
});
test('areas are kept as text, and odd text is no areas', () => {
  const a: Areas = { light: false, pairs: [{ ref: { clip: 'l1', x: 0.1, y: 0.2, r: 0.03, t: 1.5, c: [0.1, 0.2, 0.3] }, own: { x: 0.4, y: 0.5, r: 0.03, t: 0, c: [0.3, 0.2, 0.1] } }] };
  assert.deepEqual(readAreas(writeAreas(a)), a);
  for (const x of [undefined, '', 'x', '{}', '{"pairs":[]}', '{"pairs":[null,{"ref":{}}]}', 7, 'null', '{"pairs":[{"ref":{"clip":"a","x":0,"y":0,"r":1,"t":0,"c":[1,1]},"own":{}}]}']) assert.equal(readAreas(x), null, String(x));
});
