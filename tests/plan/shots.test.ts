// Judging single shots of a grid, and what cards cut out of a picture take over.
import assert from 'node:assert/strict';
import { awaitsVerdict, badRoles, generatedFiles, type GenRef } from '../../src/core/gen';
import { cardFiles, withAlt, withImages } from '../../src/core/plan';
import { fracBox, handedDown, passOn, sameBox, shotMark, shotsText, withShot } from '../../src/core/shots';
import type { BoardItem, FracBox } from '../../src/core/types';
import { it } from '../each';
import { board, card, plan } from './board';

const GRID = 'boards/a/grid.png';
/** cell n (from 1) of a 3 × 3 grid, a little trimmed */
const cell = (n: number, trim = 0.01): FracBox => [((n - 1) % 3) / 3 + trim, Math.floor((n - 1) / 3) / 3 + trim, 1 / 3 - 2 * trim, 1 / 3 - 2 * trim];
const at = (n: number) => ({ src: GRID, box: cell(n), n, rows: 3, cols: 3 });
const made = { source: { job: 'j1', model: 'm', at: '' } };
const grid = (more: Partial<BoardItem> = {}) => card('g', undefined, `![](${GRID})`, { ...made, ...more });
const crop = (id: string, n: number, more: Partial<BoardItem> = {}) => card(id, undefined, `![](boards/a/${id}.png)`, { derived: { src: GRID, board: 'A', card: 'g', box: cell(n, 0.02), job: 'j1' }, ...more });

it('shots: a mark is found again on a slightly different cut, not on its neighbour', () => {
  const b = { shots: withShot({}, at(5), { verdict: 'approved' }) };
  assert.equal(shotMark(b, GRID, cell(5, 0.03))?.verdict, 'approved');
  assert.equal(shotMark(b, GRID, cell(6)), undefined);
  assert.equal(shotMark(b, 'other.png', cell(5)), undefined);
  assert.ok(sameBox(cell(1), fracBox({ x: 10, y: 10, w: 313, h: 313 }, 1000, 1000)));
});
it('shots: verdict and note are kept apart, and a mark with neither goes', () => {
  let s = withShot({}, at(2), { verdict: 'rejected' });
  s = withShot({ shots: s }, at(2), { note: ' the hands ' });
  assert.deepEqual(s!.map((x) => [x.n, x.verdict, x.note]), [[2, 'rejected', 'the hands']]);
  s = withShot({ shots: s }, at(2), { verdict: null });
  assert.equal(s![0].note, 'the hands');
  assert.equal(withShot({ shots: s }, at(2), { note: '' }), undefined);
});
it('shots: counting the grid another way drops the marks of the wrong count', () => {
  const s = withShot({}, at(2), { verdict: 'rejected' });
  const next = withShot({ shots: s }, { src: GRID, box: [0, 0, 0.5, 0.5], n: 1, rows: 2, cols: 2 }, { verdict: 'approved' });
  assert.deepEqual(next!.map((x) => [x.rows, x.n]), [[2, 1]]);
});
it('shots: in words', () => {
  let s = withShot({}, at(4), { verdict: 'approved' });
  s = withShot({ shots: s }, at(1), { verdict: 'approved' });
  s = withShot({ shots: s }, at(2), { verdict: 'rejected', note: 'hands' });
  assert.equal(shotsText({ shots: s }), 'shots of the 3×3 grid, counted row by row: 1, 4 APPROVED; 2 REJECTED "hands"');
  assert.equal(shotsText({}), '');
});
it('cut cards: the shot\'s verdict wins over the picture\'s, own ones stay', () => {
  const g = grid({ verdict: 'rejected', shots: withShot({}, at(1), { verdict: 'approved' }) });
  const p = plan([board('A', [g]), board('B', [crop('c1', 1), crop('c2', 2), crop('mine', 3, { verdict: 'approved' })])]);
  passOn(p.plan, ['g']);
  const v = Object.fromEntries(p.plan.boards[1].board.map((c) => [c.id, [c.verdict, c.verdictFrom]]));
  assert.deepEqual(v, { c1: ['approved', 'source'], c2: ['rejected', 'source'], mine: ['approved', undefined] });
  delete g.verdict; delete g.shots;
  passOn(p.plan, ['g']);
  assert.deepEqual(p.plan.boards[1].board.map((c) => c.verdict), [undefined, undefined, 'approved']);
});
it('cut cards: a cut of a cut follows, and one whose source moved under a new id is found by its picture', () => {
  const g = { ...grid({ verdict: 'approved' }), id: 'moved' };
  const c = crop('c1', 1);
  const cc = card('c2', undefined, '![](x.png)', { derived: { src: 'boards/a/c1.png', board: 'A', card: 'c1', box: [0.1, 0.1, 0.5, 0.5], job: 'j1' } });
  const p = plan([board('A', [g, c, cc])]);
  passOn(p.plan, ['moved']);
  assert.deepEqual([c.verdict, cc.verdict], ['approved', 'approved']);
});
it('cut cards: part of a shot takes its verdict, a cut across two shots does not', () => {
  const g = grid({ shots: withShot({}, at(1), { verdict: 'approved' }) });
  assert.equal(handedDown(g, { src: GRID, box: [0.05, 0.05, 0.1, 0.1] }), 'approved');
  assert.equal(handedDown(g, { src: GRID, box: [0.01, 0.01, 0.65, 0.3] }), undefined);
});
it('cut cards: count as generated, and only the grid waits for a verdict', () => {
  assert.equal(generatedFiles(crop('c', 1)).length, 1);
  assert.equal(generatedFiles(crop('c', 1, { derived: { src: 'photo.png', board: 'A', card: 'g', box: cell(1) } })).length, 0);
  assert.equal(awaitsVerdict(crop('c', 1), []), false);
  assert.equal(awaitsVerdict(grid(), []), true);
  assert.equal(awaitsVerdict(grid({ shots: withShot({}, at(1), { verdict: 'approved' }) }), []), false);
});

it('pictures: a path with spaces or brackets is a picture', () => {
  const files = (t: string) => cardFiles({ text: t });
  assert.deepEqual(files('![a man](media/scene 2/wide shot.png) and ![](media/a (1).png)'), ['media/scene 2/wide shot.png', 'media/a (1).png']);
  assert.deepEqual(files('![x](ideas/a.png)![y](ideas/b.png) (see this. ok)'), ['ideas/a.png', 'ideas/b.png']);
  assert.deepEqual(files('![x](https://a.b/c?d=1)'), ['https://a.b/c?d=1']);
  assert.deepEqual(files('![x](data:image/png;base64,AAAA)'), ['data:image/png;base64,AAAA']);
  assert.deepEqual(files('![x](not a picture) ![x]( a.png)'), []);
  const c = { text: 'words\n![a](media/scene 2/b.png)' };
  assert.equal(withImages(c, ['media/scene 2/b.png']).text, c.text);
  assert.equal(withAlt(c, 'media/scene 2/b.png', 'new')!.text, 'words\n![new](media/scene 2/b.png)');
});
it('pictures: a very long line is read at once', () => {
  const t0 = performance.now();
  cardFiles({ text: `![x](${'a('.repeat(40000)}` });
  cardFiles({ text: `![x](data:image/png;base64,${'A'.repeat(2_000_000)})` });
  assert.ok(performance.now() - t0 < 1500, `${performance.now() - t0} ms`);
});

it('roles: a path that is not in the request, and a use the model does not take, are errors', () => {
  const refs: GenRef[] = [{ src: 'media/scene 2/a.png', from: '@shot', role: 'reference' }];
  const slots = [{ role: 'reference', media: 'image', max: 4 }] as Parameters<typeof badRoles>[2];
  assert.match(badRoles([['ideas/a.png', 'first_frame']], refs, slots, 'm')!, /"ideas\/a\.png".*media\/scene 2\/a\.png \(from @shot\)/s);
  assert.match(badRoles([['media/scene 2/a.png', 'first_frame']], refs, slots, 'm')!, /m does not take .* as first_frame .*reference/);
  assert.equal(badRoles([['media/scene 2/a.png', 'reference']], refs, slots, 'm'), undefined);
  assert.equal(badRoles([], refs, slots, 'm'), undefined);
});
