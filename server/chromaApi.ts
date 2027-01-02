// GET /api/analysis/chroma?src=<project path> — the pitch-class profile of the song the editor plays (the song file, or
// the DAW mix), for key detection (src/core/tonality.ts). Made by analyze/chroma.py the first time (~20 s for a song),
// then kept in _phantasma/chroma/ by file, size and date, so a new mix gets a new one.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AUDIO_EXT, WORK_DIR } from './projectApi';
import { childEnv, tool } from './settings';

type Send = (res: any, code: number, body: unknown) => void;

/** a file of the project by path, or (an analysis names only the file) by name anywhere in it */
function findAudio(project: string, rel: string): string | undefined {
  const direct = path.resolve(project, rel.replace(/^\/+/, ''));
  if (direct.startsWith(project + path.sep) && fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;
  const want = path.basename(rel);
  const walk = (d: string, depth: number): string | undefined => {
    if (depth > 4) return undefined;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'out') continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) { const r = walk(f, depth + 1); if (r) return r; }
      else if (e.name === want) return f;
    }
    return undefined;
  };
  return walk(project, 0);
}

export function chromaApi(root: string, project: string) {
  const running = new Map<string, Promise<string>>();
  return async (req: any, res: any, u: URL, send: Send): Promise<boolean> => {
    if (u.pathname !== '/api/analysis/chroma' || req.method !== 'GET') return false;
    const src = String(u.searchParams.get('src') ?? '');
    const file = src ? findAudio(project, src) : undefined;
    if (!file || !AUDIO_EXT.includes(path.extname(file).toLowerCase())) { send(res, 404, { error: `no song file ${src || '(none given)'}` }); return true; }
    const st = fs.statSync(file);
    const key = crypto.createHash('sha1').update(`${path.relative(project, file)}|${st.size}|${Math.floor(st.mtimeMs)}`).digest('hex').slice(0, 16);
    const dir = path.join(project, WORK_DIR, 'chroma');
    const out = path.join(dir, `${key}.json`);
    try {
      if (!fs.existsSync(out)) {
        let job = running.get(key);
        if (!job) {
          fs.mkdirSync(dir, { recursive: true });
          job = new Promise<string>((ok, fail) => {
            const p = spawn(tool('python'), [path.join(root, 'analyze', 'chroma.py'), file, out], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv() });
            let err = '';
            p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
            p.on('error', (e) => fail(e));
            p.on('exit', (code) => (code === 0 && fs.existsSync(out) ? ok(out) : fail(new Error(`key detection failed (python analyze/chroma.py exited ${code}): ${err.trim().split('\n').pop() ?? ''}`))));
          }).finally(() => running.delete(key));
          running.set(key, job);
          // older chroma of this project's files go (one per song version is plenty)
          for (const f of fs.readdirSync(dir)) if (f.endsWith('.json') && f !== `${key}.json` && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 7 * 864e5) fs.rmSync(path.join(dir, f), { force: true });
        }
        await job;
      }
      res.setHeader('content-type', 'application/json');
      res.end(fs.readFileSync(out));
    } catch (e: any) { send(res, 500, { error: String(e?.message ?? e) }); }
    return true;
  };
}
