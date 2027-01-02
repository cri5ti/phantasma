// The log of changed cards: what counts as a change, who made it, and how a run of them reads.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boardFiles } from '../../server/boardFiles';
import { planApi } from '../../server/planApi';
import { changedCards, changeOf, sinceOf, summarise, type CardChange } from '../../src/core/cardChanges';
import type { BoardItem } from '../../src/core/types';
import { it } from '../each';
import { board, card, plan } from './board';

const diff = (a: BoardItem[], b: BoardItem[], by: CardChange['by'] = 'person', at = 1) =>
  changedCards(plan([board('A', a)]), plan([board('A', b)])).map((c) => changeOf(c, by, at)).filter((e): e is CardChange => !!e);

it('changes: words, marks and pictures count; where a card is, and the folder of its picture, do not', () => {
  const c = card('c', 'one', 'text ![](ideas/a.png)');
  assert.deepEqual(diff([c], [{ ...c, x: 500, w: 300 }]), []);
  assert.deepEqual(diff([c], [{ ...c, text: 'text ![](boards/a/a.png)' }]), []);
  assert.deepEqual(diff([c], [c]), []);
  const [e] = diff([c], [{ ...c, title: 'two', verdict: 'rejected' }]);
  assert.deepEqual([e.what, e.was, e.now], ['changed', { title: 'one' }, { title: 'two', verdict: 'rejected' }]);
  assert.deepEqual(diff([], [c]).map((x) => x.what), ['added']);
  assert.deepEqual(diff([c], []).map((x) => [x.what, x.name]), [['removed', 'one']]);
});
it('changes: a verdict is the person\'s, whoever was at work', () => {
  const c = card('c', 'one');
  assert.equal(diff([c], [{ ...c, verdict: 'approved' }], 'agent')[0].by, 'person');
  assert.equal(diff([c], [{ ...c, title: 'x' }], 'agent')[0].by, 'agent');
  assert.equal(diff([c], [{ ...c, verdict: 'approved', verdictFrom: 'source' }], 'agent')[0].by, 'agent');
});
it('changes: several to a card read as one, and what came and went is left out', () => {
  const a = card('c', 'one'), b = { ...a, title: 'two' }, c = { ...b, verdict: 'rejected' as const };
  const log = [...diff([a], [b], 'agent', 1), ...diff([b], [c], 'person', 2)];
  assert.deepEqual(summarise(log).map((s) => [s.by, s.at, s.was, s.now]), [[['agent', 'person'], 2, { title: 'one' }, { title: 'two', verdict: 'rejected' }]]);
  assert.deepEqual(summarise([...diff([a], [b], 'person', 1), ...diff([b], [a], 'person', 2)]), []);
  assert.deepEqual(summarise([...diff([], [a], 'person', 1), ...diff([a], [], 'person', 2)]), []);
});
it('changes: since', () => {
  assert.equal(sinceOf('2h', 7200e3 + 5), 5);
  assert.equal(sinceOf('2026-01-31T14:00:00Z', 0), Date.UTC(2026, 0, 31, 14));
  assert.equal(sinceOf(1800000000000, 0), 1800000000000);
  assert.equal(sinceOf(undefined, 9), undefined);
  assert.throws(() => sinceOf('yesterday-ish', 0), /since is a time/);
});

it('changes: kept by the server, from a time on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phantasma-log-'));
  try {
    const api = planApi(dir);
    const call = async (method: string, q = '', body?: unknown) => { let out: any; await api({ method }, {}, new URL(`http://x/api/plan/changes${q}`), async () => body, (_r, code, b) => { out = { code, ...(b as object) }; }); return out; };
    assert.deepEqual((await call('GET')).changes, []);
    const e = (at: number) => ({ at, by: 'person', board: 'A', card: 'c', name: 'n', what: 'changed', was: {}, now: { title: String(at) } });
    await call('POST', '', { changes: [e(1), e(2), { junk: true }] });
    await call('POST', '', { changes: [e(3)] });
    fs.appendFileSync(path.join(dir, '_phantasma/card-log.jsonl'), 'half a li');
    const r = await call('GET', '?since=1');
    assert.deepEqual([r.changes.map((x: CardChange) => x.at), r.start], [[2, 3], 1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
it('filing: a card cut from a picture of another board does not make that picture a shared one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phantasma-file-'));
  try {
    fs.mkdirSync(path.join(dir, 'ideas'));
    for (const f of ['g', 'c']) fs.writeFileSync(path.join(dir, `ideas/${f}.png`), f);
    const p = plan([board('A', [card('g', undefined, '![](ideas/g.png)')]), board('B', [card('c', undefined, '![](ideas/c.png)', { derived: { src: 'ideas/g.png', board: 'A', card: 'g', box: [0, 0, 1, 1] } })])]);
    const { whole } = boardFiles(dir).save(p as any);
    assert.equal(whole.plan.boards[0].board[0].text, '![](boards/a/g.png)');
    assert.equal(whole.plan.boards[1].board[0].derived.src, 'boards/a/g.png'); // (it follows the file)
    assert.ok(fs.existsSync(path.join(dir, 'boards/a/g.png')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
