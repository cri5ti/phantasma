// Which rejected cards a request is said to use.
import assert from 'node:assert/strict';
import { composeRequest, rejectedIn, type GenRef, type GenSpec } from '../../src/core/gen';
import type { BoardItem, Plan } from '../../src/core/types';
import { it } from '../each';
import { board, card, plan } from './board';

const no = { verdict: 'rejected' as const };
const pic = '![](ideas/a.png)';
/** the rejected cards a prompt written on board A uses; `off`: its files are not sent */
const uses = (p: { plan: Plan }, prompt: string, o: { selected?: string[]; off?: boolean } = {}) => {
  const x = composeRequest(prompt, { project: p, boardId: 'A', selected: o.selected ?? [] }, [], {});
  const refs = x.refs.map((r): GenRef => ({ ...r, role: o.off ? 'off' : 'reference' }));
  return rejectedIn(p, { refs, from: { board: 'A', cards: [], named: x.direct, used: x.usedCards } }).map((r) => r.card);
};
const on = (...cards: BoardItem[]) => plan([board('A', cards)]);

it('rejected: named, selected, and brought in by another card', () => {
  const p = on(card('m', '@maya', 'tall', no), card('s', '@shot', '@maya walks'), card('ok', '@look', 'grain', { verdict: 'approved' }));
  assert.deepEqual(uses(p, '@maya'), ['m']);
  assert.deepEqual(uses(p, '@card', { selected: ['m'] }), ['m']);
  assert.deepEqual(uses(p, '@shot'), ['m']);
  assert.deepEqual(uses(p, '@look'), []);
});
it('rejected: a file that is not sent does not count, words do', () => {
  assert.deepEqual(uses(on(card('m', '@maya', pic, no)), '@maya', { off: true }), []);
  assert.deepEqual(uses(on(card('m', '@maya', `tall ${pic}`, no)), '@maya', { off: true }), ['m']);
});
it('rejected: a file a rejected card made, used through another card', () => {
  const p = on(card('res', undefined, pic, { ...no, source: { job: 'j', model: 'm', at: '' } }), card('m', '@maya', pic));
  assert.deepEqual(uses(p, '@maya'), ['res']);
});
it('rejected: a voice, but not one of another board that is local only', () => {
  const spec: Pick<GenSpec, 'refs' | 'from' | 'voices'> = { refs: [], from: { board: 'A', cards: [] }, voices: { DANIEL: 'abc' } };
  const voice = board('B', [card('d', '@Daniel', 'voice_id: abc', no)]);
  assert.deepEqual(rejectedIn(plan([board('A', []), voice]), spec).map((r) => r.card), ['d']);
  assert.deepEqual(rejectedIn(plan([board('A', []), { ...voice, local: true }]), spec), []);
});
it('rejected: a request saved before it was noted what it used', () => {
  const p = on(card('m', '@maya', 'tall', no));
  assert.deepEqual(rejectedIn(p, { refs: [] }), []);
  assert.deepEqual(rejectedIn(p, { refs: [], from: { board: 'A', cards: [], named: [{ board: 'A', card: 'm' }] } }).map((r) => r.card), ['m']);
});
