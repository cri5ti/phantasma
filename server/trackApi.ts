import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { jobs } from './jobs';
import { MEDIA_FILE } from './layout';
import { venvPython } from './settings';

type Send = (res: any, code: number, body: unknown) => void;

const num = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };

export function trackApi(root: string, project: string) {
  const python = () => {
    const venv = venvPython(root, 'flow'); // Settings → Machine → Python & models
    return fs.existsSync(venv) ? venv : null;
  };

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    if (url.pathname !== '/api/track' || req.method !== 'POST') return false;
    const b = await body();
    let items: any[] = [];
    try { items = JSON.parse(fs.readFileSync(path.join(project, MEDIA_FILE), 'utf8')).media; } catch { /* none */ }
    const item = items.find((m) => m.id === b.media);
    if (!item || item.kind !== 'video' || item.remote) { send(res, 400, { error: 'the source has to be a local video clip' }); return true; }
    const py = python();
    if (!py) { send(res, 400, { error: 'no .venv-flow Python env with OpenCV — python3.12 -m venv .venv-flow && .venv-flow/bin/pip install opencv-python numpy' }); return true; }
    const keys = b.keys;
    const count = keys?.[0]?.points?.length;
    if (!Array.isArray(keys) || !keys.length || !Number.isInteger(count) || count < 3 || count > 256 ||
      keys.some((k: any) => !Number.isFinite(k?.t) || !Array.isArray(k.points) || k.points.length !== count ||
        k.points.some((p: any) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)))) {
      send(res, 400, { error: 'Each contour key needs the same ordered set of 3–256 points.' }); return true;
    }
    const spec = JSON.stringify({ version: 1, media: item.id, keys, from: num(b.from, 0, 1e5) ?? 0,
      to: num(b.to, 0, 1e5) ?? item.duration, passes: Math.round(num(b.passes, 1, 6) ?? 3) });
    const key = 'polygon-' + createHash('sha256').update(spec).digest('hex');
    const dir = path.join(project, '_phantasma', 'analysis', 'track');
    const out = path.join(dir, key + '.json');
    if (!jobs.active('track', key) && !fs.existsSync(out)) {
      fs.mkdirSync(dir, { recursive: true });
      const request = path.join(dir, key + '.input');
      fs.writeFileSync(request, spec);
      const args = [path.join(root, 'analyze', 'track.py'), path.join(project, item.src), '--request', request, '--out', out];
      jobs.spawn({
        kind: 'track', title: `Track · ${path.basename(item.src)}`, meta: { key, media: b.media },
        steps: [{ cmd: py, cwd: root, label: 'track.py', args }],
        onDone: () => fs.rmSync(request, { force: true }),
      });
    }
    send(res, 200, { ok: true, key });
    return true;
  };
}
