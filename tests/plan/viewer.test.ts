// What the arrow keys step through while a picture of a card is open full screen: the pictures beside it.
import assert from 'node:assert/strict';
import { flowsOf, picsBeside } from '../../src/core/plan';
import type { BoardItem, BoardLayout } from '../../src/core/types';
import { it } from '../each';
import { board, card, frame, plan, ref } from './board';

const pic = (id: string, more: Partial<BoardItem> = {}) => card(id, undefined, `![](ideas/${id}.png)`, more);
const beside = (cards: BoardItem[], id: string, layout: BoardLayout = 'h') =>
  picsBeside(plan([board('b', cards)]), cards, flowsOf(cards, layout), id, (c) => ({ x: c.x, y: c.y, h: 100 })).map((s) => s.replace(/^ideas\/|\.png$/g, ''));

it('viewer: the cards of one frame, in its order, without those around it or in a frame inside it', () => {
  const cards = [pic('out'), pic('a'), pic('b'), pic('c'), pic('deep'), frame('g', ['deep']), frame('f', ['c', 'a', 'g', 'b'])];
  assert.deepEqual(beside(cards, 'a'), ['c', 'a', 'b']);
  assert.deepEqual(beside(cards, 'deep'), ['deep']);
  assert.deepEqual(beside(cards, 'out'), ['out']);
});
it('viewer: a group is a container of its own', () => {
  const cards = [pic('a'), pic('b'), pic('c'), card('g', undefined, undefined, { kind: 'group', members: ['b', 'a'] }), frame('f', ['g', 'c'])];
  assert.deepEqual(beside(cards, 'a'), ['b', 'a']);
});
it('viewer: every picture and clip of a card, no sound, and one on two cards once', () => {
  const cards = [card('a', 'A', '![](ideas/1.png) words ![](ideas/2.mp4)'), card('t', 'T', 'words'), card('s', 'S', '![](ideas/v.wav)'), card('b', 'B', '![](ideas/1.png) ![](ideas/3.png)')];
  assert.deepEqual(beside(cards, 'a'), ['1', '2.mp4', '3']);
});
it('viewer: cards placed by hand go row by row, after those the layout places', () => {
  const at = (id: string, x: number, y: number, more: Partial<BoardItem> = {}) => pic(id, { x, y, ...more });
  assert.deepEqual(beside([at('d', 200, 210), at('b', 200, 0), at('c', 0, 200), at('a', 0, 12)], 'a', 'free'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(beside([at('z', 0, 0, { abs: true }), at('a', 0, 0), at('b', 0, 0)], 'a'), ['a', 'b', 'z']);
});
it('viewer: a reference counts with the pictures of its card, unless it is a dot', () => {
  const cards: BoardItem[] = [pic('a'), frame('f', ['a', 'dot', 'open']), pic('src'), ref('dot', 'b', 'src'), { ...ref('open', 'b', 'src'), refView: 'card' }];
  assert.deepEqual(beside(cards, 'a'), ['a', 'src']);
  assert.deepEqual(beside(cards.filter((c) => c.id !== 'open'), 'a'), ['a']);
});
it('viewer: a card that is not on the board has nothing beside it', () => {
  assert.deepEqual(beside([pic('a')], 'gone'), []);
});
