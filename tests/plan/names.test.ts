// Which card an `@name` stands for, from where: frames, pages, global and local only boards, reference cards.
import assert from 'node:assert/strict';
import { expandPrompt, voiceCards } from '../../src/core/gen';
import { namesOf } from '../../src/core/planNames';
import { join, split } from '../../server/boardFiles';
import { it } from '../each';
import { at, board, card, frame, plan, ref } from './board';

it('names: the nearest card of the name wins, from the frame outwards', () => {
  const p = plan([board('A', [card('far', '@maya'), card('near', '@Maya'), frame('F', ['near', 'w', 'G']), card('w'), frame('G', ['in']), card('in')])]);
  assert.equal(at(p, 'maya', { board: 'A', card: 'w' }), 'near');
  assert.equal(at(p, 'MAYA', { board: 'A', card: 'in' }), 'near', 'from a frame in the frame');
  assert.equal(at(p, 'maya', { board: 'A' }), 'far', 'on the board itself, its own card comes before one in a frame');
  assert.equal(at(p, 'nobody', { board: 'A' }), undefined);
});
it('names: two at the same step are ambiguous', () => {
  const p = plan([board('A', [card('a', '@maya'), card('b', '@maya')])]);
  assert.equal(at(p, 'maya', { board: 'A' }), 'ambiguous');
});

/** board A with the page P on it, and the page Q on P; B beside them */
const tree = (a = {}, pg = {}) => plan([
  board('A', [card('maya', '@maya'), card('opens', 'P', undefined, { page: 'P' })], a),
  board('P', [card('leo', '@leo'), card('deeper', 'Q', undefined, { page: 'Q' })], { nested: true, ...pg }),
  board('Q', [card('q')], { nested: true }), board('B', [card('b')]),
]);
it('names: a page sees those of the pages above it, not the other way round, and other boards see none', () => {
  const p = tree();
  for (const b of ['A', 'P', 'Q']) assert.equal(at(p, 'maya', { board: b }), 'maya', b);
  assert.equal(at(p, 'leo', { board: 'Q' }), 'leo');
  assert.equal(at(p, 'leo', { board: 'A' }), undefined);
  assert.equal(at(p, 'maya', { board: 'B' }), undefined);
  assert.match(namesOf(p).missing('maya'), /“A”, where “Global references” is off/);
});
it('names: a global board is seen from everywhere, after what is nearer; its pages are not', () => {
  const p = tree({ global: true });
  assert.equal(at(p, 'maya', { board: 'B' }), 'maya');
  assert.equal(at(p, 'leo', { board: 'B' }), undefined);
  p.plan.boards[3].board.push(card('own', '@maya'));
  assert.equal(at(p, 'maya', { board: 'B' }), 'own');
});

it('local only: seen on the board, in its frames too, and nowhere else', () => {
  const p = tree({ local: true });
  p.plan.boards[0].board.push(frame('F', ['w']), card('w'));
  assert.equal(at(p, 'maya', { board: 'A' }), 'maya');
  assert.equal(at(p, 'maya', { board: 'A', card: 'w' }), 'maya');
  for (const b of ['P', 'Q', 'B']) assert.equal(at(p, 'maya', { board: b }), undefined, b);
  assert.deepEqual(namesOf(p).visible({ board: 'Q' }), ['leo'], 'not offered either, while the page between still is');
  assert.match(namesOf(p).missing('maya'), /“A”, which is “Local only”/);
});
it('local only: wins over global, should a file say both', () => {
  assert.equal(at(tree({ local: true, global: true }), 'maya', { board: 'B' }), undefined);
});
it('local only: a page can be, and the board above still shares its own', () => {
  const p = tree({}, { local: true });
  assert.equal(at(p, 'leo', { board: 'P' }), 'leo');
  assert.equal(at(p, 'leo', { board: 'Q' }), undefined);
  assert.equal(at(p, 'maya', { board: 'Q' }), 'maya');
});
it('local only: its card neither hides nor clashes with one of the same name', () => {
  const p = plan([board('Rejected', [card('old', '@maya')], { local: true }), board('Cast', [card('new', '@maya')], { global: true }), board('B', [])]);
  assert.equal(at(p, 'maya', { board: 'B' }), 'new');
  assert.equal(at(p, 'maya', { board: 'Rejected' }), 'old');
  // the page of a local board goes on to what is global
  p.plan.boards[0].board.push(card('opens', 'P', undefined, { page: 'P' })); p.plan.boards.push(board('P', [], { nested: true }));
  assert.equal(at(p, 'maya', { board: 'P' }), 'new');
});
it('local only: the main board can be', () => {
  const p = plan([board('B', []), board('P', [], { nested: true })], { main: { board: [card('maya', '@maya'), card('opens', 'P', undefined, { page: 'P' })] }, mainLocal: true });
  assert.equal(at(p, 'maya', { board: 'main' }), 'maya');
  assert.equal(at(p, 'maya', { board: 'P' }), undefined);
});

it('reference cards: the name is seen where the reference is, unless the card or the reference is on a local only board', () => {
  const of = (home: object, here: object) => plan([board('Home', [card('maya', '@maya')], home), board('Here', [ref('r', 'Home', 'maya'), card('opens', 'P', undefined, { page: 'P' })], here), board('P', [], { nested: true })]);
  assert.equal(at(of({}, {}), 'maya', { board: 'Here' }), 'maya');
  assert.equal(at(of({}, {}), 'maya', { board: 'P' }), 'maya');
  assert.equal(at(of({ local: true }, {}), 'maya', { board: 'Here' }), undefined, 'a rejected card is not named through an old reference');
  assert.equal(at(of({}, { local: true }), 'maya', { board: 'Here' }), 'maya');
  assert.equal(at(of({}, { local: true }), 'maya', { board: 'P' }), undefined);
});

it('prompts: a name on a local only board brings nothing in and is reported', () => {
  const make = (more: object) => plan([board('Rejected', [card('maya', '@maya', 'red coat ![](ideas/maya.png)')], more), board('B', [card('shot', 'Shot', 'x')])]);
  const go = (p: ReturnType<typeof make>) => expandPrompt('portrait of @maya', { project: p, boardId: 'B', selected: [] });
  const shared = go(make({ global: true })), kept = go(make({ local: true }));
  assert.deepEqual(shared.refs.map((r) => r.src), ['ideas/maya.png']); assert.equal(shared.invalid.length, 0);
  assert.deepEqual(kept.refs, []); assert.deepEqual(kept.invalid.map((i) => i.token), ['@maya']);
});
it('voices: those of a local only board are used on it alone', () => {
  const p = plan([board('Rejected', [card('v', '@dan', 'voice_id: abc123')], { local: true }), board('B', [])]);
  assert.deepEqual(voiceCards(p, 'B'), {});
  assert.deepEqual(voiceCards(p, 'Rejected'), { DAN: 'abc123' });
});
it('files: local only is kept with the board, the main one too', () => {
  const p = { ...plan([board('R', [card('a')], { local: true })], { main: { board: [card('m')] }, mainLocal: true }) };
  const { rest, boards } = split(p);
  assert.equal(boards.get('main')!.local, true); assert.equal(rest.plan.mainLocal, undefined);
  const back = join(rest, boards);
  assert.equal(back.plan.mainLocal, true); assert.equal(back.plan.boards[0].local, true);
});
