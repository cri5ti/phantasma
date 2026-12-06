// /api/pcache/* — preview cache (After Effects style): frames of the open composition rendered in the background by
// the same Remotion pipeline as the final render (headless Chrome, draft quality), stored as small JPEGs in
// <project>/_phantasma/pcache/f<frame>-<hash>.jpg. The editor decides what to cache (a few seconds from the playhead)
// and which content hash each frame must have; edits change the hash, so stale frames are simply never asked for and
// get evicted. Nothing leaves the machine (no license key → the renderer sends no usage events).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readLibrary } from './shaderLib';

type Send = (res: any, code: number, body: unknown) => void;
interface Range { from: number; to: number; hash: string }
interface Job { id: number; props: Record<string, unknown>; ranges: Range[]; scale: number; done: number; total: number; cancel: () => void }

export function previewCacheApi(root: string, project: string) {
  const dir = path.join(project, '_phantasma', 'pcache');
  let bundled: { url: string; key: string } | null = null;
  let bundling: Promise<string> | null = null;
  let job: Job | null = null;
  let jobSeq = 0;
  let phase: 'idle' | 'bundling' | 'rendering' | 'error' = 'idle';
  let error = '';
  let limit = 300;

  /** newest mtime under src/ — the bundle is rebuilt when the code changed */
  const codeKey = () => {
    let m = 0;
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else m = Math.max(m, fs.statSync(p).mtimeMs);
      }
    };
    walk(path.join(root, 'src'));
    return String(m);
  };

  const getBundle = async (): Promise<string> => {
    const key = codeKey();
    if (bundled && bundled.key === key) return bundled.url;
    bundling ??= (async () => {
      phase = 'bundling';
      const { bundle } = await import('@remotion/bundler');
      // the project folder is the public dir: linked, never copied (it holds the footage)
      const url = await bundle({ entryPoint: path.join(root, 'src', 'remotion', 'index.ts'), publicDir: project, symlinkPublicDir: true } as any);
      bundled = { url, key };
      return url;
    })().finally(() => { bundling = null; });
    return bundling;
  };

  const list = (): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^f\d+-[0-9a-z]+\.jpg$/.test(f)) : []);

  /** keep at most `limit` frames: drop the oldest */
  const evict = () => {
    const files = list().map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const x of files.slice(limit)) fs.rmSync(path.join(dir, x.f), { force: true });
  };

  const run = async (j: Job) => {
    try {
      const url = await getBundle();
      if (job !== j) return;
      phase = 'rendering';
      const { selectComposition, renderFrames, makeCancelSignal } = await import('@remotion/renderer');
      j.props = { ...(j.props as object), shaderLib: readLibrary(root) } as typeof j.props;
      // the GPU, like the final render (remotion.config.ts only reaches the CLI): headless Chrome's default draws WebGL
      // in software, where one frame of a full-screen shader can outlast the render's time limit
      const chromiumOptions = { gl: 'angle' as const };
      const composition = await selectComposition({ serveUrl: url, id: 'MV', inputProps: j.props, chromiumOptions });
      fs.mkdirSync(dir, { recursive: true });
      for (const r of j.ranges) {
        if (job !== j) return;
        const { cancelSignal, cancel } = makeCancelSignal();
        j.cancel = cancel;
        const last = Math.min(r.to, composition.durationInFrames - 1);
        if (last < r.from) continue;
        // each frame lands in the cache as soon as it's rendered (write + rename: never a half-written file), so the
        // editor's green bar grows while the range renders
        await renderFrames({
          composition, serveUrl: url, inputProps: j.props, chromiumOptions, outputDir: null, imageFormat: 'jpeg', jpegQuality: 80,
          frameRange: [r.from, last], scale: j.scale, cancelSignal, concurrency: Math.max(1, Math.floor(os.cpus().length / 2)),
          onStart: () => {}, onFrameUpdate: () => {},
          onFrameBuffer: (buf: Buffer, frame: number) => {
            if (job !== j) return;
            const out = path.join(dir, `f${frame}-${r.hash}.jpg`);
            fs.writeFileSync(out + '.part', buf);
            fs.renameSync(out + '.part', out);
            j.done++;
          },
        } as any);
        evict();
      }
      if (job === j) { job = null; phase = 'idle'; }
    } catch (e: any) {
      if (job === j) {
        job = null;
        // a cancel (newer request) isn't an error
        if (!/cancel/i.test(String(e?.message ?? e))) { phase = 'error'; error = String(e?.message ?? e).slice(0, 400); console.error('[pcache]', e); }
        else phase = 'idle';
      }
    }
  };

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/pcache/status') {
      // cached frames as "frame-hash" keys + what's running
      send(res, 200, { frames: list().map((f) => f.slice(1, -4)), phase, error, done: job?.done ?? 0, total: job?.total ?? 0 });
      return true;
    }
    if (p === '/api/pcache/render' && req.method === 'POST') {
      // a newer request replaces the running one (the playhead moved / something changed)
      const { props, ranges, scale = 0.5, maxFrames = 300 } = await body();
      limit = Math.max(30, Math.min(5000, Number(maxFrames) || 300));
      if (job) { const old = job; job = null; try { old.cancel(); } catch { /* not started */ } }
      const rs: Range[] = (ranges ?? []).filter((r: any) => Number.isFinite(r.from) && Number.isFinite(r.to) && /^[0-9a-z]+$/.test(String(r.hash)));
      if (!rs.length) { phase = phase === 'error' ? phase : 'idle'; send(res, 200, { ok: true, queued: 0 }); return true; }
      const j: Job = { id: ++jobSeq, props, ranges: rs, scale: Math.max(0.1, Math.min(1, Number(scale) || 0.5)), done: 0, total: rs.reduce((n, r) => n + r.to - r.from + 1, 0), cancel: () => {} };
      job = j;
      error = '';
      run(j);
      send(res, 200, { ok: true, queued: j.total });
      return true;
    }
    if (p === '/api/pcache/clear' && req.method === 'POST') {
      if (job) { const old = job; job = null; try { old.cancel(); } catch { /* */ } }
      fs.rmSync(dir, { recursive: true, force: true });
      phase = 'idle';
      send(res, 200, { ok: true });
      return true;
    }
    return false;
  };
}
