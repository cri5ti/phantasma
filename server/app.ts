// The phantasma server: one process for every project under the projects root, mounted into vite's dev server
// (vite.config.ts), which serves the editor app itself (the modules at /, hot reload).
//   /                        the project manager page (server/manager.html)
//   /api/projects…           the manager's endpoints: list, new, rename, delete, tags (+ /api/icons for the page)
//   /p/<name>/               the editor for a project; opening it first runs what the project lacks (analysis, media
//                            scan) and shows their progress meanwhile
//   /p/<name>/render         the render page: the project drawn by the editor's renderer, without the editor
//                            (headless renders: scripts/render.mjs)
//   /p/<name>/api/…          that project's endpoints (server/projectApi.ts), run in its scope (server/context.ts)
//   /p/<name>/<file>         the project's files (footage, audio, _phantasma/…), from disk, with ranges
//   /p/<name>/_lib/shaders/… the library shaders (mvgen/shaders), /_lib/generators/… the library's script generators
//   /mcp, /p/<name>/mcp      the MCP endpoint for outside agents (server/mcp.ts): the last-used editor's project, or that one
//   /api/status, /p/<name>/api/status   the status page (server/statusApi.ts): the manager's Status tab, Settings → Status
//   /api/settings, /p/<name>/api/settings   app settings (server/settings.ts): read, change; a project's are in its phantasma.json
//   /api/chatgpt/…           the ChatGPT Chrome extension's queue (server/chatgptExt.ts), for every project
//   …/api/settings/tools, …/api/settings/python   the programs, Python environments and models (server/toolsApi.ts)
// The editor builds every project URL relative to its page (`api/project`, `media/a.mp4`), so the same code works
// for whichever project the page belongs to.
import fs from 'node:fs';
import path from 'node:path';
import type { ViteDevServer } from 'vite';
import { chatgptHttp } from './chatgptExt';
import { projectScope } from './context';
import { mcpHttp, mcpPageApi, mcpStatus } from './mcp';
import { readBody } from './body';
import { send } from './projectApi';
import { type Projects } from './projects';
import { statusHttp, type StatusOpts } from './statusApi';
import { loadEnv } from './env';
import { settingsHttp } from './settings';
import { toolsHttp } from './toolsApi';

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.srt': 'text/plain; charset=utf-8', '.lrc': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8', '.glsl': 'text/plain; charset=utf-8', '.fcpxml': 'application/xml', '.xml': 'application/xml',
};

/** a file from disk: ETag revalidation (files change while the editor runs) and byte ranges (video seeking) */
function sendFile(req: any, res: any, file: string) {
  const st = fs.statSync(file);
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', st.mtime.toUTCString());
  res.setHeader('Accept-Ranges', 'bytes');
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
  let start = 0, end = st.size - 1;
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (range && st.size > 0) {
    if (range[1] === '') start = Math.max(0, st.size - Number(range[2])); // the last N bytes
    else { start = Number(range[1]); if (range[2] !== '') end = Math.min(end, Number(range[2])); }
    if (start > end || start >= st.size) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${st.size}`);
      return res.end();
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${st.size}`);
  }
  res.setHeader('Content-Length', st.size ? end - start + 1 : 0);
  if (req.method === 'HEAD' || !st.size) return res.end();
  const s = fs.createReadStream(file, { start, end });
  s.on('error', () => res.destroy());
  res.on('close', () => s.destroy());
  s.pipe(res);
}

/** `rel` (url-decoded, may contain ..) inside `dir`, or null */
function inside(dir: string, rel: string): string | null {
  const f = path.resolve(dir, '.' + path.posix.normalize('/' + rel));
  return f.startsWith(path.resolve(dir) + path.sep) ? f : null;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** shown while a project is being prepared (its song analysed, its media scanned); reloads into the editor */
const preparingPage = (name: string) => `<!doctype html><meta charset="utf-8"><title>${esc(name)} — opening</title>
<body style="background:#0d0e12;color:#8a90a0;font:14px system-ui;padding:30px">
<div id="m">Opening <b style="color:#e6e8ee">${esc(name)}</b>… (a new project analyses its song and scans its media first)</div>
<pre id="l" style="font-size:11px;white-space:pre-wrap"></pre>
<p><a href="/" style="color:#8a90a0">← all projects</a></p>
<script>
const poll = async () => {
  try {
    const s = await (await fetch('__prepare')).json();
    document.getElementById('l').textContent = s.log.slice(-14).join('\\n');
    if (s.state === 'ready') return location.reload();
    if (s.state === 'error') { document.getElementById('m').textContent = 'Opening the project failed: ' + (s.error || '') + ' — see the log below. Reload to try again.'; return; }
  } catch {}
  setTimeout(poll, 700);
};
poll();
</script>`;

export function phantasmaApp(o: { root: string; projects: Projects; vite: ViteDevServer }) {
  const { root, projects, vite } = o;
  loadEnv(root); // phantasma/.env, for every project (a project's own .env is read per request: server/env.ts)
  const MANAGER = path.join(root, 'server', 'manager.html');
  const EDITOR_HTML = path.join(root, 'src', 'editor', 'index.html');
  const RENDER_HTML = path.join(root, 'src', 'editor', 'render.html');
  const PREFIX = /^\/p\/([^/?#]+)(\/.*)?$/;
  const safeName = (seg: string) => { try { return decodeURIComponent(seg); } catch { return ''; } };
  const projectUrl = (name: string) => `/p/${encodeURIComponent(name)}/`;

  const mcpCtx = { dirOf: (n: string) => projects.dir(n), resolve: (n: string) => projects.resolve(n) };
  /** what the status page looks at: the whole server, and a project's .env when its Settings ask */
  const statusOpts = (name?: string): StatusOpts => ({
    root, base: projects.base, project: name ? { name, dir: projects.dir(name) } : undefined,
    agents: () => mcpStatus(mcpCtx), projectCount: () => projects.list().filter((p) => !p.other).length,
  });

  /** the manager's endpoints */
  async function globalApi(req: any, res: any, u: URL) {
    const p = u.pathname;
    if (p === '/api/icons') {
      // lucide icons used by the manager page: name -> inner svg markup
      const dir = path.join(root, 'node_modules', 'lucide-static', 'icons');
      const out: Record<string, string> = {};
      for (const n of String(u.searchParams.get('n') ?? '').split(',')) {
        const f = path.join(dir, `${n.replace(/[^a-z0-9-]/g, '')}.svg`);
        if (fs.existsSync(f)) out[n] = fs.readFileSync(f, 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();
      }
      return send(res, 200, out);
    }
    if (p === '/api/projects' && req.method === 'GET' && u.searchParams.has('sizes')) projects.measure(); // (the manager page shows them)
    if (p === '/api/projects' && req.method === 'GET') return send(res, 200, { root: projects.base, projects: projects.list() });
    if (req.method !== 'POST') return send(res, 404, { error: 'not found' });
    const b = JSON.parse((await readBody(req)) || '{}');
    if (p === '/api/projects/new') { const name = projects.create(b.name); return send(res, 200, { name, url: projectUrl(name) }); }
    if (p === '/api/projects/measure') { projects.measure({ name: b.name ? String(b.name) : undefined }); return send(res, 200, { ok: true }); }
    if (p === '/api/projects/rename') { const name = projects.rename(String(b.name ?? ''), b.to); return send(res, 200, { name, url: projectUrl(name) }); }
    if (p === '/api/projects/delete') { projects.remove(String(b.name ?? ''), b.confirm); return send(res, 200, { ok: true }); }
    if (p === '/api/projects/tags') return send(res, 200, { tags: projects.setTags(String(b.name ?? ''), b.tags) });
    send(res, 404, { error: 'not found' });
  }

  /** everything under /p/<name>/ */
  async function project(req: any, res: any, name: string, rest: string, u: URL) {
    const current = projects.resolve(name);
    if (!projects.exists(current)) { res.statusCode = 404; return res.end(`no project “${name}” in ${projects.base}`); }
    // renamed while this page was open: pages move to the new address, calls keep working
    if (current !== name && req.method === 'GET' && rest === '/') { res.writeHead(302, { Location: projectUrl(current) + u.search + u.hash }); return res.end(); }
    const api = projects.api(current);
    const local = new URL(rest + u.search, 'http://x');
    return projectScope.run({ name: current, dir: projects.dir(current) }, async () => {
      if (rest === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
        const st = api.prepare(true);
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        if (st.state !== 'ready') return res.end(preparingPage(current));
        // the editor app: its modules load from / (vite); the page's address makes it this project's editor
        return res.end(await vite.transformIndexHtml('/index.html', fs.readFileSync(EDITOR_HTML, 'utf8'), req.originalUrl));
      }
      // the render page: the project drawn by the editor's engine, without the editor (scripts/render.mjs drives it)
      if (rest === '/render' && (req.method === 'GET' || req.method === 'HEAD')) {
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        return res.end(await vite.transformIndexHtml('/render.html', fs.readFileSync(RENDER_HTML, 'utf8'), req.originalUrl));
      }
      if (rest === '/mcp') return await mcpHttp(req, res, { ...mcpCtx, project: current });
      if (rest.startsWith('/api/mcp/') && (await mcpPageApi(req, res, current, rest, local))) return;
      if ((rest === '/api/status' || rest === '/api/status/online') && (await statusHttp(req, res, local, statusOpts(current), send))) return;
      if (rest === '/api/settings' && (await settingsHttp(req, res, async () => JSON.parse((await readBody(req)) || '{}'), send))) return;
      if (rest.startsWith('/api/settings/') && (await toolsHttp(req, res, local, root, send))) return;
      if (rest === '/__prepare') { const s = api.prepare(false); return send(res, 200, { state: s.state, error: s.error, log: s.log.slice(-40) }); }
      if (rest.startsWith('/api/')) {
        req.url = local.pathname + local.search;
        if (await api.handle(req, res, local)) return;
        return send(res, 404, { error: 'unknown endpoint' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end(); }
      const rel = safeName(local.pathname);
      // the library shaders (mvgen/shaders): read from disk, so a file made while the editor runs hot-reloads
      // (and the library's script generators: mvgen/generators)
      const libKind = rel.startsWith('/_lib/shaders/') ? 'shaders' : rel.startsWith('/_lib/generators/') ? 'generators' : null;
      const lib = !!libKind;
      const dir = libKind ? path.join(root, libKind) : projects.dir(current);
      const file = inside(dir, libKind ? rel.slice(`/_lib/${libKind}`.length) : rel);
      // a picture of a board that moved (the board was renamed, the picture filed in its folder): an old address still finds it
      const gone = !lib && file && !fs.existsSync(file) ? api.moved(rel.replace(/^\/+/, '')) : null;
      if (gone) return sendFile(req, res, path.join(dir, gone));
      // dotfiles (.env with its keys, …) are never served
      if (!file || /(^|[\\/])\.[^\\/]/.test(path.relative(dir, file)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.statusCode = 404;
        return res.end(lib || /\.(frag|glsl)$/i.test(rel) ? 'no such shader or script file' : 'not found');
      }
      sendFile(req, res, file);
    });
  }

  return async (req: any, res: any, next: () => void) => {
    let u: URL;
    try { u = new URL(req.url ?? '/', 'http://x'); } catch { return next(); }
    try {
      const pm = u.pathname.match(PREFIX);
      if (pm) {
        const name = safeName(pm[1]);
        if (!pm[2]) { res.writeHead(302, { Location: `/p/${pm[1]}/${u.search}` }); return res.end(); }
        return await project(req, res, name, pm[2], u);
      }
      if (u.pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        // through vite: its Status tab loads the editor's status page (src/editor/statusEntry.tsx, React)
        return res.end(await vite.transformIndexHtml('/manager.html', fs.readFileSync(MANAGER, 'utf8'), req.originalUrl));
      }
      if (u.pathname === '/mcp') return await mcpHttp(req, res, mcpCtx);
      if (u.pathname === '/api/mcp/status' && req.method === 'GET') return send(res, 200, mcpStatus(mcpCtx));
      if ((u.pathname === '/api/status' || u.pathname === '/api/status/online') && (await statusHttp(req, res, u, statusOpts(), send))) return;
      if (u.pathname === '/api/settings' && (await settingsHttp(req, res, async () => JSON.parse((await readBody(req)) || '{}'), send))) return;
      if (u.pathname.startsWith('/api/settings/') && (await toolsHttp(req, res, u, root, send))) return;
      if (u.pathname.startsWith('/api/chatgpt/')) return await chatgptHttp(req, res, u);
      if (u.pathname === '/api/icons' || u.pathname === '/api/projects' || u.pathname.startsWith('/api/projects/')) return await globalApi(req, res, u);
      next(); // the editor app's modules, served by vite
    } catch (e: any) {
      if (res.headersSent) return res.destroy();
      send(res, typeof e?.code === 'number' ? e.code : 500, { error: String(e?.message ?? e), runId: e?.runId });
    }
  };
}
