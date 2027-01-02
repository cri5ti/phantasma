// What the boards' check finds, and what it leaves alone.
import assert from 'node:assert/strict';
import { checkBoards } from '../../src/core/boardCheck';
import { namesOf } from '../../src/core/planNames';
import type { Plan } from '../../src/core/types';
import { it } from '../each';
import { board, card, frame, plan, ref } from './board';

/** the bad references that warn, by card */
const bad = (p: { plan: Plan }, id = 'A') => Object.fromEntries((checkBoards(p, namesOf(p), []).get(id) ?? []).filter((i) => i.open.length).map((i) => [i.card.id, i.open.map((b) => b.ref)]));

it('check: names nobody has, each once; what is fine is left alone', () => {
  const p = plan([board('A', [card('m', '@maya'), card('ok', 'Fine', '@maya, `@code`, me@mail.com, @Image1 ![](ideas/a.png) [[Fine]]'), card('no', 'No', '@ghost and @Ghost, @Image2')])]);
  assert.deepEqual(bad(p), { no: ['@ghost', '@Image2'] });
});
it('check: ambiguous names, titles of no card, and references and blocks whose original is gone', () => {
  const p = plan([board('A', [card('a', '@maya'), card('b', '@maya'), card('c', 'C', 'with @maya'), card('d', 'D', '[[Barn]] [[c]]'), ref('r', 'A', 'gone'), ref('fine', 'A', 'd'),
    frame('blk', [], { ref: { board: 'timeline', id: 'gone' } })])]);
  assert.deepEqual(bad(p), { c: ['@maya'], d: ['[[Barn]]'], r: ['reference'], blk: ['block'] });
});
it('check: a request to a skill may say @card and the song’s own words', () => {
  const p = plan([board('A', [card('s', 'S', '/ai about @card and @lyrics, @ghost'), card('t', 'T', 'about @lyrics')])]);
  assert.deepEqual(bad(p), { s: ['@ghost'], t: ['@lyrics'] });
});
it('check: marking a board local only shows who was using it', () => {
  const p = plan([board('Rejected', [card('m', '@maya'), card('own', 'Own', '@maya')], { global: true }), board('A', [card('x', 'X', '@maya')])]);
  assert.deepEqual(bad(p), {});
  p.plan.boards[0] = { ...p.plan.boards[0], global: undefined, local: true };
  assert.deepEqual(bad(p), { x: ['@maya'] }); assert.deepEqual(bad(p, 'Rejected'), {});
});
it('check: a dismissed reference does not warn, a new one on the same card does', () => {
  const p = plan([board('A', [card('x', 'X', '@Ghost', { refsOk: ['@ghost'] })])]);
  assert.deepEqual(bad(p), {});
  assert.deepEqual(checkBoards(p, namesOf(p), []).get('A')![0].dismissed.map((b) => b.ref), ['@Ghost']);
  p.plan.boards[0].board[0] = card('x', 'X', '@Ghost @new', { refsOk: ['@ghost'] });
  assert.deepEqual(bad(p), { x: ['@new'] });
});
it('check: names and titles of a rejected card, except on results and on cards rejected themselves', () => {
  const cards = [card('m', '@maya', 'tall', { verdict: 'rejected' }), card('b', 'Barn', 'old', { verdict: 'rejected' }), card('x', 'X', '@maya at the [[barn]]'),
    card('res', 'R', '@maya ![](ideas/a.png)', { source: { job: 'j', model: 'm', at: '' } }), card('no', 'No', '@maya', { verdict: 'rejected' })];
  const p = plan([board('A', cards)]);
  assert.deepEqual(bad(p), { x: ['@maya', '[[barn]]'] });
  cards[2] = card('x', 'X', '@maya', { refsOk: ['rejected:@maya'] });
  assert.deepEqual(bad(plan([board('A', cards)])), {});
});
