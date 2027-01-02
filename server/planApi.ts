// /api/plan/* — pictures, video clips and audio attachments land in <project>/ideas/ (the inbox); once a board shows one, the next save of
// the project files it in that board's folder (boards/<board>/…, server/boardFiles.ts). PUT image stores an upload;
// POST import {url | file, name?} fetches one (an agent's plan_add_images); GET images lists them. POST / GET changes: the log of what changed on
// the cards (_phantasma/card-log.jsonl, one JSON object a line; the page writes it: src/editor/plan/changeLog.ts). GET / POST news: what the
// person has not seen yet (_phantasma/news.json: src/editor/plan/news.ts).
// (user content: outside _phantasma/, commit-worthy). Named <slug>-<hash>.<ext>, so pasting the same image twice
// stores it once. The editor serves them as static files (the project folder is the dev server's public dir).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { WORK_DIR } from './layout';

type Send = (res: any, code: number, body: unknown) => void;

export const IDEAS_DIR = 'ideas';
const EXT: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
/** the change log is cut in half when it gets larger than this */
const LOG_MAX = 8 * 1024 * 1024;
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
  const log = path.join(project, WORK_DIR, 'card-log.jsonl'), newsFile = path.join(project, WORK_DIR, 'news.json');
  const readNews = (): Record<string, Record<string, unknown>> => { try { const v = JSON.parse(fs.readFileSync(newsFile, 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };

  /** a stream into ideas/: to a temp file (clips can be big), hashed on the way, then named <slug>-<hash>.<ext> */
  async function keep(body: AsyncIterable<Buffer | Uint8Array>, claimed: string, nameHint: string): Promise<{ path: string; bytes: number; existed: boolean } | { error: string; code: number }> {
    fs.mkdirSync(dir, { recursive: true });
    // unique per upload: several can arrive in the same millisecond (a split saves its crops together)
    const tmp = path.join(dir, `.upload-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.tmp`);
    const out = fs.createWriteStream(tmp, { flags: 'wx' });
    const h = crypto.createHash('sha1');
    let head = Buffer.alloc(0), n = 0, tooBig = false;
    try {
      for await (const c0 of body) {
        const c = Buffer.from(c0);
        n += c.length;
        if (head.length < 64) head = Buffer.concat([head, c]).subarray(0, 64);
        if (n > (/^(mp4|mov|webm|mkv)$/.test(sniff(head) ?? EXT[claimed] ?? '') ? MAX_VIDEO : MAX)) { tooBig = true; break; }
        h.update(c);
        if (!out.write(c)) await new Promise<void>((r) => { out.once('drain', () => r()); });
      }
    } finally { await new Promise<void>((r) => { out.end(() => r()); }); }
    if (tooBig) { fs.rmSync(tmp, { force: true }); return { code: 413, error: 'file too large (60 MB for images and audio, 2 GB for video)' }; }
    const ext = sniff(head) ?? EXT[claimed];
    if (!ext) { fs.rmSync(tmp, { force: true }); return { code: 400, error: 'unsupported file type (png, jpg, webp, gif, avif, mp4, mov, webm, mkv, wav)' }; }
    const name = `${slug(nameHint)}-${h.digest('hex').slice(0, 8)}.${ext}`;
    const file = path.join(dir, name);
    const existed = fs.existsSync(file);
    if (existed) fs.rmSync(tmp, { force: true }); else fs.renameSync(tmp, file);
    return { path: `${IDEAS_DIR}/${name}`, bytes: n, existed };
  }

  return async (req: any, res: any, url: URL, _body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/plan/image' && req.method === 'PUT') {
      const r = await keep(req as AsyncIterable<Buffer>, String(url.searchParams.get('type') ?? '').toLowerCase(), url.searchParams.get('name') ?? 'image');
      if ('error' in r) send(res, r.code, { error: r.error }); else send(res, 200, r);
      return true;
    }
    if (p === '/api/plan/import' && req.method === 'POST') {
      // a picture an agent names by URL or by a file on this computer (plan_add_images): stored like a pasted one
      const b = await _body();
      const name = typeof b.name === 'string' && b.name.trim() ? b.name : undefined;
      if (typeof b.url === 'string' && b.url) {
        let u: URL;
        try { u = new URL(b.url); } catch { send(res, 400, { error: 'not a URL' }); return true; }
        if (!/^https?:$/.test(u.protocol)) { send(res, 400, { error: 'only http(s) addresses' }); return true; }
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 60_000);
        try {
          const r = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'user-agent': 'phantasma/0.1 (local music-video editor)', accept: 'image/*,video/*;q=0.9,*/*;q=0.5' } });
          if (!r.ok || !r.body) { send(res, 502, { error: `${u.host} answered ${r.status}` }); return true; }
          const out = await keep(r.body as unknown as AsyncIterable<Buffer>, String(r.headers.get('content-type') ?? '').split(';')[0].toLowerCase(), name ?? decodeURIComponent(u.pathname.split('/').pop() || 'image'));
          if ('error' in out) send(res, out.code, { error: out.error }); else send(res, 200, out);
        } catch (e: any) { send(res, 502, { error: `could not download it: ${e?.message ?? e}` }); }
        finally { clearTimeout(t); }
        return true;
      }
      if (typeof b.file === 'string' && b.file) {
        // only for agents on this computer: a page reached over the network can't read the machine's files
        const ip = String(req.socket?.remoteAddress ?? '');
        if (!/^(127\.|::1$|::ffff:127\.)/.test(ip)) { send(res, 403, { error: 'files on disk can only be added from this computer' }); return true; }
        const f = path.resolve(b.file);
        if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { send(res, 404, { error: `no file ${f}` }); return true; }
        const out = await keep(fs.createReadStream(f), '', name ?? path.basename(f));
        if ('error' in out) send(res, out.code, { error: out.error }); else send(res, 200, out);
        return true;
      }
      send(res, 400, { error: 'give url or file' });
      return true;
    }
    if (p === '/api/plan/images' && req.method === 'GET') {
      // the inbox (ideas/) and what the boards hold (boards/<board>/…, boards/_shared/): every picture and clip of the plan
      const files: { path: string; size: number; mtime: number }[] = [];
      const walk = (rel: string, depth: number) => {
        const d = path.join(project, rel);
        if (!fs.existsSync(d) || depth > 12) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name.startsWith('.')) continue;
          if (e.isDirectory()) { walk(`${rel}/${e.name}`, depth + 1); continue; }
          if (!/\.(png|jpe?g|webp|gif|avif|mp4|m4v|mov|webm|mkv)$/i.test(e.name)) continue;
          const st = fs.statSync(path.join(d, e.name));
          files.push({ path: `${rel}/${e.name}`, size: st.size, mtime: st.mtimeMs });
        }
      };
      walk(IDEAS_DIR, 0);
      walk('boards', 0);
      send(res, 200, { files: files.sort((a, b) => b.mtime - a.mtime) });
      return true;
    }
    if (p === '/api/plan/changes' && req.method === 'POST') {
      const b = await _body();
      const list = (Array.isArray(b?.changes) ? b.changes : []).filter((e: any) => e && Number.isFinite(e.at) && typeof e.card === 'string' && typeof e.board === 'string').slice(-2000);
      if (list.length) {
        fs.mkdirSync(path.dirname(log), { recursive: true });
        fs.appendFileSync(log, list.map((e: any) => `${JSON.stringify(e)}\n`).join(''));
        if (fs.statSync(log).size > LOG_MAX) { // the newer half stays
          const lines = fs.readFileSync(log, 'utf8').trimEnd().split('\n');
          fs.writeFileSync(`${log}.tmp`, `${lines.slice(Math.floor(lines.length / 2)).join('\n')}\n`);
          fs.renameSync(`${log}.tmp`, log);
        }
      }
      send(res, 200, { ok: true });
      return true;
    }
    if (p === '/api/plan/changes' && req.method === 'GET') {
      const since = Number(url.searchParams.get('since') ?? NaN);
      let text = '';
      try { text = fs.readFileSync(log, 'utf8'); } catch { /* nothing was logged yet */ }
      const all = text.split('\n').flatMap((l) => { try { const e = JSON.parse(l); return Number.isFinite(e?.at) ? [e] : []; } catch { return []; } });
      send(res, 200, { changes: Number.isFinite(since) ? all.filter((e) => e.at > since) : all.slice(-2000), start: all[0]?.at });
      return true;
    }
    if (p === '/api/plan/news' && req.method === 'GET') { send(res, 200, { news: readNews() }); return true; }
    if (p === '/api/plan/news' && req.method === 'POST') { // board → card → what is new on it, or null: seen
      const b = await _body();
      const news = readNews();
      for (const [board, list] of Object.entries(b?.patch && typeof b.patch === 'object' ? b.patch : {})) {
        if (!list || typeof list !== 'object') continue;
        const now = Object.entries({ ...news[board], ...(list as Record<string, unknown>) }).filter(([, n]) => n && typeof n === 'object');
        if (now.length) news[board] = Object.fromEntries(now); else delete news[board];
      }
      fs.mkdirSync(path.dirname(newsFile), { recursive: true });
      fs.writeFileSync(`${newsFile}.tmp`, JSON.stringify(news));
      fs.renameSync(`${newsFile}.tmp`, newsFile);
      send(res, 200, { ok: true });
      return true;
    }
    send(res, 404, { error: 'unknown plan endpoint' });
    return true;
  };
}
