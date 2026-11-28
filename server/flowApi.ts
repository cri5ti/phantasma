// /api/flow/* — optical-flow interpolation jobs (analyze/flow.py in the .venv-flow Python env), one at a time.
// POST /api/flow {media, factor, force?} queues a job · GET /api/flow/jobs lists them with progress.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

type Send = (res: any, code: number, body: unknown) => void;
interface FlowJob { key: string; media: string; src: string; factor: number; from: number; to: number | null; force: boolean; state: 'queued' | 'running' | 'done' | 'error'; done: number; total: number; error?: string; log: string[]; at: number }

export function flowApi(root: string, project: string) {
  const jobs: FlowJob[] = [];
  const python = () => {
    const venv = path.join(root, '.venv-flow', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    return fs.existsSync(venv) ? venv : null;
  };
  let running = false;
  const next = () => {
    if (running) return;
    const j = jobs.find((x) => x.state === 'queued');
    const py = python();
    if (!j) return;
    if (!py) {
      j.state = 'error';
      j.error = 'no .venv-flow Python env — set it up once (see analyze/morph.py: python3.12 -m venv .venv-flow && .venv-flow/bin/pip install torch torchvision scipy pillow)';
      return next();
    }
    running = true;
    j.state = 'running';
    const args = [path.join(root, 'analyze', 'flow.py'), project, '--src', j.src, '--id', j.media, '--factor', String(j.factor),
      '--from', String(j.from), ...(j.to !== null ? ['--to', String(j.to)] : []), ...(j.force ? ['--force'] : [])];
    const p = spawn(py, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const onOut = (d: Buffer) => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const m = line.match(/^@progress flow (\d+) (\d+)/);
        if (m) { j.done = Number(m[1]); j.total = Number(m[2]); continue; }
        if (line.trim()) { j.log.push(line); if (j.log.length > 40) j.log.shift(); console.log(`[flow] ${line}`); }
      }
    };
    p.stdout.on('data', onOut);
    p.stderr.on('data', onOut);
    p.on('exit', (code) => {
      running = false;
      j.state = code === 0 ? 'done' : 'error';
      if (code !== 0) j.error = j.log.slice(-3).join(' · ') || `flow.py exited ${code}`;
      j.at = Date.now();
      next();
    });
  };

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/flow/jobs') {
      send(res, 200, { jobs: jobs.map(({ log, ...j }) => ({ ...j, last: log[log.length - 1] ?? '' })), python: !!python() });
      return true;
    }
    if (p === '/api/flow' && req.method === 'POST') {
      // from / to: the source seconds the timeline uses (the editor sends the hull of the clips using it)
      const { media, factor = 4, force = false, from = 0, to = null } = await body();
      let items: any[] = [];
      try { items = JSON.parse(fs.readFileSync(path.join(project, '_phantasma', 'media.json'), 'utf8')).media; } catch { /* none */ }
      const item = items.find((m) => m.id === media);
      if (!item || item.kind !== 'video' || item.remote) { send(res, 400, { error: 'not a local video clip' }); return true; }
      const f = Math.max(2, Math.min(16, Math.round(Number(factor)) || 4));
      const a = Math.max(0, Number(from) || 0), b = to === null || to === undefined ? null : Math.max(a + 0.05, Number(to));
      const key = `${media}-x${f}-${a.toFixed(2)}-${b === null ? 'end' : b.toFixed(2)}`;
      const live = jobs.find((j) => j.key === key && (j.state === 'queued' || j.state === 'running'));
      if (!live) jobs.push({ key, media, src: item.src, factor: f, from: a, to: b, force: !!force, state: 'queued', done: 0, total: 0, log: [], at: Date.now() });
      next();
      send(res, 200, { ok: true, key });
      return true;
    }
    return false;
  };
}
