// What is new to the person on a card, and how a correction to its words reads.
import assert from 'node:assert/strict';
import { newsAfter, readNews, type CardNews } from '../../src/core/boardNews';
import { diffText, REWRITE, shortDiff } from '../../src/core/textDiff';
import type { BoardItem } from '../../src/core/types';
import { it } from '../each';
import { card, frame } from './board';

const a = card('c', '@clip', 'The camera pushes in on her hands.');
const turn = (had: CardNews | undefined, was: BoardItem | undefined, now: BoardItem | undefined, by: 'person' | 'agent' | 'app' = 'agent', why?: string) => newsAfter(had, { was, now }, by, 5, why);

it('news: an agent\'s new card and changed words are new; where the card is, is not', () => {
  assert.deepEqual(turn(undefined, undefined, a), { at: 5, what: 'added' });
  assert.deepEqual(turn(undefined, a, { ...a, text: 'The camera is fixed.' }, 'agent', 'your note: fixed camera'), { at: 5, what: 'changed', was: { text: a.text }, why: 'your note: fixed camera' });
  assert.equal(turn(undefined, a, { ...a, x: 400, w: 300 }), undefined);
  assert.equal(turn(undefined, undefined, frame('F', [])), undefined);
  assert.deepEqual(turn(undefined, a, { ...a, meta: { lens: '85 mm' } })!.was, { meta: '' });
});
it('news: several changes keep the words the person last saw; back to those, nothing is new', () => {
  const b = { ...a, text: 'two' }, c = { ...b, text: 'three', title: '@x' };
  const n = turn(turn(undefined, a, b, 'agent', 'why'), b, c)!;
  assert.deepEqual([n.was, n.why], [{ text: a.text, title: '@clip' }, 'why']);
  assert.equal(turn(n, c, a), undefined);
  assert.equal(turn(turn(undefined, undefined, a), a, b)!.what, 'added');
});
it('news: what the person writes or judges they have seen; moving it, not', () => {
  const n: CardNews = { at: 1, what: 'changed', was: { text: 'x' } };
  assert.equal(turn(n, a, { ...a, text: 'mine' }, 'person'), undefined);
  assert.equal(turn(n, a, { ...a, verdict: 'approved' }, 'person'), undefined);
  assert.equal(turn(n, a, { ...a, x: 90 }, 'person'), n);
  assert.equal(turn(n, a, undefined, 'person'), undefined);
});
it('news: a result that arrived', () => {
  const waits = card('r', undefined, '', { gen: { job: 'j' } as BoardItem['gen'] }), there = card('r', undefined, '![](a/r.mp4)', { source: { model: 'm', at: '1', job: 'j' } });
  assert.equal(turn(undefined, undefined, waits), undefined);
  assert.deepEqual(turn(undefined, waits, there, 'app'), { at: 5, what: 'result' });
  assert.equal(turn(undefined, there, { ...there, text: '![](b/r.mp4)' }, 'app'), undefined);
  assert.equal(turn(undefined, there, { ...there, takes: [{ src: 'a', media: 'm' }] }, 'app'), undefined);
});
it('news: what was stored is read, and nothing else', () => {
  const ok = { A: { c: { at: 1, what: 'changed', was: { text: 'x' } } } };
  assert.deepEqual(readNews(ok), ok);
  assert.deepEqual(readNews({ A: { c: { at: 'x' }, d: null, e: { at: 1, what: '?' } }, B: 3 }), {});
  assert.deepEqual(readNews(null), {});
});

const show = (x: string, y: string) => diffText(x, y).segs.map((s) => (s.t === 'same' ? s.v : `${s.t === 'add' ? '+' : '-'}[${s.v.trim()}]`)).join('').replace(/\s+/g, ' ');
it('diff: words taken out and put in, where they are', () => {
  assert.equal(show('The camera pushes in on her hands.', 'The camera is fixed on her hands.'), 'The camera -[pushes in]+[is fixed]on her hands.');
  assert.equal(show('one two', 'one two three'), 'one two +[three]');
  assert.equal(show('same', 'same'), 'same');
  assert.equal(show('', 'new words'), '+[new words]');
});
it('diff: put together again, both texts are there', () => {
  const words = ['red', 'green', 'a', 'of', 'the', 'light', '\n', 'camera', 'slow'];
  let s = 7;
  const r = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return s % n; };
  const text = (n: number) => Array.from({ length: n }, () => words[r(words.length)]).join(' ').replace(/ ?\n ?/g, '\n');
  for (let i = 0; i < 300; i++) {
    const x = text(r(40)), y = text(r(40)), d = diffText(x, y).segs, norm = (t: string) => t.replace(/[^\S\n]+/g, ' ').trim();
    assert.equal(norm(d.filter((q) => q.t !== 'del').map((q) => q.v).join('')), norm(y));
    assert.equal(norm(d.filter((q) => q.t !== 'add').map((q) => q.v).join('')).replace(/\s/g, ''), norm(x).replace(/\s/g, ''));
  }
});
it('diff: a rewrite is told from a correction, and long stretches are cut', () => {
  const long = Array.from({ length: 200 }, (_, i) => `w${i}`).join(' ');
  const d = diffText(long, long.replace('w100 ', 'changed '));
  assert.ok(d.alike > 0.95);
  const cut = shortDiff(d.segs);
  assert.equal(cut[0].v.trim(), `… ${Array.from({ length: 9 }, (_, i) => `w${91 + i}`).join(' ')}`);
  assert.ok(cut.map((s) => s.v).join('').length < 120);
  assert.ok(diffText('a slow walk along the platform', 'her shoes stop beside the yellow line').alike < REWRITE);
});
