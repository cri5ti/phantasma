// The outline of a board, and putting a board in the order of one.
import assert from 'node:assert/strict';
import { arrangeBoard, outlineHead, outlineOf, outlineText, type ArrangeItem } from '../../src/core/boardOutline';
import type { BoardItem } from '../../src/core/types';
import { it } from '../each';
import { card, frame } from './board';

const made = (id: string, from: string, more: Partial<BoardItem> = {}) => card(id, undefined, `![](a/${id}.mp4)`, { source: { model: 'm', at: '1', job: id, from: { board: 'A', cards: [from] } }, ...more });
const scene = (): BoardItem[] => [
  card('notes', 'Scene', 'what happens'), card('p1', '@clip-1', 'one two three'), made('r1', 'p1', { verdict: 'approved' }), card('p2', '@clip-2', 'x'), made('r2', 'p2'),
  frame('S1', ['p1', 'r1']), frame('S2', ['p2', 'r2']), frame('SC', ['S1', 'S2']),
];
const copy = (b: BoardItem[]): BoardItem[] => JSON.parse(JSON.stringify(b));
/** the order of a board, as nested lists */
const shape = (b: BoardItem[]): unknown[] => { const of = (n: ReturnType<typeof outlineOf>): unknown[] => n.map((x) => (x.kids.length || x.kind !== 'card' ? [x.card.title, ...of(x.kids)] : x.card.id)); return of(outlineOf(b, 'v')); };
const arrange = (items: ArrangeItem[], into?: string, b = scene()) => { const d = copy(b); const r = arrangeBoard(d, items, into); return { d, r, s: shape(d) }; };

it('outline: a line a frame, with what is in it and what is open', () => {
  const o = outlineOf(scene(), 'v', { fresh: (id) => id === 'p2' });
  assert.deepEqual(outlineText(o, false), [
    '- [notes] "Scene" (text, 2 words)',
    '[SC] "SC": 2 clips, 2 prompts; 1 approved, 1 NOT JUDGED, 1 not seen yet',
    '  [S1] "S1": finished; 1 clip, 1 prompt; 1 approved',
    '  [S2] "S2": 1 clip, 1 prompt; 1 NOT JUDGED, 1 not seen yet',
    '    - [p2] "@clip-2" (prompt, 1 words) not seen yet',
    '    - [r2] "clip from @clip-2" (clip) NOT JUDGED',
  ]);
  assert.equal(outlineText(o, true).length, 8);
  assert.equal(outlineHead(o), '3 frames, 1 of 2 finished, 1 not judged, 1 not seen by the person yet');
});
it('arrange: order, new frames and nesting in one go; what is not named stays, after it', () => {
  const { s, r } = arrange([{ frame: 'Scene 1', layout: 'wrap', items: ['notes', { frame: 'S2', items: ['r2'] }, 'S1'] }]);
  assert.deepEqual(s, [['Scene 1', 'notes', ['S2', 'r2', 'p2'], ['S1', 'p1', 'r1']]]);
  assert.deepEqual([r.made.length, r.gone], [1, ['SC']]); // (nothing was left in it)
  assert.deepEqual(arrange(['SC', 'notes']).s, [['SC', ['S1', 'p1', 'r1'], ['S2', 'p2', 'r2']], 'notes']);
});
it('arrange: inside one frame', () => {
  assert.deepEqual(arrange(['S2'], 'SC').s, ['notes', ['SC', ['S2', 'p2', 'r2'], ['S1', 'p1', 'r1']]]);
  assert.deepEqual(arrange(['r1', 'notes'], 'S1').s, [['SC', ['S1', 'r1', 'notes', 'p1'], ['S2', 'p2', 'r2']]]);
});
it('arrange: a frame found by its label, renamed, its width let go with a new layout', () => {
  const b = scene(); b[5] = { ...b[5], w: 480, layout: 'wrap' };
  const { d } = arrange([{ frame: 's1', title: 'Shot 1', layout: 'auto' }], 'SC', b);
  const f = d.find((c) => c.id === 'S1')!;
  assert.deepEqual([f.title, f.layout, f.w, f.members], ['Shot 1', undefined, undefined, ['p1', 'r1']]);
});
it('arrange: a frame can go into what was inside it', () => {
  assert.deepEqual(arrange([{ frame: 'S1', items: [{ frame: 'SC' }] }]).s, [['S1', ['SC', ['S2', 'p2', 'r2']], 'p1', 'r1'], 'notes']);
});
it('arrange: what can\'t be followed changes nothing', () => {
  const b = scene(), was = JSON.stringify(b);
  for (const [items, why] of [
    [['nope'], /no card or frame "nope"/], [['p1', 'p1'], /twice/], [[{ frame: 'S1', items: [{ frame: 'S1', items: [] }] }], /twice|itself/], [[], /items is the outline/],
    [[{ frame: 'p1', items: [] }], /is a card/], [[{ frame: 'S1', layout: 'diagonal' }], /layout is/], [[{ frame: 'S1', items: 'p1' as never }], /is a list/], [[{} as never], /each item/],
  ] as [ArrangeItem[], RegExp][]) assert.throws(() => arrangeBoard(b, items), why);
  assert.throws(() => arrangeBoard(b, ['SC'], 'S1'), /holds the frame/);
  assert.equal(JSON.stringify(b), was);
});
