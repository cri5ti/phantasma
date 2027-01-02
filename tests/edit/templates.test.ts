// Clip templates (src/core/templates.ts): what a clip takes from its template, what goes into the template and what is put back.
import assert from 'node:assert/strict';
import { shiftLayerKeys } from '../../src/core/effects';
import { alignProject } from '../../src/core/frames';
import { clipsUsing, cutTemplate, fitsTemplate, same, setsParam, syncTemplates, templateFrom, templatesOf, type OpenTemplate } from '../../src/core/templates';
import type { ClipTemplate, Layer, Project } from '../../src/core/types';
import { it } from '../each';

const FPS = 24;
const clip = (id: string, start: number, end: number, over: Partial<Layer> = {}): Layer => ({
  id, name: id, kind: 'video', media: `${id}.mp4`, track: 'v', enabled: true, start, end, fadeIn: 0, fadeOut: 0, blend: 'normal', params: { offset: 3, speed: 0.5, loop: false }, masks: [], ...over,
});
const look = (at: number): Partial<Layer> => ({
  fadeIn: 0.5, blend: 'screen', params: { offset: 1, speed: 2, x: 40, scale: { $k: [{ t: at, v: 1, e: 'linear' }, { t: at + 2, v: 2 }] }, opacity: { v: 0.8, $mod: [{ src: 'bass', amount: 0.2 }] } },
  effects: [{ id: 'fx1', type: 'color', enabled: true, params: { gSat: { $k: [{ t: at + 1, v: 0 }, { t: at + 3, v: 1 }] } } }],
  masks: [{ id: 'm1', gen: 'shape', enabled: true, op: 'add', mode: 'alpha', invert: false, feather: 4, params: { size: { $k: [{ t: at, v: 1 }] } } }] as unknown as Layer['masks'],
});
const project = (layers: Layer[], over: Partial<Project> = {}): Project => ({ version: 2, name: 't', audio: '', width: 100, height: 100, fps: FPS, duration: 100, background: '#000', tempo: [], markers: [], tracks: [{ id: 'v', name: 'V' }], layers, ...over }) as Project;
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const get = (p: Project, id: string) => [p, ...(p.comps ?? [])].flatMap((c) => c.layers).find((l) => l.id === id)!;
const times = (v: unknown) => ((v as { $k: { t: number }[] }).$k).map((k) => +k.t.toFixed(4));

/** an edit as the store makes it: change a copy (untouched clips keep their object), then the two rules that matter here */
function edit(p: Project, fn: (l: (id: string) => Layer, p: Project) => void, open: OpenTemplate = null, first?: string) {
  const next = copy(p);
  fn((id) => get(next, id), next);
  const keep = <T,>(a: T, b: T | undefined): T => (b !== undefined && same(a, b) ? b : a);
  next.layers = next.layers.map((l) => keep(l, p.layers.find((x) => x.id === l.id)));
  if (next.layers.length === p.layers.length && next.layers.every((l, i) => l === p.layers[i])) next.layers = p.layers;
  if (next.comps) next.comps = keep(next.comps, p.comps);
  next.templates = next.templates?.map((t, i) => keep(t, p.templates?.[i]));
  if (next.templates && same(next.templates, p.templates)) next.templates = p.templates;
  for (const k of Object.keys(next) as (keyof Project)[]) if (same(next[k], p[k])) (next as unknown as Record<string, unknown>)[k] = p[k];
  const r = syncTemplates(next, p, open, first);
  return { p: alignProject(r.project, p), blocked: r.blocked.map((l) => l.id) };
}
/** clip a (at 10 s) made into a template, used on b (at 20 s) and on c (at 5 s inside a composition) */
function set() {
  const a = clip('a', 10, 15, look(10));
  const t = templateFrom(a, 'T', 'Look', FPS);
  const p = project([a, clip('b', 20, 26, { params: { offset: 7, speed: 1, y: 99, brightness: 3 } })], { templates: [t], comps: [{ id: 'k', name: 'K', duration: 30, tracks: [{ id: 'v', name: 'V' }], layers: [clip('c', 5, 9)] }] as Project['comps'] });
  return edit(p, (l) => { l('a').tpl = { id: 'T', at: 10 }; l('b').tpl = { id: 'T', at: 20 }; l('c').tpl = { id: 'T', at: 5 }; }).p;
}

it('templates: a clip takes the look, its keys from its own start, and keeps its timing', () => {
  const p = set(), b = get(p, 'b'), c = get(p, 'c');
  assert.deepEqual([b.start, b.end, b.params.offset, b.params.speed, b.name, b.media], [20, 26, 7, 1, 'b', 'b.mp4']);
  assert.deepEqual([b.params.x, b.params.y, b.params.brightness, b.fadeIn, b.blend], [40, undefined, undefined, 0.5, 'screen']);
  assert.deepEqual([times(b.params.scale), times(b.effects![0].params.gSat), times(b.masks[0].params.size)], [[20, 22], [21, 23], [20]]);
  assert.deepEqual(times(c.params.scale), [5, 7]);
  assert.deepEqual(b.params.opacity, { v: 0.8, $mod: [{ src: 'bass', amount: 0.2 }] });
  assert.ok(!('offset' in p.templates![0].params) && !('speed' in p.templates![0].params) && !('loop' in p.templates![0].params));
  assert.equal(clipsUsing(p, 'T').length, 3);
});

it('templates: making one changes nothing on the clip it is made from', () => {
  const a = clip('a', 10, 15, look(10)), p = project([a], { templates: [templateFrom(a, 'T', 'Look', FPS)] });
  const q = edit(p, (l) => { l('a').tpl = { id: 'T', at: 10 }; });
  assert.ok(same({ ...get(q.p, 'a'), tpl: undefined }, a));
  assert.deepEqual(q.blocked, []);
});

it('templates: what the template sets is put back, and an edit that is only that is no edit', () => {
  const p = set();
  for (const f of [(l: Layer) => { l.params.x = 1; }, (l: Layer) => { delete l.params.scale; }, (l: Layer) => { l.effects = []; }, (l: Layer) => { l.masks = []; }, (l: Layer) => { l.fadeIn = 2; }, (l: Layer) => { l.blend = 'normal'; }, (l: Layer) => { l.params.hue = 9; }]) {
    const q = edit(p, (l) => f(l('b')));
    assert.deepEqual(q.blocked, ['b']);
    assert.equal(q.p, p);
  }
  const own = edit(p, (l) => { Object.assign(l('b'), { name: 'n', enabled: false }); Object.assign(l('b').params, { offset: 1, speed: 3, x: 0 }); });
  assert.deepEqual([own.blocked, get(own.p, 'b').name, get(own.p, 'b').params.speed, get(own.p, 'b').params.x], [['b'], 'n', 3, 40]);
});

it('templates: open, a change on one clip reaches all of them, each on its own clock', () => {
  const p = set();
  const q = edit(p, (l) => { const b = l('b'); b.params.scale = { $k: [{ t: 21, v: 3 }, { t: 25, v: 4 }] }; b.effects!.push({ id: 'fx2', type: 'tones', enabled: true, params: {} }); b.fadeOut = 1; delete b.params.x; }, 'T', 'b');
  assert.deepEqual(q.blocked, []);
  assert.deepEqual([times(get(q.p, 'a').params.scale), times(get(q.p, 'b').params.scale), times(get(q.p, 'c').params.scale)], [[11, 15], [21, 25], [6, 10]]);
  for (const id of ['a', 'b', 'c']) assert.deepEqual([get(q.p, id).effects!.length, get(q.p, id).fadeOut, get(q.p, id).params.x], [2, 1, undefined]);
  assert.deepEqual(times(q.p.templates![0].params.scale), [1, 5]);
  assert.ok(same(edit(q.p, () => {}, 'T', 'b').p, q.p));
});

it('templates: another template being open does not open this one', () => {
  assert.deepEqual(edit(set(), (l) => { l('b').params.x = 1; }, 'other').blocked, ['b']);
});

it('templates: moving takes the keys along, trimming leaves them, and neither touches the template', () => {
  const p = set();
  const m = edit(p, (l) => { const b = l('b'); b.start += 3; b.end += 3; shiftLayerKeys(b, 3); }, 'T', 'b');
  assert.deepEqual([m.blocked, times(get(m.p, 'b').params.scale), get(m.p, 'b').tpl!.at], [[], [23, 25], 23]);
  assert.equal(m.p.templates![0], p.templates![0]);
  const t = edit(p, (l) => { l('b').start = 21; });
  assert.deepEqual([t.blocked, times(get(t.p, 'b').params.scale)], [[], [20, 22]]);
});

it('templates: a cut clip keeps its picture, without a fade at the cut', () => {
  const p = edit(set(), (l) => { l('b').fadeOut = 1; }, 'T').p;
  const q = edit(p, (l, d) => {
    const b = l('b'), r = { ...copy(b), id: 'r', start: 23 };
    b.end = 23; b.fadeOut = 0; r.fadeIn = 0; cutTemplate(b, r); d.layers.push(r);
  });
  assert.deepEqual(q.blocked, []);
  const [b, r] = [get(q.p, 'b'), get(q.p, 'r')];
  assert.deepEqual([b.fadeIn, b.fadeOut, r.fadeIn, r.fadeOut, times(r.params.scale)], [0.5, 0, 0, 1, [20, 22]]);
  // set again while the template is open: the edge has its fade back
  const f = edit(q.p, (l) => { l('r').fadeIn = 0.25; }, 'T', 'r');
  assert.deepEqual([get(f.p, 'r').fadeIn, get(f.p, 'a').fadeIn, get(f.p, 'r').fadeOut], [0.25, 0.25, 1]);
});

it('templates: fades fit a short clip, and that does not shorten the template’s', () => {
  const p = edit(set(), (l) => { l('b').fadeOut = 3; }, 'T').p;
  const q = edit(p, (l) => { l('b').end = 21; }, 'T', 'b');
  assert.deepEqual([get(q.p, 'b').fadeIn, get(q.p, 'b').fadeOut, q.p.templates![0].fadeOut, get(q.p, 'a').fadeOut], [0.5, 0.5, 3, 3]);
  assert.equal(get(edit(q.p, (l) => { l('b').end = 30; }).p, 'b').fadeOut, 3);
});

it('templates: sound goes to clips with sound, and one made without sound leaves it alone', () => {
  const fx = (t: number) => [{ id: 's', type: 'filter', on: true, params: { freq: { $k: [{ t, v: 200 }, { t: t + 1, v: 900 }] } } }, { id: 'q', type: 'eq', on: true, params: {}, bands: [{ type: 'peaking', on: true, freq: 500, q: 1, gain: { $k: [{ t, v: 0 }] } }] }] as never;
  const a = clip('a', 10, 15, { kind: 'audio', params: { level: { $k: [{ t: 11, v: -6 }] }, offset: 2 }, sound: { on: true, src: 'a.wav', gain: -3, fx: fx(10) } });
  const b = clip('b', 40, 50, { kind: 'audio', params: {}, sound: { on: true, src: 'b.wav', len: 9 } });
  let p = project([a, b], { templates: [templateFrom(a, 'S', 'Radio', FPS)] });
  p = edit(p, (l) => { l('b').tpl = { id: 'S', at: 40 }; }).p;
  const s = get(p, 'b').sound!;
  assert.deepEqual([s.src, s.len, s.gain, times(s.fx![0].params.freq), times(s.fx![1].bands![0].gain), times(get(p, 'b').params.level)], ['b.wav', 9, -3, [40, 41], [40], [41]]);
  assert.deepEqual(edit(p, (l) => { l('b').sound!.gain = 0; }).blocked, ['b']);
  assert.ok(!fitsTemplate(p.templates![0], clip('v', 0, 1)));
  // a picture's template on a video that plays its sound
  const v = clip('b', 20, 26, { sound: { on: true, src: 'v.wav', gain: 5 } });
  const t = templateFrom(clip('a', 0, 5, look(0)), 'T', 'Look', FPS);
  const q = edit(project([v], { templates: [t] }), (l) => { l('b').tpl = { id: 'T', at: 20 }; }).p;
  assert.equal(get(q, 'b').sound!.gain, 5);
  assert.equal(get(edit(q, (l) => { l('b').sound!.gain = 1; }).p, 'b').sound!.gain, 1);
});

it('templates: a generator keeps its own settings, and only shared ones cross kinds', () => {
  const t = templateFrom(clip('a', 0, 5, { ...look(0), params: { fit: 'contain', x: 5 } }), 'T', 'Look', FPS);
  const g = clip('b', 8, 9, { kind: 'gen', gen: 'text', params: { text: 'Hello', fit: 'own', y: 4 } });
  const q = edit(project([g], { templates: [t] }), (l) => { l('b').tpl = { id: 'T', at: 8 }; }).p;
  assert.deepEqual(get(q, 'b').params, { text: 'Hello', fit: 'own', x: 5 });
  assert.ok(!setsParam(t, g, 'text') && setsParam(t, g, 'opacity') && !setsParam(t, g, 'fit'));
});

it('templates: detached or without its template, a clip is its own again', () => {
  const p = set();
  const d = edit(p, (l) => { delete l('b').tpl; }).p;
  assert.deepEqual([get(d, 'b').params.x, edit(d, (l) => { l('b').params.x = 1; }).blocked], [40, []]);
  const gone = edit(p, (_, x) => { delete x.templates; }).p;
  assert.equal(get(edit(gone, (l) => { l('b').params.x = 1; }).p, 'b').params.x, 1);
});

it('templates: junk in a project file is passed over', () => {
  const bad = [null, 3, {}, { id: 'T' }, { id: 'T', kind: 'nope', params: {} }] as unknown as ClipTemplate[];
  assert.deepEqual(templatesOf({ templates: 'x' as never }), []);
  assert.deepEqual(templatesOf({ templates: bad }), []);
  const p = project([clip('a', 0, 5, { tpl: { id: 'T' } as never }), clip('b', 6, 9, { tpl: 'x' as never })], { templates: [...bad, templateFrom(clip('z', 0, 1), 'T', 'T', FPS)] });
  assert.equal(edit(p, (l) => { l('a').params.x = 7; l('b').params.x = 8; }).p.layers[1].params.x, 8);
});

it('templates: at any frame rate a clip settles at once', () => {
  for (const fps of [23.976, 24, 25, 29.97, 30, 59.94, 60]) for (let i = 0; i < 40; i++) {
    const at = Math.round(i * 37.3) / fps, a = clip('a', 10 / fps, 200 / fps, look(10 / fps));
    let p = alignProject(project([a, clip('b', at, at + 100 / fps)], { fps }));
    p = { ...p, templates: [templateFrom(p.layers[0], 'T', 'T', fps)] };
    p = edit(p, (l) => { l('a').tpl = { id: 'T', at: 10 / fps }; l('b').tpl = { id: 'T', at }; }).p;
    const q = edit(p, (l) => { l('b').name = 'x'; }, 'T', 'b');
    assert.deepEqual([q.blocked, q.p.templates![0] === p.templates![0], same({ ...q.p.layers[1], name: 'b' }, p.layers[1])], [[], true, true], `${fps} fps, clip at ${at}`);
  }
});
