// /api/timelines — editing-app timelines (FCPXML from DaVinci Resolve / Final Cut) found in the project folder: list them,
// read one for import (parsed, with the files it shows located in the project, copied in when they live elsewhere), and
// write one of ours for export (timelines/<name>.fcpxml: the editor builds the XML, src/core/fcpxmlExport.ts).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFcpxml, videoAssets, type FcpAsset } from '../src/core/fcpxml';
import { firstMediaDir } from './mediaFolders';
import { BACKUP_DIR, DERIVED_DIR, WORK_DIR } from './layout';

type Send = (res: any, code: number, body: unknown) => void;

const SKIP = new Set([WORK_DIR, BACKUP_DIR, DERIVED_DIR, 'node_modules', 'out']);
const MEDIA = /\.(mp4|mov|webm|mkv|m4v|png|jpe?g|webp|gif)$/i;
const TIMELINE = /\.fcpxmld?$/i;
/** in the first lines of the files we write */
const MARK = '<!-- exported by phantasma -->';
const posix = (p: string) => p.split(path.sep).join('/');

/** project files (relative paths) the test accepts; a matching folder is taken whole, not entered */
function search(project: string, want: (name: string, dir: boolean) => boolean, depth = 6, rel = ''): string[] {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(path.join(project, rel), { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((e) => {
    if (e.name.startsWith('.') || SKIP.has(e.name)) return [];
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (want(e.name, e.isDirectory())) return [r];
    return e.isDirectory() && depth > 0 ? search(project, want, depth - 1, r) : [];
  });
}

/** the XML of a timeline: the file itself, or Info.fcpxml of a .fcpxmld bundle */
const xmlFile = (abs: string) => (fs.statSync(abs).isDirectory() ? path.join(abs, 'Info.fcpxml') : abs);

function sourcePath(src: string, from: string): string | null {
  if (!src) return null;
  try { return /^file:/i.test(src) ? fileURLToPath(src) : /^[a-z]+:\/\//i.test(src) ? null : path.resolve(from, decodeURIComponent(src)); } catch { return null; }
}

/**
 * Where an asset's file is, as a project-relative path: where the timeline says (inside the project), else a file of the
 * same name in the project, else a copy of the outside file in <media folder>/imported/.
 */
function locate(project: string, a: FcpAsset, from: string): { rel: string; copied: boolean } | null {
  const abs = sourcePath(a.src, from);
  const name = abs ? path.basename(abs) : a.name;
  if (!MEDIA.test(name)) return null;
  const there = !!abs && fs.existsSync(abs);
  if (there) {
    const rel = path.relative(fs.realpathSync(project), fs.realpathSync(abs!));
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) return { rel: posix(rel), copied: false };
  }
  const size = there ? fs.statSync(abs!).size : -1;
  const tail = abs ? posix(abs).split('/') : [name];
  // how many trailing folder names agree with the original location
  const score = (r: string) => { const p = r.split('/'); let n = 0; while (n < p.length && p[p.length - 1 - n] === tail[tail.length - 1 - n]) n++; return n; };
  const same = search(project, (n, dir) => !dir && n.toLowerCase() === name.toLowerCase())
    .filter((r) => !there || fs.statSync(path.join(project, r)).size === size)
    .sort((x, y) => score(y) - score(x));
  if (same.length) return { rel: same[0], copied: false };
  if (!there) return null;
  const folder = firstMediaDir(project);
  const ext = path.extname(name), stem = name.slice(0, -ext.length || undefined);
  let rel = `${folder}/imported/${name}`;
  for (let i = 2; fs.existsSync(path.join(project, rel)); i++) rel = `${folder}/imported/${stem}-${i}${ext}`;
  fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
  fs.copyFileSync(abs!, path.join(project, rel), fs.constants.COPYFILE_FICLONE);
  return { rel, copied: true };
}

export function timelineApi(project: string) {
  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    if (url.pathname === '/api/timelines' && req.method === 'GET') {
      const files = search(project, (n, dir) => TIMELINE.test(n) && dir === /d$/i.test(n))
        .filter((r) => { try { return fs.existsSync(xmlFile(path.join(project, r))); } catch { return false; } });
      send(res, 200, { root: project, timelines: files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((p) => ({ path: p, name: path.basename(p).replace(TIMELINE, '') })) });
      return true;
    }
    if (url.pathname === '/api/timelines/read' && req.method === 'POST') {
      const rel = String((await body()).path ?? '');
      const abs = path.resolve(project, rel);
      if (!abs.startsWith(project + path.sep) || !TIMELINE.test(abs) || !fs.existsSync(abs)) { send(res, 404, { error: `no timeline at ${rel}` }); return true; }
      const doc = parseFcpxml(fs.readFileSync(xmlFile(abs), 'utf8'));
      const files: Record<string, string> = {};
      const copied = new Set<string>();
      const seen = new Map<string, ReturnType<typeof locate>>();
      for (const a of videoAssets(doc)) {
        let hit = seen.get(a.src);
        if (hit === undefined) seen.set(a.src, (hit = locate(project, a, path.dirname(abs))));
        if (!hit) continue;
        files[a.id] = hit.rel;
        if (hit.copied) copied.add(hit.rel);
      }
      send(res, 200, { doc, files, copied: [...copied] });
      return true;
    }
    if (url.pathname === '/api/timelines/write' && req.method === 'POST') {
      const b = await body();
      const xml = String(b.xml ?? '');
      if (!/^<\?xml[^>]*\?>\s*(<!DOCTYPE fcpxml>\s*)?<fcpxml[\s>]/.test(xml) || xml.length > 64 * 1024 * 1024) { send(res, 400, { error: 'not an FCPXML document' }); return true; }
      const stem = String(b.name ?? '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '') || 'Timeline';
      const dir = path.join(project, 'timelines');
      fs.mkdirSync(dir, { recursive: true });
      // an export of ours is replaced by the next one; a file someone else wrote (from Resolve …) is never overwritten
      const ours = (f: string) => { try { return fs.readFileSync(f, 'utf8').slice(0, 400).includes(MARK); } catch { return false; } };
      let file = path.join(dir, `${stem}.fcpxml`);
      for (let i = 2; fs.existsSync(file) && !ours(file); i++) file = path.join(dir, `${stem} ${i}.fcpxml`);
      fs.writeFileSync(file, xml.replace('<!DOCTYPE fcpxml>', `<!DOCTYPE fcpxml>\n${MARK}`));
      send(res, 200, { path: posix(path.relative(project, file)) });
      return true;
    }
    return false;
  };
}
