// Morph transitions on the server side: the picture analysis job (face landmarks per picture: analyze/faces.py; optical
// flow per pair / per layer: analyze/pairflow.py; depth + face parsing: analyze/maps.py — all cached under
// _phantasma/analysis/), the morph meshes (morph/<rig>.json — user content) and their layer files
// (morph/<rig>/<layer>/<picture key>[.mask|.cut].png), the segmentation worker (analyze/segworker.py, kept running:
// mask refinement + inpainting), and writing new pictures into a media folder (the media panel's tile split).
import fs from 'node:fs';
import path from 'node:path';
import { STEMS_FILE } from '../src/core/stems';
import { spawn } from 'node:child_process';
import { jobs } from './jobs';
import crypto from 'node:crypto';
import { footageDir, mediaFolders } from './mediaFolders';
import { FLOW_DIR, MEDIA_FILE } from './layout';
import { childEnv, modelCache, setting, venvPython } from './settings';
import type { Venv } from '../src/core/settings';

type Send = (res: any, code: number, body: unknown) => void;
interface LayerFlow { a: string; b: string; rig: string; layer: string }
interface Job { running: boolean; log: string[]; code: number | null; faces: string[]; flows: [string, string][]; layerFlows: LayerFlow[]; depth: string[]; parse: string[] }

const NAME = /^[\w-]+$/;
const FILE = /^[\w.-]+\.png$/;
/** a picture's analysis / layer file name (mirrors assetKey in src/gen/analysis.ts) */
const assetKey = (src: string) => src.replace(/\//g, '__').replace(/[^A-Za-z0-9._-]/g, '_');

export function morphApi(root: string, project: string) {
  /** the folder of a stem audio in the media list (src/core/stems.ts), while it is one; null for any other footage */
  const stemsDirOf = (m: any): string | null => {
    const d = typeof m?.stems === 'string' ? m.stems : '';
    return d && d.split('/').every((x: string) => x && !x.startsWith('.')) && m.src?.startsWith(`${d}/`) && !mediaFolders(project).folders.includes(d) && fs.existsSync(path.join(project, d, STEMS_FILE)) ? d : null;
  };
  let job: Job | null = null;
  const morphDir = path.join(project, 'morph');
  /** a layer file of a mesh (names checked by the caller) */
  const layerFile = (rig: string, layer: string, file: string) => path.join(morphDir, rig, layer, file);
  const rel = (abs: string) => path.relative(project, abs).split(path.sep).join('/');

  // ---- the segmentation worker: one process, requests one per line (analyze/segworker.py) ---------------------------
  let worker: { proc: ReturnType<typeof spawn>; buf: string; pending: Map<number, (j: any) => void>; log: string[] } | null = null;
  let reqId = 0;
  // it holds a few GB of models: it goes after a while without requests, and with this server (vite re-reads its config
  // in the same process — the previous instance's worker is stopped here)
  const G = globalThis as { __mvSegWorker?: ReturnType<typeof spawn> | null };
  G.__mvSegWorker?.kill();
  G.__mvSegWorker = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  // (Settings → Machine → Performance: the same wait as the picture models)
  const touch = () => { if (idle) clearTimeout(idle); idle = setTimeout(() => worker?.proc.kill(), setting('perf.idleUnloadMin') * 60_000); };
  process.once('exit', () => worker?.proc.kill());
  const segWorker = () => {
    if (worker) return worker;
    const py = venv('.venv-seg');
    if (!py) throw new Error('no .venv-seg yet: see the setup at the top of analyze/segworker.py');
    const proc = spawn(py, [path.join(root, 'analyze', 'segworker.py')], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], env: childEnv() });
    const w = { proc, buf: '', pending: new Map<number, (j: any) => void>(), log: [] as string[] };
    proc.stdout!.on('data', (d: Buffer) => {
      w.buf += d.toString();
      let i;
      while ((i = w.buf.indexOf('\n')) >= 0) {
        const line = w.buf.slice(0, i).trim();
        w.buf = w.buf.slice(i + 1);
        if (!line) continue;
        try { const j = JSON.parse(line); w.pending.get(j.id)?.(j); w.pending.delete(j.id); } catch { w.log.push(line); }
      }
    });
    proc.stderr!.on('data', (d: Buffer) => { for (const l of d.toString().split(/\r?\n/)) if (l.trim()) w.log.push(l.trim()); if (w.log.length > 300) w.log.splice(0, 100); });
    const end = (why: string) => { for (const f of w.pending.values()) f({ error: `${why}\n${w.log.slice(-12).join('\n')}` }); w.pending.clear(); if (worker === w) worker = null; };
    proc.on('error', (e) => end(String(e)));
    proc.on('exit', (code) => end(`the segmentation worker stopped (exit ${code})`));
    worker = w;
    G.__mvSegWorker = proc;
    return w;
  };
  const seg = (body: Record<string, unknown>) => new Promise<any>((ok) => {
    let w;
    try { w = segWorker(); } catch (e) { ok({ error: String((e as Error).message) }); return; }
    const id = ++reqId;
    touch();
    w.pending.set(id, (j) => { touch(); ok(j); });
    w.proc.stdin!.write(JSON.stringify({ ...body, id }) + '\n');
  });
  /** a Python environment's python, if it is set up (Settings → Machine → Python & models: '.venv-seg' → venv.seg) */
  const venv = (name: string) => { const f = venvPython(root, name.replace(/^\.venv-/, '') as Venv); return fs.existsSync(f) ? f : undefined; };
  const faceModel = () => fs.existsSync(path.join(modelCache(), 'face_landmarker.task'));
  /** a project-relative path to an existing file inside the project, or null */
  const inProject = (p: unknown) => {
    const abs = path.resolve(project, String(p ?? ''));
    return abs.startsWith(project + path.sep) && fs.existsSync(abs) && fs.statSync(abs).isFile() ? abs : null;
  };
  const readRaw = (req: any) => new Promise<Buffer>((ok, bad) => { const c: Buffer[] = []; req.on('data', (d: Buffer) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); req.on('error', bad); });
  const writeAtomic = (out: string, data: Buffer | string) => {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out + '.tmp', data);
    fs.renameSync(out + '.tmp', out);
  };

  /** the analysis steps as one job of the registry (queued behind other GPU jobs, progress / ETA / cancel in the Jobs panel);
   *  `j` is the editor's own view of it (analysis.ts: running / log / code) */
  const run = (j: Job, steps: { py: string; args: string[] }[], title: string) => {
    jobs.spawn({
      kind: 'analysis', lane: 'gpu', title, meta: {},
      steps: steps.map((s) => ({ cmd: s.py, args: s.args, cwd: root, label: path.basename(s.args[0]) })),
      onLine: (line) => { j.log.push(line); if (j.log.length > 300) j.log.splice(0, 100); },
      onDone: (v) => { j.running = false; j.code = v.state === 'done' ? 0 : v.state === 'cancelled' ? 130 : 1; if (v.error) j.log.push(v.error); },
    });
  };

  return async (req: any, res: any, u: URL, json: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = u.pathname;
    if (p === '/api/morph/ready' && req.method === 'GET') {
      send(res, 200, { face: !!venv('.venv-face') && faceModel(), faceVenv: !!venv('.venv-face'), flow: !!venv('.venv-flow'), seg: !!venv('.venv-seg'), ufm: !!venv('.venv-ufm') });
      return true;
    }
    if (p === '/api/morph/analyze' && req.method === 'GET') {
      send(res, 200, job ?? { running: false, log: [], code: null, faces: [], flows: [], layerFlows: [], depth: [], parse: [] });
      return true;
    }
    if (p === '/api/morph/analyze' && req.method === 'POST') {
      if (job?.running) { send(res, 409, { error: 'an analysis is already running' }); return true; }
      const o = await json();
      const faces: string[] = Array.isArray(o.faces) ? o.faces.map(String) : [];
      const flows: [string, string][] = Array.isArray(o.flows) ? o.flows.filter((f: unknown) => Array.isArray(f) && f.length === 2).map((f: unknown[]) => [String(f[0]), String(f[1])]) : [];
      const layerFlows: LayerFlow[] = (Array.isArray(o.layerFlows) ? o.layerFlows : []).filter((f: any) => f && NAME.test(String(f.rig)) && NAME.test(String(f.layer)))
        .map((f: any) => ({ a: String(f.a), b: String(f.b), rig: String(f.rig), layer: String(f.layer) }));
      const depth: string[] = Array.isArray(o.depth) ? o.depth.map(String) : [];
      const parse: string[] = Array.isArray(o.parse) ? o.parse.map(String) : [];
      for (const f of [...faces, ...flows.flat(), ...layerFlows.flatMap((l) => [l.a, l.b]), ...depth, ...parse]) if (!inProject(f)) { send(res, 400, { error: `no such picture: ${f}` }); return true; }
      const steps: { py: string; args: string[] }[] = [];
      if (faces.length) {
        const py = venv('.venv-face');
        if (!py) { send(res, 400, { error: 'no .venv-face yet: see the setup at the top of analyze/faces.py' }); return true; }
        steps.push({ py, args: [path.join(root, 'analyze', 'faces.py'), project, ...faces, ...(o.force ? ['--force'] : [])] });
      }
      if (flows.length || layerFlows.length) {
        // the flow engine: UFM (dense matching of two photos, .venv-ufm) when asked for and set up, else RAFT (.venv-flow)
        const engine = o.engine === 'ufm' && venv('.venv-ufm') ? 'ufm' : 'raft';
        const py = venv(engine === 'ufm' ? '.venv-ufm' : '.venv-flow');
        if (!py) { send(res, 400, { error: 'no .venv-flow yet: see the setup at the top of analyze/morph.py' }); return true; }
        // a layer's matte: its mask, else none
        const matteOf = (l: LayerFlow, src: string) => {
          const abs = layerFile(l.rig, l.layer, `${assetKey(src)}.mask.png`);
          return fs.existsSync(abs) ? rel(abs) : '-';
        };
        // guides (points placed in both pictures, per pair / per layer flow) are too big for arguments: a jobs file
        const nums = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? v as number[] : null);
        const guides = (Array.isArray(o.guides) ? o.guides : []).flatMap((g: any) => {
          const pa = nums(g?.pa), pb = nums(g?.pb), tris = nums(g?.tris);
          if (!pa || !pb || !tris || pa.length !== pb.length || pa.length % 2 || tris.length % 3 || tris.some((i) => i < 0 || i >= pa.length / 2 || !Number.isInteger(i))) return [];
          return [{ a: String(g.a), b: String(g.b), tag: g.tag ? String(g.tag) : '', pa, pb, tris, hash: String(g.hash ?? '') }];
        });
        const guideOf = (a: string, b: string, tag: string) => guides.find((g: any) => g.tag === tag && ((g.a === a && g.b === b) || (g.a === b && g.b === a))) ?? null;
        // pictures with a green screen key: its matte (the editor uploaded it), so the screen doesn't count in the flow
        const keys = new Map<string, { file: string; id: string }>();
        for (const k of Array.isArray(o.keys) ? o.keys : []) {
          const abs = inProject(k?.file);
          if (!abs || !NAME.test(String(k.id))) { send(res, 400, { error: 'bad key matte' }); return true; }
          keys.set(String(k.src), { file: rel(abs), id: String(k.id) });
        }
        const keyed = (a: string, b: string) => ({ ka: keys.get(a)?.file ?? '-', kb: keys.get(b)?.file ?? '-', keys: [keys.get(a)?.id ?? '', keys.get(b)?.id ?? ''] });
        const jobs = [
          ...flows.map(([a, b]) => ({ a, b, ...keyed(a, b), guide: guideOf(a, b, '') })),
          ...layerFlows.map((l) => { const tag = `${l.rig}.${l.layer}`; return { a: l.a, b: l.b, ma: matteOf(l, l.a), mb: matteOf(l, l.b), ...keyed(l.a, l.b), tag, guide: guideOf(l.a, l.b, tag) }; }),
        ];
        const jf = path.join(project, '_phantasma', 'analysis', 'flow', 'jobs.json');
        writeAtomic(jf, JSON.stringify(jobs));
        // flow size, iterations and mesh step: Settings → Stages → Tracking → Morph
        const tune = ['--max', String(setting('morph.maxSide')), '--iters', String(setting('morph.iters')), '--step', String(setting('morph.step'))];
        steps.push({ py, args: [path.join(root, 'analyze', 'pairflow.py'), project, '--jobs', jf, '--engine', engine, ...tune, ...(o.force ? ['--force'] : [])] });
      }
      if (depth.length || parse.length) {
        const py = venv('.venv-seg');
        if (!py) { send(res, 400, { error: 'no .venv-seg yet: see the setup at the top of analyze/segworker.py' }); return true; }
        steps.push({ py, args: [path.join(root, 'analyze', 'maps.py'), project, ...(depth.length ? ['--depth', ...depth] : []), ...(parse.length ? ['--parse', ...parse] : []), ...(o.force ? ['--force'] : [])] });
      }
      if (!steps.length) { send(res, 400, { error: 'nothing to analyse' }); return true; }
      job = { running: true, log: [], code: null, faces, flows, layerFlows, depth, parse };
      const what = [faces.length && `${faces.length} face${faces.length > 1 ? 's' : ''}`, flows.length && `${flows.length} flow${flows.length > 1 ? 's' : ''}`, layerFlows.length && `${layerFlows.length} layer flow${layerFlows.length > 1 ? 's' : ''}`, depth.length && `${depth.length} depth`, parse.length && `${parse.length} parsing`].filter(Boolean).join(', ');
      run(job, steps, `Analysis · ${what}`);
      send(res, 200, { ok: true });
      return true;
    }
    if (p === '/api/morph/rig' && req.method === 'PUT') {
      const { id, rig } = await json();
      if (!NAME.test(String(id ?? ''))) { send(res, 400, { error: 'bad mesh name' }); return true; }
      writeAtomic(path.join(morphDir, `${id}.json`), JSON.stringify(rig, null, 1));
      send(res, 200, { ok: true });
      return true;
    }
    if (p === '/api/morph/file' && (req.method === 'PUT' || req.method === 'DELETE')) {
      // a layer file: own pixels (<key>.png), mask (<key>.mask.png), refine result (<key>.cut.png)
      const rig = u.searchParams.get('rig') ?? '', layer = u.searchParams.get('layer') ?? '', file = u.searchParams.get('file') ?? '';
      if (!NAME.test(rig) || !NAME.test(layer) || !FILE.test(file) || file.startsWith('.')) { send(res, 400, { error: 'bad mesh / layer / file name' }); return true; }
      const out = layerFile(rig, layer, file);
      if (req.method === 'DELETE') { if (fs.existsSync(out)) fs.unlinkSync(out); }
      else writeAtomic(out, await readRaw(req));
      send(res, 200, { ok: true });
      return true;
    }
    if (p === '/api/morph/tmp' && req.method === 'PUT') {
      // scratch pictures for a worker request (inpainting: what to fill + where, key mattes), regenerable: the ones
      // older than a day are dropped here, so the folder does not grow (a request reads its files within minutes)
      const file = u.searchParams.get('file') ?? '';
      if (!FILE.test(file) || file.startsWith('.')) { send(res, 400, { error: 'bad file name' }); return true; }
      const tmp = path.join(project, '_phantasma', 'morph-tmp');
      try {
        const old = Date.now() - 86_400_000;
        for (const e of fs.readdirSync(tmp, { withFileTypes: true })) if (e.isFile() && fs.statSync(path.join(tmp, e.name)).mtimeMs < old) fs.rmSync(path.join(tmp, e.name), { force: true });
      } catch { /* none yet */ }
      writeAtomic(path.join(tmp, file), await readRaw(req));
      send(res, 200, { ok: true, path: `_phantasma/morph-tmp/${file}` });
      return true;
    }
    if (p === '/api/morph/seg' && req.method === 'POST') {
      const o = await json();
      if (o.op === 'cut') {
        // refine a layer's mask of one picture (the editor takes the result's alpha into the mask)
        const rig = String(o.rig ?? ''), layer = String(o.layer ?? ''), img = inProject(o.src);
        if (!NAME.test(rig) || !NAME.test(layer) || !img) { send(res, 400, { error: 'bad mesh / layer / picture' }); return true; }
        const k = assetKey(String(o.src)), mask = layerFile(rig, layer, `${k}.mask.png`);
        if (!fs.existsSync(mask)) { send(res, 400, { error: 'no mask saved for that picture yet' }); return true; }
        const r = await seg({ op: 'cut', image: img, mask, out: layerFile(rig, layer, `${k}.cut.png`), method: ['grabcut', 'matte'].includes(o.method) ? o.method : 'sam', edge: Number(o.edge) || 0 });
        send(res, r.error ? 500 : 200, r);
        return true;
      }
      if (o.op === 'inpaint') {
        const name = String(o.name ?? '');
        if (!NAME.test(name)) { send(res, 400, { error: 'bad name' }); return true; }
        const d = path.join(project, '_phantasma', 'morph-tmp');
        const r = await seg({ op: 'inpaint', image: path.join(d, `${name}.img.png`), mask: path.join(d, `${name}.mask.png`), out: path.join(d, `${name}.out.png`) });
        send(res, r.error ? 500 : 200, r.error ? r : { ...r, path: `_phantasma/morph-tmp/${name}.out.png` });
        return true;
      }
      send(res, 400, { error: 'unknown op' });
      return true;
    }
    if (p === '/api/media/delete' && req.method === 'POST') {
      // permanently delete footage (the file, its thumbnail / proxy / flow copy) and forget it in media.json
      const ids: string[] = (JSON.parse((await readRaw(req)).toString() || '{}').ids ?? []).map(String);
      const mj = path.join(project, MEDIA_FILE);
      let list: any[] = [];
      try { list = JSON.parse(fs.readFileSync(mj, 'utf8')).media ?? []; } catch { /* none */ }
      const gone = list.filter((m) => ids.includes(m.id) && !m.remote);
      const rm = (rel: unknown) => {
        if (typeof rel !== 'string' || !rel) return;
        const abs = path.resolve(project, rel);
        if (abs.startsWith(project + path.sep) && fs.existsSync(abs) && fs.statSync(abs).isFile()) fs.unlinkSync(abs);
      };
      for (const m of gone) {
        // a stem audio is its whole folder (only one that has its stems.json, inside a media folder)
        const dir = stemsDirOf(m);
        if (dir) fs.rmSync(path.join(project, dir), { recursive: true, force: true }); else rm(m.src);
        rm(m.thumb); rm(m.proxy); rm(m.flow?.src); rm(m.flow?.proxy);
      }
      const goneIds = new Set(gone.map((m) => m.id));
      writeAtomic(mj, JSON.stringify({ media: list.filter((m) => !goneIds.has(m.id)) }, null, 2));
      send(res, 200, { ok: true, deleted: gone.length });
      return true;
    }
    if (p.startsWith('/api/media/') && ['/api/media/dirs', '/api/media/mkdir', '/api/media/move', '/api/media/rename', '/api/media/rename-folder', '/api/media/delete-folder'].includes(p)) {
      // organising footage: folders (create / rename), moving files between them, renaming a file (its id follows)
      const mj = path.join(project, MEDIA_FILE);
      const roots = [...mediaFolders(project).folders];
      const clean = (v: unknown) => String(v ?? '').replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '');
      const okName = (n: string) => !!n && !/[\\/]/.test(n) && !n.startsWith('.') && n !== '..';
      /** a project-relative folder path that is a media folder or inside one (no hidden / .. parts) */
      const inRoots = (rel: string) => !!rel && rel.split('/').every((x) => x && !x.startsWith('.')) && roots.some((r) => rel === r || rel.startsWith(r + '/'));
      const readList = (): any[] => { try { return JSON.parse(fs.readFileSync(mj, 'utf8')).media ?? []; } catch { return []; } };
      const saveList = (media: any[]) => writeAtomic(mj, JSON.stringify({ media }, null, 2));
      const bad = (msg: string, code = 400) => { send(res, code, { error: msg }); return true; };
      if (p === '/api/media/dirs') {
        const out: string[] = [];
        const walkDirs = (rel: string) => {
          out.push(rel);
          for (const e of fs.readdirSync(path.join(project, rel), { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith('.') && !fs.existsSync(path.join(project, rel, e.name, STEMS_FILE))) walkDirs(`${rel}/${e.name}`); // (a stem audio is an item, not a folder)
        };
        for (const r of roots) if (inRoots(r) && fs.existsSync(path.join(project, r)) && fs.statSync(path.join(project, r)).isDirectory()) walkDirs(r);
        send(res, 200, { dirs: out });
        return true;
      }
      const b = JSON.parse((await readRaw(req)).toString() || '{}');
      if (p === '/api/media/mkdir') {
        const rel = clean(b.path);
        if (!inRoots(rel)) return bad(`not inside a media folder (${roots.join(', ')})`);
        if (fs.existsSync(path.join(project, rel))) return bad(`${rel} exists`, 409);
        fs.mkdirSync(path.join(project, rel), { recursive: true });
        send(res, 200, { ok: true });
        return true;
      }
      if (p === '/api/media/rename-folder') {
        const from = clean(b.from), to = clean(b.to);
        if (!inRoots(from) || !inRoots(to) || roots.includes(from) || to === from || to.startsWith(from + '/')) return bad('cannot rename that folder there');
        if (!fs.existsSync(path.join(project, from))) return bad(`${from} is gone`, 404);
        if (fs.existsSync(path.join(project, to))) return bad(`${to} exists`, 409);
        fs.mkdirSync(path.dirname(path.join(project, to)), { recursive: true });
        fs.renameSync(path.join(project, from), path.join(project, to));
        saveList(readList().map((m) => (m.src?.startsWith(from + '/') ? { ...m, src: to + m.src.slice(from.length), ...(m.stems ? { stems: to + m.stems.slice(from.length) } : {}) } : m)));
        send(res, 200, { ok: true, remap: [[from, to]] }); // (sound clips name their file by its path: the editor follows)
        return true;
      }
      if (p === '/api/media/delete-folder') {
        // permanently: the folder with everything inside, plus the thumbnails / proxies of its footage
        const rel = clean(b.path);
        if (!inRoots(rel) || roots.includes(rel)) return bad('cannot delete that folder');
        const abs = path.join(project, rel);
        if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return bad(`${rel} is gone`, 404);
        const list = readList();
        const gone = list.filter((m) => m.src?.startsWith(rel + '/'));
        const rmf = (r: unknown) => {
          if (typeof r !== 'string' || !r) return;
          const a = path.resolve(project, r);
          if (a.startsWith(project + path.sep) && fs.existsSync(a) && fs.statSync(a).isFile()) fs.unlinkSync(a);
        };
        for (const m of gone) { rmf(m.thumb); rmf(m.proxy); rmf(m.flow?.src); rmf(m.flow?.proxy); }
        fs.rmSync(abs, { recursive: true, force: true });
        saveList(list.filter((m) => !gone.includes(m)));
        send(res, 200, { ok: true, deleted: gone.length, ids: gone.map((m) => m.id) });
        return true;
      }
      if (p === '/api/media/move') {
        const dir = clean(b.dir), ids: string[] = (b.ids ?? []).map(String);
        if (!inRoots(dir)) return bad(`not inside a media folder (${roots.join(', ')})`);
        const list = readList();
        let moved = 0;
        const remap: [string, string][] = [];
        const clash: string[] = [];
        fs.mkdirSync(path.join(project, dir), { recursive: true });
        for (const m of list) {
          if (!ids.includes(m.id) || m.remote || !m.src) continue;
          const from = stemsDirOf(m) ?? m.src; // a stem audio moves as its folder
          const to = `${dir}/${path.basename(from)}`;
          if (to === from) continue;
          if (fs.existsSync(path.join(project, to))) { clash.push(path.basename(from)); continue; }
          fs.renameSync(path.join(project, from), path.join(project, to));
          if (from === m.src) m.src = to; else { m.src = to + m.src.slice(from.length); m.stems = to; }
          remap.push([from, to]);
          moved++;
        }
        saveList(list);
        send(res, 200, { ok: true, moved, clash, remap });
        return true;
      }
      // rename one file: new file name; the id (slug of the name) follows, so the client rewrites the clips' references.
      // `dir`: into that folder of the media folders too; `free`: a name that is taken gets a few random characters
      const list = readList();
      const m = list.find((x) => x.id === String(b.id));
      const base = String(b.name ?? '').trim();
      if (!m || m.remote || !m.src) return bad('unknown footage', 404);
      if (!okName(base)) return bad('bad file name');
      const stemsAt = stemsDirOf(m); // a stem audio: its folder is renamed
      const from: string = stemsAt ?? m.src;
      const ext = stemsAt ? '' : path.extname(m.src);
      let file = base.toLowerCase().endsWith(ext.toLowerCase()) ? base : base + ext;
      let dir = path.posix.dirname(from);
      if (b.dir !== undefined) { try { dir = footageDir(project, b.dir); } catch (e: any) { return bad(e?.message ?? String(e)); } }
      let to = path.posix.join(dir, file);
      if (to === from) { send(res, 200, { id: m.id, item: m }); return true; }
      if (b.free) {
        const stem = file.slice(0, file.length - ext.length);
        while (fs.existsSync(path.join(project, to))) { file = `${stem}-${crypto.randomBytes(2).toString('hex')}${ext}`; to = path.posix.join(dir, file); }
      }
      if (fs.existsSync(path.join(project, to))) return bad(`${to} exists`, 409);
      const slug = (x: string) => x.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).toLowerCase();
      // only moved: it keeps its id
      let id = file === path.posix.basename(from) ? m.id : slug(stemsAt ? `${file}.x` : file) || m.id;
      while (list.some((x) => x !== m && x.id === id)) id += '-x';
      fs.mkdirSync(path.join(project, dir), { recursive: true });
      fs.renameSync(path.join(project, from), path.join(project, to));
      const mv = (rel: unknown, next: string) => {
        if (typeof rel !== 'string' || !rel) return rel;
        const a = path.join(project, rel);
        if (fs.existsSync(a)) { fs.mkdirSync(path.dirname(path.join(project, next)), { recursive: true }); fs.renameSync(a, path.join(project, next)); return next; }
        return rel;
      };
      const old = m.id;
      if (stemsAt) { m.src = to + m.src.slice(from.length); m.stems = to; } else m.src = to;
      if (id !== old) {
        m.id = id;
        if (m.thumb) m.thumb = mv(m.thumb, `_phantasma/thumbs/${id}.jpg`);
        if (m.proxy) m.proxy = mv(m.proxy, `_phantasma/proxies/${id}.mp4`);
      }
      // the optical-flow index is keyed by the id, and names the file
      const fi = path.join(project, FLOW_DIR, 'index.json');
      try { const idx = JSON.parse(fs.readFileSync(fi, 'utf8')); if (idx[old]) { const e = { ...idx[old], src: to }; delete idx[old]; idx[id] = e; writeAtomic(fi, JSON.stringify(idx, null, 2)); } } catch { /* none */ }
      if (b.dir !== undefined) delete m.outside; // it is in a media folder now
      saveList(list);
      send(res, 200, { id, item: m, remap: [[from, to]] });
      return true;
    }
    if (p === '/api/media/file' && req.method === 'PUT') {
      // a new file inside a media folder: ?path=<rel> (existing files only with overwrite=1), or ?name=<file>[&dir=<rel>]
      // (a pasted asset: into dir when it's inside a media folder, else the first media folder; a free name is picked)
      const folders = mediaFolders(project).folders;
      const inFolder = (abs: string) => folders.some((f) => abs === path.resolve(project, f) || abs.startsWith(path.resolve(project, f) + path.sep));
      const okRel = (rel: string) => /\.(png|jpe?g|webp|gif|mp4|mov|webm|mkv|m4v)$/i.test(rel) && !rel.split('/').some((s) => !s || s.startsWith('.') || s === '..');
      let rel = String(u.searchParams.get('path') ?? '').replace(/\\/g, '/');
      const name = u.searchParams.get('name');
      if (name != null) {
        const want = String(u.searchParams.get('dir') ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        const dir = want && !want.split('/').some((s) => !s || s.startsWith('.')) && inFolder(path.resolve(project, want)) ? want : folders[0];
        const base = path.basename(String(name)).replace(/[^\w.\- ]+/g, '-').trim();
        if (!dir || !okRel(base)) { send(res, 400, { error: `not a media file name (${name})` }); return true; }
        const stem = base.replace(/\.[^.]+$/, ''), ext = base.slice(stem.length);
        rel = `${dir}/${base}`;
        for (let i = 2; fs.existsSync(path.resolve(project, rel)); i++) rel = `${dir}/${stem}-${i}${ext}`;
      }
      const abs = path.resolve(project, rel);
      if (!inFolder(path.dirname(abs)) || !okRel(rel)) { send(res, 400, { error: `not a media file path inside a media folder (${folders.join(', ')})` }); return true; }
      if (fs.existsSync(abs) && u.searchParams.get('overwrite') !== '1') { send(res, 409, { error: `${rel} exists` }); return true; }
      writeAtomic(abs, await readRaw(req));
      send(res, 200, { ok: true, path: rel });
      return true;
    }
    return false;
  };
}
