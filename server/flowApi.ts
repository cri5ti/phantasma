// /api/flow/* — optical-flow interpolation jobs (analyze/flow.py in the .venv-flow Python env), one at a time.
// POST /api/flow {media, factor, force?} queues a job · GET /api/flow/jobs lists them with progress.
import fs from 'node:fs';
import path from 'node:path';
import { jobs } from './jobs';
import { FLOW_DIR, MEDIA_FILE } from './layout';
import { venvPython } from './settings';

type Send = (res: any, code: number, body: unknown) => void;
/** the interpolation settings (analyze/flow.py): every one optional, checked against these ranges before it reaches a command line */
export interface FlowOpts { engine?: 'raft' | 'apple'; appleQuality?: 'normal' | 'quality'; flowSide?: number; iters?: number; model?: 'large' | 'small'; weights?: string; median?: number; sym?: number; occ?: number; interp?: 'splat' | 'ss'; beta?: number; warp?: 'bilinear' | 'bicubic'; crf?: number }

const num = (v: unknown, lo: number, hi: number, int = false) => { const n = Number(v); return Number.isFinite(n) ? (int ? Math.round : (x: number) => x)(Math.min(hi, Math.max(lo, n))) : null; };
/** settings → analyze/flow.py arguments (anything out of range or unknown is dropped: the script's defaults apply) */
export function flowArgs(o: FlowOpts | undefined): string[] {
  const a: string[] = [];
  if (!o || typeof o !== 'object') return a;
  const put = (flag: string, v: unknown) => { if (v !== null && v !== undefined) a.push(flag, String(v)); };
  // apple: VideoToolbox builds the in-betweens itself, so only its quality and the encoder's CRF apply
  if (o.engine === 'apple') {
    put('--engine', 'apple');
    put('--apple-quality', o.appleQuality === 'quality' ? 'quality' : 'normal');
    put('--crf', num(o.crf, 0, 35, true));
    return a;
  }
  put('--flow-side', num(o.flowSide, 256, 2048, true));
  put('--iters', num(o.iters, 1, 64, true));
  put('--model', o.model === 'small' || o.model === 'large' ? o.model : null);
  put('--weights', ['SKHT_V2', 'C_T_V2', 'SKHT_V1', 'C_T_V1'].includes(String(o.weights)) ? o.weights : null);
  put('--median', [0, 3, 5].includes(Number(o.median)) ? Number(o.median) : null);
  put('--sym', num(o.sym, 0, 1));
  put('--occ', num(o.occ, 0.1, 10));
  put('--interp', o.interp === 'splat' || o.interp === 'ss' ? o.interp : null);
  put('--beta', num(o.beta, 0, 200));
  put('--warp', o.warp === 'bilinear' || o.warp === 'bicubic' ? o.warp : null);
  put('--crf', num(o.crf, 0, 35, true));
  return a;
}

export function flowApi(root: string, project: string) {
  const python = () => {
    const venv = venvPython(root, 'flow'); // Settings → Machine → Python & models
    return fs.existsSync(venv) ? venv : null;
  };

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/flow' && req.method === 'POST') {
      // from / to: the source seconds the timeline uses (the editor sends the hull of the clips using it)
      const { media, factor = 4, force = false, from = 0, to = null, opts } = await body();
      let items: any[] = [];
      try { items = JSON.parse(fs.readFileSync(path.join(project, MEDIA_FILE), 'utf8')).media; } catch { /* none */ }
      const item = items.find((m) => m.id === media);
      if (!item || item.kind !== 'video' || item.remote) { send(res, 400, { error: 'not a local video clip' }); return true; }
      if (opts?.engine === 'apple' && process.platform !== 'darwin') { send(res, 400, { error: 'the Apple engine needs macOS 15.4+ — choose RAFT' }); return true; }
      const py = python();
      if (!py) { send(res, 400, { error: 'no .venv-flow Python env — set it up once (see analyze/morph.py: python3.12 -m venv .venv-flow && .venv-flow/bin/pip install torch torchvision scipy pillow)' }); return true; }
      const f = Math.max(2, Math.min(16, Math.round(Number(factor)) || 4));
      const a = Math.max(0, Number(from) || 0), b = to === null || to === undefined ? null : Math.max(a + 0.05, Number(to));
      const args = flowArgs(opts);
      const key = `${media}-x${f}-${a.toFixed(2)}-${b === null ? 'end' : b.toFixed(2)}${args.length ? `-${args.join('')}` : ''}`;
      if (!jobs.active('flow', key)) {
        jobs.spawn({
          kind: 'flow', lane: 'gpu', title: `Flow ×${f} · ${path.basename(item.src)}`,
          meta: { key, media, factor: f, from: a, to: b },
          steps: [{ cmd: py, cwd: root, label: 'flow.py', args: [path.join(root, 'analyze', 'flow.py'), project, '--src', item.src, '--id', media, '--factor', String(f), ...args, '--from', String(a), ...(b !== null ? ['--to', String(b)] : []), ...(force ? ['--force'] : [])] }],
          onLine: (line) => console.log(`[flow] ${line}`),
          // a killed run leaves its half-written video behind: remove it
          onDone: (j) => {
            if (j.state !== 'cancelled') return;
            const d = path.join(project, FLOW_DIR);
            try { for (const n of fs.readdirSync(d)) if (n.startsWith(`${media}-x`) && n.includes('.tmp.')) fs.rmSync(path.join(d, n), { force: true }); } catch { /* none */ }
          },
        });
      }
      send(res, 200, { ok: true, key });
      return true;
    }
    return false;
  };
}
