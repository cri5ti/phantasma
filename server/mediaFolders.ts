// Media folders on the server side (stale check). Mirrors scripts/lib.mjs — keep the two in sync.
// Footage comes only from the project's media folders (default media/) plus the stock/ folder of an older project, while it exists.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mediaName } from '../src/core/gen';
import type { MadeBy } from '../src/core/types';
import { STEMS_FILE, STEMS_MIX } from '../src/core/stems';
import { AUDIO_SUBDIR, BACKUP_DIR, CLIP_AUDIO_SUBDIR, DERIVED_DIR, MEDIA_FILE, projectFileIn, WORK_DIR } from './layout';

export const DEFAULT_MEDIA_FOLDERS = ['media'];
const MEDIA_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg']);
const SKIP = new Set([WORK_DIR, BACKUP_DIR, DERIVED_DIR, 'node_modules', 'out']);

const readJson = (f: string): any => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const cleanRel = (s: unknown) => String(s).replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '');

/** the stock/ folder of an older project (downloads of the retired stock search): still media while it exists; '' otherwise */
export const legacyStockDir = (project: string) => (fs.existsSync(path.join(project, 'stock')) ? 'stock' : '');

export function mediaFolders(project: string): { folders: string[]; configured: boolean } {
  const p = readJson(projectFileIn(project));
  if (Array.isArray(p?.mediaFolders)) return { folders: p.mediaFolders.map(cleanRel).filter((x: string) => x && !x.startsWith('..')), configured: true };
  const known: any[] = readJson(path.join(project, MEDIA_FILE))?.media ?? [];
  const legacy = [...new Set(known.filter((m) => !m.remote && m.src && !/^https?:/.test(m.src)).map((m) => (m.src.includes('/') ? m.src.split('/')[0] : m.src) as string))];
  return { folders: legacy.length ? legacy : DEFAULT_MEDIA_FOLDERS, configured: false };
}

/** where phantasma puts media files of its own (prerenders, a clip's sound, baked audio): the first media folder that is a folder */
export function firstMediaDir(project: string): string {
  return mediaFolders(project).folders.find((f) => { const a = path.join(project, f); return !fs.existsSync(a) || fs.statSync(a).isDirectory(); }) ?? DEFAULT_MEDIA_FOLDERS[0];
}

/** where sounds and stem audios go when no folder is named: `audio` in the first media folder */
export function soundsDir(project: string): string {
  const root = firstMediaDir(project);
  return root.split('/').pop() === AUDIO_SUBDIR ? root : `${root}/${AUDIO_SUBDIR}`;
}

/** a folder the page named, when it is a media folder or inside one; null otherwise */
export function insideMedia(project: string, dir: unknown): string | null {
  const rel = cleanRel(dir ?? '');
  return rel && rel.split('/').every((x) => x && !x.startsWith('.')) && mediaFolders(project).folders.some((f) => rel === f || rel.startsWith(`${f}/`)) ? rel : null;
}

function walk(project: string, rel: string): string[] {
  return fs.readdirSync(path.join(project, rel), { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('.') || SKIP.has(e.name)) return [];
    const r = `${rel}/${e.name}`;
    return e.isDirectory() ? walk(project, r) : [r];
  });
}

/** the files with every stem audio's folder (src/core/stems.ts: it has a stems.json) reduced to its mix.wav, listed even when it is not made yet */
export function foldStems(files: string[]): string[] {
  const dirs = files.filter((f) => f.endsWith(`/${STEMS_FILE}`)).map((f) => f.slice(0, -STEMS_FILE.length - 1));
  if (!dirs.length) return files;
  return [...files.filter((f) => !dirs.some((d) => f.startsWith(`${d}/`))), ...dirs.filter((d) => !dirs.some((o) => d.startsWith(`${o}/`))).map((d) => `${d}/${STEMS_MIX}`)];
}

/** media files on disk in the media folders + a legacy stock folder (relative paths) */
export function mediaOnDisk(project: string): string[] {
  const out = new Set<string>();
  for (const entry of [...mediaFolders(project).folders, legacyStockDir(project)].filter(Boolean)) {
    const abs = path.join(project, entry);
    if (!fs.existsSync(abs)) continue;
    const files = fs.statSync(abs).isDirectory() ? foldStems(walk(project, entry)) : [entry];
    for (const f of files) if (MEDIA_EXT.has(path.extname(f).toLowerCase())) out.add(f);
  }
  return [...out];
}

const SOUND_EXT = new Set(['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg']);
/** the sound files of the media folders, in any sub-folder; not the stem audios (listed by their name) nor the sounds taken out of videos (clips/) */
export function soundsOnDisk(project: string): string[] {
  const clips = `${firstMediaDir(project)}/${CLIP_AUDIO_SUBDIR}/`;
  return mediaOnDisk(project).filter((f) => SOUND_EXT.has(path.extname(f).toLowerCase()) && !f.startsWith(clips)
    && !(path.basename(f) === STEMS_MIX && fs.existsSync(path.join(project, path.dirname(f), STEMS_FILE))));
}

/** top-level folders of the project (suggestions when adding a media folder), with media file counts */
export function projectFolders(project: string): { dir: string; files: number }[] {
  return fs.readdirSync(project, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name))
    .map((e) => {
      let n = 0;
      try { n = walk(project, e.name).filter((f) => MEDIA_EXT.has(path.extname(f).toLowerCase())).length; } catch { /* unreadable */ }
      return { dir: e.name, files: n };
    });
}

/** where accepted generations go, inside the first media folder */
export const ACCEPTED_DIR = 'generated';

const slug = (x: string) => x.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).toLowerCase();

const sameFile = (a: string, b: string) => {
  const x = fs.statSync(a), y = fs.statSync(b);
  return (x.ino === y.ino && x.dev === y.dev) || (x.size === y.size && fs.readFileSync(a).equals(fs.readFileSync(b)));
};

/** the folder footage from the boards goes to when none is named: `generated` in the first media folder */
export function acceptedDir(project: string): string {
  const root = mediaFolders(project).folders.find((f) => { const a = path.join(project, f); return !fs.existsSync(a) || fs.statSync(a).isDirectory(); });
  if (!root) throw new Error('the project has no media folder to put it in (Media ▸ folders)');
  return root.split('/').pop() === ACCEPTED_DIR ? root : `${root}/${ACCEPTED_DIR}`;
}

/** a folder as the person wrote it (`scene 2`, `media/scene 2`), as a path inside a media folder */
export function footageDir(project: string, want: unknown): string {
  const rel = cleanRel(want ?? '').split('/').map((x) => x.trim()).join('/');
  if (!rel) return acceptedDir(project);
  if (rel.split('/').some((x) => !x || x.startsWith('.') || SKIP.has(x) || /[\\:*?"<>|\n]/.test(x))) throw new Error(`not a folder name: ${want}`);
  const { folders } = mediaFolders(project);
  if (folders.some((f) => rel === f || rel.startsWith(`${f}/`))) return rel;
  const usual = acceptedDir(project);
  const root = folders.find((f) => usual === f || usual.startsWith(`${f}/`))!;
  return `${root}/${rel}`;
}

/**
 * Make a project file (a picture / clip in ideas/) footage: it appears in <media folder>/generated/, or in the folder
 * `dir` of a media folder, under its own name or `name`. `link` (generated results): a hard link (a copy where the disk
 * can't), so the card, undo and the generation history keep their path. `move` (pictures the person put on a board): the
 * file itself goes there, nothing is left behind and no second copy exists; the caller points the cards at the new path.
 * A file that already is footage, or was accepted there before, is returned as it is. A name that is taken gets a few
 * random characters. Returns the footage's project-relative path.
 */
export function acceptIntoFootage(project: string, src: string, how: 'link' | 'move' = 'link', o: { dir?: unknown; name?: unknown } = {}): string {
  const rel = cleanRel(src);
  if (!rel || rel.split('/').some((x) => !x || x.startsWith('.'))) throw new Error(`not a project file: ${src}`);
  const from = path.join(project, rel);
  if (!fs.existsSync(from) || !fs.statSync(from).isFile()) throw new Error(`${rel} is gone`);
  const ext = path.extname(rel);
  if (!MEDIA_EXT.has(ext.toLowerCase())) throw new Error(`${ext || rel} files can't be footage`);
  if (mediaOnDisk(project).includes(rel)) return rel;
  const dir = footageDir(project, o.dir);
  fs.mkdirSync(path.join(project, dir), { recursive: true });
  // footage ids come from file names: a name another footage already has would shuffle the ids at the next scan
  const taken = new Set((readJson(path.join(project, MEDIA_FILE))?.media ?? []).map((m: any) => m.id));
  const stem = mediaName(o.name) || path.basename(rel, ext);
  for (let i = 0; ; i++) {
    const to = `${dir}/${stem}${i ? `-${crypto.randomBytes(2).toString('hex')}` : ''}${ext}`;
    const abs = path.join(project, to);
    if (fs.existsSync(abs)) {
      if (!sameFile(from, abs)) continue;
      if (how === 'move') fs.unlinkSync(from); // the same file is already there: the one on the board is the extra
      return to;
    }
    if (i < 20 && taken.has(slug(path.basename(to)))) continue; // (a very long name: its id is cut before the extra characters)
    if (how === 'move') {
      try { fs.renameSync(from, abs); } catch { fs.copyFileSync(from, abs); fs.unlinkSync(from); } // another disk: copy, then remove
    } else {
      try { fs.linkSync(from, abs); } catch { fs.copyFileSync(from, abs); }
    }
    return to;
  }
}

/** write on footage which generation it came from (media.json; the scan keeps it): by the files' paths */
export function noteMade(project: string, items: { src: string; made: MadeBy }[]) {
  const file = path.join(project, MEDIA_FILE);
  const j = readJson(file);
  if (!Array.isArray(j?.media)) return;
  const by = new Map(items.map((x) => [x.src, x.made]));
  let n = 0;
  for (const m of j.media) { const made = by.get(m?.src); if (made) { m.made = made; n++; } }
  if (!n) return;
  fs.writeFileSync(file + '.tmp', JSON.stringify(j, null, 2));
  fs.renameSync(file + '.tmp', file);
}
