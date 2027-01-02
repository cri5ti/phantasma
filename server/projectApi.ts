// Everything one project serves under /p/<name>/api/… : the project file, shaders, rigs, DAW files, media, render, and
// the stage APIs (story, morph, jobs). One instance per project folder, made the first time the project is opened and
// kept while the server runs (server/app.ts). Paths given to `handle` are the project-local ones (/api/…).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { listGenerators, listShaders } from './shaderLib';
import { projectRoutes } from './routes';
import { morphApi } from './morphApi';
import { scriptApi } from './scriptApi';
import { readBody } from './body';
import { boardFiles, inline } from './boardFiles';
import { storyboardFiles } from './storyboardFiles';
import { stemFiles } from './stemFiles';
import { STEMS_FILE } from '../src/core/stems';
import { importApi } from './importApi';
import { exportApi } from './exportApi';
import { firstMediaDir, soundsOnDisk } from './mediaFolders';
import { BACKUP_DIR, BAKED_AUDIO_SUBDIR, CLIP_AUDIO_SUBDIR, LEGACY_PROJECT_FILE, MEDIA_FILE, PROJECT_FILE, projectFileIn, WORK_DIR } from './layout';
import { PROJECT_VERSION } from '../src/core/types';
import { PRECOMP_SUBDIR } from '../src/core/precomp';
import { generating } from './generateApi';
import { jobs, jobsApi } from './jobs';
import { chromaApi } from './chromaApi';
import { storageApi } from './storageApi';
import { gitApi } from './gitApi';
import { setting, tool } from './settings';

export const AUDIO_EXT = ['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg'];
export { PROJECT_FILE, WORK_DIR };

type Send = (res: any, code: number, body: unknown) => void;


/** what opening a project needs first: the song's analysis, the media scan (both only when missing) */
export interface PrepState {
  state: 'ready' | 'running' | 'error';
  /** what it is doing, for the page shown meanwhile */
  log: string[];
  error?: string;
}

export const send: Send = (res, code, body) => {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
};

/** the project's main song: the one the project file names (Settings → Main audio), else the first audio file in the project's root folder.
 *  Only the root counts: sounds in media/, stems/ are never taken for the song. */
const mainAudio = (dir: string): string | undefined => {
  try {
    const roots = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.') && AUDIO_EXT.includes(path.extname(e.name).toLowerCase())).map((e) => e.name).sort();
    const named = JSON.parse(fs.readFileSync(projectFileIn(dir), 'utf8'))?.audio;
    return roots.includes(named) ? named : roots[0];
  } catch { return undefined; }
};

export function projectApi(root: string, project: string) {
  const WORK = path.join(project, WORK_DIR);
  /** where the project is written; read from projectFileIn(project) (mv.project.json until the folder is migrated) */
  const FILE = path.join(project, PROJECT_FILE);
  /** the folder's format, as its project file says (1 when it does not say); null without a project file */
  const versionOnDisk = (): number | null => {
    const f = projectFileIn(project);
    if (!fs.existsSync(f)) return null;
    try { return Number(JSON.parse(fs.readFileSync(f, 'utf8'))?.version) || 1; } catch { return null; }
  };
  /** the rolling backups of the project file, and the copies kept whole before a change of format */
  const BACKUPS = path.join(project, BACKUP_DIR, 'project');
  const story = projectRoutes(root, project);
  const morph = morphApi(root, project);
  const script = scriptApi(project);
  const boards = boardFiles(project);
  const storyboards = storyboardFiles(project);
  /** the project file is written without the storyboard's clips: they go to script/fountain/<chapter>/storyboard.json (storyboardFiles.ts) */
  const writeProject = (j: any) => { const rest = storyboards.save(j); fs.writeFileSync(FILE + '.tmp', JSON.stringify(rest, null, 1)); fs.renameSync(FILE + '.tmp', FILE); };
  /** the stem audios' sessions, in the project the editor has, in their own folders on disk */
  const stems = stemFiles(project);
  const importer = importApi(root, project, stems);
  const exporter = exportApi(project);
  const chroma = chromaApi(root, project);
  const storage = storageApi(project);
  const vc = gitApi(project);

  // ---- render: exports run in the page (src/render/export.ts) and stream into out/ (exportApi.ts) ----


  // ---- opening: analysis + media scan ------------------------------------------------------------------------------
  let prep: PrepState | null = null;
  /** Start what the project lacks before the editor can open (runs as jobs). Polling (`retry` false) reports a failure
   *  instead of starting over; opening the page again retries. A song added after a lyrics-first start is analysed the
   *  next time the project is opened. */
  function prepare(retry: boolean): PrepState {
    if (prep?.state === 'running' || (prep?.state === 'error' && !retry)) return prep;
    const steps: { cmd: string; args: string[]; cwd: string; label: string }[] = [];
    // a folder of an older format (its project file's version, or still mv.project.json) is brought up to date first,
    // before the editor loads it: no page can save the old paths back meanwhile
    const v = versionOnDisk();
    let updated = false;
    if (v !== null && (v < PROJECT_VERSION || path.basename(projectFileIn(project)) === LEGACY_PROJECT_FILE)) {
      steps.push({ cmd: process.execPath, args: [path.join(root, 'scripts', 'migrate-layout.mjs'), project], cwd: root, label: `Updating the project folder to version ${PROJECT_VERSION}` });
      updated = true;
    }
    if (!fs.existsSync(path.join(WORK, 'analysis.json'))) {
      const audio = mainAudio(project);
      // lyrics-first: no song yet — the editor opens on the Lyrics stage
      if (audio) steps.push({ cmd: tool('python'), args: [path.join(root, 'analyze', 'analyze.py'), path.join(project, audio), WORK], cwd: root, label: `Analysing ${audio}` });
    }
    // the media list is the project's (the ids the clips use); its thumbnails and proxies are caches: a fresh copy of the
    // project (a clone, or _phantasma/ deleted) has the list but not them
    if (!fs.existsSync(path.join(project, MEDIA_FILE)) || !fs.existsSync(path.join(WORK, 'thumbs'))) {
      steps.push({ cmd: process.execPath, args: [path.join(root, 'scripts', 'media.mjs'), project], cwd: root, label: 'Scanning media and building proxies' });
    } else if (updated) {
      // sounds the update moved into the media folder are in the list from the start
      steps.push({ cmd: process.execPath, args: [path.join(root, 'scripts', 'media.mjs'), project, '--no-proxies'], cwd: root, label: 'Listing the media' });
    }
    if (!steps.length) return (prep = { state: 'ready', log: prep?.log ?? [] });
    const p: PrepState = (prep = { state: 'running', log: [] });
    jobs.spawn({
      kind: 'prepare',
      title: 'Opening the project',
      steps,
      onLine: (l) => { p.log.push(l); if (p.log.length > 200) p.log.splice(0, 100); },
      onDone: (v) => {
        p.state = v.state === 'done' ? 'ready' : 'error';
        if (v.state !== 'done') p.error = v.error ?? v.state;
      },
    });
    return p;
  }

  // ---- the endpoints -----------------------------------------------------------------------------------------------
  async function handle(req: any, res: any, u: URL): Promise<boolean> {
    const url = u.pathname;
    const json = async () => JSON.parse((await readBody(req)) || '{}');
    if (await jobsApi(project, req, res, u, json, send)) return true;
    if (await story(req, res, u, json, send)) return true;
    if (await morph(req, res, u, json, send)) return true;
    if (await script(req, res, u, send)) return true;
    if (await importer(req, res, u, json, send)) return true;
    if (await stems.handle(req, res, u, json, send)) return true;
    if (await exporter(req, res, u, json, send)) return true;
    if (await chroma(req, res, u, send)) return true;
    if (await storage(req, res, u, send)) return true;
    if (await vc(req, res, u, json, send)) return true;
    if (url === '/api/info') {
      // the song files of the project's root folder; the main one (the one the project names, else the first) leads
      const main = mainAudio(project);
      const audio = fs.readdirSync(project, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.') && AUDIO_EXT.includes(path.extname(e.name).toLowerCase())).map((e) => e.name).sort().sort((a, b) => +(b === main) - +(a === main));
      send(res, 200, { dir: project, name: path.basename(project), audio, hasProject: fs.existsSync(projectFileIn(project)) });
      return true;
    }
    if (url === '/api/project' && req.method === 'GET') {
      const READ = projectFileIn(project);
      if (!fs.existsSync(READ)) { send(res, 404, { error: 'no project' }); return true; }
      // the boards of the Plan are folders of their own (boards/, server/boardFiles.ts): put back in the project the editor gets. Reading
      // files what the boards show (pictures from the inbox ideas/ go to their board's folder) and cuts a project that still holds its boards inside
      const raw = storyboards.join(JSON.parse(fs.readFileSync(READ, 'utf8'))); // the chapters' storyboard clips back in
      let whole = raw;
      if (raw?.plan) {
        const was = fs.readFileSync(READ, 'utf8');
        const r = boards.save(boards.join(raw));
        const text = JSON.stringify(storyboards.cut(r.rest).rest, null, 1);
        if (text !== was) {
          if (inline(raw)) { // the old file is kept whole, once
            const before = path.join(BACKUPS, 'mv.project.before-board-files.json');
            fs.mkdirSync(BACKUPS, { recursive: true });
            if (!fs.existsSync(before)) fs.copyFileSync(READ, before);
          }
          writeProject(r.rest);
        }
        whole = r.whole;
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(stems.join(whole)));
      return true;
    }
    if (url === '/api/project' && req.method === 'PUT') {
      const body = await readBody(req);
      const next = stems.save(JSON.parse(body)); // (validates) the stem audios' sessions go to their folders
      const READ = projectFileIn(project);
      // the folder's format is the server's: kept as it is on disk (a page loaded before a migration must not claim it),
      // the current one for a new project
      next.version = versionOnDisk() ?? PROJECT_VERSION;
      // the first save of a project made before the storyboard was removed: keep the old file whole, once
      // (its AI shot list and stock picks have no place in the new shape)
      const legacyCopy = path.join(BACKUPS, 'mv.project.before-storyboard-removal.json');
      if (fs.existsSync(READ) && !fs.existsSync(legacyCopy) && /"storyboard"\s*:/.test(fs.readFileSync(READ, 'utf8')) && !/"storyboard"\s*:/.test(body)) {
        fs.mkdirSync(BACKUPS, { recursive: true });
        fs.copyFileSync(READ, legacyCopy);
      }
      if (fs.existsSync(READ)) {
        // rolling backups, at most one per minute, the newest kept (Settings → Project → Storage → Keep; 40 by default)
        const bdir = BACKUPS;
        fs.mkdirSync(bdir, { recursive: true });
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
        const bfile = path.join(bdir, `project-${stamp}.json`);
        if (!fs.existsSync(bfile)) { // the whole project, boards in (restoring it: copy it over phantasma.json, the boards are cut out again)
          try { const old = storyboards.join(JSON.parse(fs.readFileSync(READ, 'utf8'))); fs.writeFileSync(bfile, JSON.stringify(old?.plan ? boards.join(old) : old, null, 1)); } catch { fs.copyFileSync(READ, bfile); }
        }
        const all = fs.readdirSync(bdir).filter((f) => /^project-.*\.json$/.test(f)).sort(); // not backups/boards/ and the like (unlinking a folder threw: the save failed, every time)
        all.slice(0, Math.max(0, all.length - setting('keep.projectBackups', project))).forEach((f) => fs.unlinkSync(path.join(bdir, f)));
      }
      const saved = boards.save(next); // the boards to their folders first, then the project without them
      writeProject(saved.rest);
      send(res, 200, { ok: true, remap: saved.remap }); // remap: pictures that moved, [from, to]: the editor follows them
      return true;
    }
    if (url === '/api/shaders' && req.method === 'GET') {
      // generator, effect and transition shaders: the project's (<project>/shaders) and the library's (mvgen/shaders)
      const files = listShaders(path.join(project, 'shaders')).map((f) => `shaders/${f}`);
      send(res, 200, { files, library: listShaders(path.join(root, 'shaders')) });
      return true;
    }
    if (url === '/api/shaders' && req.method === 'POST') {
      const { name, kind } = await json();
      const base = String(name ?? '').trim().replace(/\.(frag|glsl)$/i, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!base) { send(res, 400, { error: 'shader name required' }); return true; }
      const type = kind === 'effect' || kind === 'transition' ? kind : 'generator';
      const rel = `shaders/${type}s/${base}.frag`;
      const file = path.join(project, rel);
      if (fs.existsSync(file)) { send(res, 409, { error: `${rel} already exists` }); return true; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const template = fs.readFileSync(path.join(root, 'src', 'gen', `${type === 'generator' ? 'shader' : type}-template.frag`), 'utf8');
      fs.writeFileSync(file, template.replace(/@name \w+/, `@name ${base}`));
      send(res, 200, { file: rel });
      return true;
    }
    if (url === '/api/generators' && req.method === 'GET') {
      // script generators (JavaScript): the project's (<project>/generators) and the library's (mvgen/generators)
      send(res, 200, { files: listGenerators(path.join(project, 'generators')).map((f) => `generators/${f}`), library: listGenerators(path.join(root, 'generators')) });
      return true;
    }
    if (url === '/api/generators' && req.method === 'POST') {
      const { name } = await json();
      const base = String(name ?? '').trim().replace(/\.m?js$/i, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!base) { send(res, 400, { error: 'generator name required' }); return true; }
      const rel = `generators/${base}.js`;
      const file = path.join(project, rel);
      if (fs.existsSync(file)) { send(res, 409, { error: `${rel} already exists` }); return true; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, fs.readFileSync(path.join(root, 'src', 'gen', 'script-template.js'), 'utf8').replace(/@name \w+/, `@name ${base}`));
      send(res, 200, { file: rel });
      return true;
    }
    if (url === '/api/rigs' && req.method === 'GET') {
      // skeleton layers: rig JSON files in <project>/rigs (any depth)
      const files: string[] = [];
      const walk = (d: string) => {
        if (!fs.existsSync(d)) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.isDirectory()) walk(path.join(d, e.name));
          else if (/\.rig\.json$/i.test(e.name)) files.push(path.relative(project, path.join(d, e.name)).split(path.sep).join('/'));
        }
      };
      walk(path.join(project, 'rigs'));
      send(res, 200, { files: files.sort() });
      return true;
    }
    if (url === '/api/daw/files' && req.method === 'GET') {
      // stems for the DAW stage (stems/ or Stems/, any depth), other audio in the project root, and the sounds of the media folders
      const walk = (d: string, depth: number, out: string[]) => {
        if (!fs.existsSync(d) || depth > 3 || fs.existsSync(path.join(d, STEMS_FILE))) return; // (a stem audio is one sound: Media lists it)
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name.startsWith('.')) continue;
          if (e.isDirectory()) walk(path.join(d, e.name), depth + 1, out);
          else if (AUDIO_EXT.includes(path.extname(e.name).toLowerCase())) out.push(path.relative(project, path.join(d, e.name)).split(path.sep).join('/'));
        }
      };
      const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
      const stems: string[] = [];
      const dir = ['stems', 'Stems', 'STEMS'].map((d) => path.join(project, d)).find((d) => fs.existsSync(d));
      if (dir) walk(dir, 0, stems);
      const audio = fs.readdirSync(project).filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase()));
      send(res, 200, { stems: stems.sort(byName), audio, sounds: soundsOnDisk(project).sort(byName) });
      return true;
    }
    if (url === '/api/daw/mix' && req.method === 'GET') {
      // the bounced DAW mix: which session it was made from (mix.json is written last, after the analysis)
      const f = path.join(WORK, 'daw', 'mix.json');
      const ok = fs.existsSync(f) && fs.existsSync(path.join(WORK, 'daw', 'mix.wav'));
      send(res, 200, ok ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});
      return true;
    }
    if (url === '/api/daw/out' && req.method === 'PUT') {
      // the editor's bounce of the DAW mix + its analysis → _phantasma/daw/ (raw body, streamed, atomic)
      const name = u.searchParams.get('name') ?? '';
      if (!['mix.wav', 'mix.json', 'analysis.json', 'bands.u8', 'scalars.u8', 'wave.i8'].includes(name)) { send(res, 400, { error: 'bad name' }); return true; }
      const d = path.join(WORK, 'daw');
      fs.mkdirSync(d, { recursive: true });
      const tmp = path.join(d, `${name}.tmp`);
      await new Promise<void>((ok, fail) => {
        const w = fs.createWriteStream(tmp);
        req.pipe(w);
        w.on('finish', () => ok());
        w.on('error', fail);
        req.on('error', fail);
      });
      fs.renameSync(tmp, path.join(d, name));
      send(res, 200, { ok: true, bytes: fs.statSync(path.join(d, name)).size });
      return true;
    }
    if (url === '/api/clipaudio' && req.method === 'POST') {
      // a video's sound as a WAV (48 kHz stereo) → <first media folder>/clips/<name>-<hash>.wav, made once per file version.
      // The hash is of the file's name and size, not its folder or date: the WAV is versioned with the project, and a clone
      // or a moved folder must find it again
      const src = String((await json()).src ?? '').replace(/\\/g, '/');
      const abs = path.resolve(project, src);
      if (!src || !abs.startsWith(project + path.sep) || !fs.existsSync(abs)) { send(res, 400, { error: `no such file in the project (${src})` }); return true; }
      const st = fs.statSync(abs);
      let h = 0x811c9dc5;
      for (const ch of `${path.basename(src)}|${st.size}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
      const base = path.basename(src, path.extname(src)).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'clip';
      const d = path.join(project, firstMediaDir(project), CLIP_AUDIO_SUBDIR);
      const out = path.join(d, `${base}-${(h >>> 0).toString(36)}.wav`);
      const rel = path.relative(project, out).split(path.sep).join('/');
      if (fs.existsSync(out)) { send(res, 200, { path: rel }); return true; }
      fs.mkdirSync(d, { recursive: true });
      const tmp = `${out}.tmp.wav`;
      const err = await new Promise<string | null>((ok) => {
        let e = '';
        const p = spawn(tool('ffmpeg'), ['-y', '-v', 'error', '-i', abs, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', tmp]);
        p.stderr.on('data', (x) => { e += x; });
        p.on('error', (x) => ok(String(x.message)));
        p.on('exit', (c) => ok(c === 0 ? null : e || `ffmpeg exited ${c}`));
      });
      if (err) {
        fs.rmSync(tmp, { force: true });
        const none = /matches no streams|does not contain any stream|Stream map/i.test(err);
        send(res, none ? 422 : 500, { error: none ? 'this video has no sound' : err.trim().split('\n').slice(-2).join(' ') });
        return true;
      }
      fs.renameSync(tmp, out);
      send(res, 200, { path: rel });
      return true;
    }
    if (url === '/api/daw/bake' && req.method === 'PUT') {
      // a baked group of DAW blocks (pauses included) or a baked Wave edit → <first media folder>/audio/baked/<name>-<n>.wav, never
      // overwriting; `near` (a project file: the song a Wave edit was made from) puts it in that file's folder instead
      const base = (u.searchParams.get('name') ?? 'joined').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'joined';
      const near = u.searchParams.get('near');
      const nearAbs = near ? path.resolve(project, near) : '';
      const d = nearAbs && nearAbs.startsWith(project + path.sep) ? path.dirname(nearAbs) : path.join(project, firstMediaDir(project), BAKED_AUDIO_SUBDIR);
      fs.mkdirSync(d, { recursive: true });
      let n = 1, file = path.join(d, `${base}.wav`);
      while (fs.existsSync(file)) file = path.join(d, `${base}-${++n}.wav`);
      const tmp = `${file}.tmp`;
      await new Promise<void>((ok, fail) => {
        const w = fs.createWriteStream(tmp);
        req.pipe(w);
        w.on('finish', () => ok());
        w.on('error', fail);
        req.on('error', fail);
      });
      fs.renameSync(tmp, file);
      send(res, 200, { path: path.relative(project, file).split(path.sep).join('/'), bytes: fs.statSync(file).size });
      return true;
    }
    if (url === '/api/media') {
      const f = path.join(project, MEDIA_FILE);
      send(res, 200, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { media: [] });
      return true;
    }
    if (url === '/api/precomps' && req.method === 'GET') {
      // prerendered compositions: <first media folder>/precomps/
      const rel = `${firstMediaDir(project)}/${PRECOMP_SUBDIR}`;
      const dir = path.join(project, rel);
      const files = fs.existsSync(dir)
        ? fs.readdirSync(dir).filter((f) => /\.mp4$/i.test(f)).map((f) => {
            const st = fs.statSync(path.join(dir, f));
            return { name: f, rel: `${rel}/${f}`, size: st.size, mtime: st.mtimeMs };
          })
        : [];
      send(res, 200, { dir: rel, files });
      return true;
    }
    if (url === '/api/render/files' && req.method === 'GET') {
      const dir = path.join(project, 'out');
      const files = fs.existsSync(dir)
        ? fs.readdirSync(dir).filter((f) => /\.(mp4|png|wav)$/i.test(f)).map((f) => {
            const st = fs.statSync(path.join(dir, f));
            return { name: f, path: path.join(dir, f), size: st.size, mtime: st.mtimeMs };
          }).sort((a, b) => b.mtime - a.mtime).slice(0, 30)
        : [];
      send(res, 200, { dir, files });
      return true;
    }
    return false;
  }

  return {
    handle,
    prepare,
    /** where a project path (a picture of a board) is now, if it moved: null when no file is there */
    moved: (rel: string) => boards.moved(rel),
    /** something is running for this project (a job, a generation): it can't be renamed now */
    busy: () => prep?.state === 'running' || jobs.busy(project) || generating(project),
    /** the server lets go of the project (after a rename): nothing of its own to stop (exports run in the page) */
    dispose: () => undefined,
  };
}

export type ProjectApi = ReturnType<typeof projectApi>;
