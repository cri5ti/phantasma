// The to do / done mark of cards and frames: what one more press makes of them.
import assert from 'node:assert/strict';
import { nextStatus, statusOf } from '../../src/core/plan';
import { it } from '../each';
import { card } from './board';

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
