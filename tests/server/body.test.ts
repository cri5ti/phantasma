// What a page sends comes in pieces (64 KB or less), and a piece can end in the middle of a character: a project, a page of the script or a
// card's words must come out as they were sent.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { readBody } from '../../server/body';
import { scriptApi } from '../../server/scriptApi';
import { it } from '../each';

const WORDS = 'Scene 10 · 2:14 · 잠깐만, 잠깐만 · La notte è giovane · 😀';
/** the text in pieces of so many bytes: every character is cut somewhere */
const pieces = (text: string, size: number) => { const b = Buffer.from(text); return Readable.from(Array.from({ length: Math.ceil(b.length / size) }, (_, i) => b.subarray(i * size, (i + 1) * size))); };

it('server: a request keeps its letters, however it is cut', async () => {
  for (const size of [1, 2, 3, 5, 7, 1000]) assert.equal(await readBody(pieces(WORDS, size)), WORDS, `${size} bytes at a time`);
  assert.equal(await readBody(Readable.from([])), '');
});

it('server: a saved page of the script keeps its letters', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phantasma-body-'));
  try {
    const req = Object.assign(pieces(JSON.stringify({ index: {}, nodes: [{ id: 'one', stem: 'one', text: WORDS }] }), 5), { method: 'PUT' });
    let code = 0;
    await scriptApi(dir)(req, {}, new URL('http://x/api/script'), ((_res: unknown, c: number) => { code = c; }) as never);
    assert.equal(code, 200);
    assert.equal(fs.readFileSync(path.join(dir, 'script', 'fountain', 'one.fountain'), 'utf8'), WORDS);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
