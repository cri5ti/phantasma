// /api/import/* — what the editor's Import panel needs beyond pictures and videos (those go through /api/media/file):
//   PUT  /api/import/audio?name=<file>&as=song|stem|sound[&dir=]   a song (project root), a stem (stems/) or a sound: in the
//                                                     folder `dir` of the media, else <first media folder>/audio/; a free name is picked
//   PUT  /api/import/zip?name=<file>[&as=one]         a zip of stems (and footage): unpacked on arrival — audio into
//                                                     stems/, pictures and videos into the first media folder.
//                                                     as=one: the audio becomes one stem audio (stemFiles.ts)
//   POST /api/import/analyze {path}                   analyse a song (loudness, bands, beats, sections) as a job
// Bodies are the raw file, streamed to disk. Names are flattened and cleaned; nothing is written outside the project.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { jobs } from './jobs';
import { firstMediaDir, insideMedia, soundsDir } from './mediaFolders';
import type { StemFiles } from './stemFiles';
import { extractZipEntry, listZip } from './zip';
import { tool } from './settings';

type Send = (res: any, code: number, body: unknown) => void;

const AUDIO = new Set(['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg']);
const MEDIA = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.mov', '.webm', '.mkv', '.m4v']);
const WORK_DIR = '_phantasma';

/** a file name that is safe on every file system and still readable (letters of any script stay) */
const cleanName = (s: unknown) => path.basename(String(s ?? '').replace(/\\/g, '/')).replace(/[^\p{L}\p{N}_.\- ()]+/gu, '-').replace(/^[.\s-]+/, '').trim();

export function importApi(root: string, project: string, stems: StemFiles) {
  const rel = (abs: string) => path.relative(project, abs).split(path.sep).join('/');

  /** `dir/name`, or `dir/name-2.ext`, … when taken */
  const freeName = (dir: string, name: string) => {
    const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
    let out = path.join(dir, name);
    for (let i = 2; fs.existsSync(out); i++) out = path.join(dir, `${stem}-${i}${ext}`);
    return out;
  };

  /** the request body, streamed to `dest` (through a temp file: a dropped connection leaves nothing half-written) */
  const receive = async (req: any, dest: string) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.part`;
    try {
      await pipeline(req, fs.createWriteStream(tmp));
      fs.renameSync(tmp, dest);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  };

  /** where stems go: the project's stems folder (any spelling), else a new stems/ */
  const stemsDir = () => path.join(project, ['stems', 'Stems', 'STEMS'].find((d) => fs.existsSync(path.join(project, d))) ?? 'stems');

  return async function handle(req: any, res: any, u: URL, json: () => Promise<any>, send: Send): Promise<boolean> {
    const p = u.pathname;
    if (!p.startsWith('/api/import/')) return false;

    if (p === '/api/import/audio' && req.method === 'PUT') {
      const name = cleanName(u.searchParams.get('name'));
      if (!AUDIO.has(path.extname(name).toLowerCase())) { send(res, 400, { error: `not an audio file (${u.searchParams.get('name')}): wav, mp3, flac, m4a, aac or ogg` }); return true; }
      const as = u.searchParams.get('as') === 'song' ? 'song' : u.searchParams.get('as') === 'sound' ? 'sound' : 'stem';
      const dest = freeName(as === 'song' ? project : as === 'sound' ? path.join(project, insideMedia(project, u.searchParams.get('dir')) ?? soundsDir(project)) : stemsDir(), name);
      await receive(req, dest);
      send(res, 200, { ok: true, path: rel(dest) });
      return true;
    }

    if (p === '/api/import/zip' && req.method === 'PUT') {
      const stage = path.join(project, WORK_DIR, 'import', `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.zip`);
      try {
        await receive(req, stage);
        const entries = listZip(stage).filter((e) => {
          const parts = e.name.split('/');
          return !parts.some((s) => !s || s.startsWith('.') || s === '..' || s === '__MACOSX');
        });
        if (entries.length > 5000) throw new Error('the zip has more than 5000 files');
        const audio = entries.filter((e) => AUDIO.has(path.extname(e.name).toLowerCase()));
        const media = entries.filter((e) => MEDIA.has(path.extname(e.name).toLowerCase()));
        if (!audio.length && !media.length) throw new Error(`nothing to import in the zip (${entries.length} file${entries.length === 1 ? '' : 's'}, none audio, picture or video)`);
        const got: string[] = [], footage: string[] = [];
        const one = u.searchParams.get('as') === 'one';
        if (one && !audio.length) throw new Error('no audio files in the zip');
        const oneDir = one ? stems.newDir(cleanName(u.searchParams.get('name')).replace(/\.zip$/i, '')) : '';
        const sd = one ? path.join(project, oneDir) : stemsDir();
        const fd = firstMediaDir(project);
        for (const e of audio.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
          const dest = freeName(sd, cleanName(e.name));
          fs.mkdirSync(sd, { recursive: true });
          await extractZipEntry(stage, e, dest);
          got.push(rel(dest));
        }
        for (const e of media) {
          const dir = path.join(project, fd);
          fs.mkdirSync(dir, { recursive: true });
          const dest = freeName(dir, cleanName(e.name));
          await extractZipEntry(stage, e, dest);
          footage.push(rel(dest));
        }
        send(res, 200, { ok: true, stems: got, ...(one ? { doc: stems.make(oneDir) } : {}), media: footage, skipped: entries.length - audio.length - media.length });
      } catch (e: any) {
        send(res, 400, { error: String(e?.message ?? e) });
      } finally {
        fs.rmSync(stage, { force: true });
      }
      return true;
    }

    if (p === '/api/import/analyze' && req.method === 'POST') {
      const b = await json();
      const file = String(b.path ?? '').replace(/\\/g, '/');
      const abs = path.resolve(project, file);
      if (!file || !abs.startsWith(project + path.sep) || !AUDIO.has(path.extname(abs).toLowerCase()) || !fs.existsSync(abs)) { send(res, 400, { error: `no such audio file in the project (${file})` }); return true; }
      const id = jobs.spawn({
        kind: 'analyze',
        title: `Analysing ${file}`,
        steps: [{ cmd: tool('python'), args: [path.join(root, 'analyze', 'analyze.py'), abs, path.join(project, WORK_DIR)], cwd: root, label: `Analysing ${file}` }],
      });
      send(res, 200, { job: id });
      return true;
    }

    send(res, 404, { error: 'no such import endpoint' });
    return true;
  };
}
