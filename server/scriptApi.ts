// /api/script/* — the project's script, as files. User content (outside _phantasma/), commit-worthy:
//   <project>/script/script.json          the index: node order, registry (characters, places), links, notes board
//   <project>/script/n/<node id>.fountain the text of one chapter or scene
//   <project>/script/characters/<name>.md the page of a character: markdown, named after it (also locations/, pages/ for places and notes)
//   <project>/script/.trash/              files of deleted nodes and pages (nothing the app writes is ever removed for good)
// One current script per project; its versions are snapshots in history/script/ (server/historyApi.ts).
//   GET    /api/script                  {exists, index, indexRev, nodes:[{id,text,rev}], docs:[{dir,stem,text,rev}]}  (files the index doesn't list come last)
//   GET    /api/script/revs             {indexRev, nodes:{id: rev}, docs:{"dir/stem": rev}}   (is anything different on disk?)
//   PUT    /api/script                  {index, nodes:[{id,text}], docs:[{dir,stem,text}]} replace everything (import, loading a version)
//   PUT    /api/script/index            the index (JSON); header x-rev = the revision it was read at → 409 when the file changed
//   PUT    /api/script/n/<id>           one node's text (plain body); x-rev as above
//   DELETE /api/script/n/<id>           → .trash/
//   PUT    /api/script/md/<dir>/<stem>  one page's markdown (plain body); x-rev as above; x-from = the stem it had (URL-encoded): the file is renamed first
//   DELETE /api/script/md/<dir>/<stem>  → .trash/
//   PUT    /api/script/img?name=<file>  a picture pasted or dropped into a page (raw body; png, jpg, webp, gif): script/img/<file>, a free name is picked → {path: "img/<file>"}
//   GET    /api/script/img/<file>       that picture (a page's markdown names it `![](img/<file>)`)
// Writes are atomic (tmp + rename); a file about to be overwritten with other content is first copied to
// _phantasma/backups/script/ (at most one per file per minute, 300 kept).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type Send = (res: any, code: number, body: unknown) => void;

const ID = /^[\w-]{1,40}$/;
const DIRS = ['characters', 'locations', 'pages'];
/** a file stem: no folder, no dots in front, nothing a file system dislikes (core/script.ts STEM is the same shape) */
const STEM = /^[\p{L}\p{N}][\p{L}\p{N} _.'()-]{0,79}$/u;
const stemOk = (s: string) => STEM.test(s) && !s.includes('..');
const rev = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const IMG = /\.(png|jpe?g|webp|gif)$/i;
const IMG_TYPE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const raw = (req: any, max: number) => new Promise<Buffer>((ok, bad) => { const c: Buffer[] = []; let n = 0; req.on('data', (b: Buffer) => { n += b.length; if (n > max) { bad(new Error('picture too large')); req.destroy(); } else c.push(b); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', bad); });
const body = (req: any) => new Promise<string>((ok, bad) => { let b = ''; req.on('data', (c: Buffer) => (b += c)); req.on('end', () => ok(b)); req.on('error', bad); });

export function scriptApi(project: string) {
  const dir = path.join(project, 'script');
  const nodes = path.join(dir, 'n');
  const trash = path.join(dir, '.trash');
  const backups = path.join(project, '_phantasma', 'backups', 'script');
  const indexFile = path.join(dir, 'script.json');
  const nodeFile = (id: string) => path.join(nodes, `${id}.fountain`);
  const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

  function backup(f: string, name: string, next: string) {
    const old = read(f);
    if (old === null || old === next) return;
    fs.mkdirSync(backups, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const b = path.join(backups, `${name}-${stamp}`);
    if (!fs.existsSync(b)) fs.writeFileSync(b, old);
    const all = fs.readdirSync(backups).map((x) => ({ x, t: fs.statSync(path.join(backups, x)).mtimeMs })).sort((a, b2) => a.t - b2.t);
    for (const o of all.slice(0, Math.max(0, all.length - 300))) fs.unlinkSync(path.join(backups, o.x));
  }
  function write(f: string, name: string, text: string) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    backup(f, name, text);
    fs.writeFileSync(f + '.tmp', text);
    fs.renameSync(f + '.tmp', f);
  }
  function toTrash(id: string) {
    const f = nodeFile(id);
    if (!fs.existsSync(f)) return;
    fs.mkdirSync(trash, { recursive: true });
    fs.renameSync(f, path.join(trash, `${id}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.fountain`));
  }
  const docFile = (dir: string, stem: string) => path.join(dir_(dir), `${stem}.md`);
  const dir_ = (d: string) => path.join(dir, d);
  const docStems = (d: string) => (fs.existsSync(dir_(d)) ? fs.readdirSync(dir_(d)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).filter(stemOk) : []);
  function docToTrash(d: string, stem: string) {
    const f = docFile(d, stem);
    if (!fs.existsSync(f)) return;
    fs.mkdirSync(trash, { recursive: true });
    fs.renameSync(f, path.join(trash, `${d}-${stem}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.md`));
  }
  const nodeIds = () => (fs.existsSync(nodes) ? fs.readdirSync(nodes).filter((f) => f.endsWith('.fountain')).map((f) => f.slice(0, -9)).filter((id) => ID.test(id)) : []);

  return async function handle(req: any, res: any, u: URL, send: Send): Promise<boolean> {
    const url = u.pathname;
    if (url !== '/api/script' && !url.startsWith('/api/script/')) return false;
    try {
      if (url === '/api/script' && req.method === 'GET') {
        const raw = read(indexFile);
        if (raw === null && !nodeIds().length) { send(res, 200, { exists: false }); return true; }
        let index: any = null;
        try { index = raw === null ? null : JSON.parse(raw); } catch { /* a broken index: the nodes are still there */ }
        const order: string[] = Array.isArray(index?.order) ? index.order.filter((x: unknown) => typeof x === 'string' && ID.test(x)) : [];
        const have = nodeIds();
        const ids = [...order.filter((id) => have.includes(id)), ...have.filter((id) => !order.includes(id)).sort()];
        const docs = DIRS.flatMap((d) => docStems(d).map((stem) => { const t = read(docFile(d, stem)) ?? ''; return { dir: d, stem, text: t, rev: rev(t) }; }));
        send(res, 200, { exists: true, index, indexRev: raw === null ? '' : rev(raw), nodes: ids.map((id) => { const t = read(nodeFile(id)) ?? ''; return { id, text: t, rev: rev(t) }; }), docs });
        return true;
      }
      if (url === '/api/script/revs' && req.method === 'GET') {
        const raw = read(indexFile);
        send(res, 200, { indexRev: raw === null ? '' : rev(raw), nodes: Object.fromEntries(nodeIds().map((id) => [id, rev(read(nodeFile(id)) ?? '')])), docs: Object.fromEntries(DIRS.flatMap((d) => docStems(d).map((stem) => [`${d}/${stem}`, rev(read(docFile(d, stem)) ?? '')]))) });
        return true;
      }
      if (url === '/api/script' && req.method === 'PUT') {
        const b = JSON.parse(await body(req));
        const list: { id: string; text: string }[] = Array.isArray(b.nodes) ? b.nodes.filter((n: any) => n && ID.test(String(n.id)) && typeof n.text === 'string') : [];
        for (const n of list) write(nodeFile(n.id), n.id, n.text);
        for (const id of nodeIds()) if (!list.some((n) => n.id === id)) toTrash(id);
        const docs: { dir: string; stem: string; text: string }[] = Array.isArray(b.docs) ? b.docs.filter((x: any) => x && DIRS.includes(x.dir) && stemOk(String(x.stem)) && typeof x.text === 'string') : [];
        for (const x of docs) write(docFile(x.dir, x.stem), `${x.dir}-${x.stem}.md`, x.text);
        for (const d of DIRS) for (const stem of docStems(d)) if (!docs.some((x) => x.dir === d && x.stem.toLowerCase() === stem.toLowerCase())) docToTrash(d, stem);
        const text = JSON.stringify(b.index ?? {}, null, 1);
        write(indexFile, 'script.json', text);
        send(res, 200, { indexRev: rev(text), nodes: Object.fromEntries(list.map((n) => [n.id, rev(n.text)])), docs: Object.fromEntries(docs.map((x) => [`${x.dir}/${x.stem}`, rev(x.text)])) });
        return true;
      }
      if (url === '/api/script/img' && req.method === 'PUT') {
        const base = path.basename(String(u.searchParams.get('name') ?? '')).replace(/[^\w.\- ]+/g, '-').replace(/\s+/g, '-').replace(/^\.+/, '').trim();
        if (!IMG.test(base)) { send(res, 400, { error: 'not a picture name (png, jpg, webp, gif)' }); return true; }
        const data = await raw(req, 40 * 1024 * 1024);
        const stem = base.replace(/\.[^.]+$/, ''), ext = base.slice(stem.length);
        const imgDir = path.join(dir, 'img');
        let file = base;
        for (let i = 2; fs.existsSync(path.join(imgDir, file)); i++) file = `${stem}-${i}${ext}`;
        fs.mkdirSync(imgDir, { recursive: true });
        fs.writeFileSync(path.join(imgDir, file) + '.tmp', data);
        fs.renameSync(path.join(imgDir, file) + '.tmp', path.join(imgDir, file));
        send(res, 200, { path: `img/${file}` });
        return true;
      }
      const img = /^\/api\/script\/img\/([^/]{1,200})$/.exec(url);
      if (img && req.method === 'GET') {
        let file = '';
        try { file = decodeURIComponent(img[1]); } catch { /* refused below */ }
        const abs = path.join(dir, 'img', file);
        if (!IMG.test(file) || file.includes('..') || !fs.existsSync(abs)) { send(res, 404, { error: 'no such picture' }); return true; }
        res.writeHead(200, { 'content-type': IMG_TYPE[file.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        fs.createReadStream(abs).pipe(res);
        return true;
      }
      const md = /^\/api\/script\/md\/(characters|locations|pages)\/([^/]{1,300})$/.exec(url);
      if (md) {
        const d = md[1];
        let stem = '';
        try { stem = decodeURIComponent(md[2]); } catch { /* not decodable: refused below */ }
        if (!stemOk(stem)) { send(res, 400, { error: 'not a file name' }); return true; }
        const file = docFile(d, stem);
        if (req.method === 'PUT') {
          const text = await body(req);
          const want = String(req.headers['x-rev'] ?? '');
          let from = '';
          try { from = decodeURIComponent(String(req.headers['x-from'] ?? '')); } catch { /* ignore */ }
          if (from && from !== stem && stemOk(from) && fs.existsSync(docFile(d, from))) {
            const old = read(docFile(d, from));
            if (want && old !== null && rev(old) !== want) { send(res, 409, { error: 'changed on disk', rev: rev(old) }); return true; }
            if (fs.existsSync(file) && from.toLowerCase() !== stem.toLowerCase()) docToTrash(d, stem); // the name was taken by a file nobody listed: kept in .trash
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.renameSync(docFile(d, from), file); // a case-only change works on a case-insensitive disk too (renameSync moves it)
          } else {
            const now = read(file);
            if (want && now !== null && rev(now) !== want) { send(res, 409, { error: 'changed on disk', rev: rev(now) }); return true; }
          }
          write(file, `${d}-${stem}.md`, text);
          send(res, 200, { rev: rev(text) });
          return true;
        }
        if (req.method === 'DELETE') { docToTrash(d, stem); send(res, 200, { ok: true }); return true; }
        send(res, 405, { error: 'method' });
        return true;
      }
      const m = /^\/api\/script\/(index|n\/([\w-]{1,40}))$/.exec(url);
      if (!m) { send(res, 404, { error: 'no such endpoint' }); return true; }
      const file = m[2] ? nodeFile(m[2]) : indexFile;
      const name = m[2] ?? 'script.json';
      if (req.method === 'PUT') {
        const text = await body(req);
        if (!m[2]) JSON.parse(text); // the index must be JSON
        const want = String(req.headers['x-rev'] ?? '');
        const now = read(file);
        if (want && now !== null && rev(now) !== want) { send(res, 409, { error: 'changed on disk', rev: rev(now) }); return true; }
        write(file, name, text);
        send(res, 200, { rev: rev(text) });
        return true;
      }
      if (req.method === 'DELETE' && m[2]) { toTrash(m[2]); send(res, 200, { ok: true }); return true; }
      send(res, 405, { error: 'method' });
      return true;
    } catch (e: any) {
      send(res, 400, { error: String(e?.message ?? e) });
      return true;
    }
  };
}
