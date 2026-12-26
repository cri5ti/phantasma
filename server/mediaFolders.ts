// Media folders on the server side (stale check). Mirrors scripts/lib.mjs — keep the two in sync.
// Footage comes only from the project's media folders (default footage/) plus the stock/ folder of an older project, while it exists.
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_MEDIA_FOLDERS = ['footage'];
const MEDIA_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg']);
const SKIP = new Set(['_phantasma', 'node_modules', 'out']);

const readJson = (f: string): any => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const cleanRel = (s: unknown) => String(s).replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '');

/** the stock/ folder of an older project (downloads of the retired stock search): still media while it exists; '' otherwise */
export const legacyStockDir = (project: string) => (fs.existsSync(path.join(project, 'stock')) ? 'stock' : '');

export function mediaFolders(project: string): { folders: string[]; configured: boolean } {
  const p = readJson(path.join(project, 'mv.project.json'));
  if (Array.isArray(p?.mediaFolders)) return { folders: p.mediaFolders.map(cleanRel).filter((x: string) => x && !x.startsWith('..')), configured: true };
  const known: any[] = readJson(path.join(project, '_phantasma', 'media.json'))?.media ?? [];
  const legacy = [...new Set(known.filter((m) => !m.remote && m.src && !/^https?:/.test(m.src)).map((m) => (m.src.includes('/') ? m.src.split('/')[0] : m.src) as string))];
  return { folders: legacy.length ? legacy : DEFAULT_MEDIA_FOLDERS, configured: false };
}

function walk(project: string, rel: string): string[] {
  return fs.readdirSync(path.join(project, rel), { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('.') || SKIP.has(e.name)) return [];
    const r = `${rel}/${e.name}`;
    return e.isDirectory() ? walk(project, r) : [r];
  });
}

/** media files on disk in the media folders + a legacy stock folder (relative paths) */
export function mediaOnDisk(project: string): string[] {
  const out = new Set<string>();
  for (const entry of [...mediaFolders(project).folders, legacyStockDir(project)].filter(Boolean)) {
    const abs = path.join(project, entry);
    if (!fs.existsSync(abs)) continue;
    const files = fs.statSync(abs).isDirectory() ? walk(project, entry) : [entry];
    for (const f of files) if (MEDIA_EXT.has(path.extname(f).toLowerCase())) out.add(f);
  }
  return [...out];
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

/**
 * Make a project file (a picture / clip in ideas/) footage: it appears in <media folder>/generated/. `link` (generated
 * results): a hard link (a copy where the disk can't), so the card, undo and the generation history keep their path.
 * `move` (pictures the person put on a board): the file itself goes there, nothing is left behind and no second copy
 * exists; the caller points the cards at the new path. A file that already is footage, or was accepted before, is
 * returned as it is. Returns the footage's project-relative path.
 */
export function acceptIntoFootage(project: string, src: string, how: 'link' | 'move' = 'link'): string {
  const rel = cleanRel(src);
  if (!rel || rel.split('/').some((x) => !x || x.startsWith('.'))) throw new Error(`not a project file: ${src}`);
  const from = path.join(project, rel);
  if (!fs.existsSync(from) || !fs.statSync(from).isFile()) throw new Error(`${rel} is gone`);
  const ext = path.extname(rel);
  if (!MEDIA_EXT.has(ext.toLowerCase())) throw new Error(`${ext || rel} files can't be footage`);
  if (mediaOnDisk(project).includes(rel)) return rel;
  const root = mediaFolders(project).folders.find((f) => { const a = path.join(project, f); return !fs.existsSync(a) || fs.statSync(a).isDirectory(); });
  if (!root) throw new Error('the project has no media folder to put it in (Media ▸ folders)');
  const dir = root.split('/').pop() === ACCEPTED_DIR ? root : `${root}/${ACCEPTED_DIR}`;
  fs.mkdirSync(path.join(project, dir), { recursive: true });
  // footage ids come from file names: a name another footage already has would shuffle the ids at the next scan
  const taken = new Set((readJson(path.join(project, '_phantasma', 'media.json'))?.media ?? []).map((m: any) => m.id));
  const stem = path.basename(rel, ext);
  for (let i = 1; ; i++) {
    const to = `${dir}/${stem}${i > 1 ? `-${i}` : ''}${ext}`;
    const abs = path.join(project, to);
    if (fs.existsSync(abs)) {
      if (!sameFile(from, abs)) continue;
      if (how === 'move') fs.unlinkSync(from); // the same file is already there: the one on the board is the extra
      return to;
    }
    if (taken.has(slug(path.basename(to)))) continue;
    if (how === 'move') {
      try { fs.renameSync(from, abs); } catch { fs.copyFileSync(from, abs); fs.unlinkSync(from); } // another disk: copy, then remove
    } else {
      try { fs.linkSync(from, abs); } catch { fs.copyFileSync(from, abs); }
    }
    return to;
  }
}
