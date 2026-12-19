// /api/plan/* — pictures, video clips and audio attachments are kept in <project>/ideas/
// (user content: outside _phantasma/, commit-worthy). Named <slug>-<hash>.<ext>, so pasting the same image twice
// stores it once. The editor serves them as static files (the project folder is the dev server's public dir).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type Send = (res: any, code: number, body: unknown) => void;

export const IDEAS_DIR = 'ideas';
const EXT: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
const MAX = 60 * 1024 * 1024;
const MAX_VIDEO = 2 * 1024 * 1024 * 1024;

/** magic bytes → extension, so a mislabelled clipboard blob still lands with the right one */
function sniff(b: Buffer): string | null {
  if (b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b.length > 6 && b.toString('latin1', 0, 3) === 'GIF') return 'gif';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.length >= 44 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp') {
    const brand = b.toString('latin1', 8, 12);
    if (/avif|avis/.test(brand)) return 'avif';
    return brand === 'qt  ' ? 'mov' : 'mp4';
  }
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return b.toString('latin1', 0, 64).includes('matroska') ? 'mkv' : 'webm';
  return null;
}

const slug = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'image';

export function planApi(project: string) {
  const dir = path.join(project, IDEAS_DIR);
  return async (req: any, res: any, url: URL, _body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/plan/image' && req.method === 'PUT') {
      // streamed to a temp file (clips can be big), hashed on the way, then named <slug>-<hash>.<ext>
      fs.mkdirSync(dir, { recursive: true });
      // unique per upload: several can arrive in the same millisecond (a split saves its crops together)
      const tmp = path.join(dir, `.upload-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.tmp`);
      const out = fs.createWriteStream(tmp, { flags: 'wx' });
      const h = crypto.createHash('sha1');
      let head = Buffer.alloc(0), n = 0, tooBig = false;
      const claimed = String(url.searchParams.get('type') ?? '').toLowerCase();
      try {
        for await (const c of req as AsyncIterable<Buffer>) {
          n += c.length;
          if (head.length < 64) head = Buffer.concat([head, c]).subarray(0, 64);
          if (n > (/^(mp4|mov|webm|mkv)$/.test(sniff(head) ?? EXT[claimed] ?? '') ? MAX_VIDEO : MAX)) { tooBig = true; break; }
          h.update(c);
          if (!out.write(c)) await new Promise<void>((r) => { out.once('drain', () => r()); });
        }
      } finally { await new Promise<void>((r) => { out.end(() => r()); }); }
      if (tooBig) { fs.rmSync(tmp, { force: true }); send(res, 413, { error: 'file too large (60 MB for images and audio, 2 GB for video)' }); return true; }
      const ext = sniff(head) ?? EXT[claimed];
      if (!ext) { fs.rmSync(tmp, { force: true }); send(res, 400, { error: 'unsupported file type (png, jpg, webp, gif, avif, mp4, mov, webm, mkv, wav)' }); return true; }
      const name = `${slug(url.searchParams.get('name') ?? 'image')}-${h.digest('hex').slice(0, 8)}.${ext}`;
      const file = path.join(dir, name);
      const existed = fs.existsSync(file);
      if (existed) fs.rmSync(tmp, { force: true }); else fs.renameSync(tmp, file);
      const buf = { length: n };
      send(res, 200, { path: `${IDEAS_DIR}/${name}`, bytes: buf.length, existed });
      return true;
    }
    if (p === '/api/plan/images' && req.method === 'GET') {
      const files = fs.existsSync(dir)
        ? fs.readdirSync(dir).filter((f) => /\.(png|jpe?g|webp|gif|avif|mp4|m4v|mov|webm|mkv)$/i.test(f)).map((f) => ({ path: `${IDEAS_DIR}/${f}`, size: fs.statSync(path.join(dir, f)).size, mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
        : [];
      send(res, 200, { files: files.sort((a, b) => b.mtime - a.mtime) });
      return true;
    }
    send(res, 404, { error: 'unknown plan endpoint' });
    return true;
  };
}
