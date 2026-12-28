// How a run is printed: a line for each test that is well, what went wrong in full for the others, and the sums.
const bold = (s) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);
export default async function* report(events) {
  let good = 0, todo = 0;
  const failed = [];
  for await (const { type, data: d } of events) {
    if (type === 'test:stdout') { yield d.message; continue; }
    if (type === 'test:stderr') { if (!/ExperimentalWarning|--trace-warnings/.test(d.message)) yield d.message; continue; }
    if ((type !== 'test:pass' && type !== 'test:fail') || d.skip !== undefined) continue;
    const inner = d.details.error?.cause ?? d.details.error;
    if (d.nesting === 0) { if (type === 'test:fail' && d.details.error?.failureType !== 'subtestsFailed') { failed.push(d.name); yield `✖ ${d.name}: ${inner?.stack ?? inner}\n`; } continue; } // (a process as a whole: only when it broke)
    const s = `${(d.details.duration_ms / 1000).toFixed(1)} s`;
    if (type === 'test:pass') { good++; yield `✔ ${d.name} (${s})\n`; continue; }
    if (d.todo !== undefined) { todo++; yield `◦ ${d.name}: known not to work yet${typeof d.todo === 'string' ? ` (${d.todo})` : ''}\n`; continue; }
    failed.push(d.name);
    const known = inner?.code === 'ERR_ASSERTION', at = String(inner?.stack ?? '').split('\n').filter((l) => /^\s+at .*tests\//.test(l) && !/node_modules/.test(l)).slice(0, 2).join('\n');
    yield `${bold(`✖ ${d.name}`)} (${s})\n${known ? `${String(inner.message).split('\n').map((l) => `    ${l}`).join('\n')}\n${at}` : `    ${String(inner?.stack ?? inner).split('\n').slice(0, 5).join('\n    ')}`}\n`;
  }
  yield `\n${good} ${good === 1 ? 'test is' : 'tests are'} well${todo ? `, ${todo} known not to work yet` : ''}${failed.length ? bold(`, ${failed.length} failed:\n${failed.map((n) => `  ✖ ${n}`).join('\n')}`) : ''}\n`;
}
