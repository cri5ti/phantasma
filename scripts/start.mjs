// Start phantasma: one server for every project folder under a root directory. Open the printed address for the
// project manager; each project's editor is at /p/<folder name>/ on the same address.
// usage: npm start -- [rootDir] [--port 5170] [--https-port 5171 | --no-https]
//   rootDir defaults to $MV_ROOT, else the folder that contains this repo (so sibling song folders show up).
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { ROOT, flag } from './lib.mjs';
import { startHttps } from './https.mjs';

const argv = process.argv.slice(2);
const arg = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && ['--port', '--https-port'].includes(argv[i - 1])));
const base = path.resolve(arg ?? process.env.MV_ROOT ?? path.dirname(ROOT));
if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) throw new Error(`Projects folder not found: ${base}`);
process.env.MV_ROOT = base;
if (flag('port')) process.env.MV_PORT = String(flag('port'));

const server = await createServer({ configFile: path.join(ROOT, 'vite.config.ts') });
await server.listen();
console.log(`\n  phantasma   ${server.resolvedUrls?.local[0] ?? `http://localhost:${server.config.server.port}/`}`);
for (const u of server.resolvedUrls?.network ?? []) console.log(`  network     ${u}`);
console.log(`  projects    ${base}`);

// the same server again over https (browsers on other machines need a secure page for video decode and export)
let tls = null;
if (!flag('no-https') && process.env.MV_HTTPS !== '0') {
  const httpPort = server.config.server.port;
  const port = Number(flag('https-port') || process.env.MV_HTTPS_PORT) || httpPort + 1;
  try {
    const h = await startHttps(port, httpPort);
    tls = h.server;
    console.log(`  https       ${h.urls[0]}   (self-signed certificate: the browser asks once)`);
    for (const u of h.urls.slice(1)) console.log(`              ${u}`);
  } catch (e) {
    console.log(`  https       off: ${e.message}`);
  }
}
console.log('');

let stopping = false;
const stop = async () => {
  if (stopping) return process.exit(1); // a second Ctrl+C: don't wait
  stopping = true;
  globalThis.__mvShutdown?.(); // renders and jobs (set up by vite.config.ts)
  tls?.close();
  tls?.closeAllConnections?.();
  await server.close().catch(() => {});
  process.exit(0);
};
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, stop);
