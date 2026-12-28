// Stem audios on disk (src/core/stems.ts says what they are): folders with a stems.json in the media folders. Like the boards
// (boardFiles.ts) the editor has them in the project (`project.stems`), and this module takes them out of what is written to
// phantasma.json (`save`: each session to its own stems.json) and puts them back when the project is read (`join`).
//   POST /api/stems/new {name, dir?}          an empty folder for one: <first media folder>/audio/<name>/ (or in `dir`)
//   PUT  /api/stems/file?dir=&name=           a stem uploaded into it
//   POST /api/stems/make {dir}                the audio files of a folder become one (after uploads, or for a folder of stems made
//                                             by hand): a track each → the doc
//   PUT  /api/stems/mix?id=&hash=&duration=   its bounced mix.wav, and what it was bounced from
//   GET  /api/stems/files?dir=                its audio files (without the mix)
//   GET  /api/stems                           every doc (after a scan found a folder put there by hand)
// Which folder a doc is in is found by its id, never taken from the page: a folder moved in the Finder keeps its edits. A
// folder that is gone is not made again, and nothing here deletes one.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { STEMS_FILE, STEMS_MIX, STEMS_VERSION, stemSession, toProject, toRelative } from '../src/core/stems';
import type { StemDoc } from '../src/core/types';
import { BACKUP_DIR, DERIVED_DIR, MEDIA_FILE, WORK_DIR } from './layout';
import { firstMediaDir, mediaFolders } from './mediaFolders';

type Json = Record<string, any>;
const AUDIO = new Set(['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg']);
const SKIP = new Set([WORK_DIR, BACKUP_DIR, DERIVED_DIR, 'node_modules', 'out']);
const newId = () => `st${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** a file or folder name that is safe everywhere and still readable (letters of any script stay) */
const cleanName = (s: unknown) => path.basename(String(s ?? '').replace(/\\/g, '/')).replace(/[^\p{L}\p{N}_.\- ()]+/gu, '-').replace(/^[.\s-]+/, '').trim();
const isAudio = (f: string) => AUDIO.has(path.extname(f).toLowerCase());

export function stemFiles(project: string) {
  const abs = (rel: string) => path.join(project, rel);
  const readJson = (rel: string): Json | null => { try { return JSON.parse(fs.readFileSync(abs(rel), 'utf8')); } catch { return null; } };
  const write = (rel: string, j: unknown) => { const f = abs(rel); fs.writeFileSync(`${f}.tmp`, JSON.stringify(j, null, 1)); fs.renameSync(`${f}.tmp`, f); };
  const readDoc = (dir: string): Json | null => { const j = readJson(`${dir}/${STEMS_FILE}`); return j && typeof j.id === 'string' && Array.isArray(j.session?.tracks) ? j : null; };

  /** every folder with a stems.json: the ones the media list knows first (also outside the media folders), then the rest */
  function dirs(): string[] {
    const known: string[] = (readJson(MEDIA_FILE)?.media ?? []).map((m: any) => m?.stems).filter((d: unknown): d is string => typeof d === 'string' && fs.existsSync(abs(`${d}/${STEMS_FILE}`)));
    const out = new Set(known);
    const walk = (rel: string) => {
      let es: fs.Dirent[];
      try { es = fs.readdirSync(abs(rel), { withFileTypes: true }); } catch { return; }
      if (es.some((e) => e.isFile() && e.name === STEMS_FILE)) { out.add(rel); return; }
      for (const e of es) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name)) walk(`${rel}/${e.name}`);
    };
    for (const f of mediaFolders(project).folders) walk(f);
    return [...out];
  }

  const toDoc = (j: Json, dir: string): StemDoc => ({
    id: j.id, name: path.posix.basename(dir), dir, session: toProject(j.session, dir), ...(j.fresh ? { fresh: true } : {}),
    // a mix.wav that is not there has to be made, whatever the file says
    ...(j.mix?.hash && fs.existsSync(abs(`${dir}/${STEMS_MIX}`)) ? { mix: j.mix } : {}),
  });

  /** every doc by id. A copy of a folder (made in the Finder) has the id of the original: the one the media list does not know gets ids of its own */
  function list(): Record<string, StemDoc> {
    const out: Record<string, StemDoc> = {};
    for (const dir of dirs()) {
      let j = readDoc(dir);
      if (!j) continue; // unreadable: left alone
      if (out[j.id]) {
        const tag = Math.random().toString(36).slice(2, 6);
        const own = <T extends { id: string }>(x: T): T => ({ ...x, id: `${x.id}-${tag}` });
        j = { ...j, id: newId(), session: { ...j.session, tracks: j.session.tracks.map((t: any) => own({ ...t, blocks: (t.blocks ?? []).map(own), fx: (t.fx ?? []).map(own) })) }, mix: undefined };
        write(`${dir}/${STEMS_FILE}`, j);
      }
      out[j.id] = toDoc(j, dir);
    }
    return out;
  }

  /** where a doc is now: where the last look found it, while it is still there */
  const seen = new Map<string, string>();
  function dirOf(id: string): string | null {
    const at = seen.get(id);
    if (at && readDoc(at)?.id === id) return at;
    seen.clear();
    for (const d of Object.values(list())) seen.set(d.id, d.dir);
    return seen.get(id) ?? null;
  }

  function join<T extends Json>(p: T): T {
    const stems = list();
    const { stems: _old, ...rest } = p;
    return (Object.keys(stems).length ? { ...rest, stems } : rest) as T;
  }

  /** write each session that changed to its stems.json; returns the project without them */
  function save<T extends Json>(p: T): T {
    if (!p?.stems) return p;
    for (const d of Object.values(p.stems as Record<string, StemDoc>)) {
      if (!d || typeof d.id !== 'string' || typeof d.dir !== 'string' || !Array.isArray(d.session?.tracks)) continue;
      const dir = dirOf(d.id);
      const old = dir && readDoc(dir);
      if (!dir || !old) continue;
      const next: Json = { ...old, name: path.posix.basename(dir), session: toRelative(d.session, d.dir) }; // (its mix is written with the mix itself)
      if (!d.fresh) delete next.fresh;
      if (JSON.stringify(next) !== JSON.stringify(old)) write(`${dir}/${STEMS_FILE}`, next);
    }
    const { stems: _s, ...rest } = p;
    return rest as unknown as T;
  }

  /** a new folder for one: <parent>/<name>, or <name>-2… when taken */
  function newDir(name: string, parent?: string): string {
    const base = cleanName(name) || 'Stems', at = parent ?? `${firstMediaDir(project)}/audio`;
    let dir = `${at}/${base}`;
    for (let i = 2; fs.existsSync(abs(dir)); i++) dir = `${at}/${base}-${i}`;
    fs.mkdirSync(abs(dir), { recursive: true });
    return dir;
  }

  /** the folder's own audio files as a session, a track each */
  function make(dir: string): StemDoc {
    const files = fs.readdirSync(abs(dir), { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.') && isAudio(e.name)).map((e) => e.name);
    if (!files.length) throw new Error(`no audio files in ${dir}/`);
    // the bounce is written to mix.wav: a stem of that name makes room
    const i = files.findIndex((f) => f.toLowerCase() === STEMS_MIX);
    if (i >= 0) {
      let to = 'mix stem.wav';
      for (let n = 2; files.includes(to); n++) to = `mix stem ${n}.wav`;
      fs.renameSync(abs(`${dir}/${files[i]}`), abs(`${dir}/${to}`));
      files[i] = to;
    }
    const j = { v: STEMS_VERSION, id: newId(), name: path.posix.basename(dir), fresh: true, session: toRelative(stemSession(dir, files, `${Math.random().toString(36).slice(2, 7)}_`), dir) };
    write(`${dir}/${STEMS_FILE}`, j);
    return toDoc(j, dir);
  }

  const receive = async (req: any, rel: string) => {
    const tmp = abs(`${rel}.part`);
    try { await pipeline(req, fs.createWriteStream(tmp)); fs.renameSync(tmp, abs(rel)); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  };
  const inMedia = (dir: string) => !!dir && dir.split('/').every((s) => s && !s.startsWith('.')) && mediaFolders(project).folders.some((r) => dir === r || dir.startsWith(`${r}/`));
  const clean = (v: unknown) => String(v ?? '').replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '');

  async function handle(req: any, res: any, u: URL, json: () => Promise<any>, send: (res: any, code: number, body: unknown) => void): Promise<boolean> {
    const p = u.pathname;
    if (p !== '/api/stems' && !p.startsWith('/api/stems/')) return false;
    const bad = (error: string, code = 400) => { send(res, code, { error }); return true; };
    if (p === '/api/stems' && req.method === 'GET') { send(res, 200, { stems: list() }); return true; }
    if (p === '/api/stems/files' && req.method === 'GET') {
      const dir = clean(u.searchParams.get('dir'));
      if (!inMedia(dir) || !fs.existsSync(abs(dir))) return bad(`${dir || 'no folder'} is not a folder of the media`);
      send(res, 200, { files: fs.readdirSync(abs(dir)).filter((f) => !f.startsWith('.') && isAudio(f) && f !== STEMS_MIX).map((f) => `${dir}/${f}`) });
      return true;
    }
    if (p === '/api/stems/new' && req.method === 'POST') {
      const b = await json();
      const parent = b.dir ? clean(b.dir) : undefined;
      if (parent && !inMedia(parent)) return bad(`${parent} is not in a media folder`);
      send(res, 200, { dir: newDir(String(b.name ?? ''), parent) });
      return true;
    }
    if (p === '/api/stems/file' && req.method === 'PUT') {
      const dir = clean(u.searchParams.get('dir')), name = cleanName(u.searchParams.get('name'));
      if (!inMedia(dir) || !fs.existsSync(abs(dir))) return bad(`${dir || 'no folder'} is not a folder of the media`);
      if (!isAudio(name)) return bad(`not an audio file (${name}): wav, mp3, flac, m4a, aac or ogg`);
      const ext = path.extname(name), stem = name.slice(0, -ext.length);
      let rel = `${dir}/${name}`;
      for (let i = 2; fs.existsSync(abs(rel)) || path.posix.basename(rel).toLowerCase() === STEMS_MIX; i++) rel = `${dir}/${stem}-${i}${ext}`;
      await receive(req, rel);
      send(res, 200, { path: rel });
      return true;
    }
    if (p === '/api/stems/make' && req.method === 'POST') {
      const dir = clean((await json()).dir);
      if (!inMedia(dir) || mediaFolders(project).folders.includes(dir)) return bad(`${dir || 'that'} is not a folder inside a media folder`);
      if (!fs.existsSync(abs(dir))) return bad(`${dir} is gone`, 404);
      if (fs.existsSync(abs(`${dir}/${STEMS_FILE}`))) return bad(`${dir} already has a ${STEMS_FILE}`, 409);
      if (dirs().some((d) => d.startsWith(`${dir}/`) || dir.startsWith(`${d}/`))) return bad('a stem audio cannot hold another one');
      try { send(res, 200, { doc: make(dir) }); } catch (e: any) { return bad(String(e?.message ?? e)); }
      return true;
    }
    if (p === '/api/stems/mix' && req.method === 'PUT') {
      const id = u.searchParams.get('id') ?? '', hash = u.searchParams.get('hash') ?? '', duration = Number(u.searchParams.get('duration'));
      const dir = dirOf(id);
      if (!dir) return bad('that stem audio is gone', 404);
      if (!hash || !(duration > 0)) return bad('hash and duration are needed');
      await receive(req, `${dir}/${STEMS_MIX}`);
      const j = readDoc(dir);
      if (j) write(`${dir}/${STEMS_FILE}`, { ...j, mix: { hash, duration } });
      send(res, 200, { path: `${dir}/${STEMS_MIX}` });
      return true;
    }
    return bad('no such stems endpoint', 404);
  }

  return { join, save, handle, newDir, make };
}
export type StemFiles = ReturnType<typeof stemFiles>;
