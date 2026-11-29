import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { storyApi } from './server/storyApi';

const ROOT = __dirname;
const PROJECT = path.resolve(process.env.MV_PROJECT ?? process.cwd());
/** set by the project manager so several projects can share its port: /p/<name>/ */
const BASE = process.env.MV_BASE || '/';
const WORK = path.join(PROJECT, '_phantasma');
const PROJECT_FILE = path.join(PROJECT, 'mv.project.json');
const AUDIO_EXT = ['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg'];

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
let job: RenderJob | null = null;
/** the face analysis (analyze/faces.py) started from the editor */
let faceJob: { running: boolean; log: string[]; code: number | null; name: string } | null = null;

function api(): Plugin {
  const readBody = (req: any) =>
    new Promise<string>((res) => {
      let b = '';
      req.on('data', (c: Buffer) => (b += c));
      req.on('end', () => res(b));
    });
  const send = (res: any, code: number, body: unknown) => {
    res.statusCode = code;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  const story = storyApi(ROOT, PROJECT);
  return {
    name: 'phantasma-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        // behind the project manager the editor lives under a base like /p/<name>/ (vite strips it only after this
        // middleware): take it off here so the api paths match
        let url = req.url ?? '';
        if (BASE !== '/' && url.startsWith(BASE)) url = '/' + url.slice(BASE.length);
        if (!url.startsWith('/api/')) return next();
        req.url = url;
        try {
          const u = new URL(url, 'http://x');
          const json = async () => JSON.parse((await readBody(req)) || '{}');
          if (await story(req, res, u, json, send)) return;
          if (url === '/api/info') {
            const audio = fs.readdirSync(PROJECT).filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase()));
            return send(res, 200, { dir: PROJECT, name: path.basename(PROJECT), audio, hasProject: fs.existsSync(PROJECT_FILE) });
          }
          if (url === '/api/project' && req.method === 'GET') {
            if (!fs.existsSync(PROJECT_FILE)) return send(res, 404, { error: 'no project' });
            res.setHeader('content-type', 'application/json');
            return res.end(fs.readFileSync(PROJECT_FILE));
          }
          if (url === '/api/project' && req.method === 'PUT') {
            const body = await readBody(req);
            JSON.parse(body); // validate
            if (fs.existsSync(PROJECT_FILE)) {
              // rolling backups, at most one per minute, keep 40
              const bdir = path.join(WORK, 'backups');
              fs.mkdirSync(bdir, { recursive: true });
              const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
              const bfile = path.join(bdir, `project-${stamp}.json`);
              if (!fs.existsSync(bfile)) fs.copyFileSync(PROJECT_FILE, bfile);
              const all = fs.readdirSync(bdir).sort();
              all.slice(0, Math.max(0, all.length - 40)).forEach((f) => fs.unlinkSync(path.join(bdir, f)));
            }
            fs.writeFileSync(PROJECT_FILE + '.tmp', body);
            fs.renameSync(PROJECT_FILE + '.tmp', PROJECT_FILE);
            return send(res, 200, { ok: true });
          }
          if (u.pathname === '/api/faces/sheets' && req.method === 'GET') {
            // pictures that could be a sheet of faces (any depth, not in the outputs)
            const files: string[] = [];
            const walk = (d: string, depth: number) => {
              if (depth > 4) return;
              for (const e of fs.readdirSync(d, { withFileTypes: true })) {
                if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === '_phantasma' || e.name === 'faces') continue;
                if (e.isDirectory()) walk(path.join(d, e.name), depth + 1);
                else if (/\.(png|jpe?g|webp)$/i.test(e.name)) files.push(path.relative(PROJECT, path.join(d, e.name)).split(path.sep).join('/'));
              }
            };
            walk(PROJECT, 0);
            const py = [path.join(ROOT, '.venv-face', 'bin', 'python'), path.join(ROOT, '.venv-face', 'Scripts', 'python.exe')].find((f) => fs.existsSync(f));
            return send(res, 200, { files: files.sort().slice(0, 500), ready: !!py && fs.existsSync(path.join(process.env.HOME ?? process.env.USERPROFILE ?? '', '.cache', 'mvgen', 'face_landmarker.task')), venv: !!py });
          }
          if (url === '/api/faces/analyze' && req.method === 'GET') return send(res, 200, faceJob ?? { running: false, log: [], code: null, name: '' });
          if (url === '/api/faces/analyze' && req.method === 'POST') {
            if (faceJob?.running) return send(res, 409, { error: 'an analysis is already running' });
            const o = await json();
            const sheets: string[] = Array.isArray(o.sheets) ? o.sheets.map(String) : [];
            const name = String(o.name ?? '').trim();
            const int = (v: unknown, d: number) => { const n = Math.round(Number(v)); return n >= 1 && n <= 20 ? n : d; };
            if (!sheets.length) return send(res, 400, { error: 'pick at least one sheet' });
            for (const sh of sheets) {
              const abs = path.resolve(PROJECT, sh);
              if (!abs.startsWith(PROJECT + path.sep) || !fs.existsSync(abs)) return send(res, 400, { error: `no such picture: ${sh}` });
            }
            if (name && !/^[\w-]+$/.test(name)) return send(res, 400, { error: 'the name can have letters, digits, - and _' });
            const py = [path.join(ROOT, '.venv-face', 'bin', 'python'), path.join(ROOT, '.venv-face', 'Scripts', 'python.exe')].find((f) => fs.existsSync(f));
            if (!py) return send(res, 400, { error: 'no .venv-face yet: see the setup at the top of analyze/faces.py' });
            const args = [path.join(ROOT, 'analyze', 'faces.py'), PROJECT, ...sheets];
            if (o.grid) args.push('--cols', String(int(o.cols, 2)), '--rows', String(int(o.rows, 3)));
            else args.push('--plain'); // single pictures: no grid / label handling
            if (name) args.push('--name', name);
            const proc = spawn(py, args, { cwd: ROOT });
            const j = { running: true, log: [`$ faces.py ${sheets.join(' ')}`], code: null as number | null, name };
            faceJob = j;
            const onData = (d: Buffer) => { for (const line of d.toString().split(/\r?\n/)) if (line.trim()) j.log.push(line.trim()); if (j.log.length > 300) j.log.splice(0, 100); };
            proc.stdout.on('data', onData);
            proc.stderr.on('data', onData);
            proc.on('error', (err) => { j.log.push(String(err)); j.running = false; j.code = -1; });
            proc.on('exit', (code) => { j.running = false; j.code = code ?? -1; });
            return send(res, 200, { ok: true });
          }
          if (url === '/api/faces/edit' && req.method === 'PUT') {
            // point editor: a face set's manual edits, beside its faces.json (the set folder must be inside the project)
            const { dir, edits } = await json();
            const abs = path.resolve(PROJECT, String(dir ?? ''));
            if (!abs.startsWith(PROJECT + path.sep) || !fs.existsSync(path.join(abs, 'faces.json'))) return send(res, 400, { error: 'not a face set folder' });
            fs.writeFileSync(path.join(abs, 'faces.edit.json'), JSON.stringify(edits, null, 1));
            return send(res, 200, { ok: true });
          }
          if (u.pathname === '/api/faces/layer' && (req.method === 'PUT' || req.method === 'DELETE')) {
            // manual morph mesh: a layer's own pixels for one picture → <set>/_phantasma/layers/<layer>/<file>.png
            const abs = path.resolve(PROJECT, u.searchParams.get('dir') ?? '');
            const layer = u.searchParams.get('layer') ?? '', file = u.searchParams.get('file') ?? '';
            if (!abs.startsWith(PROJECT + path.sep) || !fs.existsSync(path.join(abs, 'faces.json'))) return send(res, 400, { error: 'not a face set folder' });
            if (!/^[\w-]+$/.test(layer) || !/^[\w.-]+\.png$/.test(file) || file.startsWith('.')) return send(res, 400, { error: 'bad layer / file name' });
            const out = path.join(abs, '_phantasma', 'layers', layer, file);
            if (req.method === 'DELETE') { if (fs.existsSync(out)) fs.unlinkSync(out); return send(res, 200, { ok: true }); }
            const chunks: Buffer[] = [];
            await new Promise<void>((ok, bad) => { req.on('data', (c: Buffer) => chunks.push(c)); req.on('end', () => ok()); req.on('error', bad); });
            fs.mkdirSync(path.dirname(out), { recursive: true });
            fs.writeFileSync(out + '.tmp', Buffer.concat(chunks));
            fs.renameSync(out + '.tmp', out);
            return send(res, 200, { ok: true });
          }
          if (url === '/api/scenes' && req.method === 'GET') {
            // scene layers: GLSL files in <project>/scenes (any depth)
            const dir = path.join(PROJECT, 'scenes');
            const files: string[] = [];
            const walk = (d: string) => {
              if (!fs.existsSync(d)) return;
              for (const e of fs.readdirSync(d, { withFileTypes: true })) {
                if (e.isDirectory()) walk(path.join(d, e.name));
                else if (/\.(frag|glsl)$/i.test(e.name)) files.push(path.relative(PROJECT, path.join(d, e.name)).split(path.sep).join('/'));
              }
            };
            walk(dir);
            return send(res, 200, { files: files.sort() });
          }
          if (url === '/api/rigs' && req.method === 'GET') {
            // skeleton layers: rig JSON files in <project>/rigs (any depth)
            const dir = path.join(PROJECT, 'rigs');
            const files: string[] = [];
            const walk = (d: string) => {
              if (!fs.existsSync(d)) return;
              for (const e of fs.readdirSync(d, { withFileTypes: true })) {
                if (e.isDirectory()) walk(path.join(d, e.name));
                else if (/\.rig\.json$/i.test(e.name)) files.push(path.relative(PROJECT, path.join(d, e.name)).split(path.sep).join('/'));
              }
            };
            walk(dir);
            return send(res, 200, { files: files.sort() });
          }
          if (url === '/api/daw/files' && req.method === 'GET') {
            // DAW stage: stems (stems/ or Stems/, any depth) + other audio in the project root
            const stems: string[] = [];
            const walk = (d: string, depth: number) => {
              if (!fs.existsSync(d) || depth > 3) return;
              for (const e of fs.readdirSync(d, { withFileTypes: true })) {
                if (e.name.startsWith('.')) continue;
                if (e.isDirectory()) walk(path.join(d, e.name), depth + 1);
                else if (AUDIO_EXT.includes(path.extname(e.name).toLowerCase())) stems.push(path.relative(PROJECT, path.join(d, e.name)).split(path.sep).join('/'));
              }
            };
            const dir = ['stems', 'Stems', 'STEMS'].map((d) => path.join(PROJECT, d)).find((d) => fs.existsSync(d));
            if (dir) walk(dir, 0);
            const audio = fs.readdirSync(PROJECT).filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase()));
            return send(res, 200, { stems: stems.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), audio });
          }
          if (url === '/api/daw/mix' && req.method === 'GET') {
            // the bounced DAW mix: which session it was made from (mix.json is written last, after the analysis)
            const f = path.join(WORK, 'daw', 'mix.json');
            const ok = fs.existsSync(f) && fs.existsSync(path.join(WORK, 'daw', 'mix.wav'));
            return send(res, 200, ok ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});
          }
          if (u.pathname === '/api/daw/out' && req.method === 'PUT') {
            // the editor's bounce of the DAW mix + its analysis → _phantasma/daw/ (raw body, streamed, atomic)
            const name = u.searchParams.get('name') ?? '';
            if (!['mix.wav', 'mix.json', 'analysis.json', 'bands.u8', 'scalars.u8', 'wave.i8'].includes(name)) return send(res, 400, { error: 'bad name' });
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
            return send(res, 200, { ok: true, bytes: fs.statSync(path.join(d, name)).size });
          }
          if (url === '/api/scenes' && req.method === 'POST') {
            const { name } = JSON.parse((await readBody(req)) || '{}');
            const base = String(name ?? '').trim().replace(/\.(frag|glsl)$/i, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
            if (!base) return send(res, 400, { error: 'scene name required' });
            const rel = `scenes/${base}.frag`;
            const file = path.join(PROJECT, rel);
            if (fs.existsSync(file)) return send(res, 409, { error: `${rel} already exists` });
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, fs.readFileSync(path.join(ROOT, 'src', 'gen', 'scene-template.frag'), 'utf8').replace('@name Scene', `@name ${base}`));
            return send(res, 200, { file: rel });
          }
          if (url === '/api/media') {
            const f = path.join(WORK, 'media.json');
            return send(res, 200, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { media: [] });
          }
          if (url === '/api/render' && req.method === 'GET') {
            if (!job) return send(res, 200, { running: false });
            const { proc, ...rest } = job;
            return send(res, 200, { ...rest, log: rest.log.slice(-200) });
          }
          if (url === '/api/render/files' && req.method === 'GET') {
            const dir = path.join(PROJECT, 'out');
            const files = fs.existsSync(dir)
              ? fs.readdirSync(dir).filter((f) => /\.(mp4|png)$/i.test(f)).map((f) => {
                  const st = fs.statSync(path.join(dir, f));
                  return { name: f, path: path.join(dir, f), size: st.size, mtime: st.mtimeMs };
                }).sort((a, b) => b.mtime - a.mtime).slice(0, 30)
              : [];
            return send(res, 200, { dir, files });
          }
          if (url === '/api/render' && req.method === 'POST') {
            if (job?.running) return send(res, 409, { error: 'render already running' });
            const opts = JSON.parse((await readBody(req)) || '{}');
            const args = [path.join(ROOT, 'scripts', 'render.mjs'), PROJECT];
            if (opts.draft) args.push('--draft');
            if (opts.preview) args.push('--preview');
            if (opts.procs) args.push('--procs', String(opts.procs));
            if (opts.priority) args.push('--priority', String(opts.priority));
            if (opts.crf) args.push('--crf', String(opts.crf));
            if (opts.from != null) args.push('--from', String(opts.from));
            if (opts.to != null) args.push('--to', String(opts.to));
            if (opts.still) args.push('--still', '--at', String(opts.at ?? 0));
            const proc = spawn(process.execPath, args, { cwd: ROOT });
            const j: RenderJob = { proc, running: true, progress: 0, log: [], startedAt: Date.now(), opts, phase: opts.still ? 'still' : 'bundling' };
            job = j;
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
                }
                const ph = clean.match(/^phase: (\w+)$/);
                if (ph) j.phase = ph[1];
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
            });
            return send(res, 200, { ok: true });
          }
          if (url === '/api/render' && req.method === 'DELETE') {
            const pid = job?.proc?.pid;
            if (job) job.cancelled = true;
            // the render spawns headless browsers + ffmpeg: take the whole tree down, not just node
            if (pid && process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F']);
            else job?.proc?.kill();
            return send(res, 200, { ok: true });
          }
          send(res, 404, { error: 'unknown endpoint' });
        } catch (e: any) {
          send(res, 500, { error: String(e?.message ?? e), runId: e?.runId });
        }
      });
    },
  };
}

export default defineConfig({
  root: path.join(ROOT, 'src', 'editor'),
  base: BASE,
  publicDir: PROJECT,
  plugins: [react(), api()],
  server: { port: Number(process.env.MV_PORT ?? 5190), strictPort: false },
  optimizeDeps: { include: ['react', 'react-dom', 'remotion', '@remotion/player', 'immer'] },
});
