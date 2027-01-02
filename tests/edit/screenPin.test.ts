// The Screen pin's maths (src/core/screenTrack.ts): what the user placed on a frame stays there, whatever the track says.
import assert from 'node:assert/strict';
import { cornersAt, edgesAt, homography4, isScreenFile, parseCorners, screenQuadAt, stringifyCorners, withKey, type ScreenFile } from '../../src/core/screenTrack';
import { project3, type XY } from '../../src/core/xform';
import { shownTime } from '../../src/comp/effects/screen';
import type { Layer, MediaItem } from '../../src/core/types';
import { it } from '../each';

const FPS = 24, N = 60;
/** a screen that slides, grows and turns, with a track that is wrong by `off` px at its end */
const quad = (f: number, off = 0): XY[] => [[80 + f, 80 - f / 5], [660 + f * 2.6 + off * f / N, 88 + f / 7], [655 + f * 2.6, 415 + f], [85 + f, 420 + f * 1.3]];
const file = (off = 0, more: Partial<ScreenFile> = {}): ScreenFile => ({
  v: 1, w: 1280, h: 720, fps: FPS, t0: 0.5, dt: 1 / FPS, n: N, ref: 0.5 + 10 / FPS, quad: quad(10, off).flat(),
  data: Array.from({ length: N }, (_, f) => [...quad(f, off).flat(), 1]).flat(), ...more,
});
const at = (f: number) => 0.5 + f / FPS;
const near = (a: XY[], b: XY[], d = 0.02) => a.forEach((p, i) => assert.ok(Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < d, `corner ${i}: ${p} is not ${b[i]}`));

it('pin/every placed frame keeps its corners exactly, through a bad track and with smoothing', () => {
  const keys = parseCorners(stringifyCorners([{ t: at(10), c: [[83, 81], [648, 91], [650, 416], [88, 424]] }, { t: at(40), c: quad(40) }]));
  assert.equal(keys.length, 2);
  for (const smooth of [0, 5]) for (const k of keys) near(screenQuadAt(file(80), keys, k.t, smooth), k.c);
  near(screenQuadAt(file(80), keys, at(40), 0), quad(40));
});
it('pin/a placing saved with a time between two frames is on the frame that showed', () => {
  const k = parseCorners(JSON.stringify(quad(10, 5).flat()), at(10) + 0.4 / FPS);
  near(screenQuadAt(file(80), k, at(10)), quad(10, 5));
});
it('pin/placing a second frame does not move the first, nor what is before it', () => {
  const a = [{ t: at(10), c: quad(10, 3) }], b = withKey(a, { t: at(40), c: quad(40) }, 0.5 / FPS);
  for (const f of [0, 5, 10]) near(screenQuadAt(file(80), a, at(f)), screenQuadAt(file(80), b, at(f)));
  assert.equal(withKey(b, { t: at(40) + 0.004, c: quad(41) }, 0.5 / FPS).length, 2, 'the same frame again takes its place');
});
it('pin/what a placing differs by holds in the screen\'s own plane', () => {
  const f = file(), k = { t: at(10), c: quad(10).map(([x, y], i): XY => (i === 1 ? [x - 11, y + 3] : [x, y])) };
  const H = (q: XY[]) => homography4([[0, 0], [1, 0], [1, 1], [0, 1]], q)!;
  const got = screenQuadAt(f, [k], at(50)), there = homography4(quad(10), quad(50))!;
  near(got, k.c.map((p) => project3(there, p)), 0.05);
  assert.ok(H(got));
});
it('pin/none placed is the track, and the edges go with it', () => {
  near(screenQuadAt(file(), [], at(33)), cornersAt(file(), at(33)).c);
  near(edgesAt(file(0, { edge: quad(10).flat() }), at(33))!, quad(33), 0.05);
  assert.equal(edgesAt(file(), at(33)), null);
});
it('pin/the corners as they were saved before, and anything unknown', () => {
  assert.deepEqual(parseCorners('[1,2,3,4,5,6,7,8]', 1.083), [{ t: 1.083, c: [[1, 2], [3, 4], [5, 6], [7, 8]] }]);
  for (const v of ['', 'x', '{}', '[1,2]', '[[1,2]]', null, 7, '[null]']) assert.deepEqual(parseCorners(v), []);
  assert.ok(isScreenFile(file()) && !isScreenFile(file(0, { edge: [1, 2] })));
});
it('pin/24 fps footage in a 30 fps composition: the pin is on the frame that shows', () => {
  const l = { id: 'a', name: 'a', kind: 'video', media: 'm', track: 'v', enabled: true, start: 26 + 19 / 30, end: 28 + 19 / 30, params: { offset: 1 }, masks: [] } as unknown as Layer;
  const m = { id: 'm', kind: 'video', src: 'm.mp4', duration: 5, width: 1280, height: 720, fps: 24 } as MediaItem;
  const seen = Array.from({ length: 10 }, (_, i) => Math.round(shownTime(l, m, l.start + i / 30) * 24 * 1000) / 1000);
  assert.deepEqual(seen, [24, 24, 25, 26, 27, 28, 28, 29, 30, 31]);
  assert.ok(shownTime(l, m, 99) <= 5 - 1 / 24 + 1e-9);
});
