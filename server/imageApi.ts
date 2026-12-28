// /api/plan/generate* — local text-to-image for the Plan cards: DreamLite Mobile (MFLUX, 4 steps, no guidance) in a warm
// Python worker (analyze/imgworker.py, .venv-mflux) that keeps the model loaded between pictures and exits when idle.
//   GET  /api/plan/generate/info            → { ready, loaded, sizes }
//   POST /api/plan/generate {prompt,width?,height?,seed?,steps?,ref?}  (with ref and no size: the result keeps the source's size) → { out, cached } (the file lands in ideas/ when done)
//   GET  /api/plan/generate/status?out=…    → { state: 'running'|'done'|'error', stage, done, total, ahead, secs, error? }
//                                              stage: queued (ahead = pictures before it) | encoding | step n/N | decoding
//   POST /api/plan/generate/cancel {outs}   → drops them from the queue, or stops the running one between two steps
// Same prompt + size + seed + steps = same file name: asking twice costs nothing.
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mediaName } from '../src/core/gen';
import { movedPath } from './boardFiles';
import { namedFile } from './genFiles';
import { jobs, killTree, type Tracked } from './jobs';
import { childEnv, setting, venvPython } from './settings';

type Send = (res: any, code: number, body: unknown) => void;

/** the picks offered in the UI (multiples of 32; DreamLite is trained at 1024²: smaller is much faster — 384² ≈ 0.5 s, 512² ≈ 0.9 s, 1024² ≈ 4.6 s warm — but below ~384 the composition degrades) */
export const IMAGE_SIZES = [
  { id: '256', w: 256, h: 256, label: '256² (thumbnail, ~0.3 s)' },
  { id: '384', w: 384, h: 384, label: '384² (draft)' },
  { id: '640:16:9', w: 640, h: 352, label: '640×352 (16:9 draft)' },
  { id: '512', w: 512, h: 512, label: '512²' },
  { id: '768', w: 768, h: 768, label: '768²' },
  { id: '1024', w: 1024, h: 1024, label: '1024²' },
  { id: '16:9', w: 1024, h: 576, label: '1024×576 (16:9)' },
  { id: '9:16', w: 576, h: 1024, label: '576×1024 (9:16)' },
  { id: '1280', w: 1280, h: 768, label: '1280×768' },
];
/** the model goes after this long without pictures (Settings → Machine → Performance) */
const idleMs = () => setting('perf.idleUnloadMin') * 60_000;
const NO_ENV = 'no .venv-mflux yet: see the setup at the top of analyze/imgworker.py';

interface Worker {
  proc: ChildProcess;
  ready: Promise<void>;
  pending: Map<number, { ok: (secs: number) => void; fail: (e: string) => void; tick: (m: any) => void }>;
  idle: NodeJS.Timeout | null;
  busy: number;
  chain: Promise<unknown>;
}
/** one picture's request: where it stands, so it can be cancelled in any state */
interface Req { t: Tracked; id: number | null; cancelled: boolean }
const G = globalThis as { __mvImgWorker?: Worker | null; __mvImgSecs?: Map<string, number> };
/** how long each picture took (kept for the session: the status of a finished picture reports it) */
const SECS = (G.__mvImgSecs ??= new Map<string, number>());

export function imageApi(root: string, project: string) {
  const dir = path.join(project, 'ideas');
  const py = () => { const f = venvPython(root, 'mflux'); return fs.existsSync(f) ? f : undefined; }; // Settings → Machine → Python & models
  let seq = 0;
  const reqs = new Map<string, Req>();

  function worker(): Worker {
    if (G.__mvImgWorker) return G.__mvImgWorker;
    const exe = py();
    if (!exe) throw new Error(NO_ENV);
    const proc = spawn(exe, [path.join(root, 'analyze', 'imgworker.py')], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', env: childEnv() });
    const w: Worker = { proc, ready: null as any, pending: new Map(), idle: null, busy: 0, chain: Promise.resolve() };
    const tail: string[] = [];
    let readyOk!: () => void, readyFail!: (e: Error) => void;
    w.ready = new Promise<void>((a, b) => { readyOk = a; readyFail = b; });
    w.ready.catch(() => { /* reported through the requests */ });
    const die = (why: string) => {
      if (G.__mvImgWorker === w) G.__mvImgWorker = null;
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
        if (m.ready) { console.log(`[image] model loaded in ${m.load}s`); readyOk(); }
        else if (m.id !== undefined) {
          const p = w.pending.get(m.id);
          // progress lines keep the request pending; only the end (ok / error) closes it
          if (m.ok) { w.pending.delete(m.id); console.log(`[image] ${m.secs}s`); p?.ok(m.secs); }
          else if (m.error) { w.pending.delete(m.id); p?.fail(m.error); }
          else p?.tick(m);
        }
      }
    });
    proc.stderr!.on('data', (d: Buffer) => {
      for (const l of d.toString().split(/\r?\n/)) { const t = l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim(); if (t) { tail.push(t.slice(0, 200)); if (tail.length > 8) tail.shift(); } }
    });
    proc.on('error', (e) => die(String(e)));
    proc.on('exit', (code) => die(`image worker exited (${code}): ${tail.filter((l) => !/Warning|Redirects/.test(l)).slice(-2).join(' · ')}`));
    return (G.__mvImgWorker = w);
  }

  const stopWorker = () => { const w = G.__mvImgWorker; if (w) { G.__mvImgWorker = null; killTree(w.proc); } };

  function generate(w: Worker, r: Req, req: Record<string, unknown>): Promise<number> {
    const id = ++seq;
    // one picture at a time: the model is busy anyway, and the queue shows in the Jobs panel
    const run = async () => {
      if (r.cancelled) throw new Error('cancelled');
      if (w.idle) { clearTimeout(w.idle); w.idle = null; }
      w.busy++;
      try {
        r.t.update({ detail: 'loading the model (first time only)…' });
        await w.ready;
        if (r.cancelled) throw new Error('cancelled');
        r.id = id;
        r.t.update({ detail: 'encoding', done: 0, total: 0 });
        return await new Promise<number>((ok, fail) => {
          w.pending.set(id, {
            ok, fail: (e) => fail(new Error(e)),
            tick: (m) => {
              if (m.step) r.t.update({ detail: `step ${m.step}/${m.steps}`, done: m.step, total: m.steps });
              else if (m.phase === 'decode') r.t.update({ detail: 'decoding' });
              else if (m.phase === 'encode') r.t.update({ detail: 'encoding' });
            },
          });
          w.proc.stdin!.write(JSON.stringify({ ...req, id }) + '\n');
        });
      } finally {
        if (--w.busy === 0) w.idle = setTimeout(stopWorker, idleMs());
      }
    };
    const p = w.chain.then(run, run);
    w.chain = p.catch(() => { /* next one still runs */ });
    return p;
  }

  /** stop one picture: a queued one is dropped at once, the running one between two denoising steps */
  function cancel(out: string) {
    const r = reqs.get(out);
    if (!r || r.cancelled) return;
    r.cancelled = true;
    if (r.id !== null) G.__mvImgWorker?.proc.stdin?.write(JSON.stringify({ cancel: r.id }) + '\n');
    else r.t.finish('cancelled');
  }

  /** where a picture stands */
  function statusOf(out: string): { state: string; error?: string; stage?: string; done?: number; total?: number; ahead?: number; secs?: number } {
    // the picture worker is shared by every project: what is ahead of this one counts them all
    const all = jobs.all().filter((x) => x.kind === 'image');
    const j = all.filter((x) => x.meta.key === out && x.project === project).pop();
    const secs = SECS.get(out);
    if (fs.existsSync(path.join(project, out)) && (!j || j.state === 'done')) return { state: 'done', secs };
    if (!j) return { state: 'error', error: 'not running' };
    const live = (x: { state: string }) => x.state === 'running' || x.state === 'queued';
    const running = j.state === 'running';
    const queued = running && (j.detail === 'queued' || !j.detail);
    // pictures that will be made before this one: every unfinished one created earlier
    const ahead = queued ? all.slice(0, all.indexOf(j)).filter(live).length : 0;
    return { state: j.state === 'cancelled' ? 'error' : j.state, error: j.state === 'cancelled' ? 'cancelled' : j.error, stage: queued ? 'queued' : j.detail, done: j.done, total: j.total, ahead, secs };
  }

  /** put a picture in the queue; the file lands at `out` (project-relative) when done. Throws what is wrong. */
  function start(o: { prompt?: unknown; width?: unknown; height?: unknown; seed?: unknown; steps?: unknown; ref?: unknown }, /** made for a generation, which lists it itself */ gen?: boolean): { out: string; cached: boolean; seed?: number } {
    const prompt = String(o.prompt ?? '').trim();
    if (!prompt) throw new Error('nothing to generate: the prompt is empty');
    if (!py()) throw new Error(NO_ENV);
    const clamp = (v: unknown, d: number) => Math.max(256, Math.min(1536, Math.floor((Math.round(Number(v)) || d) / 32) * 32));
    const width = clamp(o.width, 1024), height = clamp(o.height, 1024);
    // an edit with no size asked for keeps the source picture's size
    const match = !!o.ref && !o.width && !o.height;
    const steps = Math.max(1, Math.min(12, Math.round(Number(o.steps)) || setting('gen.localSteps'))); // none asked: Settings → AI → Generation
    const seed = Number.isFinite(Number(o.seed)) ? Math.abs(Math.round(Number(o.seed))) % 2 ** 31 : Math.floor(Math.random() * 2 ** 31);
    // a reference image makes it an edit (DreamLite takes one source image; the result has its size)
    let ref: string | null = null;
    if (o.ref) {
      const abs = path.resolve(project, movedPath(project, String(o.ref)));
      if (!abs.startsWith(project + path.sep) || !/\.(png|jpe?g|webp)$/i.test(abs) || !fs.existsSync(abs)) throw new Error(`reference image not found: ${o.ref}`);
      ref = abs;
    }
    const hash = crypto.createHash('sha1').update(JSON.stringify([prompt, width, height, steps, seed, ref, match])).digest('hex').slice(0, 8);
    const slug = prompt.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'image';
    const out = `ideas/gen-${slug}-${hash}.png`;
    if (fs.existsSync(path.join(project, out))) return { out, cached: true };
    if (!jobs.active('image', out)) {
      const w = worker();
      fs.mkdirSync(dir, { recursive: true });
      const r: Req = { t: null as any, id: null, cancelled: false };
      r.t = jobs.track({ kind: 'image', title: `${ref ? 'Edit' : 'Image'} ${ref ? '' : `${width}×${height} `}· ${prompt.slice(0, 40)}`, meta: { key: out, width, height, seed, ...(gen ? { gen: true } : {}) }, cancel: () => cancel(out) });
      r.t.update({ detail: 'queued' });
      reqs.set(out, r);
      generate(w, r, { prompt, width, height, steps, seed, ref, match, out: path.join(project, out) })
        .then((secs) => { SECS.set(out, secs); r.t.finish(); }, (e) => r.t.finish(String(e instanceof Error ? e.message : e)))
        .finally(() => reqs.delete(out));
    }
    return { out, cached: false, seed };
  }

  const handler = async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/plan/generate/info' && req.method === 'GET') {
      send(res, 200, { ready: !!py(), loaded: !!G.__mvImgWorker, sizes: IMAGE_SIZES });
      return true;
    }
    if (p === '/api/plan/generate/status' && req.method === 'GET') {
      send(res, 200, statusOf(String(url.searchParams.get('out') ?? '')));
      return true;
    }
    if (p === '/api/plan/generate/name' && req.method === 'POST') {
      // a finished picture under a name of its own (`keep`: it was made before and may be shown somewhere: a copy)
      const o = await body();
      const out = String(o.out ?? ''), name = mediaName(o.name);
      const file = path.join(project, out);
      if (!/^ideas\/gen-[\w-]+\.png$/.test(out) || !name || !fs.existsSync(file)) { send(res, 400, { error: `can't name ${out}` }); return true; }
      const to = `ideas/${namedFile(project, name, 'png', fs.readFileSync(file))}`;
      fs.copyFileSync(file, path.join(project, to));
      if (!o.keep) fs.rmSync(file, { force: true });
      send(res, 200, { path: to });
      return true;
    }
    if (p === '/api/plan/generate/cancel' && req.method === 'POST') {
      const o = await body();
      for (const out of Array.isArray(o.outs) ? o.outs : []) cancel(String(out));
      send(res, 200, { ok: true });
      return true;
    }
    if (p === '/api/plan/generate' && req.method === 'POST') {
      const o = await body();
      try { send(res, 200, start(o)); }
      catch (e) { send(res, 400, { error: String(e instanceof Error ? e.message : e) }); }
      return true;
    }
    return false;
  };
  return Object.assign(handler, { start, statusOf, cancel, ready: () => !!py(), why: NO_ENV });
}

export type ImageApi = ReturnType<typeof imageApi>;
