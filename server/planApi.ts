// /api/plan/* — the Plan stage's files: images pasted or dropped onto a board are kept raw in <project>/ideas/
// (user content: outside _phantasma/, commit-worthy). Named <slug>-<hash>.<ext>, so pasting the same image twice
// stores it once. The editor serves them as static files (the project folder is the dev server's public dir).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type Send = (res: any, code: number, body: unknown) => void;

export const IDEAS_DIR = 'ideas';
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
const MAX = 60 * 1024 * 1024;

/** magic bytes → extension, so a mislabelled clipboard blob still lands with the right one */
function sniff(b: Buffer): string | null {
  if (b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b.length > 6 && b.toString('latin1', 0, 3) === 'GIF') return 'gif';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp' && /avif|avis/.test(b.toString('latin1', 8, 12))) return 'avif';
  return null;
}

const slug = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'image';

export function planApi(project: string) {
  const dir = path.join(project, IDEAS_DIR);
  return async (req: any, res: any, url: URL, _body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/plan/image' && req.method === 'PUT') {
      const chunks: Buffer[] = [];
      let n = 0;
      for await (const c of req as AsyncIterable<Buffer>) {
        n += c.length;
        if (n > MAX) { send(res, 413, { error: 'image too large (60 MB max)' }); return true; }
        chunks.push(c);
      }
      const buf = Buffer.concat(chunks);
      const ext = sniff(buf) ?? EXT[String(url.searchParams.get('type') ?? '').toLowerCase()];
      if (!ext) { send(res, 400, { error: 'not a supported image (png, jpg, webp, gif, avif)' }); return true; }
      const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 8);
      const name = `${slug(url.searchParams.get('name') ?? 'image')}-${hash}.${ext}`;
      const file = path.join(dir, name);
      const existed = fs.existsSync(file);
      if (!existed) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file + '.tmp', buf);
        fs.renameSync(file + '.tmp', file);
      }
      send(res, 200, { path: `${IDEAS_DIR}/${name}`, bytes: buf.length, existed });
      return true;
    }
    if (p === '/api/plan/images' && req.method === 'GET') {
      const files = fs.existsSync(dir)
        ? fs.readdirSync(dir).filter((f) => /\.(png|jpe?g|webp|gif|avif)$/i.test(f)).map((f) => ({ path: `${IDEAS_DIR}/${f}`, size: fs.statSync(path.join(dir, f)).size, mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
        : [];
      send(res, 200, { files: files.sort((a, b) => b.mtime - a.mtime) });
      return true;
    }
    send(res, 404, { error: 'unknown plan endpoint' });
    return true;
  };
}
