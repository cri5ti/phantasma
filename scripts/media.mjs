// Scan the project's media folders (default footage/, see lib.mjs mediaFolders) for footage/images, write
// _phantasma/media.json and build preview proxies. Footage still used by the project but no longer in a media
// folder stays listed (marked `outside`), so clips never lose their source.
// usage: npm run media -- <projectDir> [--no-proxies] [--force]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { projectDir, flag, probe, slug, mediaFolders, stockDir, usedMediaIds, walkMedia, VIDEO_EXT, WORK } from './lib.mjs';

const dir = projectDir();
const work = path.join(dir, WORK);
fs.mkdirSync(path.join(work, 'proxies'), { recursive: true });

const files = walkMedia(dir);
/** machine-readable progress for the editor (server/storyApi.ts parses these lines) */
const progress = (phase, done, total, file = '') => console.log(`@progress ${phase} ${done} ${total} ${file}`);
console.log(`media folders: ${[...new Set([...mediaFolders(dir), stockDir(dir)])].join(', ')}`);
let previous = [];
try { previous = JSON.parse(fs.readFileSync(path.join(work, 'media.json'), 'utf8')).media ?? []; } catch { /* first scan */ }
const media = [];
const used = new Set();
for (const [fi, f] of files.entries()) {
  progress('probe', fi, files.length, f);
  const kind = VIDEO_EXT.includes(path.extname(f).toLowerCase()) ? 'video' : 'image';
  let id = slug(path.basename(f));
  while (used.has(id)) id += '-x';
  used.add(id);
  const info = probe(path.join(dir, f));
  const item = { id, kind, src: f, ...info };
  if (kind === 'video') item.proxy = `${WORK}/proxies/${id}.mp4`;
  media.push(item);
  console.log(`${kind.padEnd(5)} ${info.width}x${info.height} ${info.duration.toFixed(2)}s  ${f}`);
}
// still referenced by the project, file still there, but outside the media folders now: keep it (flagged)
const referenced = usedMediaIds(dir);
for (const m of previous) {
  if (used.has(m.id) || !referenced.has(m.id) || m.remote || !m.src || !fs.existsSync(path.join(dir, m.src))) continue;
  const { outside, ...rest } = m;
  media.push({ ...rest, outside: true });
  used.add(m.id);
  console.log(`kept  ${m.src} (used, outside the media folders)`);
}
// optical-flow copies (analyze/flow.py) stay attached while their source is unchanged
let flowIdx = {};
try { flowIdx = JSON.parse(fs.readFileSync(path.join(work, 'flow', 'index.json'), 'utf8')); } catch { /* none */ }
for (const m of media) {
  const f = flowIdx[m.id];
  if (f && f.src === m.src && fs.existsSync(path.join(dir, f.file))) m.flow = { factor: f.factor, src: f.file, proxy: fs.existsSync(path.join(dir, f.proxy)) ? f.proxy : undefined, from: f.from ?? 0, to: f.to ?? m.duration, params: f.params };
}
fs.writeFileSync(path.join(work, 'media.json'), JSON.stringify({ media }, null, 2));
console.log(`wrote ${WORK}/media.json (${media.length} items)`);

// Thumbnails for the editor's media picker
fs.mkdirSync(path.join(work, 'thumbs'), { recursive: true });
for (const [mi, m] of media.entries()) {
  progress('thumbs', mi, media.length, m.src);
  const out = path.join(work, 'thumbs', `${m.id}.jpg`);
  m.thumb = `${WORK}/thumbs/${m.id}.jpg`;
  if (fs.existsSync(out) && !flag('force')) continue;
  const at = m.kind === 'video' ? ['-ss', String(Math.min(1, m.duration / 2))] : [];
  await new Promise((res) => spawn('ffmpeg', ['-y', '-v', 'error', ...at, '-i', path.join(dir, m.src), '-frames:v', '1', '-vf', 'scale=320:-2', out]).on('exit', res));
}
fs.writeFileSync(path.join(work, 'media.json'), JSON.stringify({ media }, null, 2));

if (flag('no-proxies')) process.exit(0);

// Proxies: small, all-keyframe-ish H.264 so the editor scrubs instantly. Renders use the originals.
const force = !!flag('force');
const jobs = media.filter((m) => m.kind === 'video' && (force || !fs.existsSync(path.join(dir, m.proxy))));
const conc = 3;
let next = 0;
let finished = 0;
if (jobs.length) progress('proxies', 0, jobs.length);
async function worker() {
  while (next < jobs.length) {
    const m = jobs[next++];
    const out = path.join(dir, m.proxy);
    const scale = m.width >= m.height ? 'scale=960:-2' : 'scale=-2:960';
    await new Promise((res) => {
      const p = spawn('ffmpeg', ['-y', '-v', 'error', '-i', path.join(dir, m.src), '-vf', `${scale},fps=30`, '-an',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-g', '6', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out + '.tmp.mp4']);
      p.stderr.on('data', (d) => process.stderr.write(d));
      p.on('exit', (code) => {
        if (code === 0) fs.renameSync(out + '.tmp.mp4', out);
        console.log(`${code === 0 ? 'proxy ok ' : 'proxy FAIL'} ${m.id}`);
        progress('proxies', ++finished, jobs.length, m.src);
        res();
      });
    });
  }
}
await Promise.all(Array.from({ length: conc }, worker));
