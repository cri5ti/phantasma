// A picture of an HTML animation, from the command line: the same capture the renderer uses (server/htmlCapture.ts).
// usage:
//   npm run html -- <projectDir> <file> [--t 3.2] [--crop x,y,w,h] [--dpr 2] [--out still.png]
//   npm run html -- <projectDir> <file> --info
// <file> is the project's (html/login.html) or the library's (@/name.html). Without --crop the whole page; without --dpr 1.
// The picture is written to <projectDir>/out/ (or --out), and its size says what density it was taken at.
import fs from 'node:fs';
import path from 'node:path';
import { projectDir, flag, ROOT } from './lib.mjs';

const dir = projectDir();
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const file = args[1];
if (!file) throw new Error('usage: npm run html -- <projectDir> <file.html> [--t s] [--crop x,y,w,h] [--dpr n] [--out name.png] | --info');
const { HtmlCapture } = await import('../server/htmlCapture.ts');
const cap = new HtmlCapture(ROOT, dir);
try {
  const info = await cap.info(file);
  if (flag('info')) {
    console.log(JSON.stringify(info, null, 2));
  } else {
    const t = Number(flag('t') ?? 0);
    const c = String(flag('crop') ?? `0,0,${info.width},${info.height}`).split(',').map(Number);
    if (c.length !== 4 || c.some((n) => !Number.isFinite(n))) throw new Error('--crop is x,y,w,h in page pixels');
    const dpr = Number(flag('dpr') ?? 1);
    const t0 = Date.now();
    const png = await cap.frame(file, { t, x: c[0], y: c[1], w: c[2], h: c[3], dpr });
    const out = path.resolve(dir, 'out', String(flag('out') ?? `${path.basename(file, path.extname(file))}-${t}s.png`));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, png);
    console.log(`${out}  (${png.readUInt32BE(16)}×${png.readUInt32BE(20)} px, ${Date.now() - t0} ms)`);
  }
  if (info.errors.length) console.warn(`page errors:\n  ${info.errors.join('\n  ')}`);
} finally {
  await cap.close();
}
