// HTML animations (html/mv.js is their runtime; server/htmlCapture.ts takes their pictures).
//   GET  /api/html/list                         {files: ["html/login.html"], library: ["name.html"]}   the project's html/ and mvgen/html/ (any depth)
//   POST /api/html/new {name}                   a new animation in the project's html/ from the template → {file}
//   GET  /api/html/info?file=                   {width, height, fps, duration, inferred, title, v, errors}   what the page declares (from the page itself)
//   GET  /api/html/frame?file=&t=&x=&y=&w=&h=&dpr=&v=&p.<key>=   a PNG of that rectangle of the page (CSS px) at second t, w·dpr × h·dpr pixels
//   GET  /api/html/site/<p|lib>/<path>          the files of an animation, so a browser tab can open its player:
//                                               /api/html/site/p/html/login.html (the project), /api/html/site/lib/name.html (the library)
// `file` is `html/<name>.html` in the project or `@/<name>.html` in the library. The `v` of a frame is the file's version (from info):
// a frame is the same picture for the same address, so the browser keeps it (and the file changing makes new addresses).
import fs from 'node:fs';
import path from 'node:path';
import { ensureRuntime, HtmlCapture, listHtml, mimeOf, siteFile } from './htmlCapture';
import { projectFileIn } from './layout';
import { setting } from './settings';

type Send = (res: any, code: number, body: unknown) => void;

const num = (v: string | null, d: number) => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) ? n : d; };

/** the template for a new animation: its title, and the project's size and frame rate when Settings → Project → Pictures
 *  and videos says so (else the template's 1920×1080 at 30 fps) */
function newPage(root: string, project: string, title: string): string {
  let html = fs.readFileSync(path.join(root, 'src', 'gen', 'html-template.html'), 'utf8').replace('<title>NAME</title>', `<title>${title}</title>`);
  if (setting('gen.htmlFromProject', project)) {
    try {
      const p = JSON.parse(fs.readFileSync(projectFileIn(project), 'utf8'));
      const ok = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
      if (ok(p?.width) && ok(p?.height) && ok(p?.fps)) html = html.replace(/width=\d+ height=\d+ fps=\d+/, `width=${Math.round(p.width)} height=${Math.round(p.height)} fps=${+(+p.fps).toFixed(3)}`);
    } catch { /* no readable project file: the template's size */ }
  }
  return html;
}

export function htmlApi(root: string, project: string) {
  const cap = new HtmlCapture(root, project);
  // the latest pictures, so a frame asked twice (preview, then render; the same frame at two moments) is taken once
  const keep = new Map<string, Buffer>();
  let kept = 0;
  const KEEP_BYTES = 192 * 1024 * 1024;
  const remember = (k: string, b: Buffer) => {
    keep.set(k, b); kept += b.length;
    for (const [old, v] of keep) { if (kept <= KEEP_BYTES) break; keep.delete(old); kept -= v.length; }
  };
  // the same picture asked twice at once is one capture
  const pending = new Map<string, Promise<Buffer>>();

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/html/list' && req.method === 'GET') {
      ensureRuntime(root, project);
      send(res, 200, { files: listHtml(path.join(project, 'html')).map((f) => `html/${f}`), library: listHtml(path.join(root, 'html')) });
      return true;
    }
    if (p === '/api/html/new' && req.method === 'POST') {
      const { name } = await body();
      const base = String(name ?? '').trim().replace(/\.html?$/i, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!base) { send(res, 400, { error: 'animation name required' }); return true; }
      const rel = `html/${base}.html`;
      const file = path.join(project, rel);
      if (fs.existsSync(file)) { send(res, 409, { error: `${rel} already exists` }); return true; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, newPage(root, project, base));
      ensureRuntime(root, project);
      send(res, 200, { file: rel });
      return true;
    }
    if (p === '/api/html/info' && req.method === 'GET') {
      try { send(res, 200, await cap.info(url.searchParams.get('file') ?? '')); } catch (e: any) { send(res, 400, { error: String(e?.message ?? e) }); }
      return true;
    }
    if (p === '/api/html/frame' && req.method === 'GET') {
      const q = url.searchParams;
      const file = q.get('file') ?? '';
      const params: Record<string, string> = {};
      for (const [k, v] of q) if (k.startsWith('p.')) params[k.slice(2)] = v;
      const r = { t: num(q.get('t'), 0), x: num(q.get('x'), 0), y: num(q.get('y'), 0), w: num(q.get('w'), 0), h: num(q.get('h'), 0), dpr: num(q.get('dpr'), 1), params };
      try {
        if (!(r.w > 0 && r.h > 0)) throw new Error('w and h of the rectangle are needed');
        const key = `${file}|${q.get('v') ?? ''}|${r.t.toFixed(4)}|${r.x}|${r.y}|${r.w}|${r.h}|${r.dpr}|${JSON.stringify(params)}`;
        let png = keep.get(key);
        if (!png) {
          let job = pending.get(key);
          if (!job) { job = cap.frame(file, r).finally(() => pending.delete(key)); pending.set(key, job); }
          png = await job;
          remember(key, png);
        }
        res.statusCode = 200;
        res.setHeader('content-type', 'image/png');
        res.setHeader('content-length', png.length);
        res.setHeader('cache-control', q.get('v') ? 'private, max-age=31536000, immutable' : 'no-store');
        res.end(png);
      } catch (e: any) { send(res, 400, { error: String(e?.message ?? e) }); }
      return true;
    }
    if (p.startsWith('/api/html/site/') && req.method === 'GET') {
      ensureRuntime(root, project);
      const f = siteFile(root, project, p.slice('/api/html/site/'.length));
      if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { send(res, 404, { error: 'not found' }); return true; }
      res.statusCode = 200;
      res.setHeader('content-type', mimeOf(f));
      res.setHeader('cache-control', 'no-store');
      res.end(fs.readFileSync(f));
      return true;
    }
    return false;
  };
}
