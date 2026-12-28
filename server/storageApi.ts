// POST /api/storage/clean — every Keep limit of Settings → Project → Storage at once (server/retention.ts) → { freed, parts }.
// GET /api/storage — what the project folder takes on disk (Settings → Storage): every file is put in one TYPE of
// phantasma's own (footage, audio, 3D scenes, renders, the preview cache, source control, …), not by file extension.
// Sizes are the space the files really take (allocated blocks, what `du` and Finder show); a file with several hard
// links (accepted generations, a thin git-annex) counts once. A git-annex file that is a link into .git/annex counts
// as the footage it is, and its content is not counted again under Source control.
import fs from 'node:fs';
import path from 'node:path';
import type { Storage } from '../src/core/storage';
import { mediaFolders } from './mediaFolders';
import { AUDIO_EXT } from './projectApi';
import { BACKUP_DIR, DERIVED_DIR, WORK_DIR } from './layout';
import { cleanProject } from './retention';

type Send = (res: any, code: number, body: unknown) => void;
type StoragePart = Storage['types'][number]['parts'][number];
type StorageFile = Storage['top'][number];

/** the types, in the order they are listed when sizes tie */
const TYPES: { id: string; label: string; hint: string }[] = [
  { id: 'footage', label: 'Footage', hint: 'Pictures and clips in the media folders' },
  { id: 'prerenders', label: 'Prerenders', hint: 'Compositions rendered to a clip (precomps/)' },
  { id: 'audio', label: 'Audio', hint: 'The song, DAW stems and sounds' },
  { id: 'scenes3d', label: '3D scenes', hint: 'Blender files, rigs, and the scenes as the editor read them' },
  { id: 'plan', label: 'Plan', hint: 'Boards: pictures, clips and sounds on cards, and the ideas inbox' },
  { id: 'script', label: 'Script', hint: 'Fountain text, notes and the pictures of characters, places and storyboards' },
  { id: 'morph', label: 'Morphs', hint: 'Meshes and layer pictures of morphs' },
  { id: 'html', label: 'HTML animations', hint: 'HTML animations and their runtime' },
  { id: 'code', label: 'Shaders, generators & skills', hint: 'GLSL shaders, script generators and project skills' },
  { id: 'renders', label: 'Renders', hint: 'Finished videos in out/' },
  { id: 'previewcache', label: 'Preview cache', hint: 'Rendered preview frames on disk (the green bar), oldest dropped at the disk budget' },
  { id: 'proxies', label: 'Proxies & thumbnails', hint: 'Small copies of footage made for fast scrubbing' },
  { id: 'caches', label: 'Analysis & other caches', hint: 'Song analysis, tracking, job history, and optical flow (derived/: slow to make again)' },
  { id: 'history', label: 'History & backups', hint: 'Named snapshots, automatic backups and deleted boards and script pages (_backup/)' },
  { id: 'git', label: 'Source control', hint: 'The .git folder, including git-annex content' },
  { id: 'project', label: 'Project & other', hint: 'The project file, lyrics, settings and everything else' },
];

const PICTURE_CLIP = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.heic', '.tif', '.tiff', '.exr', '.hdr']);
const BLEND = /\.blend(\d+|@)?$/i;

/** the part of a path a type's rows are grouped by: its folder, two levels deep at most */
const partOf = (rel: string) => { const d = rel.split('/').slice(0, -1).slice(0, 2).join('/'); return d || '(project folder)'; };

/** which type a project-relative path belongs to, the part it is listed under, and whether phantasma rebuilds it */
export function classify(rel: string, folders: string[]): { type: string; part: string; cache: boolean } {
  const seg = rel.split('/');
  const top = seg[0];
  const ext = path.extname(rel).toLowerCase();
  const sound = AUDIO_EXT.includes(ext); // (read here, not at load: projectApi imports this file)
  const part = partOf(rel);
  const is = (type: string, cache = false) => ({ type, part, cache });

  if (top === '.git' || top === '.gitattributes' || top === '.gitignore' || top === '.gitmodules') return is('git');
  if (top === WORK_DIR) {
    const sub = seg[1] ?? '';
    if (sub === 'fcache') return is('previewcache', true);
    if (sub === 'proxies' || sub === 'thumbs') return is('proxies', true);
    if (sub === 'blender') return is('scenes3d', true);
    return is('caches', true);
  }
  if (top === BACKUP_DIR) return is('history');
  if (top === DERIVED_DIR) return is('caches'); // not rebuilt on its own: made on request, slowly
  if (BLEND.test(rel) || top === 'rigs') return is('scenes3d');
  if (top === 'out') return is('renders');
  if (top === 'history' || (top === 'lyrics' && seg[1] === 'versions')) return is('history');
  for (const f of folders) {
    if (rel.startsWith(f + '/')) {
      if (rel.slice(f.length + 1).startsWith('precomps/')) return is('prerenders');
      if (sound) return is('audio');
      if (PICTURE_CLIP.has(ext)) return is('footage');
      break;
    }
  }
  if (top === 'stems' || top === 'audio' || (seg.length === 1 && sound)) return is('audio');
  if (top === 'boards' || top === 'ideas') return is('plan');
  if (top === 'script') return is('script');
  if (top === 'morph') return is('morph');
  if (top === 'html') return is('html');
  if (top === 'shaders' || top === 'generators' || top === 'skills') return is('code');
  return is('project');
}

const TOP = 25;

export async function scanStorage(project: string): Promise<Storage> {
  const t0 = Date.now();
  const folders = [...mediaFolders(project).folders, ...(fs.existsSync(path.join(project, 'stock')) ? ['stock'] : [])];
  const seen = new Set<string>();
  const types = new Map<string, { files: number; bytes: number; cacheBytes: number; parts: Map<string, StoragePart> }>();
  let top: StorageFile[] = [];
  let bytes = 0, files = 0, cacheBytes = 0;
  const annexObjects = path.join(project, '.git', 'annex', 'objects') + path.sep;

  const add = (rel: string, st: fs.Stats) => {
    const id = `${st.dev}:${st.ino}`;
    if (seen.has(id)) return; // a second hard link to a file already counted
    seen.add(id);
    const size = typeof st.blocks === 'number' ? st.blocks * 512 : st.size;
    const c = classify(rel, folders);
    let t = types.get(c.type);
    if (!t) types.set(c.type, (t = { files: 0, bytes: 0, cacheBytes: 0, parts: new Map() }));
    let p = t.parts.get(c.part);
    if (!p) t.parts.set(c.part, (p = { label: c.part, bytes: 0, files: 0, cache: c.cache }));
    t.files++; t.bytes += size; p.files++; p.bytes += size;
    if (c.cache) { t.cacheBytes += size; cacheBytes += size; }
    bytes += size; files++;
    top.push({ path: rel, bytes: size, type: c.type, mtime: st.mtimeMs });
    if (top.length > TOP * 4) top = top.sort((a, b) => b.bytes - a.bytes).slice(0, TOP);
  };

  async function file(rel: string, abs: string) {
    let st: fs.Stats;
    try { st = await fs.promises.lstat(abs); } catch { return; }
    if (st.isSymbolicLink()) {
      // a locked git-annex file: the content is in .git/annex, and it is this file's
      try {
        const real = await fs.promises.realpath(abs);
        if (real.startsWith(annexObjects)) st = await fs.promises.stat(real);
      } catch { /* a broken link: only the link counts */ }
    }
    if (st.isFile() || st.isSymbolicLink()) add(rel, st);
  }

  async function walk(rel: string) {
    let entries: fs.Dirent[];
    try { entries = await fs.promises.readdir(path.join(project, rel), { withFileTypes: true }); } catch { return; }
    // .git last: annex content that the working files link to is counted as theirs first
    entries.sort((a, b) => +(a.name === '.git') - +(b.name === '.git'));
    const here = entries.filter((e) => !e.isDirectory());
    for (let i = 0; i < here.length; i += 128) await Promise.all(here.slice(i, i + 128).map((e) => file(rel ? `${rel}/${e.name}` : e.name, path.join(project, rel, e.name))));
    for (const e of entries) if (e.isDirectory()) await walk(rel ? `${rel}/${e.name}` : e.name);
  }
  await walk('');

  let disk: Storage['disk'] = null;
  try { const s = await fs.promises.statfs(project); disk = { free: s.bavail * s.bsize, size: s.blocks * s.bsize }; } catch { /* not available */ }

  return {
    at: Date.now(),
    ms: Date.now() - t0,
    bytes,
    files,
    cacheBytes,
    disk,
    types: TYPES.map((d) => {
      const t = types.get(d.id);
      return { ...d, files: t?.files ?? 0, bytes: t?.bytes ?? 0, cacheBytes: t?.cacheBytes ?? 0, parts: [...(t?.parts.values() ?? [])].sort((a, b) => b.bytes - a.bytes) };
    }).filter((t) => t.files > 0).sort((a, b) => b.bytes - a.bytes),
    top: top.sort((a, b) => b.bytes - a.bytes).slice(0, TOP),
  };
}

export function storageApi(project: string) {
  let running: Promise<Storage> | null = null;
  return async (req: any, res: any, url: URL, send: Send): Promise<boolean> => {
    if (url.pathname === '/api/storage/clean' && req.method === 'POST') {
      try { send(res, 200, cleanProject(project)); } catch (e: any) { send(res, 500, { error: String(e?.message ?? e) }); }
      return true;
    }
    if (url.pathname !== '/api/storage' || req.method !== 'GET') return false;
    // one scan at a time: asks that arrive meanwhile share it
    running ??= scanStorage(project).finally(() => { running = null; });
    try { send(res, 200, await running); } catch (e: any) { send(res, 500, { error: String(e?.message ?? e) }); }
    return true;
  };
}
