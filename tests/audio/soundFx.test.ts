// The sound effects' parameters as keyframes: read at a moment, moved with their clip, and the clock they run on.
import assert from 'node:assert/strict';

import { fxSpans, segsKey, soundSegs, type SoundSeg } from '../../src/core/clipSound';
import { FX_DEFS, newEffect, playableFx } from '../../src/core/daw';
import { paramMaps, shiftLayerKeys } from '../../src/core/effects';
import { alignProject } from '../../src/core/frames';
import { bandMap, fxAt, fxKeySpan, fxMost, inRange, soundFxDefs, soundPath, soundPathMap, soundRow, soundRowIds, sweepSoundFx } from '../../src/core/soundFx';
import type { DawEffect, DawFxType, Layer, Project } from '../../src/core/types';
import { it } from '../each';

const ramp = (t0: number, a: number, t1: number, b: number) => ({ $k: [{ t: t0, v: a, e: 'linear' as const }, { t: t1, v: b, e: 'linear' as const }] });
const effect = (type: DawFxType, params = {}): DawEffect => { const f = newEffect(`x${type}`, type); return { ...f, params: { ...f.params, ...params } }; };
const audio = (id: string, start: number, end: number, fx?: DawEffect[], params = {}): Layer => ({
  id, name: id, kind: 'audio', track: 'a1', enabled: true, start, end, fadeIn: 0, fadeOut: 0, blend: 'normal', params, masks: [], sound: { on: true, src: 'a.wav', len: 100, ...(fx ? { fx } : {}) },
} as unknown as Layer);
const project = (layers: Layer[], over: object = {}) => ({
  version: 2, name: 't', audio: '', width: 64, height: 64, fps: 25, duration: 60, background: '#000', tempo: [], markers: [],
  tracks: [{ id: 'v1', name: 'v' }, { id: 'a1', name: 'a', kind: 'audio' }], layers, ...over,
} as unknown as Project);

it('sound effects: every effect has rows for its parameters, defaults in range', () => {
  for (const type of Object.keys(FX_DEFS) as DawFxType[]) {
    for (const d of soundFxDefs(type)) {
      assert.ok(Number(d.default) >= d.min! && Number(d.default) <= d.max!, `${type}.${d.key}`);
      assert.ok(!d.log || d.min! > 0, `${type}.${d.key}: a slider of ratios can't start at 0`);
    }
    assert.equal(fxKeySpan(effect(type)), null);
  }
});

it('sound effects: values at a moment follow the keys; one-value parameters do not', () => {
  const f = effect('reverb', { mix: ramp(10, 0, 20, 1), size: ramp(10, 1, 20, 9) });
  assert.equal(fxAt(f, 5).params.mix, 0);
  assert.equal(fxAt(f, 15).params.mix, 0.5);
  assert.equal(fxAt(f, 15).params.size, 1);
  assert.deepEqual(fxKeySpan(f), [10, 20]);
  assert.equal(fxMost(effect('delay', { feedback: ramp(0, 0.1, 1, 0.9) }), 'feedback'), 0.9);
});

it('sound effects: a value outside the range, or none, never reaches the sound', () => {
  assert.equal(fxAt(effect('filter', { freq: 1e9, q: 'x', mix: null })).params.freq, 20000);
  assert.equal(fxAt(effect('filter', { q: 'x' })).params.q, 1);
  const d = soundFxDefs('filter').find((x) => x.key === 'freq')!;
  assert.deepEqual(inRange(ramp(0, 1, 1, 1e6), d), ramp(0, 20, 1, 20000));
  assert.deepEqual(playableFx([null, 3, { type: 'nope', params: {} }, effect('eq')]).length, 1);
  assert.deepEqual(fxAt({ ...effect('eq'), bands: [null] as never }).bands, []);
});

it('sound effects: an EQ band is keyframed, and found by row and by path', () => {
  const eq = effect('eq');
  eq.bands = eq.bands!.map((b, i) => (i === 2 ? { ...b, gain: ramp(1, 0, 3, 12) } : b));
  const l = audio('c', 0, 10, [effect('eq'), eq].map((f, i) => ({ ...f, id: `e${i}` })));
  const fx = l.sound!.fx!;
  assert.equal(fxAt(fx[1], 2).bands[2].gain, 6);
  assert.deepEqual(soundRowIds(fx, 'sfx'), ['sfx.eq', 'sfx.eq#2']);
  const r = soundRow(fx, 'sfx', 'sfx.eq#2.2.gain')!;
  assert.deepEqual([r.fx.id, r.nth, r.band, r.key, soundPath(r)], ['e1', 2, 2, 'gain', 's.e1.2.gain']);
  assert.equal(soundPathMap(l, 's.e1.2.gain')!.map, bandMap(fx[1].bands![2]));
  assert.equal(soundPathMap(l, 's.gone.mix'), undefined);
  assert.ok(paramMaps(l).includes(bandMap(fx[1].bands![2])));
});

it('sound effects: keys move with the clip, onto frames with the project, and with time swept in the DAW', () => {
  const l = audio('c', 0, 10, [effect('filter', { freq: ramp(1, 200, 2, 900) })]);
  shiftLayerKeys(l, 3);
  assert.deepEqual(l.sound!.fx![0].params.freq, ramp(4, 200, 5, 900));
  const off = audio('c', 0, 10, [effect('filter', { freq: ramp(1.013, 200, 2, 900) })]);
  assert.deepEqual(alignProject(project([off])).layers[0].sound!.fx![0].params.freq, ramp(1, 200, 2, 900));
  const still = project([audio('c', 0, 10, [effect('filter', { freq: ramp(1, 200, 2, 900) })])]);
  assert.equal(alignProject(still).layers[0], still.layers[0]);
  const list = [effect('filter', { freq: ramp(1, 200, 5, 900) })];
  sweepSoundFx(list, 3, 2);
  assert.deepEqual(list[0].params.freq, ramp(1, 200, 7, 900));
  sweepSoundFx(list, 8, -6);
  assert.deepEqual((list[0].params.freq as { $k: unknown[] }).$k.length, 1);
});

it('sound effects: a clip in a composition reads its keys on that composition\'s clock, each use on its own', () => {
  const inner = { id: 'k', name: 'k', duration: 10, tracks: [{ id: 'a1', name: 'a', kind: 'audio' }], layers: [audio('c', 2, 6, [effect('filter')])] };
  const use = (id: string, start: number, params = {}) => ({ ...audio(id, start, start + 10), kind: 'comp', comp: 'k', track: 'v1', sound: undefined, params }) as unknown as Layer;
  const segs = soundSegs(project([use('u1', 20), use('u2', 40, { offset: 3 })], { comps: [inner] }), [], null);
  assert.deepEqual(segs.map((s) => [s.t0, s.local, s.flow]), [[22, 2, 1], [40, 3, 1]]);
  assert.equal(new Set(segs.map((s) => s.clip)).size, 2);
  assert.equal(new Set(segs.map((s) => s.strip!.id)).size, 2);
});

it('sound effects: one clock over the clips of a track; a new stretch where it jumps', () => {
  const s = (t0: number, t1: number, local: number, flow = 1) => ({ t0, t1, local, flow }) as SoundSeg;
  assert.deepEqual(fxSpans([s(5, 6, 5), s(0, 2, 0), s(8, 9, 8)]), [{ t0: 0, t1: Infinity, local: 0, flow: 1 }]);
  assert.deepEqual(fxSpans([s(0, 2, 0), s(2, 4, 0)]).map((x) => [x.t0, x.t1, x.local]), [[0, 2, 0], [2, Infinity, 0]]);
  assert.deepEqual(fxSpans([]), []);
});

it('sound effects: a changed key is a changed sound', () => {
  const key = (v: number) => segsKey(soundSegs(project([audio('c', 0, 10, [effect('filter', { freq: ramp(1, 200, 2, v) })])]), [], null));
  assert.notEqual(key(900), key(901));
  assert.equal(key(900), key(900));
});
