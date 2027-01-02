// Footage cards (`kind: 'media'`) as references of a request.
import assert from 'node:assert/strict';
import { composeRequest, type RefSlot } from '../../src/core/gen';
import { withFootage } from '../../src/core/plan';
import { skillContext } from '../../src/core/skills';
import type { MediaItem } from '../../src/core/types';
import { it } from '../each';
import { board, card, plan, ref } from './board';

const item = (id: string, kind: MediaItem['kind'], src: string): MediaItem => ({ id, kind, src, duration: 5, width: 720, height: 1280, fps: 24 }) as MediaItem;
const media = [item('my-dance', 'video', 'media/My dance (1).mp4'), item('hall', 'image', 'media/hall.png')];
const foot = (id: string, m: string, title?: string, text = m) => card(id, title, text, { kind: 'media', media: m });
const slots = [{ role: 'reference', media: 'image', max: 4, field: 'images' }, { role: 'video', media: 'video', max: 1, field: 'videos' }] as RefSlot[];
const go = (prompt: string, p: ReturnType<typeof plan>, selected: string[] = [], s = slots) => composeRequest(prompt, { project: withFootage(p, media), boardId: 'A', selected }, s, {});

it('footage: a named footage card is the video of the request, and its id is not in the words', () => {
  const p = plan([board('A', [foot('m', 'my-dance', '@motion1'), card('f', '@face', '![](boards/a/face.png)')])]);
  const x = go('the girl @face dances as in @motion1 here', p);
  assert.deepEqual(x.refs.map((r) => [r.src, r.role]), [['boards/a/face.png', 'reference'], ['media/My dance (1).mp4', 'video']]);
  assert.equal(x.text, 'the girl @Image1 dances as in @Video1 here');
  assert.deepEqual(x.invalid, []);
});

it('footage: through @card, a card that names it, a reference card, and as a picture', () => {
  const p = plan([board('A', [foot('m', 'my-dance', '@motion1'), foot('h', 'hall'), card('n', undefined, 'dance like @motion1 does'), ref('r', 'A', 'm')])]);
  const srcs = (sel: string) => go('@card', p, [sel]).refs.map((r) => r.src);
  assert.deepEqual(srcs('m'), ['media/My dance (1).mp4']);
  assert.deepEqual(srcs('h'), ['media/hall.png']);
  assert.deepEqual(srcs('n'), ['media/My dance (1).mp4']);
  assert.deepEqual(srcs('r'), ['media/My dance (1).mp4']);
  assert.equal(go('@card', p, ['n']).text, 'dance like @Video1 does');
});

it('footage: a note written on it is still its words', () => {
  const p = plan([board('A', [foot('m', 'my-dance', '@motion1', 'slow turns, arms up')])]);
  assert.equal(go('@motion1', p).text, '@Video1: slow turns, arms up');
});

it('footage: a model that takes no video shows it as not sent; footage that is gone is said', () => {
  const p = plan([board('A', [foot('m', 'my-dance', '@motion1'), foot('g', 'deleted', '@gone')])]);
  assert.deepEqual(go('@motion1', p, [], slots.slice(0, 1)).refs.map((r) => r.role), ['off']);
  assert.match(go('like @gone', p).invalid[0].why, /not in the media/);
});

it('footage: a skill gets it too; a project without footage cards stays the same object', () => {
  const p = plan([board('A', [foot('m', 'my-dance', '@motion1')])]);
  const x = skillContext({ project: withFootage(p, media), boardId: 'A', args: 'describe @motion1', sel: [] });
  assert.deepEqual(x.refs.map((r) => r.src), ['media/My dance (1).mp4']);
  const q = plan([board('A', [card('a', undefined, 'words')])]);
  assert.equal(withFootage(q, media), q);
});
