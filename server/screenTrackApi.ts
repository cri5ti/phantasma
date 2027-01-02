// POST /api/screentrack: follow a screen through a footage clip (analyze/track_screen.py) for the Screen pin effect. The answer
// is the key of the analysis file (_phantasma/analysis/screen/<key>.json); the work runs as a job, and a request that has been
// made before is not run again.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { jobs } from './jobs';
import { MEDIA_FILE } from './layout';
import { setting, venvPython } from './settings';

type Send = (res: any, code: number, body: unknown) => void;

/** Settings → Stages → Tracking → Screen pinning: the width the tracker works at, the homography fit's tolerance (px at that
 *  width) and the grid of points followed across the screen */
const QUALITY = { fast: { width: 640, thr: 3, grid: 18 }, balanced: { width: 960, thr: 2.5, grid: 26 }, fine: { width: 1280, thr: 2, grid: 34 } };

const num = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };

export function screenTrackApi(root: string, project: string) {
  const python = () => {
    const venv = venvPython(root, 'track'); // Settings → Machine → Python & models
    return fs.existsSync(venv) ? venv : null;
  };

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    if (url.pathname !== '/api/screentrack' || req.method !== 'POST') return false;
    const b = await body();
    let items: any[] = [];
    try { items = JSON.parse(fs.readFileSync(path.join(project, MEDIA_FILE), 'utf8')).media; } catch { /* none */ }
    const item = items.find((m) => m.id === b.media);
    if (!item || item.kind !== 'video' || item.remote) { send(res, 400, { error: 'the source has to be a local video clip' }); return true; }
    const py = python();
    if (!py) {
      send(res, 400, { error: 'no .venv-track Python env — python3.11 -m venv .venv-track && .venv-track/bin/pip install torch torchvision numpy opencv-python-headless scipy "git+https://github.com/facebookresearch/co-tracker.git"' });
      return true;
    }
    const dur = Number(item.duration) || 1e5;
    const placed: unknown = b.keys;
    if (!Array.isArray(placed) || !placed.length || !placed.every((k) => Array.isArray(k) && k.length === 9 && k.every(Number.isFinite))) {
      send(res, 400, { error: 'keys: the frames the screen was placed on, each a source second and eight numbers (TL TR BR BL as x, y)' }); return true;
    }
    const keys = (placed as number[][]).map(([t, ...c]) => [Math.round(num(t, 0, dur)! * 1e5) / 1e5, ...c.map((x) => Math.round(x * 100) / 100)]);
    const points = (k: number[]) => [0, 1, 2, 3].map((i) => `${k[1 + i * 2]},${k[2 + i * 2]}`).join(' ');
    const qk = setting('track.screenQuality'), q = QUALITY[qk] ?? QUALITY.balanced;
    const spec = {
      v: 2, media: item.id, src: item.src, keys,
      from: num(b.from, 0, dur) ?? 0, to: num(b.to, 0, dur) ?? dur, margin: num(b.margin, 0, 0.5) ?? 0.06, below: num(b.below, 0, 1) ?? 0,
      // another quality is another run (balanced, what it always was, keeps the keys made before)
      ...(qk === 'balanced' ? {} : { quality: qk }),
    };
    const key = 'screen-' + createHash('sha256').update(JSON.stringify(spec)).digest('hex').slice(0, 32);
    const dir = path.join(project, '_phantasma', 'analysis', 'screen');
    const out = path.join(dir, key + '.json');
    if (!jobs.active('screen', key) && !fs.existsSync(out)) {
      fs.mkdirSync(dir, { recursive: true });
      const args = [path.join(root, 'analyze', 'track_screen.py'), path.join(project, item.src), '--ref', String(keys[0][0]),
        '--corners', points(keys[0]), ...keys.slice(1).flatMap((k) => ['--key', `${k[0]} ${points(k)}`]),
        '--from', String(spec.from), '--to', String(spec.to), '--margin', String(spec.margin), '--below', String(spec.below),
        '--width', String(q.width), '--thr', String(q.thr), '--grid', String(q.grid), '--out', out];
      jobs.spawn({
        kind: 'screen', lane: 'gpu', title: `Track screen · ${path.basename(item.src)}`, meta: { key, media: item.id },
        steps: [{ cmd: py, cwd: root, label: 'track_screen.py', args }],
        // (a failed run leaves no half file behind)
        onDone: (j) => { if (j.state !== 'done') fs.rmSync(out, { force: true }); },
      });
    }
    send(res, 200, { ok: true, key });
    return true;
  };
}
