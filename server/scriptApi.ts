// /api/script/* — the project's script, as files. User content (outside _phantasma/ and _backup/), commit-worthy:
//   <project>/script/script.json          the index: node order, registry (characters, places), links, notes board
//   <project>/script/fountain/<stem>.fountain  the text of one chapter or scene, named after its place and title. A chapter is a folder:
//                                         `01-chapter-1/00-chapter-1.fountain` (its own text), `01-chapter-1/01-int-system-boot.fountain`… (its scenes,
//                                         numbered from 1 again). The index's `files` says which node id has which stem (`01-chapter-1/01-int-system-boot`;
//                                         a file it does not list is a node whose id is its stem). Older projects: script/n/ and script/pages/ are renamed on first use.
//   <project>/script/characters/<name>.md the page of a character: markdown, named after it (also locations/<name>/<name>.md, other/ for places and notes)
//   <project>/_backup/scripts/deleted/    files of deleted nodes and pages (nothing the app writes is ever removed for good)
// One current script per project; its versions are snapshots in history/script/ (server/historyApi.ts).
//   GET    /api/script                  {exists, index, indexRev, nodes:[{id,stem,text,rev}], docs:[{dir,stem,text,rev}]}  (files the index doesn't list come last)
//   GET    /api/script/revs             {indexRev, nodes:{id: rev}, stems:{id: stem}, docs:{"dir/stem": rev}}   (is anything different on disk?)
//   PUT    /api/script                  {index, nodes:[{id,stem,text}], docs:[{dir,stem,text}]} replace everything (import, loading a version)
//   PUT    /api/script/index            the index (JSON); header x-rev = the revision it was read at → 409 when the file changed
//   PUT    /api/script/fountain/<stem>  one node's text (plain body; the stem URL-encoded, its `/` too); x-rev as above
//   DELETE /api/script/fountain/<stem>  → _backup/scripts/deleted/
//   POST   /api/script/fountain-move    {moves:[{from,to}]} rename node files (stems) all at once: a swap or a shift of the numbers works; 409 when a name is taken by another file
//   PUT    /api/script/md/<dir>/<stem>  one page's markdown (plain body); x-rev as above; x-from = the stem it had (URL-encoded): the file is renamed first
//   DELETE /api/script/md/<dir>/<stem>  → _backup/scripts/deleted/
//   PUT    /api/script/img?name=<file>&dir=<d>&stem=<s>  a picture pasted or dropped into a page (raw body; png, jpg, webp, gif): in the page's own folder,
//                                       script/<d>/<s>/<file> (beside <s>.md), a free name is picked → {path: "<file>"}: the page's markdown names it `![](<file>)`.
//                                       Without dir and stem: script/img/<file> → {path: "img/<file>"} (older pages)
//   GET    /api/script/pic/<d>/<s>/<file>  that picture;   GET /api/script/img/<file>  one of script/img/
//   A page's folder follows its file: renamed with it (x-from), moved to the deleted files with it. Pictures of script/img/ that one page names are filed in that page's folder when the script is read.
// Writes are atomic (tmp + rename); a file about to be overwritten with other content is first copied to
// _backup/scripts/ (at most one per file per minute, 300 kept: Settings → Project → Storage → Keep, server/retention.ts).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR } from './layout';
import { always, dropDeleted, keepScriptBackups } from './retention';

type Send = (res: any, code: number, body: unknown) => void;

/** a node's id, and a node file's stem (core/script.ts NODE_STEM is the same shape: an id is a stem when the index does not list the file) */
const NODE = /^[\p{L}\p{N}_-]{1,80}(\/[\p{L}\p{N}_-]{1,80})?$/u;
const ID = NODE;
const DIRS = ['characters', 'locations', 'other'];
/** pages that live in a folder of their own, with their assets (pictures, a blender file…): locations/<stem>/<stem>.md */
const FOLDERED = ['locations'];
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
  const nodes = path.join(dir, 'fountain');
  const backups = path.join(project, BACKUP_DIR, 'scripts');
  const trash = path.join(backups, 'deleted');
  const indexFile = path.join(dir, 'script.json');
  const nodeFile = (stem: string) => path.join(nodes, `${stem}.fountain`);
  const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

  function backup(f: string, name: string, next: string) {
    const old = read(f);
    if (old === null || old === next) return;
    fs.mkdirSync(backups, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const b = path.join(backups, `${name.replace(/\//g, '-')}-${stamp}`);
    if (!fs.existsSync(b)) fs.writeFileSync(b, old);
    keepScriptBackups(project); // the newest kept: Settings → Project → Storage (files only: deleted/ is a folder in there)
  }
  function write(f: string, name: string, text: string) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    backup(f, name, text);
    fs.writeFileSync(f + '.tmp', text);
    fs.renameSync(f + '.tmp', f);
  }
  function toTrash(stem: string) {
    const f = nodeFile(stem);
    if (!fs.existsSync(f)) return;
    fs.mkdirSync(trash, { recursive: true });
    fs.renameSync(f, path.join(trash, `${stem.replace('/', '-')}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.fountain`));
    always(project, 'deleted', dropDeleted); // how long deleted files are kept: Settings → Project → Storage
  }
  const docFile = (dir: string, stem: string) => (FOLDERED.includes(dir) ? path.join(dir_(dir), stem, `${stem}.md`) : path.join(dir_(dir), `${stem}.md`));
  const dir_ = (d: string) => path.join(dir, d);
  const docStems = (d: string) => {
    if (!fs.existsSync(dir_(d))) return [];
    if (FOLDERED.includes(d)) return fs.readdirSync(dir_(d), { withFileTypes: true }).filter((e) => e.isDirectory() && stemOk(e.name) && fs.existsSync(docFile(d, e.name))).map((e) => e.name);
    return fs.readdirSync(dir_(d)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).filter(stemOk);
  };
  function docToTrash(d: string, stem: string) {
    const f = docFile(d, stem);
    if (!fs.existsSync(f)) return;
    fs.mkdirSync(trash, { recursive: true });
    const at = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    fs.renameSync(f, path.join(trash, `${d}-${stem}-${at}.md`));
    always(project, 'deleted', dropDeleted);
    if (FOLDERED.includes(d)) return; // its folder stays: the assets in it are the person's, not the page's
    const pics = path.join(dir_(d), stem);
    if (fs.existsSync(pics) && fs.statSync(pics).isDirectory()) fs.renameSync(pics, path.join(trash, `${d}-${stem}-${at}`)); // its pictures with it
  }
  /** a project from before: script/locations/<stem>.md is script/locations/<stem>/<stem>.md */
  function foldPages() {
    for (const d of FOLDERED) {
      if (!fs.existsSync(dir_(d))) continue;
      for (const f of fs.readdirSync(dir_(d))) {
        const stem = f.slice(0, -3);
        if (!f.endsWith('.md') || !stemOk(stem) || fs.existsSync(docFile(d, stem))) continue;
        fs.mkdirSync(path.join(dir_(d), stem), { recursive: true });
        fs.renameSync(path.join(dir_(d), f), docFile(d, stem));
      }
    }
  }
  /** a place's folder follows its stem: what is in the old folder moves into the new one (what the new one has already stays), and every place has one */
  function placeFolders(oldRaw: string | null, newText: string) {
    const places = (raw: string | null) => {
      let j: any = null;
      try { j = raw === null ? null : JSON.parse(raw); } catch { /* no index */ }
      return (Array.isArray(j?.registry) ? j.registry : []).filter((e: any) => e && e.kind === 'place' && typeof e.id === 'string' && typeof e.file === 'string' && stemOk(e.file)) as { id: string; file: string }[];
    };
    const was = new Map(places(oldRaw).map((e) => [e.id, e.file]));
    for (const e of places(newText)) {
      const from = was.get(e.id), a = from ? path.join(dir_('locations'), from) : '', b = path.join(dir_('locations'), e.file);
      if (from && from !== e.file && fs.existsSync(a)) {
        if (!fs.existsSync(b) || from.toLowerCase() === e.file.toLowerCase()) fs.renameSync(a, b);
        else {
          for (const f of fs.readdirSync(a)) if (!fs.existsSync(path.join(b, f))) fs.renameSync(path.join(a, f), path.join(b, f));
          if (!fs.readdirSync(a).filter((f) => f !== '.DS_Store').length) fs.rmSync(a, { recursive: true, force: true });
        }
        const inner = path.join(b, `${from}.md`);
        if (fs.existsSync(inner) && !fs.existsSync(path.join(b, `${e.file}.md`))) fs.renameSync(inner, path.join(b, `${e.file}.md`));
      }
      fs.mkdirSync(b, { recursive: true });
    }
  }
  /** a page's folder (its pictures) follows its file: script/characters/john.md → mara.md, script/characters/john/ → mara/ */
  function moveFolder(d: string, from: string, to: string) {
    const a = path.join(dir_(d), from), b = path.join(dir_(d), to);
    if (!fs.existsSync(a) || !fs.statSync(a).isDirectory()) return;
    if (fs.existsSync(b) && from.toLowerCase() !== to.toLowerCase()) { // the name was taken by a folder nobody listed: kept with the deleted files
      fs.mkdirSync(trash, { recursive: true });
      fs.renameSync(b, path.join(trash, `${d}-${to}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`));
    }
    fs.renameSync(a, b);
  }
  /** pictures in script/img/ that pages name (`![](img/x.png)`) are filed in the folder of the page: a page that names it gets the file (a copy for each when several do),
   *  the text names it by its name alone. What no page names stays where it is. */
  function filePictures() {
    const img = path.join(dir, 'img');
    if (!fs.existsSync(img)) return;
    const used = new Map<string, number>();
    for (const d of DIRS) for (const stem of docStems(d)) {
      const f = docFile(d, stem), text = read(f) ?? '';
      const names = new Set([...text.matchAll(/\]\(\s*<?img\/([^)\s>]+?)>?(?:\s+"[^"]*")?\s*\)/g)].map((m) => m[1]));
      if (!names.size) continue;
      let out = text;
      for (const n of names) {
        let name = '';
        try { name = decodeURIComponent(n); } catch { continue; }
        const from = path.join(img, name);
        if (!IMG.test(name) || name.includes('..') || name.includes('/') || !fs.existsSync(from)) continue;
        const into = path.join(dir_(d), stem);
        fs.mkdirSync(into, { recursive: true });
        let to = name;
        for (let i = 2; fs.existsSync(path.join(into, to)); i++) to = name.replace(/(\.[^.]+)$/, `-${i}$1`);
        fs.copyFileSync(from, path.join(into, to));
        used.set(name, (used.get(name) ?? 0) + 1);
        out = out.split(`](img/${n}`).join(`](${to.split('/').map(encodeURIComponent).join('/')}`).split(`]( img/${n}`).join(`](${to}`);
      }
      if (out !== text) write(f, `${d}-${stem}.md`, out);
    }
    for (const name of used.keys()) fs.unlinkSync(path.join(img, name)); // every page that named it has its own copy now
    if (!fs.readdirSync(img).length) fs.rmdirSync(img);
  }
  const SEG = /^[\p{L}\p{N}_-]{1,80}$/u;
  /** every node file's stem: at the top, or one folder down (a chapter's) */
  function nodeStems() {
    if (!fs.existsSync(nodes)) return [];
    const out: string[] = [];
    for (const e of fs.readdirSync(nodes, { withFileTypes: true })) {
      if (e.isDirectory() && SEG.test(e.name)) for (const f of fs.readdirSync(path.join(nodes, e.name))) { if (f.endsWith('.fountain') && SEG.test(f.slice(0, -9))) out.push(`${e.name}/${f.slice(0, -9)}`); }
      else if (e.isFile() && e.name.endsWith('.fountain') && SEG.test(e.name.slice(0, -9))) out.push(e.name.slice(0, -9));
    }
    return out;
  }
  /** chapter folders with nothing left in them go (a .DS_Store does not count) */
  function pruneFolders() {
    if (!fs.existsSync(nodes)) return;
    for (const e of fs.readdirSync(nodes, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const d = path.join(nodes, e.name);
      const left = fs.readdirSync(d).filter((f) => f !== '.DS_Store');
      if (!left.length) { fs.rmSync(d, { recursive: true, force: true }); }
    }
  }
  /** a project from before: script/n/ is script/fountain/, script/pages/ is script/other/ */
  function renameOldDirs() {
    for (const [from, to] of [['n', 'fountain'], ['pages', 'other']]) if (fs.existsSync(path.join(dir, from)) && !fs.existsSync(path.join(dir, to))) fs.renameSync(path.join(dir, from), path.join(dir, to));
  }
  /** the node files with their ids: the index's `files` say whose each is, a file it does not list is a node whose id is its stem */
  function nodeList(index: any) {
    const files: Record<string, string> = index?.files && typeof index.files === 'object' ? index.files : {};
    const idOf = new Map<string, string>();
    for (const [id, stem] of Object.entries(files)) if (ID.test(id) && typeof stem === 'string' && !idOf.has(stem)) idOf.set(stem, id);
    const list = nodeStems().map((stem) => ({ id: idOf.get(stem) ?? stem, stem }));
    const order: string[] = Array.isArray(index?.order) ? index.order.filter((x: unknown) => typeof x === 'string' && ID.test(x)) : [];
    const first = order.flatMap((id) => list.filter((n) => n.id === id));
    return [...first, ...list.filter((n) => !order.includes(n.id)).sort((a, b) => (a.stem < b.stem ? -1 : 1))];
  }

  return async function handle(req: any, res: any, u: URL, send: Send): Promise<boolean> {
    const url = u.pathname;
    if (url !== '/api/script' && !url.startsWith('/api/script/')) return false;
    try {
      renameOldDirs();
      foldPages();
      if (url === '/api/script' && req.method === 'GET') {
        filePictures();
        const raw = read(indexFile);
        if (raw === null && !nodeStems().length) { send(res, 200, { exists: false }); return true; }
        let index: any = null;
        try { index = raw === null ? null : JSON.parse(raw); } catch { /* a broken index: the nodes are still there */ }
        const docs = DIRS.flatMap((d) => docStems(d).map((stem) => { const t = read(docFile(d, stem)) ?? ''; return { dir: d, stem, text: t, rev: rev(t) }; }));
        send(res, 200, { exists: true, index, indexRev: raw === null ? '' : rev(raw), nodes: nodeList(index).map(({ id, stem }) => { const t = read(nodeFile(stem)) ?? ''; return { id, stem, text: t, rev: rev(t) }; }), docs });
        return true;
      }
      if (url === '/api/script/revs' && req.method === 'GET') {
        const raw = read(indexFile);
        let index: any = null;
        try { index = raw === null ? null : JSON.parse(raw); } catch { /* ids are the stems then */ }
        send(res, 200, { indexRev: raw === null ? '' : rev(raw), nodes: Object.fromEntries(nodeList(index).map(({ id, stem }) => [id, rev(read(nodeFile(stem)) ?? '')])), stems: Object.fromEntries(nodeList(index).map(({ id, stem }) => [id, stem])), docs: Object.fromEntries(DIRS.flatMap((d) => docStems(d).map((stem) => [`${d}/${stem}`, rev(read(docFile(d, stem)) ?? '')]))) });
        return true;
      }
      if (url === '/api/script' && req.method === 'PUT') {
        const b = JSON.parse(await body(req));
        const list: { id: string; stem: string; text: string }[] = Array.isArray(b.nodes) ? b.nodes.filter((n: any) => n && ID.test(String(n.id)) && NODE.test(String(n.stem ?? n.id)) && typeof n.text === 'string').map((n: any) => ({ id: n.id, stem: String(n.stem ?? n.id), text: n.text })) : [];
        for (const n of list) write(nodeFile(n.stem), n.stem, n.text);
        for (const stem of nodeStems()) if (!list.some((n) => n.stem === stem)) toTrash(stem);
        pruneFolders();
        const docs: { dir: string; stem: string; text: string }[] = Array.isArray(b.docs) ? b.docs.filter((x: any) => x && DIRS.includes(x.dir) && stemOk(String(x.stem)) && typeof x.text === 'string') : [];
        for (const x of docs) write(docFile(x.dir, x.stem), `${x.dir}-${x.stem}.md`, x.text);
        for (const d of DIRS) for (const stem of docStems(d)) if (!docs.some((x) => x.dir === d && x.stem.toLowerCase() === stem.toLowerCase())) docToTrash(d, stem);
        const text = JSON.stringify(b.index ?? {}, null, 1);
        const was = read(indexFile);
        write(indexFile, 'script.json', text);
        placeFolders(was, text);
        send(res, 200, { indexRev: rev(text), nodes: Object.fromEntries(list.map((n) => [n.id, rev(n.text)])), docs: Object.fromEntries(docs.map((x) => [`${x.dir}/${x.stem}`, rev(x.text)])) });
        return true;
      }
      if (url === '/api/script/fountain-move' && req.method === 'POST') {
        const b = JSON.parse(await body(req));
        const moves: { from: string; to: string }[] = (Array.isArray(b.moves) ? b.moves : []).filter((m: any) => m && NODE.test(String(m.from)) && NODE.test(String(m.to)) && m.from !== m.to);
        const froms = new Set(moves.map((m) => m.from));
        if (new Set(moves.map((m) => m.to)).size !== moves.length || froms.size !== moves.length) { send(res, 400, { error: 'two nodes with one name' }); return true; }
        for (const m of moves) if (!fs.existsSync(nodeFile(m.from))) { send(res, 409, { error: `${m.from} is not there any more` }); return true; }
        for (const m of moves) if (fs.existsSync(nodeFile(m.to)) && !froms.has(m.to)) { send(res, 409, { error: `${m.to} is taken by another file` }); return true; }
        const tmp = (i: number) => path.join(nodes, `.moving-${i}.tmp`);
        moves.forEach((m, i) => fs.renameSync(nodeFile(m.from), tmp(i))); // out of the way first: a swap needs it
        moves.forEach((m, i) => { fs.mkdirSync(path.dirname(nodeFile(m.to)), { recursive: true }); fs.renameSync(tmp(i), nodeFile(m.to)); });
        pruneFolders();
        send(res, 200, { ok: true });
        return true;
      }
      if (url === '/api/script/img' && req.method === 'PUT') {
        const base = path.basename(String(u.searchParams.get('name') ?? '')).replace(/[^\w.\- ]+/g, '-').replace(/\s+/g, '-').replace(/^\.+/, '').trim();
        if (!IMG.test(base)) { send(res, 400, { error: 'not a picture name (png, jpg, webp, gif)' }); return true; }
        const data = await raw(req, 40 * 1024 * 1024);
        const stem = base.replace(/\.[^.]+$/, ''), ext = base.slice(stem.length);
        const d = String(u.searchParams.get('dir') ?? ''), s0 = String(u.searchParams.get('stem') ?? '');
        const page = DIRS.includes(d) && stemOk(s0); // a page's picture: in the folder of the page
        const imgDir = page ? path.join(dir_(d), s0) : path.join(dir, 'img');
        let file = base;
        for (let i = 2; fs.existsSync(path.join(imgDir, file)); i++) file = `${stem}-${i}${ext}`;
        fs.mkdirSync(imgDir, { recursive: true });
        fs.writeFileSync(path.join(imgDir, file) + '.tmp', data);
        fs.renameSync(path.join(imgDir, file) + '.tmp', path.join(imgDir, file));
        send(res, 200, { path: page ? file : `img/${file}` });
        return true;
      }
      const pic = /^\/api\/script\/pic\/(characters|locations|other)\/([^/]{1,300})\/([^/]{1,200})$/.exec(url);
      if (pic && req.method === 'GET') {
        let s0 = '', file = '';
        try { s0 = decodeURIComponent(pic[2]); file = decodeURIComponent(pic[3]); } catch { /* refused below */ }
        const abs = path.join(dir_(pic[1]), s0, file);
        if (!stemOk(s0) || !IMG.test(file) || file.includes('..') || !fs.existsSync(abs)) { send(res, 404, { error: 'no such picture' }); return true; }
        res.writeHead(200, { 'content-type': IMG_TYPE[file.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        fs.createReadStream(abs).pipe(res);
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
      const md = /^\/api\/script\/md\/(characters|locations|other)\/([^/]{1,300})$/.exec(url);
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
            if (FOLDERED.includes(d)) {
              moveFolder(d, from, stem); // the whole folder, its assets with it
              if (fs.existsSync(path.join(dir_(d), stem, `${from}.md`))) fs.renameSync(path.join(dir_(d), stem, `${from}.md`), file);
            } else {
              if (fs.existsSync(file) && from.toLowerCase() !== stem.toLowerCase()) docToTrash(d, stem); // the name was taken by a file nobody listed: kept with the deleted files
              fs.mkdirSync(path.dirname(file), { recursive: true });
              fs.renameSync(docFile(d, from), file); // a case-only change works on a case-insensitive disk too (renameSync moves it)
              moveFolder(d, from, stem); // its pictures go with it
            }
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
      const m0 = /^\/api\/script\/(index|fountain\/([^/]{1,200}))$/.exec(url);
      let stem = m0?.[2] ?? '';
      try { stem = decodeURIComponent(stem); } catch { /* refused below */ }
      const m = m0 && (!m0[2] || NODE.test(stem)) ? [m0[0], m0[1], m0[2] && stem] : null;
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
        if (!m[2]) placeFolders(now, text);
        send(res, 200, { rev: rev(text) });
        return true;
      }
      if (req.method === 'DELETE' && m[2]) { toTrash(m[2]); pruneFolders(); send(res, 200, { ok: true }); return true; }
      send(res, 405, { error: 'method' });
      return true;
    } catch (e: any) {
      send(res, 400, { error: String(e?.message ?? e) });
      return true;
    }
  };
}
