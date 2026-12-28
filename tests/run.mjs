// npm test: runs tests/**/*.test.ts with node's own test runner. Several processes take the tests from one list, so it is done in about a minute.
//   npm test                         all of it
//   npm test -- rooms                only the files whose name has "rooms"
//   npm test -- --cases 10           ten times as many random cases in each family
//   npm test -- --case "rooms/a desk#13"   one case of one family, with all that came of it (as a failure prints it)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), t0 = Date.now();
const take = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1] ?? ''; };
const cases = take('--cases'), one = take('--case'), names = args.filter((a) => !a.startsWith('--'));
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(path.join(d, f.name)) : f.name.endsWith('.test.ts') ? [path.join(d, f.name)] : []));
const files = walk(here).filter((f) => !names.length || names.some((n) => path.relative(here, f).includes(n))).sort().reverse(); // (the slow ones, with several pictures, first)
if (!files.length) { console.error(`No test file is called ${names.join(' or ')}`); process.exit(2); }

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'phantasma-test-'));
process.on('exit', () => fs.rmSync(out, { recursive: true, force: true }));
// (esbuild comes with vite)
const esbuild = await import(pathToFileURL(createRequire(createRequire(import.meta.url).resolve('vite/package.json')).resolve('esbuild')).href);
await (esbuild.build ?? esbuild.default.build)({ stdin: { contents: files.map((f) => `import ${JSON.stringify(f)};`).join('\n'), resolveDir: here }, outfile: path.join(out, 'all.mjs'), bundle: true, platform: 'node', format: 'esm', sourcemap: 'inline', logLevel: 'error' });
// each process has all the tests and does those no other has taken yet (each.ts); some of the processor is left to the person at the computer
const some = one ? 1 : Math.max(1, Math.min(10, os.availableParallelism() - 2)), taken = path.join(out, 'taken'), table = path.join(out, 'families.jsonl');
fs.mkdirSync(taken);
const parts = Array.from({ length: some }, (_, i) => { const f = path.join(out, `part-${i + 1}.mjs`); fs.writeFileSync(f, "import './all.mjs';\n"); return f; });
const env = { ...process.env, TEST_TAKEN: taken, TEST_TABLE: table, ...(cases ? { TEST_CASES: cases } : {}), ...(one ? { TEST_CASE: one } : {}) };
const run = spawn(process.execPath, ['--enable-source-maps', '--test', `--test-concurrency=${some}`, `--test-reporter=${pathToFileURL(path.join(here, 'report.mjs')).href}`, ...parts], { stdio: 'inherit', env });
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { run.kill('SIGTERM'); process.exit(130); }); // (stopped: so are the others)
run.on('exit', (code) => {
  if (!one && fs.existsSync(table)) {
    const rows = fs.readFileSync(table, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).sort((a, b) => a.order - b.order), w = Math.max(...rows.map((r) => r.name.length));
    const n = (v) => (v === null ? '–' : v.toFixed(v < 10 ? 1 : 0)).padStart(6);
    console.log(`\nHow far the solved scenes are from the true ones: % of the scene's size, and of the lens (half of the cases are better than "mid", nine in ten better than "90%").\nσ: how large the lens errors are beside what the slip of the hand must lead to: 1 when nothing better can be made of the marks\n\n  ${'family'.padEnd(w)}  cases  wrong │ place: mid    90%  worst │ lens: mid    90%    σ │ ms: mid  worst`);
    for (const r of rows) console.log(`  ${r.name.padEnd(w)}  ${String(r.cases).padStart(5)}  ${String(r.bad || '·').padStart(5)} │     ${n(r.off[0])} ${n(r.off[1])} ${n(r.off[2])} │    ${n(r.lens[0])} ${n(r.lens[1])}  ${r.odds ? r.odds.toFixed(1).padStart(3) : '  –'} │ ${n(r.ms[0])} ${n(r.ms[1])}`);
    console.log(`\n  ${rows.reduce((a, r) => a + r.cases, 0)} made-up scenes, ${rows.reduce((a, r) => a + r.bad, 0)} wrong; ${((Date.now() - t0) / 1000).toFixed(0)} s\n`);
  }
  process.exit(code ?? 1);
});
