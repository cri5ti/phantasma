// Everything one project serves under /p/<name>/api/… : the project file, shaders, rigs, DAW files, media, render, and
// the stage APIs (story, morph, jobs). One instance per project folder, made the first time the project is opened and
// kept while the server runs (server/app.ts). Paths given to `handle` are the project-local ones (/api/…).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { listShaders } from './shaderLib';
import { storyApi } from './storyApi';
import { morphApi } from './morphApi';
import { importApi } from './importApi';
import { generating } from './generateApi';
import { jobs, jobsApi } from './jobs';

export const AUDIO_EXT = ['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg'];
export const WORK_DIR = '_phantasma';
export const PROJECT_FILE = 'mv.project.json';

type Send = (res: any, code: number, body: unknown) => void;

interface RenderJob {
  proc: ChildProcess | null;
  running: boolean;
  progress: number;
  log: string[];
  out?: string;
  error?: string;
  startedAt: number;
  /** bundling | rendering | joining | still | done | cancelled */
  phase?: string;
  /** frames rendered / to render, and when the first frame landed (for the ETA) */
  done?: number;
  total?: number;
  renderStartedAt?: number;
  finishedAt?: number;
  summary?: string;
  opts?: Record<string, unknown>;
  cancelled?: boolean;
}

/** what opening a project needs first: the song's analysis, the media scan (both only when missing) */
export interface PrepState {
  state: 'ready' | 'running' | 'error';
  /** what it is doing, for the page shown meanwhile */
  log: string[];
  error?: string;
}

export const readBody = (req: any) =>
  new Promise<string>((res, rej) => {
    let b = '';
    req.on('data', (c: Buffer) => (b += c));
    req.on('end', () => res(b));
    req.on('error', rej);
  });

export const send: Send = (res, code, body) => {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
};

const findAudioDeep = (dir: string): string | undefined => {
  const walk = (rel: string): string | undefined => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === WORK_DIR || e.name === 'node_modules' || e.name === 'out') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { const f = walk(r); if (f) return f; }
      else if (AUDIO_EXT.includes(path.extname(e.name).toLowerCase())) return r;
    }
    return undefined;
  };
  return walk('');
};

export function projectApi(root: string, project: string) {
  const WORK = path.join(project, WORK_DIR);
  const FILE = path.join(project, PROJECT_FILE);
  const story = storyApi(root, project);
  const morph = morphApi(root, project);
  const importer = importApi(root, project);

  // ---- render ------------------------------------------------------------------------------------------------------
  let job: RenderJob | null = null;
  /** stop the running render (it spawns headless browsers + ffmpeg: on Windows the whole tree goes, not just node) */
  function killRender() {
    const pid = job?.proc?.pid;
    if (job) job.cancelled = true;
    if (pid && process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F']);
    else job?.proc?.kill();
  }

  function startRender(opts: Record<string, any>) {
    const args = [path.join(root, 'scripts', 'render.mjs'), project];
    if (opts.draft) args.push('--draft');
    if (opts.preview) args.push('--preview');
    if (opts.procs) args.push('--procs', String(opts.procs));
    if (opts.priority) args.push('--priority', String(opts.priority));
    if (opts.crf) args.push('--crf', String(opts.crf));
    if (opts.from != null) args.push('--from', String(opts.from));
    if (opts.to != null) args.push('--to', String(opts.to));
    if (opts.still) args.push('--still', '--at', String(opts.at ?? 0));
    const proc = spawn(process.execPath, args, { cwd: root });
    const j: RenderJob = { proc, running: true, progress: 0, log: [], startedAt: Date.now(), opts, phase: opts.still ? 'still' : 'bundling' };
    job = j;
    // the Jobs panel follows (and can stop) the render too
    const tr = jobs.track({ kind: 'render', title: opts.still ? 'Render still' : `Render${opts.preview ? ' preview' : opts.draft ? ' draft' : ''}`, cancel: () => killRender() });
    tr.update({ detail: j.phase });
    const onData = (d: Buffer) => {
      for (const line of d.toString().split(/\r?\n/)) {
        const clean = line.replace(/\x1b\[[0-9;]*m/g, '').trim();
        if (!clean) continue;
        const m = clean.match(/Rendered (\d+)\/(\d+)/) || clean.match(/Encoded (\d+)\/(\d+)/);
        if (m) {
          j.progress = Number(m[1]) / Number(m[2]);
          j.done = Number(m[1]);
          j.total = Number(m[2]);
          if (j.done > 0 && !j.renderStartedAt) j.renderStartedAt = Date.now();
          tr.update({ done: j.done, total: j.total, detail: j.phase });
        }
        const ph = clean.match(/^phase: (\w+)$/);
        if (ph) { j.phase = ph[1]; tr.update({ detail: j.phase }); }
        const sm = clean.match(/^\d+ frames in \d+s .*/);
        if (sm) j.summary = sm[0];
        const w = clean.match(/^wrote (.+)$/);
        if (w) j.out = w[1];
        j.log.push(clean);
        if (j.log.length > 400) j.log.splice(0, 200);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => {
      j.running = false;
      j.proc = null;
      j.finishedAt = Date.now();
      if (code !== 0 && !j.cancelled) j.error = `render exited with code ${code}`;
      j.phase = j.cancelled ? 'cancelled' : code === 0 ? 'done' : 'failed';
      tr.finish(code !== 0 && !j.cancelled ? j.error : undefined);
    });
  }

  // ---- opening: analysis + media scan ------------------------------------------------------------------------------
  let prep: PrepState | null = null;
  /** Start what the project lacks before the editor can open (runs as jobs). Polling (`retry` false) reports a failure
   *  instead of starting over; opening the page again retries. A song added after a lyrics-first start is analysed the
   *  next time the project is opened. */
  function prepare(retry: boolean): PrepState {
    if (prep?.state === 'running' || (prep?.state === 'error' && !retry)) return prep;
    const steps: { cmd: string; args: string[]; cwd: string; label: string }[] = [];
    if (!fs.existsSync(path.join(WORK, 'analysis.json'))) {
      const audio = findAudioDeep(project);
      // lyrics-first: no song yet — the editor opens on the Lyrics stage
      if (audio) steps.push({ cmd: 'python', args: [path.join(root, 'analyze', 'analyze.py'), path.join(project, audio), WORK], cwd: root, label: `Analysing ${audio}` });
    }
    if (!fs.existsSync(path.join(WORK, 'media.json'))) {
      steps.push({ cmd: process.execPath, args: [path.join(root, 'scripts', 'media.mjs'), project], cwd: root, label: 'Scanning media and building proxies' });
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
    if (await importer(req, res, u, json, send)) return true;
    if (url === '/api/info') {
      const audio = fs.readdirSync(project).filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase()));
      send(res, 200, { dir: project, name: path.basename(project), audio, hasProject: fs.existsSync(FILE) });
      return true;
    }
    if (url === '/api/project' && req.method === 'GET') {
      if (!fs.existsSync(FILE)) { send(res, 404, { error: 'no project' }); return true; }
      res.setHeader('content-type', 'application/json');
      res.end(fs.readFileSync(FILE));
      return true;
    }
    if (url === '/api/project' && req.method === 'PUT') {
      const body = await readBody(req);
      JSON.parse(body); // validate
      if (fs.existsSync(FILE)) {
        // rolling backups, at most one per minute, keep 40
        const bdir = path.join(WORK, 'backups');
        fs.mkdirSync(bdir, { recursive: true });
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
        const bfile = path.join(bdir, `project-${stamp}.json`);
        if (!fs.existsSync(bfile)) fs.copyFileSync(FILE, bfile);
        const all = fs.readdirSync(bdir).sort();
        all.slice(0, Math.max(0, all.length - 40)).forEach((f) => fs.unlinkSync(path.join(bdir, f)));
      }
      fs.writeFileSync(FILE + '.tmp', body);
      fs.renameSync(FILE + '.tmp', FILE);
      send(res, 200, { ok: true });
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
      // DAW stage: stems (stems/ or Stems/, any depth) + other audio in the project root
      const stems: string[] = [];
      const walk = (d: string, depth: number) => {
        if (!fs.existsSync(d) || depth > 3) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name.startsWith('.')) continue;
          if (e.isDirectory()) walk(path.join(d, e.name), depth + 1);
          else if (AUDIO_EXT.includes(path.extname(e.name).toLowerCase())) stems.push(path.relative(project, path.join(d, e.name)).split(path.sep).join('/'));
        }
      };
      const dir = ['stems', 'Stems', 'STEMS'].map((d) => path.join(project, d)).find((d) => fs.existsSync(d));
      if (dir) walk(dir, 0);
      const audio = fs.readdirSync(project).filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase()));
      send(res, 200, { stems: stems.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), audio });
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
    if (url === '/api/daw/bake' && req.method === 'PUT') {
      // a baked group of DAW blocks (pauses included) → _phantasma/daw/baked/<name>-<n>.wav, never overwriting
      const base = (u.searchParams.get('name') ?? 'joined').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'joined';
      const d = path.join(WORK, 'daw', 'baked');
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
      send(res, 200, { path: `${WORK_DIR}/daw/baked/${path.basename(file)}`, bytes: fs.statSync(file).size });
      return true;
    }
    if (url === '/api/media') {
      const f = path.join(WORK, 'media.json');
      send(res, 200, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { media: [] });
      return true;
    }
    if (url === '/api/render' && req.method === 'GET') {
      if (!job) { send(res, 200, { running: false }); return true; }
      const { proc, ...rest } = job;
      send(res, 200, { ...rest, log: rest.log.slice(-200) });
      return true;
    }
    if (url === '/api/render/files' && req.method === 'GET') {
      const dir = path.join(project, 'out');
      const files = fs.existsSync(dir)
        ? fs.readdirSync(dir).filter((f) => /\.(mp4|png)$/i.test(f)).map((f) => {
            const st = fs.statSync(path.join(dir, f));
            return { name: f, path: path.join(dir, f), size: st.size, mtime: st.mtimeMs };
          }).sort((a, b) => b.mtime - a.mtime).slice(0, 30)
        : [];
      send(res, 200, { dir, files });
      return true;
    }
    if (url === '/api/render' && req.method === 'POST') {
      if (job?.running) { send(res, 409, { error: 'render already running' }); return true; }
      startRender(await json());
      send(res, 200, { ok: true });
      return true;
    }
    if (url === '/api/render' && req.method === 'DELETE') {
      killRender();
      send(res, 200, { ok: true });
      return true;
    }
    return false;
  }

  return {
    handle,
    prepare,
    /** something is running for this project (a render, a job, a generation): it can't be renamed now */
    busy: () => !!job?.running || prep?.state === 'running' || jobs.busy(project) || generating(project),
    /** the server lets go of the project (after a rename): stop its render */
    dispose: () => { if (job?.running) killRender(); },
  };
}

export type ProjectApi = ReturnType<typeof projectApi>;
