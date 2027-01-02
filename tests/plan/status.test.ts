// The marks of cards and frames: what one more press makes of to do / done, and what can be approved or rejected.
import assert from 'node:assert/strict';
import { canJudge, inRejected } from '../../src/core/gen';
import { nextStatus, statusOf } from '../../src/core/plan';
import { it } from '../each';
import { card, frame, ref } from './board';

it('status: none, to do, done, none', () => {
  assert.equal(nextStatus([undefined]), 'todo');
  assert.equal(nextStatus(['todo']), 'done');
  assert.equal(nextStatus(['done']), undefined);
});
it('status: several move together, from the one least far along', () => {
  assert.equal(nextStatus([undefined, 'todo', 'done']), 'todo');
  assert.equal(nextStatus(['done', 'todo']), 'done');
  assert.equal(nextStatus(['done', 'done']), undefined);
});
it('status: a value that is not one counts as none', () => {
  assert.equal(statusOf(card('a', 'A', undefined, { status: 'later' as never })), undefined);
  assert.equal(statusOf(card('a', 'A', undefined, { status: 'done' })), 'done');
});
it('verdict: cards, frames and groups can have one; a reference, a request and a generation on its way cannot', () => {
  assert.ok([card('a'), frame('f', []), card('g', 'G', undefined, { kind: 'group', members: [] })].every(canJudge));
  assert.ok(![ref('r', 'b', 'a'), card('p', 'P', undefined, { proposal: {} as never }), card('n', 'N', undefined, { gen: {} as never })].some(canJudge));
});
it('verdict: a rejected frame turns down all that is in it, however deep, and nothing else', () => {
  const cards = [card('a'), card('b'), card('c'), card('out'), card('no', 'No', undefined, { verdict: 'rejected' }), card('g', 'G', undefined, { kind: 'group', members: ['c'] }), frame('in', ['b', 'g']), frame('f', ['a', 'in'], { verdict: 'rejected' }), frame('ok', ['out'], { verdict: 'approved' })];
  assert.deepEqual([...inRejected(cards)].sort(), ['a', 'b', 'c', 'g', 'in']);
});
