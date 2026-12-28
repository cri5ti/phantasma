// Render a project from the command line: the same renderer and encoder as the editor's Render stage (src/render/), run
// in a headless Chrome on the project's render page (/p/<name>/render).
// usage:
//   npm run render -- <projectDir> [--preset final|draft|preview] [--from 30 --to 45] [--codec avc|hevc] [--mbps 24]
//                     [--out name.mp4]
//   npm run still  -- <projectDir> --at 62.5 [--out still.png]
// The file lands in <projectDir>/out/. Needs Chrome (or set MV_CHROME to a Chromium-based browser) and playwright-core.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectDir, flag, ROOT, WORK, MEDIA_FILE, PROJECT_FILE, projectFileIn } from './lib.mjs';
import { tool } from './settings.mjs';

const dir = projectDir();
const projectPath = projectFileIn(dir);
if (!fs.existsSync(projectPath)) throw new Error(`No ${PROJECT_FILE} in ${dir} — open it in the editor first (npm start, then the project)`);
const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
// the DAW stage feeds the video: its mix is bounced by the editor (on leaving the DAW stage)
if (project.daw?.toVideo && project.daw.tracks?.length && !fs.existsSync(path.join(dir, WORK, 'daw', 'mix.wav'))) {
  throw new Error(`The DAW mix hasn't been bounced yet — open the project in the editor (npm start), it mixes the DAW session on its own`);
}
{
  const media = JSON.parse(fs.readFileSync(path.join(dir, MEDIA_FILE), 'utf8')).media;
  const have = new Set(media.map((m) => m.id));
  const missing = [...project.layers, ...(project.comps ?? []).flatMap((c) => c.layers)].filter((l) => l.enabled && l.media && !have.has(l.media));
  if (missing.length) console.warn(`warning: ${missing.length} clip(s) use media that isn't downloaded: ${[...new Set(missing.map((l) => l.media))].join(', ')}`);
}

const still = !!flag('still');
const preset = String(flag('preset') ?? (flag('preview') ? 'preview' : flag('draft') ? 'draft' : 'final'));
if (!['final', 'draft', 'preview'].includes(preset)) throw new Error('--preset must be final, draft or preview');

// ---- a browser ----------------------------------------------------------------------------------------------------
let chromium;
try { ({ chromium } = await import('playwright-core')); } catch {
  throw new Error('playwright-core is missing: npm install (it is a dev dependency)');
}
const candidates = [
  tool('chrome', process.env.MV_CHROME), // Settings → Machine → Tools (else MV_CHROME); a bare name fails the check below
  process.platform === 'darwin' && '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  process.platform === 'win32' && path.join(process.env['PROGRAMFILES'] ?? 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe'),
  process.platform === 'win32' && path.join(process.env['LOCALAPPDATA'] ?? '', 'Google/Chrome/Application/chrome.exe'),
  process.platform === 'linux' && '/usr/bin/google-chrome',
  process.platform === 'linux' && '/usr/bin/chromium',
].filter(Boolean);
const exe = candidates.find((c) => fs.existsSync(c));
if (!exe) throw new Error('no Chrome found: install Google Chrome, or choose a Chromium-based browser in Settings → Machine → Tools');

// ---- the server (the project's folder is the projects root) -------------------------------------------------------
process.env.MV_ROOT = path.dirname(dir);
const { createServer } = await import('vite');
const server = await createServer({
  configFile: path.join(ROOT, 'vite.config.ts'),
  cacheDir: path.join(os.tmpdir(), 'phantasma-render-vite'),
  server: { port: 0, host: '127.0.0.1', strictPort: false, hmr: false },
  logLevel: 'error',
});
await server.listen();
const base = server.resolvedUrls?.local[0] ?? `http://127.0.0.1:${server.config.server.port}/`;

const args = ['--ignore-gpu-blocklist', '--enable-gpu', '--autoplay-policy=no-user-gesture-required'];
if (process.platform === 'darwin') args.push('--use-angle=metal');
const browser = await chromium.launch({ executablePath: exe, headless: true, args });
let code = 0;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('[page]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error('[page]', m.text()); });
  await page.goto(`${base}p/${encodeURIComponent(path.basename(dir))}/render`);
  await page.waitForFunction(() => window.__mv, null, { timeout: 120000 });
  const opts = still
    ? { preset, still: Number(flag('at') ?? 0), name: flag('out') ? path.basename(String(flag('out'))) : undefined }
    : {
        preset,
        from: flag('from') !== undefined ? Number(flag('from')) : undefined,
        to: flag('to') !== undefined ? Number(flag('to')) : undefined,
        codec: flag('codec') === 'hevc' ? 'hevc' : 'avc',
        mbps: flag('mbps') ? Number(flag('mbps')) : undefined,
        name: flag('out') ? path.basename(String(flag('out'))) : undefined,
      };
  console.log(`phase: rendering (${still ? 'still' : preset}) with ${path.basename(exe)}`);
  const t0 = Date.now();
  const run = page.evaluate((o) => window.__mv.export(o), opts);
  // progress (the editor's job panel reads lines like these)
  let last = '';
  const tick = setInterval(async () => {
    const p = await page.evaluate(() => window.__mv.progress).catch(() => null);
    if (!p) return;
    const line = p.phase === 'rendering' ? `Rendered ${p.done}/${p.total}${p.fps ? ` · ${p.fps.toFixed(1)} fps` : ''}` : `phase: ${p.phase}`;
    if (line !== last) { console.log(line); last = line; }
  }, 1000);
  const r = await run;
  clearInterval(tick);
  if (r.phase !== 'done') { console.error(`render ${r.phase}: ${r.error ?? ''}`); code = 1; }
  else {
    const secs = (Date.now() - t0) / 1000;
    if (r.summary) console.log(r.summary);
    console.log(`${r.total} frame(s) in ${secs.toFixed(0)}s (${(r.total / secs).toFixed(1)} fps)`);
    console.log(`\nwrote ${path.join(dir, r.out)}`);
  }
} catch (e) {
  console.error(String(e?.message ?? e));
  code = 1;
} finally {
  await browser.close().catch(() => undefined);
  await server.close().catch(() => undefined);
}
process.exit(code);
