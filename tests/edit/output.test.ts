// A composition's own size and frame rate (src/core/output.ts), and what follows from it: its frame grid, templates.
import assert from 'node:assert/strict';
import { alignProject } from '../../src/core/frames';
import { compOutput, outputOf, outputView } from '../../src/core/output';
import { isMain } from '../../src/core/timeline';
import { COMP_PARAMS, mediaRect } from '../../src/comp/common';
import type { Comp, Layer, Project } from '../../src/core/types';
import { it } from '../each';

const clip = (id: string, start: number, end: number): Layer => ({ id, name: id, kind: 'gen', gen: 'solid', enabled: true, start, end, fadeIn: 0, fadeOut: 0, blend: 'normal', params: {}, masks: [], track: 't' }) as unknown as Layer;
const comp = (id: string, more: Partial<Comp> = {}): Comp => ({ id, name: id, duration: 10, tracks: [{ id: 't', name: 'V1' }], layers: [clip(`${id}1`, 1.01, 2.03)], ...more }) as Comp;
const project = (...comps: Comp[]): Project => ({ version: 3, name: 'p', audio: '', width: 1920, height: 1080, fps: 30, duration: 10, background: '#000', tempo: [], markers: [], tracks: [{ id: 't', name: 'V1' }], layers: [clip('m', 1.01, 2.03)], comps }) as unknown as Project;
const onGrid = (t: number, fps: number) => Math.abs(t * fps - Math.round(t * fps)) < 1e-6;

it('output/a composition has the project\'s, or what it sets itself', () => {
  const p = project(comp('a'), comp('b', { width: 1080, height: 1920 }), comp('c', { fps: 24 }), comp('d', { width: NaN, fps: 0 } as Partial<Comp>));
  const main = { width: 1920, height: 1080, fps: 30 };
  assert.deepEqual(outputOf(p, null), main);
  assert.deepEqual(outputOf(p, 'a'), main);
  assert.deepEqual(outputOf(p, 'b'), { width: 1080, height: 1920, fps: 30 });
  assert.deepEqual(outputOf(p, 'c'), { ...main, fps: 24 });
  assert.deepEqual(outputOf(p, 'd'), main, 'junk is not used');
  assert.deepEqual(outputOf(p, 'gone'), main);
  assert.deepEqual(compOutput({ ...p, width: 3840, height: 2160 }, p.comps![0]), { width: 3840, height: 2160, fps: 30 }, 'it follows the project');
  assert.equal(outputView(p, 'a'), p);
  assert.equal(outputView(p, 'b'), outputView(p, 'b'), 'one object for one project and timeline');
});
it('output/a composition with its own rate is still a composition', () => {
  const p = project(comp('c', { fps: 24, width: 10, height: 10 }));
  assert.ok(isMain(p) && !isMain(p.comps![0]));
});
it('output/each timeline is on its own frame grid', () => {
  const p = alignProject(project(comp('a'), comp('c', { fps: 24 })));
  assert.ok(onGrid(p.layers[0].start, 30) && onGrid(p.comps![0].layers[0].end, 30));
  assert.ok(onGrid(p.comps![1].layers[0].start, 24) && onGrid(p.comps![1].layers[0].end, 24));
});
it('output/a new rate moves that composition and nothing else', () => {
  const p = alignProject(project(comp('a'), comp('c')));
  const edit = { ...p, comps: [p.comps![0], { ...p.comps![1], fps: 24 }] };
  const q = alignProject(edit, p);
  assert.equal(q.comps![0], p.comps![0]);
  assert.equal(q.layers, p.layers);
  assert.ok(onGrid(q.comps![1].layers[0].start, 24) && onGrid(q.comps![1].layers[0].end, 24));
  assert.equal(alignProject({ ...q }, q), q, 'nothing edited: the same project');
});
it('output/a composition clip fills a frame of another shape, and Focus X moves it', () => {
  const at = (v: object) => mediaRect({ ...Object.fromEntries(COMP_PARAMS.map((d) => [d.key, d.default])), ...v }, 1920, 1080, 1080, 1920);
  const r = at({});
  assert.ok(Math.abs(r.h - 1920) < 1e-6 && r.w > 3400 && Math.abs(r.x + r.w / 2 - 540) < 1e-6);
  assert.equal(Math.abs(at({ focusX: 0 }).x), 0);
  assert.ok(Math.abs(at({ focusX: 1 }).x + r.w - 1080) < 1e-6);
  assert.ok(at({ fit: 'contain' }).h < 620);
  assert.deepEqual(mediaRect({ fit: 'cover', focusX: 0.2, focusY: 0.9 }, 1920, 1080, 1920, 1080), { x: 0, y: 0, w: 1920, h: 1080 }, 'the same size: nothing moves');
});
