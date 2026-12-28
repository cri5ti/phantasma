// Blender scenes for the 3D stage.
//   GET  /api/blender/files            the .blend files in the project (not the .blend1 / .blend2 backups Blender keeps beside them)
//   POST /api/blender/read {file}      read one with Blender, headless (analyze/blendscene.py) → { dir, cached }; the scene is
//                                      _phantasma/blender/<name>-<key>/scene.json + scene.bin (+ tex/), served like any project file
// The key is the file's path, size and date (and the reader's version), so saving in Blender makes the next read a new one; the
// older reads of that file are deleted. Blender is found by BLENDER in .env (the program's path), else where it is usually installed.
// Reading takes a second or two for a room, longer for a heavy scene; it shows in the jobs panel and shares one run per file.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { jobs } from './jobs';
import { BACKUP_DIR, DERIVED_DIR, WORK_DIR as WORK } from './layout';
import { childEnv, setting } from './settings';
import { defOf } from '../src/core/settings';

type Send = (res: any, code: number, body: unknown) => void;

const READER = 3; // bump with analyze/blendscene.py's output
const LIMITS = ['blender.maxInstances', 'blender.maxObjectVerts', 'blender.maxVerts'] as const;
/** the reader's limits (Settings → Machine → Performance) in the key when they are not the defaults: changed, the scene is read again */
const limitsKey = () => (LIMITS.some((k) => setting(k) !== defOf(k).def) ? `|${LIMITS.map((k) => setting(k)).join('|')}` : '');
const SKIP = new Set(['node_modules', 'out', WORK, BACKUP_DIR, DERIVED_DIR]);

/** Blender's program: Settings → Machine → Tools (else BLENDER in .env), an install in the usual place, or `blender` on the PATH */
export function findBlender(): string | null {
  const set = setting('tool.blender').trim();
  if (set && fs.existsSync(set)) return set;
  const found: string[] = [];
  const add = (dir: string, re: RegExp, exe: (d: string) => string) => {
    try {
      for (const d of fs.readdirSync(dir).filter((n) => re.test(n)).sort().reverse()) { const p = exe(path.join(dir, d)); if (fs.existsSync(p)) found.push(p); }
    } catch { /* no such folder */ }
  };
  if (process.platform === 'darwin') add('/Applications', /^Blender.*\.app$/i, (d) => path.join(d, 'Contents', 'MacOS', 'Blender'));
  else if (process.platform === 'win32') add(path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Blender Foundation'), /^Blender/i, (d) => path.join(d, 'blender.exe'));
  else for (const p of ['/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender', '/opt/blender/blender']) if (fs.existsSync(p)) found.push(p);
  if (found.length) return found[0];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const p = path.join(dir, process.platform === 'win32' ? 'blender.exe' : 'blender');
    if (dir && fs.existsSync(p)) return p;
  }
  return null;
}

/** the .blend files of the project: paths from the project folder, newest first */
export function blendFiles(project: string): { file: string; size: number; mtime: number }[] {
  const out: { file: string; size: number; mtime: number }[] = [];
  let seen = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > 8 || seen > 50000) return;
    let ents: fs.Dirent[];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      seen++;
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f, depth + 1);
      else if (/\.blend$/i.test(e.name)) {
        try { const st = fs.statSync(f); out.push({ file: path.relative(project, f).split(path.sep).join('/'), size: st.size, mtime: Math.floor(st.mtimeMs) }); } catch { /* gone */ }
      }
    }
  };
  walk(project, 0);
  return out.sort((a, b) => b.mtime - a.mtime);
}

const slug = (s: string) => s.replace(/\.blend$/i, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'scene';

export function blenderApi(root: string, project: string) {
  const running = new Map<string, Promise<void>>();

  async function read(rel: string): Promise<{ dir: string; cached: boolean }> {
    const abs = path.resolve(project, rel);
    if (!abs.startsWith(project + path.sep) || !/\.blend$/i.test(abs) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw Object.assign(new Error(`no .blend file ${rel}`), { code: 404 });
    const st = fs.statSync(abs);
    const key = crypto.createHash('sha1').update(`${READER}|${rel}|${st.size}|${Math.floor(st.mtimeMs)}${limitsKey()}`).digest('hex').slice(0, 12);
    const name = `${slug(path.basename(abs))}-${key}`;
    const base = path.join(project, WORK, 'blender');
    const dir = path.join(base, name);
    const web = `${WORK}/blender/${name}`;
    if (fs.existsSync(path.join(dir, 'scene.json'))) return { dir: web, cached: true };
    let job = running.get(name);
    if (!job) {
      const exe = findBlender();
      if (!exe) throw Object.assign(new Error('Blender was not found. Install it, or put its program\'s path in .env as BLENDER=…'), { code: 424 });
      job = new Promise<void>((ok, fail) => {
        const tmp = `${dir}.part`;
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.mkdirSync(base, { recursive: true });
        const p = spawn(exe, ['-b', abs, '--factory-startup', '--python-exit-code', '1', '--python', path.join(root, 'analyze', 'blendscene.py'), '--', tmp, rel], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv() });
        const tr = jobs.track({ kind: 'blender', title: `Reading ${path.basename(abs)}`, cancel: () => p.kill() });
        let buf = '', err = '';
        p.stdout.on('data', (d: Buffer) => {
          buf += d.toString();
          const lines = buf.split('\n');
          buf = lines.pop() ?? '';
          for (const line of lines) {
            const m = line.match(/^@progress (\S+) (\d+) (\d+)/);
            if (m) tr.update({ done: Number(m[2]), total: Number(m[3]), detail: m[1] });
            else if (/error|cannot|unable|not a|unsupported|newer/i.test(line)) err = (err + line + '\n').slice(-4000); // Blender reports a file it cannot open on stdout
          }
        });
        p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000); });
        p.on('error', (e) => { tr.finish(e.message); fail(e); });
        p.on('exit', (code) => {
          if (code === 0 && fs.existsSync(path.join(tmp, 'scene.json'))) {
            fs.rmSync(dir, { recursive: true, force: true });
            fs.renameSync(tmp, dir);
            // older reads of this file
            for (const d of fs.readdirSync(base)) if (d !== name && d.startsWith(`${slug(path.basename(abs))}-`) && /-[0-9a-f]{12}(\.part)?$/.test(d)) fs.rmSync(path.join(base, d), { recursive: true, force: true });
            tr.finish();
            ok();
          } else {
            fs.rmSync(tmp, { recursive: true, force: true });
            const why = err.trim().split('\n').filter((l) => l && !/Deprecat/.test(l)).slice(-3).join(' · ') || `exit ${code}`;
            tr.finish(`Blender could not read ${path.basename(abs)}: ${why}`);
            fail(new Error(`Blender could not read ${path.basename(abs)}: ${why}`));
          }
        });
      }).finally(() => running.delete(name));
      running.set(name, job);
    }
    await job;
    return { dir: web, cached: false };
  }

  return async (req: any, res: any, u: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    if (u.pathname === '/api/blender/files' && req.method === 'GET') {
      send(res, 200, { files: blendFiles(project), blender: !!findBlender() });
      return true;
    }
    if (u.pathname === '/api/blender/read' && req.method === 'POST') {
      const { file } = await body();
      try { send(res, 200, await read(String(file ?? ''))); }
      catch (e: any) { send(res, e?.code === 404 || e?.code === 424 ? e.code : 500, { error: String(e?.message ?? e) }); }
      return true;
    }
    return false;
  };
}
