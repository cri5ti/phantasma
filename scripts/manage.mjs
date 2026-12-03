// Project manager: lists every project folder under a root directory, shows what each one has (lyrics, music,
// storyboard, timeline, renders), lets you tag them (draft, produced, …) and opens/stops their editors.
// usage: npm run manage -- [rootDir] [--port 5170]
//   rootDir defaults to the folder that contains this repo (so sibling song folders show up).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ROOT, AUDIO_EXT, WORK, PROJECT_FILE, flag } from './lib.mjs';

const arg = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !(i > 0 && all[i - 1] === '--port'));
const BASE = path.resolve(arg ?? process.env.MV_ROOT ?? path.dirname(ROOT));
if (!fs.existsSync(BASE)) throw new Error(`Root folder not found: ${BASE}`);
const PORT = Number(flag('port') || process.env.MV_MANAGER_PORT || 5170);
const META = path.join(BASE, '.phantasma-manager.json');
const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'manager.html');
const SKIP = new Set(['node_modules', 'out', WORK]);

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const meta = () => ({ tags: {}, created: [], ...readJson(META, {}) });
const saveMeta = (m) => { fs.writeFileSync(META + '.tmp', JSON.stringify(m, null, 2)); fs.renameSync(META + '.tmp', META); };

// ---- scanning ----------------------------------------------------------------------------------------------
const cache = new Map(); // dir -> { key, info }

function scan(name) {
  const dir = path.join(BASE, name);
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = entries.filter((e) => e.isFile()).map((e) => e.name);
  const audio = files.filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase()));
  const pf = path.join(dir, PROJECT_FILE);
  const pst = fs.existsSync(pf) ? fs.statSync(pf) : null;
  const outDir = path.join(dir, 'out');
  const outs = fs.existsSync(outDir)
    ? fs.readdirSync(outDir).filter((f) => /\.(mp4|mov|webm)$/i.test(f)).map((f) => fs.statSync(path.join(outDir, f)).mtimeMs)
    : [];
  const key = [pst?.mtimeMs, audio.join('|'), files.length, outs.length, Math.max(0, ...outs)].join(':');
  const hit = cache.get(name);
  if (hit && hit.key === key) return hit.info;

  const p = pst ? readJson(pf, {}) : {};
  const lyricLines = p.lyrics?.lines?.length ?? 0;
  const sheetBlocks = p.sheet?.blocks?.length ?? 0;
  const srt = files.some((f) => /\.(srt|lrc)$/i.test(f)) || files.some((f) => /^lyrics/i.test(f));
  const shots = p.storyboard?.shots?.length ?? 0;
  const clips = p.layers?.length ?? 0;
  const info = {
    name,
    title: p.name || name,
    hasProject: !!pst,
    // what exists — drives the icons
    stages: {
      lyrics: lyricLines > 0 || sheetBlocks > 0 || srt,
      sheet: sheetBlocks > 0,
      synced: lyricLines > 0,
      music: audio.length > 0 || !!p.audio,
      story: shots > 0,
      video: clips > 0,
      render: outs.length > 0,
    },
    audio: audio[0] ?? p.audio ?? '',
    duration: p.duration || 0,
    clips,
    shots,
    renders: outs.length,
    modified: Math.max(pst?.mtimeMs ?? 0, ...outs, fs.statSync(dir).mtimeMs),
  };
  cache.set(name, { key, info });
  return info;
}

function projects() {
  const m = meta();
  const out = [];
  for (const e of fs.readdirSync(BASE, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('.') || SKIP.has(e.name)) continue;
    const dir = path.join(BASE, e.name);
    if (path.resolve(dir) === ROOT) continue; // this repo
    try {
      const info = scan(e.name);
      const st = info.stages;
      // folders with nothing phantasma-ish in them (only images, etc.) are "other"
      const relevant = info.hasProject || st.music || st.lyrics || m.created.includes(e.name);
      out.push({ ...info, other: !relevant, tags: m.tags[e.name] ?? [], editor: editorState(e.name) });
    } catch { /* unreadable folder */ }
  }
  return out;
}

// ---- editors -------------------------------------------------------------------------------------------------
const editors = new Map(); // name -> { proc, port, log }

const free = (port) =>
  new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.once('listening', () => s.close(() => res(true)));
    s.listen(port); // all interfaces, like vite's localhost (may be IPv6)
  });
const listening = (port) =>
  new Promise((res) => {
    const s = net.connect(port, 'localhost');
    s.once('connect', () => { s.destroy(); res(true); });
    s.once('error', () => res(false));
  });

/** stable port per folder so the editor's localStorage (per origin) keeps its view memory */
function wantedPort(name) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return 5200 + ((h >>> 0) % 400);
}

function editorState(name) {
  const e = editors.get(name);
  return e ? { port: e.port, ready: e.ready, log: e.log.slice(-6) } : null;
}

async function startEditor(name) {
  const cur = editors.get(name);
  if (cur) return cur;
  let port = wantedPort(name);
  const taken = new Set([...editors.values()].map((e) => e.port));
  while (taken.has(port) || !(await free(port))) port++;
  const proc = spawn(process.execPath, [path.join(ROOT, 'scripts', 'edit.mjs'), path.join(BASE, name), '--port', String(port)], {
    cwd: ROOT,
    env: { ...process.env, MV_BASE: `/p/${encodeURIComponent(name)}/` },
    detached: true, // own process group so Stop takes down the renders it spawned too
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const e = { proc, port, ready: false, log: [] };
  editors.set(name, e);
  const onData = (d) => {
    for (const l of d.toString().split(/\r?\n/)) {
      const c = l.replace(/\x1b\[[0-9;]*m/g, '').trim();
      if (c) e.log.push(c);
    }
    if (e.log.length > 100) e.log.splice(0, 50);
  };
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);
  proc.on('exit', () => { if (editors.get(name) === e) { exited.set(name, e.log); editors.delete(name); } });
  // ready once the port accepts connections (analysis / proxy building run first on a fresh project)
  (async () => {
    while (editors.get(name) === e && !e.ready) {
      if (await listening(port)) e.ready = true;
      else await new Promise((r) => setTimeout(r, 400));
    }
  })();
  return e;
}

function stopEditor(name) {
  const e = editors.get(name);
  if (!e) return;
  editors.delete(name);
  try { process.kill(-e.proc.pid, 'SIGTERM'); } catch { e.proc.kill(); }
}
const stopAll = () => [...editors.keys()].forEach(stopEditor);
process.on('exit', stopAll);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stopAll(); process.exit(0); });

// ---- http ----------------------------------------------------------------------------------------------------
const send = (res, code, body) => {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
};
const body = (req) => new Promise((res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => res(b ? JSON.parse(b) : {})); });
/** a project is a direct child folder of the root: never a path */
const validName = (n) => typeof n === 'string' && n && !/[\\/]/.test(n) && !n.startsWith('.') && n !== '..' && fs.existsSync(path.join(BASE, n));

// ---- project proxy: every editor is reachable at /p/<name>/ on this port ---------------------------------------
const PREFIX = /^\/p\/([^/?#]+)(\/[^?#]*)?/;
const safeName = (seg) => { try { return decodeURIComponent(seg); } catch { return ''; } };
/** an absolute path the editor's own code asked for (/api/…, /footage/…): route it by the page that asked */
function refererProject(req) {
  try {
    const m = new URL(req.headers.referer ?? '').pathname.match(PREFIX);
    return m ? { seg: m[1], name: safeName(m[1]) } : null;
  } catch { return null; }
}

const startingPage = (name, seg) => `<!doctype html><meta charset="utf-8"><title>${name.replace(/[<&]/g, '')} — starting</title>
<body style="background:#0d0e12;color:#8a90a0;font:14px system-ui;padding:30px"><div id="m">Starting the editor for <b style="color:#e6e8ee">${name.replace(/[<&]/g, '')}</b>… (a new project analyses its audio first)</div><pre id="l" style="font-size:11px;white-space:pre-wrap"></pre>
<script>
const poll = async () => {
  try {
    const s = await (await fetch('/p/${seg}/__mv_status')).json();
    document.getElementById('l').textContent = s.log.join('\\n');
    if (s.ready) return location.reload();
    if (s.exited) { document.getElementById('m').textContent = 'The editor exited — see the log below (or the terminal running npm run manage). Reload to retry.'; return; }
  } catch {}
  setTimeout(poll, 700);
};
poll();
</script>`;

const exited = new Map(); // name -> last log of an editor that died

function forward(req, res, ed, upstreamPath) {
  const up = http.request({ host: 'localhost', port: ed.port, method: req.method, path: upstreamPath, headers: { ...req.headers, host: `localhost:${ed.port}` } }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) { res.statusCode = 502; res.end('editor not reachable'); } else res.destroy(); });
  res.on('close', () => up.destroy());
  req.pipe(up);
}

async function proxy(req, res, name, seg, upstreamPath) {
  if (!validName(name)) { res.statusCode = 404; return res.end('unknown project'); }
  let ed = editors.get(name);
  const html = req.method === 'GET' && String(req.headers.accept ?? '').includes('text/html');
  if (!ed && html) ed = await startEditor(name); // refreshing a project page after a manager restart brings it back
  if (!ed || !ed.ready) {
    if (html) { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(startingPage(name, seg)); }
    res.statusCode = 503;
    return res.end('editor not running');
  }
  forward(req, res, ed, upstreamPath);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url ?? '/', 'http://x');
    const pm = u.pathname.match(PREFIX);
    if (pm) {
      const name = safeName(pm[1]);
      if (!pm[2]) { res.writeHead(302, { Location: `/p/${pm[1]}/${u.search}` }); return res.end(); }
      if (pm[2] === '/__mv_status') {
        const e = editors.get(name);
        return send(res, 200, { ready: !!e?.ready, exited: !e, log: (e?.log ?? exited.get(name) ?? []).slice(-12) });
      }
      return await proxy(req, res, name, pm[1], req.url);
    }
    const ref = refererProject(req);
    if (ref) return await proxy(req, res, ref.name, ref.seg, `/p/${ref.seg}${req.url}`);
    if (req.method === 'GET' && u.pathname === '/') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(fs.readFileSync(PAGE));
    }
    if (u.pathname === '/api/icons') {
      // lucide icons used by the page: name -> inner svg markup
      const dir = path.join(ROOT, 'node_modules', 'lucide-static', 'icons');
      const out = {};
      for (const n of String(u.searchParams.get('n') ?? '').split(',')) {
        const f = path.join(dir, `${n.replace(/[^a-z0-9-]/g, '')}.svg`);
        if (fs.existsSync(f)) out[n] = fs.readFileSync(f, 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();
      }
      return send(res, 200, out);
    }
    if (u.pathname === '/api/projects') return send(res, 200, { root: BASE, projects: projects() });
    if (req.method !== 'POST') return send(res, 404, { error: 'not found' });
    const b = await body(req);
    if (u.pathname === '/api/new') {
      const name = String(b.name ?? '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+/, '');
      if (!name) return send(res, 400, { error: 'name required' });
      const dir = path.join(BASE, name);
      if (fs.existsSync(dir)) return send(res, 409, { error: `${name} already exists` });
      fs.mkdirSync(dir);
      const m = meta(); // folders made here are projects even while empty
      m.created.push(name);
      saveMeta(m);
      return send(res, 200, { name });
    }
    if (!validName(b.name)) return send(res, 400, { error: 'unknown project' });
    if (u.pathname === '/api/open') {
      const e = await startEditor(b.name);
      return send(res, 200, { port: e.port, ready: e.ready });
    }
    if (u.pathname === '/api/stop') return stopEditor(b.name), send(res, 200, { ok: true });
    if (u.pathname === '/api/tags') {
      const tags = [...new Set((b.tags ?? []).map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 12);
      const m = meta();
      if (tags.length) m.tags[b.name] = tags; else delete m.tags[b.name];
      saveMeta(m);
      return send(res, 200, { tags });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: String(e?.message ?? e) });
  }
});

server.on('upgrade', (req, socket, head) => {
  const m = String(req.url).match(PREFIX);
  const ed = m && editors.get(safeName(m[1]));
  if (!ed || !ed.ready) return socket.destroy();
  const up = net.connect(ed.port, 'localhost', () => {
    let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${/^host$/i.test(req.rawHeaders[i]) ? `localhost:${ed.port}` : req.rawHeaders[i + 1]}\r\n`;
    up.write(raw + '\r\n');
    if (head.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`phantasma project manager: http://localhost:${PORT}`);
  console.log(`root: ${BASE}`);
});
