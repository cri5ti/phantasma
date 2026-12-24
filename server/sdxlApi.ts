// SDXL-Turbo on this machine (stabilityai/sdxl-turbo, fp16, diffusers): the engine of the "SDXL-Turbo (Local)" gateway
// (gateways/sdxl.ts). Everything it needs is fetched the first time a picture is asked for, with one progress bar in the
// Log (a "download" job: bytes, speed, time left) that the picture's own row follows too:
//   1. the python packages, into .venv-sdxl (uv)                  — only if that environment is not there yet
//   2. the fp16 weights (≈ 6.9 GB), into <root>/.models/sdxl-turbo-fp16/   — resumable: a stopped download goes on from where it was
// then a warm python worker (analyze/sdxlworker.py) keeps the model loaded between pictures and exits when idle.
// Shared by every project (the weights and the worker live beside the editor, like .venv-mflux).
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { jobs, killTree, type Tracked } from './jobs';

const REPO = 'stabilityai/sdxl-turbo';
const BASE = process.env.HF_ENDPOINT?.replace(/\/+$/, '') || 'https://huggingface.co';
/** the diffusers folder with the fp16 weights only (the repo also holds the fp32 and onnx ones, 40 GB in all); sizes are for the progress bar */
const FILES: [file: string, bytes: number][] = [
  ['model_index.json', 685], ['scheduler/scheduler_config.json', 459],
  ['tokenizer/merges.txt', 524619], ['tokenizer/special_tokens_map.json', 586], ['tokenizer/tokenizer_config.json', 704], ['tokenizer/vocab.json', 1059962],
  ['tokenizer_2/merges.txt', 524619], ['tokenizer_2/special_tokens_map.json', 460], ['tokenizer_2/tokenizer_config.json', 855], ['tokenizer_2/vocab.json', 1059962],
  ['text_encoder/config.json', 565], ['text_encoder/model.fp16.safetensors', 246144152],
  ['text_encoder_2/config.json', 575], ['text_encoder_2/model.fp16.safetensors', 1389382176],
  ['vae/config.json', 607], ['vae/diffusion_pytorch_model.fp16.safetensors', 167335342],
  ['unet/config.json', 1776], ['unet/diffusion_pytorch_model.fp16.safetensors', 5135149760],
];
const TOTAL = FILES.reduce((n, [, b]) => n + b, 0);
const PACKAGES = ['torch', 'diffusers', 'transformers', 'accelerate', 'safetensors', 'pillow', 'sentencepiece', 'protobuf'];
const IDLE_MS = 10 * 60_000;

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
const G = globalThis as { __mvSdxlWorker?: Worker | null; __mvSdxlDownload?: Download | null };

export function sdxlApi(root: string) {
  const dir = path.join(root, '.models', 'sdxl-turbo-fp16');
  const venv = path.join(root, '.venv-sdxl');
  const py = () => [path.join(venv, 'bin', 'python'), path.join(venv, 'Scripts', 'python.exe')].find((f) => fs.existsSync(f));
  const uv = () => [path.join(os.homedir(), '.local', 'bin', 'uv'), '/opt/homebrew/bin/uv', '/usr/local/bin/uv'].find((c) => fs.existsSync(c)) ?? 'uv';
  const weightsDone = () => fs.existsSync(path.join(dir, '.complete')) && FILES.every(([f]) => fs.existsSync(path.join(dir, f)));
  let seq = 0;

  // ---- first-time setup -----------------------------------------------------------------------------------------------

  /** the python packages, when there is no environment yet */
  async function installPackages(t: Tracked, signal: AbortSignal, say: (s: Setup) => void) {
    if (py()) return;
    say({ stage: 'setting up python packages' });
    t.update({ detail: 'setting up python packages (torch, diffusers…)', done: 0, total: 0 });
    const run = (args: string[]) => new Promise<void>((ok, fail) => {
      const p = spawn(uv(), args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
      const stop = () => killTree(p);
      signal.addEventListener('abort', stop, { once: true });
      let tail = '';
      const take = (d: Buffer) => { for (const l of d.toString().split(/\r?\n/)) { const s = l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim(); if (s) { t.log(s.slice(0, 300)); tail = s; } } };
      p.stdout!.on('data', take); p.stderr!.on('data', take);
      p.on('error', (e) => fail(new Error(`uv is needed to set up the python packages (${e.message}): https://docs.astral.sh/uv/`)));
      p.on('exit', (code) => { signal.removeEventListener('abort', stop); if (signal.aborted) fail(new Error('cancelled')); else if (code) fail(new Error(`${args[0]} failed: ${tail.slice(0, 200)}`)); else ok(); });
    });
    await run(['venv', venv, '--python', '3.12']);
    await run(['pip', 'install', '--python', path.join(venv, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'), ...PACKAGES]);
  }

  /** the fp16 weights, file by file, each resumed from its .part */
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
      say({ stage: 'downloading SDXL-Turbo', progress: now / TOTAL, detail });
    };
    t.log(`from ${BASE}/${REPO} → ${dir}`);
    for (const [file, size] of FILES) {
      const target = path.join(dir, file);
      if (fs.existsSync(target)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const part = `${target}.part`;
      let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
      push(done + have, file, true);
      const res = await fetch(`${BASE}/${REPO}/resolve/main/${file}`, { headers: { 'accept-encoding': 'identity', ...(have ? { range: `bytes=${have}-` } : {}) }, signal, redirect: 'follow' });
      if (res.status === 416) { // the .part is all there is
        fs.renameSync(part, target); done += size; continue;
      }
      if (!res.ok || !res.body) throw new Error(`${file}: ${res.status} ${res.statusText} from ${BASE}`);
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
    fs.writeFileSync(path.join(dir, '.complete'), JSON.stringify({ repo: REPO, at: new Date().toISOString() }));
    push(TOTAL, 'done', true);
  }

  /** the first-time setup, once: whoever asks while it runs follows the same one */
  function setup(): Download {
    if (G.__mvSdxlDownload) return G.__mvSdxlDownload;
    const ac = new AbortController();
    const subs = new Set<(s: Setup) => void>();
    const d: Download = { ac, subs, last: { stage: 'starting' }, promise: null as any };
    const t = jobs.track({ kind: 'download', title: `SDXL-Turbo (fp16) · ${gb(TOTAL)}`, meta: { model: 'sdxl-turbo', bytes: true }, cancel: () => ac.abort() });
    const say = (s: Setup) => { d.last = s; subs.forEach((f) => f(s)); };
    t.update({ detail: 'starting', done: 0, total: TOTAL });
    d.promise = (async () => {
      await installPackages(t, ac.signal, say);
      await fetchWeights(t, ac.signal, say);
    })().then(() => t.finish(), (e) => {
      const msg = ac.signal.aborted ? 'cancelled' : String(e instanceof Error ? e.message : e);
      t.finish(msg);
      throw new Error(msg);
    }).finally(() => { G.__mvSdxlDownload = null; });
    d.promise.catch(() => { /* told to whoever waits for it */ });
    G.__mvSdxlDownload = d;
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
    if (G.__mvSdxlWorker) return G.__mvSdxlWorker;
    const exe = py();
    if (!exe) throw new Error('the python packages for SDXL-Turbo are not installed yet');
    const proc = spawn(exe, [path.join(root, 'analyze', 'sdxlworker.py'), dir], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', env: { ...process.env, PYTORCH_ENABLE_MPS_FALLBACK: '1', HF_HUB_OFFLINE: '1' } });
    const w: Worker = { proc, ready: null as any, pending: new Map(), idle: null, busy: 0, chain: Promise.resolve() };
    const tail: string[] = [];
    let readyOk!: () => void, readyFail!: (e: Error) => void;
    w.ready = new Promise<void>((a, b) => { readyOk = a; readyFail = b; });
    w.ready.catch(() => { /* reported through the requests */ });
    const die = (why: string) => {
      if (G.__mvSdxlWorker === w) G.__mvSdxlWorker = null;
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
        if (m.ready) { console.log(`[sdxl] model loaded in ${m.load}s on ${m.device}`); readyOk(); }
        else if (m.id !== undefined) {
          const p = w.pending.get(m.id);
          if (m.ok) { w.pending.delete(m.id); console.log(`[sdxl] ${m.secs}s`); p?.ok(m.secs); }
          else if (m.error) { w.pending.delete(m.id); p?.fail(m.error); }
          else p?.tick(m);
        }
      }
    });
    proc.stderr!.on('data', (d: Buffer) => {
      for (const l of d.toString().split(/\r?\n/)) { const t = l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim(); if (t) { tail.push(t.slice(0, 200)); if (tail.length > 8) tail.shift(); } }
    });
    proc.on('error', (e) => die(String(e)));
    proc.on('exit', (code) => die(`SDXL-Turbo worker exited (${code}): ${tail.filter((l) => !/Warning|warn/i.test(l)).slice(-2).join(' · ')}`));
    return (G.__mvSdxlWorker = w);
  }
  const stopWorker = () => { const w = G.__mvSdxlWorker; if (w) { G.__mvSdxlWorker = null; killTree(w.proc); } };

  interface Request { prompt: string; width: number; height: number; steps: number; seed: number }

  /** one picture, as PNG bytes. First time: the setup comes first (progress says so). */
  async function generate(req: Request, signal: AbortSignal, progress: (stage: string, fraction?: number, detail?: string) => void): Promise<Buffer> {
    await ready(signal, (s) => progress(s.stage, s.progress, s.detail));
    if (signal.aborted) throw new Error('cancelled');
    const w = worker();
    const id = ++seq;
    const out = path.join(os.tmpdir(), `phantasma-sdxl-${process.pid}-${id}.png`);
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
          progress('encoding');
          await new Promise<number>((ok, fail) => {
            w.pending.set(id, {
              ok, fail: (e) => fail(new Error(e)),
              tick: (m) => {
                if (m.step) progress(`step ${m.step}/${m.steps}`, m.step / m.steps);
                else if (m.phase === 'decode') progress('decoding');
              },
            });
            w.proc.stdin!.write(`${JSON.stringify({ ...req, id, out })}\n`);
          });
        } finally { signal.removeEventListener('abort', stop); }
        return fs.readFileSync(out);
      } finally {
        fs.rmSync(out, { force: true });
        if (--w.busy === 0) w.idle = setTimeout(stopWorker, IDLE_MS);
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
    downloading: () => !!G.__mvSdxlDownload,
    /** the first-time setup would need uv, and it is not there */
    why: () => (py() ? undefined : 'the first picture sets up its python packages (needs uv: https://docs.astral.sh/uv/)'),
    loaded: () => !!G.__mvSdxlWorker,
    size: TOTAL,
  };
}

export type SdxlApi = ReturnType<typeof sdxlApi>;
