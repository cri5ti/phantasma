// The preview's frame cache on disk (src/render/frameCache.ts): rendered frames as JPEG files in
// _phantasma/fcache/, named by their content key (frame number + hash), so they survive a reload and stay valid
// until something they show changes. Oldest files go when the folder passes its budget (the view panel's "disk"
// setting, sent with every write). The folder's size goes back with the list and with every write (the view panel shows it).
import fs from 'node:fs';
import path from 'node:path';
import { setting } from './settings';

type Send = (res: any, code: number, body: unknown) => void;

const NAME = /^[\w.-]+\.jpg$/;

export function frameCacheApi(project: string, work: string) {
  const DIR = path.join(project, work, 'fcache');
  let size = -1;
  /** bytes kept on disk at most: Settings → Playback & render → Preview & cache (each write sends the editor's) */
  let budget = setting('cache.diskGB', project) * 1024 ** 3;
  const files = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => NAME.test(f)) : []);
  // (frames from before the cache was JPEG are of no use)
  try { for (const f of fs.existsSync(DIR) ? fs.readdirSync(DIR) : []) if (f.endsWith('.webp')) fs.rmSync(path.join(DIR, f), { force: true }); } catch { /* ignore */ }
  const total = () => {
    if (size < 0) size = files().reduce((n, f) => { try { return n + fs.statSync(path.join(DIR, f)).size; } catch { return n; } }, 0);
    return size;
  };
  const evict = () => {
    if (total() <= budget) return;
    const list = files().map((f) => { const st = fs.statSync(path.join(DIR, f)); return { f, t: st.mtimeMs, s: st.size }; }).sort((a, b) => a.t - b.t);
    for (const x of list) {
      if (size <= budget * 0.85) break;
      fs.rmSync(path.join(DIR, x.f), { force: true });
      size -= x.s;
    }
  };
  const readRaw = (req: any): Promise<Buffer> => new Promise((res, rej) => {
    const parts: Buffer[] = [];
    req.on('data', (d: Buffer) => parts.push(d));
    req.on('end', () => res(Buffer.concat(parts)));
    req.on('error', rej);
  });

  return async (req: any, res: any, url: URL, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (!p.startsWith('/api/fcache/')) return false;
    if (p === '/api/fcache/list' && req.method === 'GET') {
      send(res, 200, { files: files(), bytes: total() });
      return true;
    }
    if (p === '/api/fcache/put' && req.method === 'PUT') {
      const name = String(url.searchParams.get('name') ?? '');
      if (!NAME.test(name)) { send(res, 400, { error: 'bad name' }); return true; }
      const b = Number(url.searchParams.get('budget'));
      if (Number.isFinite(b) && b >= 64 * 1024 ** 2) budget = b;
      const data = await readRaw(req);
      fs.mkdirSync(DIR, { recursive: true });
      const f = path.join(DIR, name);
      fs.writeFileSync(f + '.tmp', data);
      fs.renameSync(f + '.tmp', f);
      if (size >= 0) size += data.length;
      evict();
      send(res, 200, { ok: true, bytes: total() });
      return true;
    }
    if (p === '/api/fcache/clear' && req.method === 'POST') {
      fs.rmSync(DIR, { recursive: true, force: true });
      size = 0;
      send(res, 200, { ok: true });
      return true;
    }
    send(res, 404, { error: 'unknown frame cache endpoint' });
    return true;
  };
}
