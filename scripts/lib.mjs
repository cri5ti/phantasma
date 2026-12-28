import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tool } from './settings.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const AUDIO_EXT = ['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg'];
export const VIDEO_EXT = ['.mp4', '.mov', '.webm', '.mkv', '.m4v'];
export const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
// where a project keeps what phantasma writes (server/layout.ts has the server's copy: keep them in sync)
/** caches: rebuilt when missing, safe to delete */
export const WORK = '_phantasma';
/** automatic backups and deleted files */
export const BACKUP_DIR = '_backup';
/** slow-to-make results (optical flow) */
export const DERIVED_DIR = 'derived';
export const FLOW_DIR = `${DERIVED_DIR}/optical-flow`;
/** the media list: every media file with the id the clips name it by */
export const MEDIA_FILE = 'media.json';
/** the project file; before version 2 it was mv.project.json (read when there is no phantasma.json) */
export const PROJECT_FILE = 'phantasma.json';
export const LEGACY_PROJECT_FILE = 'mv.project.json';
/** the folder's format (src/core/types.ts PROJECT_VERSION: keep in sync) */
export const PROJECT_VERSION = 2;
/** the project file to read in a folder: phantasma.json, else mv.project.json; phantasma.json when neither is there */
export function projectFileIn(dir) {
  const f = path.join(dir, PROJECT_FILE);
  if (fs.existsSync(f)) return f;
  const old = path.join(dir, LEGACY_PROJECT_FILE);
  return fs.existsSync(old) ? old : f;
}

/** Project dir = first non-flag CLI arg, else $MV_PROJECT, else cwd. */
export function projectDir(argv = process.argv.slice(2)) {
  const arg = argv.find((a) => !a.startsWith('--'));
  const dir = path.resolve(arg ?? process.env.MV_PROJECT ?? process.cwd());
  if (!fs.existsSync(dir)) throw new Error(`Project dir not found: ${dir}`);
  return dir;
}

export function flag(name, argv = process.argv.slice(2)) {
  const i = argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (i < 0) return undefined;
  const a = argv[i];
  if (a.includes('=')) return a.slice(a.indexOf('=') + 1);
  const next = argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

export function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === WORK || e.name === BACKUP_DIR || e.name === DERIVED_DIR || e.name === 'node_modules' || e.name === 'out') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, r));
    else out.push(r);
  }
  return out;
}

/** the project's main song: the file the project names, else the first audio file in the project's root folder (never in subfolders) */
export function findAudio(dir) {
  const roots = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.') && AUDIO_EXT.includes(path.extname(e.name).toLowerCase())).map((e) => e.name).sort();
  let named;
  try { named = JSON.parse(fs.readFileSync(projectFileIn(dir), 'utf8'))?.audio; } catch { /* none */ }
  return roots.includes(named) ? named : roots[0];
}

export function probe(file) {
  const r = spawnSync(tool('ffprobe'), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  const j = JSON.parse(r.stdout);
  const v = j.streams.find((s) => s.codec_type === 'video');
  const [n, d] = (v?.r_frame_rate ?? '0/1').split('/').map(Number);
  // phone footage is often stored sideways with a rotation flag: report the size it displays at
  const rot = Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? v?.tags?.rotate ?? 0);
  const turned = Math.abs(rot) % 180 === 90;
  return {
    duration: Number(j.format.duration ?? 0),
    width: (turned ? v?.height : v?.width) ?? 0,
    height: (turned ? v?.width : v?.height) ?? 0,
    fps: d ? n / d : 0,
    hasAudio: j.streams.some((s) => s.codec_type === 'audio'),
  };
}

export function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const win = process.platform === 'win32';
    // Without a shell, args are passed verbatim; on Windows (shell) they must be quoted.
    const argv = win ? args.map((a) => `"${a}"`) : args;
    const p = spawn(cmd, argv, { stdio: 'inherit', shell: win, ...opts });
    const desc = `${cmd} ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`;
    p.on('error', (err) =>
      reject(new Error(err.code === 'ENOENT'
        ? `Could not start "${cmd}": not found on PATH. Is it installed / is the right environment active?`
        : `Could not start "${cmd}": ${err.message}`)));
    p.on('exit', (code, signal) => {
      if (code === 0) return resolve();
      const why = signal ? `was killed by ${signal}` : `failed with exit code ${code}`;
      reject(new Error(`Command ${why}:\n  ${desc}\n(see output above for details)`));
    });
  });
}

export function slug(s) {
  return s.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).toLowerCase();
}

// ---- media folders --------------------------------------------------------------------------------------------
// Footage comes only from the project's media folders (project.mediaFolders, edited in the Media panel), plus the
// stock/ folder of an older project (downloads of the retired stock search), when it still exists. Default: media/. Older projects without the setting keep the folders their
// media.json already used, so nothing disappears. Entries are folders (any depth) or single files, relative to the
// project folder. Keep in sync with server/mediaFolders.ts.

export const DEFAULT_MEDIA_FOLDERS = ['media'];

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const cleanRel = (s) => String(s).replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '');

/** the stock/ folder of an older project (downloads of the retired stock search): still media, while it exists; '' otherwise */
export function legacyStockDir(dir) {
  return fs.existsSync(path.join(dir, 'stock')) ? 'stock' : '';
}

/** the configured media folders (or the legacy / default ones) — without the legacy stock folder */
export function mediaFolders(dir) {
  const p = readJson(projectFileIn(dir));
  if (Array.isArray(p?.mediaFolders)) return p.mediaFolders.map(cleanRel).filter((x) => x && !x.startsWith('..'));
  const known = readJson(path.join(dir, MEDIA_FILE))?.media ?? [];
  const legacy = [...new Set(known.filter((m) => !m.remote && m.src && !/^https?:/.test(m.src)).map((m) => (m.src.includes('/') ? m.src.split('/')[0] : m.src)))];
  return legacy.length ? legacy : DEFAULT_MEDIA_FOLDERS;
}

/** a stem audio (src/core/stems.ts): a folder with a stems.json is ONE sound, its mix; the files in it are not listed */
export const STEMS_FILE = 'stems.json';
export const STEMS_MIX = 'mix.wav';
/** the files with every stem audio's folder reduced to its mix.wav (listed even when it is not made yet) */
export function foldStems(files) {
  const dirs = files.filter((f) => f.endsWith(`/${STEMS_FILE}`)).map((f) => f.slice(0, -STEMS_FILE.length - 1));
  if (!dirs.length) return files;
  return [...files.filter((f) => !dirs.some((d) => f.startsWith(`${d}/`))), ...dirs.filter((d) => !dirs.some((o) => d.startsWith(`${o}/`))).map((d) => `${d}/${STEMS_MIX}`)];
}

/** media files (relative paths) in the media folders + a legacy stock folder */
export function walkMedia(dir) {
  const exts = new Set([...VIDEO_EXT, ...IMAGE_EXT, ...AUDIO_EXT]);
  const out = new Set();
  for (const entry of [...mediaFolders(dir), legacyStockDir(dir)].filter(Boolean)) {
    const abs = path.join(dir, entry);
    if (!fs.existsSync(abs)) continue;
    const files = fs.statSync(abs).isDirectory() ? foldStems(walk(dir, entry)) : [entry];
    for (const f of files) if (exts.has(path.extname(f).toLowerCase())) out.add(f);
  }
  return [...out].sort();
}

/** the project file with the Plan's boards put back in (they are files in boards/: server/boardFiles.ts has the writing side) */
export function readProject(dir) {
  const p = readJson(projectFileIn(dir));
  if (!p?.plan) return p;
  const files = new Map();
  const walkBoards = (rel) => {
    const d = path.join(dir, rel);
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) walkBoards(`${rel}/${e.name}`);
      else if (e.name.endsWith('.json')) { const j = readJson(path.join(d, e.name)); if (j && typeof j.id === 'string' && Array.isArray(j.board) && !files.has(j.id)) files.set(j.id, j); }
    }
  };
  walkBoards('boards');
  const main = files.get('main');
  const plan = { ...p.plan };
  if (main && !Array.isArray(plan.main?.board)) plan.main = { board: main.board };
  const listed = Array.isArray(plan.boards) ? plan.boards : [];
  plan.boards = [...listed.flatMap((b) => (Array.isArray(b?.board) ? [b] : files.has(b?.id) ? [files.get(b.id)] : [])), ...[...files].filter(([id]) => id !== 'main' && !listed.some((b) => b?.id === id)).map(([, f]) => f)];
  return { ...p, plan };
}

/** every media id the project refers to (clips in all compositions, board cards) */
export function usedMediaIds(dir) {
  const p = readProject(dir);
  const ids = new Set();
  const visit = (v) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'media' && typeof x === 'string') ids.add(x); else visit(x); }
  };
  visit(p);
  return ids;
}
