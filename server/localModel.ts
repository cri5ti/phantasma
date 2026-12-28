// A picture model that runs on this machine in a warm python worker: the engine under the "SDXL-Turbo (Local)" and
// "Kandinsky ImageSR 2.0 (Local)" gateways (sdxlApi.ts, kandinskyApi.ts say what each needs). Everything is fetched the
// first time a picture is asked for, with one progress bar in the Log (a "download" job: bytes, speed, time left) that the
// picture's own row follows too:
//   1. the python packages, into the model's .venv-* (uv)      — only if that environment is not there yet
//   2. the weights, into <root>/.models/<folder>/              — resumable: a stopped download goes on from where it was
// then the worker (analyze/*worker.py) keeps the model loaded between pictures and exits when idle.
// Shared by every project (the weights and the worker live beside the editor, like .venv-mflux).
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { jobs, killTree, type Tracked } from './jobs';
import type { Venv } from '../src/core/settings';
import { childEnv, setting, tool, venvDir, venvPython } from './settings';

/** where the weights download from: Settings → Machine → Python & models (else HF_ENDPOINT in .env) */
const base = () => setting('models.hfEndpoint').trim().replace(/\/+$/, '') || 'https://huggingface.co';

export interface LocalModel {
  id: string;
  /** as messages name it */
  label: string;
  /** the Hugging Face repository, and the commit (or branch) of it */
  repo: string;
  revision: string;
  /** the files needed of it; the sizes are for the progress bar */
  files: [file: string, bytes: number][];
  /** where they go, under <root>/.models/ */
  folder: string;
  venv: Venv;
  /** what uv installs into that environment */
  packages: string[];
  /** the worker, in analyze/: gets the weights' folder as its argument */
  worker: string;
}

/** the model goes after this long without pictures (Settings → Machine → Performance) */
const idleMs = () => setting('perf.idleUnloadMin') * 60_000;

export const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

/** how far the first-time setup is (what a picture waiting for it shows) */
export interface Setup { stage: string; progress?: number; detail?: string }

interface Worker {
  proc: ChildProcess;
  ready: Promise<void>;
  pending: Map<number, { ok: (secs: number) => void; fail: (e: string) => void; tick: (m: any) => void }>;
  idle: NodeJS.Timeout | null;
  busy: number;
  chain: Promise<unknown>;
}
interface Download { promise: Promise<void>; ac: AbortController; subs: Set<(s: Setup) => void>; last: Setup }
/** what a worker says about a picture while it makes it */
export type Tick = (m: any) => void;
type Progress = (stage: string, fraction?: number, detail?: string) => void;
/** by model id; vite loads this module again when the config restarts, the workers stay */
interface Live { worker?: Worker | null; download?: Download | null; seq: number }
const G = globalThis as { __mvLocalModels?: Map<string, Live> };

export function localModel(root: string, def: LocalModel) {
  const all = (G.__mvLocalModels ??= new Map());
  const live: Live = all.get(def.id) ?? { seq: 0 };
  all.set(def.id, live);
  const { label, files: FILES } = def;
  const TOTAL = FILES.reduce((n, [, b]) => n + b, 0);
  const dir = path.join(root, '.models', def.folder);
  const venv = () => venvDir(root, def.venv); // Settings → Machine → Python & models
  const py = () => { const f = venvPython(root, def.venv); return fs.existsSync(f) ? f : undefined; };
  const uv = () => tool('uv', () => [path.join(os.homedir(), '.local', 'bin', 'uv'), '/opt/homebrew/bin/uv', '/usr/local/bin/uv'].find((c) => fs.existsSync(c)));
  const weightsDone = () => fs.existsSync(path.join(dir, '.complete')) && FILES.every(([f]) => fs.existsSync(path.join(dir, f)));

  // ---- first-time setup -----------------------------------------------------------------------------------------------

  /** the python packages, when there is no environment yet */
  async function installPackages(t: Tracked, signal: AbortSignal, say: (s: Setup) => void) {
    if (py()) return;
    say({ stage: 'setting up python packages' });
    t.update({ detail: 'setting up python packages (torch, diffusers…)', done: 0, total: 0 });
    const run = (args: string[]) => new Promise<void>((ok, fail) => {
      const p = spawn(uv(), args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', env: childEnv() });
      const stop = () => killTree(p);
      signal.addEventListener('abort', stop, { once: true });
      let tail = '';
      const take = (d: Buffer) => { for (const l of d.toString().split(/\r?\n/)) { const s = l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim(); if (s) { t.log(s.slice(0, 300)); tail = s; } } };
      p.stdout!.on('data', take); p.stderr!.on('data', take);
      p.on('error', (e) => fail(new Error(`uv is needed to set up the python packages (${e.message}): https://docs.astral.sh/uv/`)));
      p.on('exit', (code) => { signal.removeEventListener('abort', stop); if (signal.aborted) fail(new Error('cancelled')); else if (code) fail(new Error(`${args[0]} failed: ${tail.slice(0, 200)}`)); else ok(); });
    });
    const at = venv();
    await run(['venv', at, '--python', '3.12']);
    await run(['pip', 'install', '--python', path.join(at, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'), ...def.packages]);
  }

  /** the weights, file by file, each resumed from its .part */
  async function fetchWeights(t: Tracked, signal: AbortSignal, say: (s: Setup) => void) {
    if (weightsDone()) return;
    fs.mkdirSync(dir, { recursive: true });
    let done = FILES.reduce((n, [f, b]) => n + (fs.existsSync(path.join(dir, f)) ? b : 0), 0);
    const t0 = Date.now(), d0 = done;
    let lastPush = 0;
    const push = (now: number, name: string, force = false) => {
      if (!force && Date.now() - lastPush < 250) return;
      lastPush = Date.now();
      const rate = (now - d0) / Math.max(1, (Date.now() - t0) / 1000);
      const detail = `${gb(now)} of ${gb(TOTAL)}${rate > 0 ? ` · ${(rate / 1e6).toFixed(1)} MB/s` : ''} · ${name}`;
      t.update({ done: now, total: TOTAL, detail });
      say({ stage: `downloading ${label}`, progress: now / TOTAL, detail });
    };
    t.log(`from ${base()}/${def.repo} → ${dir}`);
    for (const [file, size] of FILES) {
      const target = path.join(dir, file);
      if (fs.existsSync(target)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const part = `${target}.part`;
      let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
      push(done + have, file, true);
      const res = await fetch(`${base()}/${def.repo}/resolve/${def.revision}/${file}`, { headers: { 'accept-encoding': 'identity', ...(have ? { range: `bytes=${have}-` } : {}) }, signal, redirect: 'follow' });
      if (res.status === 416) { // the .part is all there is
        fs.renameSync(part, target); done += size; continue;
      }
      if (!res.ok || !res.body) throw new Error(`${file}: ${res.status} ${res.statusText} from ${base()}`);
      if (have && res.status !== 206) { have = 0; fs.rmSync(part, { force: true }); } // the server ignored the range: from the start
      const want = Number(res.headers.get('content-length')) + have;
      const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
      let got = have;
      const body = Readable.fromWeb(res.body as any);
      body.on('data', (c: Buffer) => { got += c.length; push(done + got, file); });
      await pipeline(body, out);
      if (!res.headers.get('content-encoding') && Number.isFinite(want) && got !== want) throw new Error(`${file}: the download stopped at ${gb(got)} of ${gb(want)} (try again: it goes on from there)`);
      fs.renameSync(part, target);
      done += got;
    }
    fs.writeFileSync(path.join(dir, '.complete'), JSON.stringify({ repo: def.repo, revision: def.revision, at: new Date().toISOString() }));
    push(TOTAL, 'done', true);
  }

  /** the first-time setup, once: whoever asks while it runs follows the same one */
  function setup(): Download {
    if (live.download) return live.download;
    const ac = new AbortController();
    const subs = new Set<(s: Setup) => void>();
    const d: Download = { ac, subs, last: { stage: 'starting' }, promise: null as any };
    const t = jobs.track({ kind: 'download', title: `${label} · ${gb(TOTAL)}`, meta: { model: def.id, bytes: true }, cancel: () => ac.abort() });
    const say = (s: Setup) => { d.last = s; subs.forEach((f) => f(s)); };
    t.update({ detail: 'starting', done: 0, total: TOTAL });
    d.promise = (async () => {
      await installPackages(t, ac.signal, say);
      await fetchWeights(t, ac.signal, say);
    })().then(() => t.finish(), (e) => {
      const msg = ac.signal.aborted ? 'cancelled' : String(e instanceof Error ? e.message : e);
      t.finish(msg);
      throw new Error(msg);
    }).finally(() => { live.download = null; });
    d.promise.catch(() => { /* told to whoever waits for it */ });
    live.download = d;
    return d;
  }

  /** wait for the weights (and the packages), starting their download if they are not there: `say` follows it */
  async function ready(signal: AbortSignal, say: (s: Setup) => void) {
    if (py() && weightsDone()) return;
    const d = setup();
    d.subs.add(say);
    say(d.last);
    const stop = () => d.subs.delete(say);
    try {
      await Promise.race([d.promise, new Promise<never>((_, fail) => { if (signal.aborted) fail(new Error('cancelled')); signal.addEventListener('abort', () => fail(new Error('cancelled')), { once: true }); })]);
    } finally { stop(); }
  }

  // ---- the worker --------------------------------------------------------------------------------------------------

  function worker(): Worker {
    if (live.worker) return live.worker;
    const exe = py();
    if (!exe) throw new Error(`the python packages for ${label} are not installed yet`);
    const proc = spawn(exe, [path.join(root, 'analyze', def.worker), dir], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', env: childEnv({ PYTORCH_ENABLE_MPS_FALLBACK: '1', HF_HUB_OFFLINE: '1' }) });
    const w: Worker = { proc, ready: null as any, pending: new Map(), idle: null, busy: 0, chain: Promise.resolve() };
    const tail: string[] = [];
    let readyOk!: () => void, readyFail!: (e: Error) => void;
    w.ready = new Promise<void>((a, b) => { readyOk = a; readyFail = b; });
    w.ready.catch(() => { /* reported through the requests */ });
    const die = (why: string) => {
      if (live.worker === w) live.worker = null;
      if (w.idle) clearTimeout(w.idle);
      readyFail(new Error(why));
      for (const p of w.pending.values()) p.fail(why);
      w.pending.clear();
    };
    let buf = '';
    proc.stdout!.on('data', (d: Buffer) => {
      buf += d.toString();
      const lines = buf.split('\n'); buf = lines.pop() ?? '';
      for (const l of lines) {
        let m: any; try { m = JSON.parse(l); } catch { continue; }
        if (m.ready) { console.log(`[${def.id}] model loaded in ${m.load}s on ${m.device}`); readyOk(); }
        else if (m.id !== undefined) {
          const p = w.pending.get(m.id);
          if (m.ok) { w.pending.delete(m.id); console.log(`[${def.id}] ${m.secs}s`); p?.ok(m.secs); }
          else if (m.error) { w.pending.delete(m.id); p?.fail(m.error); }
          else p?.tick(m);
        }
      }
    });
    proc.stderr!.on('data', (d: Buffer) => {
      for (const l of d.toString().split(/\r?\n/)) { const t = l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim(); if (t) { tail.push(t.slice(0, 200)); if (tail.length > 8) tail.shift(); } }
    });
    proc.on('error', (e) => die(String(e)));
    proc.on('exit', (code) => die(`${label} worker exited (${code}): ${tail.filter((l) => !/Warning|warn/i.test(l)).slice(-2).join(' · ')}`));
    return (live.worker = w);
  }
  const stopWorker = () => { const w = live.worker; if (w) { live.worker = null; killTree(w.proc); } };

  /** one picture, as PNG bytes; `tick` hears the worker's own progress. First time: the setup comes first (progress says so). */
  async function generate(req: Record<string, unknown>, signal: AbortSignal, progress: Progress, tick: Tick): Promise<Buffer> {
    await ready(signal, (s) => progress(s.stage, s.progress, s.detail));
    if (signal.aborted) throw new Error('cancelled');
    const w = worker();
    const id = ++live.seq; // one count for every project: they share the worker
    const out = path.join(os.tmpdir(), `phantasma-${def.id}-${process.pid}-${id}.png`);
    const run = async () => {
      if (signal.aborted) throw new Error('cancelled');
      if (w.idle) { clearTimeout(w.idle); w.idle = null; }
      w.busy++;
      try {
        progress('loading the model (first time after a rest)');
        await w.ready;
        if (signal.aborted) throw new Error('cancelled');
        const stop = () => w.proc.stdin?.write(`${JSON.stringify({ cancel: id })}\n`);
        signal.addEventListener('abort', stop, { once: true });
        try {
          await new Promise<number>((ok, fail) => {
            w.pending.set(id, { ok, fail: (e) => fail(new Error(e)), tick });
            w.proc.stdin!.write(`${JSON.stringify({ ...req, id, out })}\n`);
          });
        } finally { signal.removeEventListener('abort', stop); }
        return fs.readFileSync(out);
      } finally {
        fs.rmSync(out, { force: true });
        if (--w.busy === 0) w.idle = setTimeout(stopWorker, idleMs());
      }
    };
    // one picture at a time: the model is busy anyway
    const p = w.chain.then(run, run);
    w.chain = p.catch(() => { /* the next one still runs */ });
    return p;
  }

  return {
    generate,
    /** weights and packages are there: a picture can be made at once */
    installed: () => !!py() && weightsDone(),
    downloading: () => !!live.download,
    /** the first-time setup would need uv, and it is not there */
    why: () => (py() ? undefined : 'the first picture sets up its python packages (needs uv: https://docs.astral.sh/uv/)'),
    loaded: () => !!live.worker,
    size: TOTAL,
  };
}

export type LocalModelApi = ReturnType<typeof localModel>;
