// `it(name, …)`: a test that runs in one of the processes run.mjs started, whichever gets to it first.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const TAKEN = process.env.TEST_TAKEN, ONE = process.env.TEST_CASE, list: { name: string; run: () => void | Promise<void>; todo?: string }[] = [];
const mine = (name: string) => { if (!TAKEN) return true; try { fs.mkdirSync(path.join(TAKEN, encodeURIComponent(name))); return true; } catch { return false; } };
/** `todo`: known not to work yet, and why: it is run and said, and does not fail the whole */
export function it(name: string, run: () => void | Promise<void>, todo?: string) {
  if (ONE && !ONE.startsWith(`${name}#`)) return;
  if (list.some((t) => t.name === name)) throw new Error(`Two tests are called "${name}"`);
  if (!list.length) test('all', async (t) => {
    await new Promise(setImmediate); // (until every file has said its tests)
    for (const { name: n, run: go, todo: why } of list) if (mine(n)) { await t.test(n, why ? { todo: why } : {}, go); await new Promise(setImmediate); }
  });
  list.push({ name, run, todo });
}
/** where a test is in the list */
export const orderOf = (name: string) => list.findIndex((t) => t.name === name);
