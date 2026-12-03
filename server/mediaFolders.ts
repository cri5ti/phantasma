// Media folders on the server side (stale check, stock downloads). Mirrors scripts/lib.mjs — keep the two in sync.
// Footage comes only from the project's media folders (default footage/) plus the stock download folder.
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_MEDIA_FOLDERS = ['footage'];
const MEDIA_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.png', '.jpg', '.jpeg', '.webp', '.gif']);
const SKIP = new Set(['_phantasma', 'node_modules', 'out']);

const readJson = (f: string): any => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const cleanRel = (s: unknown) => String(s).replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '');

/** where stock downloads land: stock/ when a project already has it, else footage/stock/ */
export const stockDir = (project: string) => (fs.existsSync(path.join(project, 'stock')) ? 'stock' : 'footage/stock');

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

/** media files on disk in the media folders + the stock folder (relative paths) */
export function mediaOnDisk(project: string): string[] {
  const out = new Set<string>();
  for (const entry of [...mediaFolders(project).folders, stockDir(project)]) {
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
