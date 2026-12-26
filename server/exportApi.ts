// Export files: the editor (or the render page) encodes a video in the browser and streams it here as it grows —
// open a file in out/, write chunks at their byte offsets (the MP4 muxer comes back to patch its headers), close it.
// Until it is closed it is a .part file; an abort removes it. Into out/, or (dest 'precomps') into <media folder>/precomps/.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mediaFolders } from './mediaFolders';
import { PRECOMP_SUBDIR } from '../src/core/precomp';

type Send = (res: any, code: number, body: unknown) => void;

interface Open { fd: number; tmp: string; file: string; rel: string; at: number }

export function exportApi(project: string) {
  const OUT = path.join(project, 'out');
  const open = new Map<string, Open>();

  const drop = (id: string, keep: boolean) => {
    const o = open.get(id);
    if (!o) return null;
    open.delete(id);
    try { fs.closeSync(o.fd); } catch { /* closed */ }
    if (keep) fs.renameSync(o.tmp, o.file);
    else fs.rmSync(o.tmp, { force: true });
    return o;
  };

  const readRaw = (req: any): Promise<Buffer> => new Promise((res, rej) => {
    const parts: Buffer[] = [];
    req.on('data', (d: Buffer) => parts.push(d));
    req.on('end', () => res(Buffer.concat(parts)));
    req.on('error', rej);
  });

  return async (req: any, res: any, url: URL, json: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (!p.startsWith('/api/export/')) return false;
    if (p === '/api/export/open' && req.method === 'POST') {
      const b = await json();
      const name = path.basename(String(b.name ?? '')).replace(/[^\w.\- ]+/g, '_');
      if (!name || !/\.(mp4|mov|png|webm|wav)$/i.test(name)) { send(res, 400, { error: 'a file name ending in .mp4 / .png / .wav is needed' }); return true; }
      // dest 'precomps': a prerendered composition goes into the first media folder (footage/precomps/), not out/
      const dir = b.dest === 'precomps' ? path.join(project, mediaFolders(project).folders[0] ?? 'footage', PRECOMP_SUBDIR) : OUT;
      fs.mkdirSync(dir, { recursive: true });
      const id = randomUUID();
      const file = path.join(dir, name);
      const tmp = file + `.${id.slice(0, 8)}.part`;
      open.set(id, { fd: fs.openSync(tmp, 'w'), tmp, file, rel: path.relative(project, file).split(path.sep).join('/'), at: Date.now() });
      send(res, 200, { id, path: path.relative(project, file).split(path.sep).join('/') });
      return true;
    }
    if (p === '/api/export/write' && req.method === 'PUT') {
      const o = open.get(String(url.searchParams.get('id')));
      if (!o) { send(res, 404, { error: 'no such export (finished or aborted)' }); return true; }
      const pos = Number(url.searchParams.get('pos') ?? 0);
      const data = await readRaw(req);
      let off = 0;
      while (off < data.length) off += fs.writeSync(o.fd, data, off, data.length - off, pos + off);
      o.at = Date.now();
      send(res, 200, { ok: true, bytes: data.length });
      return true;
    }
    if (p === '/api/export/close' && req.method === 'POST') {
      const b = await json();
      const o = drop(String(b.id), true);
      if (!o) { send(res, 404, { error: 'no such export' }); return true; }
      send(res, 200, { path: o.rel, bytes: fs.statSync(o.file).size });
      return true;
    }
    if (p === '/api/export/abort' && req.method === 'POST') {
      const b = await json();
      drop(String(b.id), false);
      send(res, 200, { ok: true });
      return true;
    }
    send(res, 404, { error: 'unknown export endpoint' });
    return true;
  };
}
