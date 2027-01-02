// What a board puts away: finished shots, takes that were replaced, long prompts.
import assert from 'node:assert/strict';
import { faceOf, finishedOn, foldBoard, madeOn, pile, replaced, tallyText } from '../../src/core/boardFold';
import type { BoardItem } from '../../src/core/types';
import { it } from '../each';
import { card, frame, ref } from './board';

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const made = (id: string, file: string, from: string[], at: string, more: Partial<BoardItem> = {}) =>
  card(id, undefined, `![](boards/a/${file})`, { source: { model: 'm', at, job: `job-${id}`, from: { board: 'A', cards: from } }, ...more });
const yes = { verdict: 'approved' as const }, no = { verdict: 'rejected' as const };
const fold = (cards: BoardItem[], shut: string[] = [], open: string[] = []) => foldBoard(cards, { shut: new Set(shut), open: new Set(open), tuck: true, short: true });
const shot = () => [
  card('still', 'L3', '![](a/l3.png)', yes), card('p1', '@clip-pocket', words(60)), made('r1', 'one.mp4', ['p1'], '2026-01-01T10', no),
  card('p2', '@clip-pocket-2', words(60)), made('r2', 'two.mp4', ['p2'], '2026-01-01T11', yes), frame('F', ['still', 'p1', 'r1', 'p2', 'r2']),
];

it('fold: a shot with an approved clip is finished, and folds to that clip', () => {
  const b = shot();
  assert.deepEqual([...finishedOn(b)], ['F']);
  const f = fold(b, ['F']);
  assert.deepEqual(f.shut.get('F')!.face, ['r2']);
  assert.equal(tallyText(f.shut.get('F')!.rest), '1 clip, 1 still, 2 prompts');
  assert.deepEqual([...f.hidden.keys()].sort(), ['p1', 'p2', 'r1', 'still']);
});
it('fold: not finished: an unjudged result, one waiting, a to-do, a clip turned down and not made again', () => {
  const add = (...c: BoardItem[]) => { const b = shot(); b[5] = { ...b[5], members: [...b[5].members!, ...c.map((x) => x.id)] }; return [...b, ...c]; };
  assert.equal(finishedOn(add(made('r3', 'three.mp4', ['p2'], '2026-01-01T12'))).size, 0);
  assert.equal(finishedOn(add(card('g', undefined, '', { proposal: {} as BoardItem['proposal'] }))).size, 0);
  assert.equal(finishedOn(add(card('t', 'x', '', { status: 'todo' }))).size, 0);
  assert.equal(finishedOn(add(made('r3', 'three.mp4', ['other'], '2026-01-01T12', no))).size, 0);
  assert.equal(finishedOn(add(made('r3', 'three.mp4', ['p2'], '2026-01-01T12', no))).size, 1); // (that one has an approved take)
  assert.equal(finishedOn(shot().map((c) => (c.id === 'r2' ? { ...c, verdict: undefined } : c))).size, 0);
});
it('fold: a frame marked done is finished whatever is in it; one marked to do is not', () => {
  const b = [card('a', 'x', 'y'), frame('F', ['a'], { status: 'done' }), card('b', 'x', 'y'), frame('G', ['b'])];
  assert.deepEqual([...finishedOn(b)], ['F']);
  assert.equal(finishedOn(shot().map((c) => (c.id === 'F' ? { ...c, status: 'todo' as const } : c))).size, 0);
});
it('fold: a scene of shots is not folded by its shots being finished, but can be by hand: it shows their clips', () => {
  const b = [...shot(), frame('S', ['F'])];
  assert.deepEqual([...finishedOn(b)], ['F']);
  const f = fold(b, ['S', 'F']);
  assert.deepEqual([...f.shut.keys()], ['S']);
  assert.deepEqual(f.shut.get('S')!.face, ['r2']);
  assert.equal(f.hidden.get('F'), 'S');
});
it('fold: takes that were replaced go away with their prompt, until the pile is opened', () => {
  const b = shot();
  assert.deepEqual(fold(b).tucked.get('F'), ['p1', 'r1']);
  const open = fold(b, [], [pile('F')]);
  assert.deepEqual([open.tucked.get('F')!.length, open.hidden.size], [2, 0]);
  // the prompt stays when the take that replaced it is its own
  const same = [card('p', '@clip', words(60)), made('r1', 'a.mp4', ['p'], '1', no), made('r2', 'b.mp4', ['p'], '2'), frame('F', ['p', 'r1', 'r2'])];
  assert.deepEqual(fold(same).tucked.get('F'), ['r1']);
});
it('fold: a take turned down stays in sight while nothing replaces it', () => {
  const m = (b: BoardItem[], id: string) => replaced(b.find((c) => c.id === id)!, madeOn(b));
  const other = [card('p1', '@clip-p1', 'x'), made('r1', 'a.mp4', ['p1'], '1', no), card('p2', '@clip-p2', 'x'), made('r2', 'b.mp4', ['p2'], '2', yes)];
  assert.equal(m(other, 'r1'), false); // another shot
  const names = (a: string, b: string) => m([card('p1', a, 'x'), made('r1', 'a.png', ['p1'], '1', no), card('p2', b, 'x'), made('r2', 'b.png', ['p2'], '2')], 'r1');
  assert.deepEqual([['@moves-a', '@moves-a2'], ['@board-02-prompt', '@board-02-fix'], ['@video-07-headset', '@video-07-pick-up'], ['@shot-1', '@shot-12'], ['@clip-p1', '@clip-p2'], ['@moves-a', '@moves-b2']].map(([a, b]) => names(a, b)), [true, true, true, false, false, false]);
  assert.equal(m([card('p', '@c', 'x'), made('r1', 'a.mp4', ['p'], '1', no), made('r2', 'b.png', ['p'], '2')], 'r1'), false); // a picture does not replace a clip
});
it('fold: what a frame shows without an approved clip', () => {
  const at = (b: BoardItem[]) => faceOf(b.map((c) => c.id), madeOn(b));
  assert.deepEqual(at([made('a', 'a.mp4', [], '1'), made('b', 'b.mp4', [], '2'), made('c', 'c.mp4', [], '3', no)]), ['b']);
  assert.deepEqual(at([made('a', 'a.png', [], '1', yes), card('cut', '', '![](a/c.png)', { ...yes, derived: { src: 'a', board: 'A', card: 'a' } as BoardItem['derived'] })]), ['a']);
  assert.deepEqual(at([card('a', 'only words', 'x')]), []);
});
it('fold: prompts that were used and very long texts are shown in short', () => {
  const b = [card('p', '@p', words(60)), made('r', 'r.png', ['p'], '1'), card('unused', '@q', words(60)), card('long', 'Notes', words(200)),
    card('own', 'x', words(200), { h: 200 }), card('before', 'x', words(60)), made('r2', 'r2.png', ['gone'], '1'), ref('k', 'A', 'long')];
  assert.deepEqual([...fold(b).short], [['p', 'prompt'], ['long', 'long'], ['before', 'prompt']]);
});
