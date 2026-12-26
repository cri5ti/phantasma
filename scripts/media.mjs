// Scan the project's media folders (default footage/, see lib.mjs mediaFolders) for footage/images, write
// _phantasma/media.json and build preview proxies. Footage still used by the project but no longer in a media
// folder stays listed (marked `outside`), so clips never lose their source.
// usage: npm run media -- <projectDir> [--no-proxies] [--force]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { projectDir, flag, probe, slug, mediaFolders, legacyStockDir, usedMediaIds, walkMedia, VIDEO_EXT, AUDIO_EXT, WORK } from './lib.mjs';

const dir = projectDir();
const work = path.join(dir, WORK);
fs.mkdirSync(path.join(work, 'proxies'), { recursive: true });

const files = walkMedia(dir);
/** machine-readable progress for the editor (server/routes.ts parses these lines) */
const progress = (phase, done, total, file = '') => console.log(`@progress ${phase} ${done} ${total} ${file}`);
console.log(`media folders: ${[...new Set([...mediaFolders(dir), legacyStockDir(dir)].filter(Boolean))].join(', ')}`);
let previous = [];
try { previous = JSON.parse(fs.readFileSync(path.join(work, 'media.json'), 'utf8')).media ?? []; } catch { /* first scan */ }
// Incremental: a file still where the last scan found it, with the same size and modification time, keeps its entry
// as it was (no ffprobe, same id); only new or changed files are probed, so a scan costs what changed, not what exists.
const prevBySrc = new Map(previous.filter((m) => m && m.src && !m.remote).map((m) => [m.src, m]));
const media = [];
const used = new Set();
// files that already had an id keep it (a new file named like an old one must not take it)
for (const f of files) { const m = prevBySrc.get(f); if (m) used.add(m.id); }
let probed = 0;
for (const [fi, f] of files.entries()) {
  progress('probe', fi, files.length, f);
  const ext = path.extname(f).toLowerCase();
  const kind = VIDEO_EXT.includes(ext) ? 'video' : AUDIO_EXT.includes(ext) ? 'audio' : 'image';
  const st = fs.statSync(path.join(dir, f));
  const stamp = { size: st.size, mtime: Math.round(st.mtimeMs) };
  const was = prevBySrc.get(f);
  if (was && was.size === stamp.size && was.mtime === stamp.mtime) {
    const { outside, flow, ...rest } = was; // (flow copies are re-attached below)
    media.push(rest);
    continue;
  }
  let id = was?.id ?? slug(path.basename(f));
  if (!was) { while (used.has(id)) id += '-x'; used.add(id); }
  const info = probe(path.join(dir, f));
  probed++;
  const item = { id, kind, src: f, ...info, ...stamp };
  if (kind === 'video') item.proxy = `${WORK}/proxies/${id}.mp4`;
  // the file changed under the same name: its thumbnail and proxy are stale
  if (was?.mtime) for (const x of [`${WORK}/thumbs/${id}.jpg`, item.proxy]) if (x) fs.rmSync(path.join(dir, x), { force: true });
  media.push(item);
  console.log(`${kind.padEnd(5)} ${info.width}x${info.height} ${info.duration.toFixed(2)}s  ${f}`);
}
console.log(`${files.length} files: ${probed} probed, ${files.length - probed} unchanged`);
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
  // a sound's thumbnail is its waveform
  const args = m.kind === 'audio'
    ? ['-i', path.join(dir, m.src), '-filter_complex', 'aformat=channel_layouts=mono,showwavespic=s=320x180:colors=#6aa9ff', '-frames:v', '1', out]
    : [...(m.kind === 'video' ? ['-ss', String(Math.min(1, m.duration / 2))] : []), '-i', path.join(dir, m.src), '-frames:v', '1', '-vf', 'scale=320:-2', out];
  await new Promise((res) => spawn('ffmpeg', ['-y', '-v', 'error', ...args]).on('exit', res));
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
