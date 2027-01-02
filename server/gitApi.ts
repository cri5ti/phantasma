// Version control of a project from the editor (Settings → Version control): git and git-annex run in the project
// folder. GET /api/vc/status (repository, git-annex, what the next commit takes and where each file goes),
// /api/vc/space (the project vs .git, annex content by use, what can be trimmed), /api/vc/log (recent commits with
// what each added to git and to the annex). POST /api/vc/commit (everything, as `git add -A` + `git commit`, never
// _phantasma/ or .env), /api/vc/trim (unreachable git objects, orphaned or old annex content), /api/vc/setup
// (git init, git-annex, ignore + largefiles rules), /api/vc/annexify (files in plain git that the rules send to the annex).
//
// Learnt the hard way (git-annex 10): `git add` sends files that match annex.largefiles to the annex; but a file that
// is already in the index as plain git stays there on `git add`, `git add -A` and `--renormalize` while its content
// is unchanged: only `git rm --cached` + `git add` moves it. The commit does that for the files it records.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ignoreLines, largefilesLines, type VcChange, type VcCommit, type VcDest, type VcLog, type VcSpace, type VcStatus } from '../src/core/versionControl';
import { jobs } from './jobs';
import { childEnv, setting, tool } from './settings';

type Send = (res: any, code: number, body: unknown) => void;
interface Run { out: Buffer; err: string; code: number }

const WORK = '_phantasma'; // (projectApi's WORK_DIR; not imported: projectApi imports this file)
const LIST_MAX = 1000;
const POINTER_MAX = 1024;
const KEY = /^[A-Z0-9]+(?:-[a-zA-Z]\d+)*--[^\s/]+$/;

const env = () => ({ ...childEnv(), PATH: [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':'), GIT_TERMINAL_PROMPT: '0' });

function run(cwd: string, cmd: string, args: string[], input?: string): Promise<Run> {
  return new Promise((resolve) => {
    const p = spawn(cmd === 'git' ? tool('git') : cmd, args, { cwd, env: env(), stdio: ['pipe', 'pipe', 'pipe'] }); // Settings → Machine → Tools
    const out: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.on('data', (d: Buffer) => (err += d));
    p.on('error', (e) => resolve({ out: Buffer.alloc(0), err: String(e.message), code: -1 }));
    p.on('close', (code) => resolve({ out: Buffer.concat(out), err, code: code ?? -1 }));
    p.stdin.on('error', () => { /* the command quit before reading it all */ });
    p.stdin.end(input ?? '');
  });
}
const git = (cwd: string, args: string[], input?: string) => run(cwd, 'git', ['-c', 'core.quotepath=off', ...args], input);
const text = async (cwd: string, args: string[], input?: string) => { const r = await git(cwd, args, input); return r.code === 0 ? r.out.toString().trim() : ''; };
const must = async (cwd: string, args: string[], input?: string) => {
  const r = await git(cwd, args, input);
  if (r.code !== 0) throw new Error((r.err || r.out.toString()).trim().split('\n').filter((l) => !/^hint:/.test(l)).slice(-3).join(' ') || `git ${args[0]} failed`);
  return r.out.toString();
};

/** the annex key a pointer file or annex link points at */
export function keyOf(content: string): string | null {
  const t = content.trim();
  if (!t.includes('annex/objects/')) return null;
  const k = t.split('/').pop() ?? '';
  return KEY.test(k) ? k : null;
}
export const keyBytes = (key: string) => Number(/-s(\d+)/.exec(key.split('--')[0])?.[1] ?? 0);

// ---- annex.largefiles ---------------------------------------------------------------------------------------------

const UNITS: Record<string, number> = { '': 1, b: 1, byte: 1, bytes: 1, kb: 1e3, kilobyte: 1e3, kilobytes: 1e3, mb: 1e6, megabyte: 1e6, megabytes: 1e6, gb: 1e9, gigabyte: 1e9, gigabytes: 1e9, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4 };
const sizeOf = (s: string) => { const m = /^(\d+(?:\.\d+)?)\s*([a-z]*)$/i.exec(s.trim()); const u = m ? UNITS[m[2].toLowerCase()] : undefined; return m && u ? Number(m[1]) * u : NaN; };
const globRe = (g: string) => new RegExp(`^${g.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);

/** whether an annex.largefiles expression takes a file (path from the repository's top, size in bytes): null when it uses terms this can't evaluate */
export function matchLargefiles(expr: string, file: string, size: number): boolean | null {
  const toks = expr.replace(/[()]/g, ' $& ').split(/\s+/).filter(Boolean);
  let i = 0;
  const term = (t: string): boolean | null => {
    if (t === 'anything') return true;
    if (t === 'nothing') return false;
    const [k, ...rest] = t.split('=');
    const v = rest.join('=');
    if (k === 'include') return globRe(v).test(file);
    if (k === 'exclude') return !globRe(v).test(file);
    if (k === 'largerthan') { const n = sizeOf(v); return Number.isNaN(n) ? null : size > n; }
    if (k === 'smallerthan') { const n = sizeOf(v); return Number.isNaN(n) ? null : size < n; }
    return null;
  };
  const and3 = (a: boolean | null, b: boolean | null) => (a === false || b === false ? false : a === null || b === null ? null : true);
  const or3 = (a: boolean | null, b: boolean | null) => (a === true || b === true ? true : a === null || b === null ? null : false);
  const unary = (): boolean | null => {
    const t = toks[i++];
    if (t === undefined) return null;
    if (t === 'not') { const v = unary(); return v === null ? null : !v; }
    if (t === '(') { const v = or(); if (toks[i] === ')') i++; return v; }
    return term(t);
  };
  const and = (): boolean | null => {
    let v = unary();
    while (i < toks.length && toks[i] !== ')' && toks[i] !== 'or') { if (toks[i] === 'and') i++; v = and3(v, unary()); }
    return v;
  };
  const or = (): boolean | null => {
    let v = and();
    while (toks[i] === 'or') { i++; v = or3(v, and()); }
    return v;
  };
  return toks.length ? or() : null;
}

// ---- the API ------------------------------------------------------------------------------------------------------

export function gitApi(project: string) {
  let busy: Promise<unknown> = Promise.resolve();
  /** one change at a time (commit, trim, setup): git would refuse a second one anyway (index.lock) */
  const serial = <T>(f: () => Promise<T>): Promise<T> => { const p = busy.then(f, f); busy = p.catch(() => undefined); return p; };

  interface Repo { top: string; inside: string; gitDir: string; head: string; annex: boolean; annexInstalled: string }
  async function repo(): Promise<Repo | null> {
    const top = await text(project, ['rev-parse', '--show-toplevel']);
    if (!top) return null;
    const real = fs.realpathSync(project);
    const inside = path.relative(fs.realpathSync(top), real).split(path.sep).join('/');
    const [gitDir, head, uuid, ver] = await Promise.all([
      text(project, ['rev-parse', '--absolute-git-dir']),
      text(project, ['rev-parse', '-q', '--verify', 'HEAD']),
      text(project, ['config', '--get', 'annex.uuid']),
      run(project, 'git', ['annex', 'version', '--raw']).then((r) => (r.code === 0 ? r.out.toString().trim() : '')),
    ]);
    return { top, inside: inside.startsWith('..') ? '' : inside, gitDir, head, annex: !!uuid && !!ver, annexInstalled: ver };
  }
  const pre = (r: Repo) => (r.inside ? `${r.inside}/` : '');
  /** this project, in pathspecs from the repository's top */
  const scope = (r: Repo) => [r.inside || '.'];
  /** never committed from here: the generated data and the API keys */
  const excluded = (r: Repo) => [`${pre(r)}${WORK}`, `:(glob)${pre(r)}**/.env`, `:(glob)${pre(r)}**/.env.*`];
  /** the same as exclude pathspecs; only for what git doesn't ignore already (git add refuses a pathspec that names an ignored path) */
  async function exclSpec(r: Repo): Promise<string[]> {
    const out: string[] = [];
    const work = `${pre(r)}${WORK}`;
    if (fs.existsSync(path.join(r.top, work)) && (await git(r.top, ['check-ignore', '-q', '--', work])).code !== 0) out.push(`:(exclude)${work}`);
    const envs = (await git(r.top, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', `:(glob)${pre(r)}**/.env`, `:(glob)${pre(r)}**/.env.*`])).out.toString().split('\0').filter(Boolean);
    for (const e of envs) out.push(`:(exclude,literal)${e}`);
    return out;
  }
  const shown = (r: Repo, p: string) => (r.inside && p.startsWith(pre(r)) ? p.slice(pre(r).length) : p);

  /** sizes of objects, and the annex key of the small blobs that are pointers (or annex links) */
  async function inspect(top: string, shas: string[]): Promise<Map<string, { size: number; key: string | null }>> {
    const out = new Map<string, { size: number; key: string | null }>();
    const uniq = [...new Set(shas.filter((s) => s && !/^0+$/.test(s)))];
    if (!uniq.length) return out;
    const chk = (await git(top, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], uniq.join('\n') + '\n')).out.toString();
    const small: string[] = [];
    for (const l of chk.split('\n')) {
      const [sha, type, size] = l.split(' ');
      if (type !== 'blob') continue;
      out.set(sha, { size: Number(size), key: null });
      if (Number(size) <= POINTER_MAX) small.push(sha);
    }
    if (small.length) {
      const b = (await git(top, ['cat-file', '--batch'], small.join('\n') + '\n')).out;
      let pos = 0;
      while (pos < b.length) {
        const nl = b.indexOf(10, pos);
        if (nl < 0) break;
        const [sha, type, size] = b.subarray(pos, nl).toString().split(' ');
        if (type === 'missing' || size === undefined) { pos = nl + 1; continue; }
        const n = Number(size);
        const key = keyOf(b.subarray(nl + 1, nl + 1 + n).toString());
        if (key) out.set(sha, { size: n, key });
        pos = nl + 1 + n + 1;
      }
    }
    return out;
  }

  /** annex.largefiles for paths (from the top): the git config value wins over .gitattributes, which wins over `git annex config` */
  async function rules(r: Repo) {
    const [config, annexConfig] = await Promise.all([
      text(r.top, ['config', '--get', 'annex.largefiles']),
      r.annex ? run(r.top, 'git', ['annex', 'config', '--get', 'annex.largefiles']).then((x) => (x.code === 0 ? x.out.toString().trim() : '')) : '',
    ]);
    const attrs: { from: string; rule: string }[] = [];
    for (const dir of [...new Set([r.top, path.join(r.top, r.inside)])]) {
      try {
        const f = path.join(dir, '.gitattributes');
        for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (/annex\.largefiles/.test(l) && !l.trim().startsWith('#')) attrs.push({ from: path.relative(r.top, f) || '.gitattributes', rule: l.trim() });
      } catch { /* none */ }
    }
    return { config, annexConfig, list: [...attrs, ...(config ? [{ from: 'git config', rule: config }] : []), ...(annexConfig ? [{ from: 'git annex config', rule: annexConfig }] : [])] };
  }
  async function destOf(r: Repo, files: { path: string; size: number }[]): Promise<Map<string, VcDest>> {
    const out = new Map<string, VcDest>();
    if (!files.length) return out;
    if (!r.annex) { for (const f of files) out.set(f.path, 'git'); return out; }
    const rl = await rules(r);
    const attr = new Map<string, string>();
    const res = (await git(r.top, ['check-attr', '-z', '--stdin', 'annex.largefiles'], files.map((f) => f.path).join('\0') + '\0')).out.toString().split('\0');
    for (let i = 0; i + 2 < res.length; i += 3) attr.set(res[i], res[i + 2]);
    for (const f of files) {
      const a = attr.get(f.path);
      const expr = rl.config || (a && !['unspecified', 'unset', 'set'].includes(a) ? a : '') || rl.annexConfig;
      const m = expr ? matchLargefiles(expr, f.path, f.size) : false;
      out.set(f.path, m === null ? '?' : m ? 'annex' : 'git');
    }
    return out;
  }

  /** the index: every entry with its blob, and whether it is an annex pointer */
  async function index(r: Repo, spec: string[]) {
    const ls = (await git(r.top, ['ls-files', '-s', '-z', '--', ...spec])).out.toString().split('\0').filter(Boolean);
    const entries = ls.map((l) => { const [meta, p] = l.split('\t'); const [mode, sha] = meta.split(' '); return { mode, sha, path: p }; });
    const info = await inspect(r.top, entries.map((e) => e.sha));
    return entries.map((e) => ({ ...e, size: info.get(e.sha)?.size ?? 0, key: info.get(e.sha)?.key ?? null }));
  }

  /** files in the index as plain git that the rules send to the annex */
  async function misplaced(r: Repo) {
    if (!r.annex) return [];
    const idx = (await index(r, [...scope(r), ...(await exclSpec(r))])).filter((e) => !e.key && e.mode !== '120000' && e.mode !== '160000');
    const dest = await destOf(r, idx.map((e) => ({ path: e.path, size: e.size })));
    const staged = new Set(r.head ? (await git(r.top, ['diff', '--cached', '--name-only', '-z', '--no-renames', '--', ...scope(r)])).out.toString().split('\0') : idx.map((e) => e.path));
    return idx.filter((e) => dest.get(e.path) === 'annex' && fs.existsSync(path.join(r.top, e.path))).map((e) => ({ path: e.path, bytes: e.size, staged: staged.has(e.path) }));
  }
  /** `git rm --cached` + `git add`: the only way a file staged as plain git goes to the annex (see the top) */
  async function toAnnex(r: Repo, paths: string[]) {
    if (!paths.length) return;
    const list = paths.join('\0') + '\0';
    await must(r.top, ['--literal-pathspecs', 'rm', '--cached', '-f', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], list);
    await must(r.top, ['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'], list);
  }

  async function status(): Promise<VcStatus> {
    const gv = await run(project, 'git', ['--version']);
    const none: VcStatus = {
      git: gv.code === 0, repo: false, outer: '', branch: '', head: '', commits: 0, remotes: [],
      annex: { installed: false, version: '', enabled: false, mode: 'unlocked', rules: [] },
      changes: [], more: 0, totals: { files: 0, annex: 0, git: 0, annexFiles: 0, gitFiles: 0 }, misplaced: [],
    };
    if (gv.code !== 0) return none;
    const r = await repo();
    if (!r) {
      const v = await run(project, 'git', ['annex', 'version', '--raw']);
      return { ...none, annex: { ...none.annex, installed: v.code === 0, version: v.code === 0 ? v.out.toString().trim() : '' } };
    }
    const excl = await exclSpec(r);
    const [branch, short, count, cfg, remotes, rl, st, mis] = await Promise.all([
      text(r.top, ['symbolic-ref', '--short', '-q', 'HEAD']),
      r.head ? text(r.top, ['rev-parse', '--short', 'HEAD']) : '',
      r.head ? text(r.top, ['rev-list', '--count', 'HEAD']) : '0',
      text(r.top, ['config', '--get-regexp', '^annex\\.(addunlocked|thin)$']),
      text(r.top, ['remote']),
      r.annex ? rules(r) : null,
      git(r.top, ['status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--', ...scope(r), ...excl]),
      misplaced(r),
    ]);
    const conf = Object.fromEntries(cfg.split('\n').filter(Boolean).map((l) => { const [k, v] = l.split(' '); return [k, v]; }));
    const raw = st.out.toString().split('\0').filter(Boolean).map((l) => ({ xy: l.slice(0, 2), path: l.slice(3) }));
    const sized = raw.map((c) => {
      let bytes = 0;
      try { bytes = fs.lstatSync(path.join(r.top, c.path)).size; } catch { /* deleted */ }
      return { ...c, bytes };
    });
    const dest = await destOf(r, sized.filter((c) => !c.xy.includes('D')).map((c) => ({ path: c.path, size: c.bytes })));
    const fixing = new Set(mis.filter((m) => m.staged).map((m) => m.path));
    const changes: VcChange[] = sized.map((c) => {
      const deleted = c.xy.includes('D');
      const state: VcChange['state'] = /U|AA|DD/.test(c.xy) ? 'conflict' : deleted ? 'deleted' : c.xy === '??' || c.xy[0] === 'A' ? 'new' : 'modified';
      const d = deleted ? null : fixing.has(c.path) ? 'annex' : dest.get(c.path) ?? 'git';
      return { path: shown(r, c.path), state, staged: c.xy[0] !== ' ' && c.xy[0] !== '?', bytes: deleted ? 0 : c.bytes, dest: d, fix: fixing.has(c.path) };
    });
    const totals = { files: changes.length, annex: 0, git: 0, annexFiles: 0, gitFiles: 0 };
    for (const c of changes) {
      if (c.dest === 'annex') { totals.annex += c.bytes; totals.annexFiles++; }
      else if (c.dest) { totals.git += c.bytes; totals.gitFiles++; }
    }
    return {
      git: true, repo: true, outer: r.inside ? r.top : '', branch: branch || (r.head ? 'detached' : 'main'), head: short, commits: Number(count) || 0,
      remotes: remotes.split('\n').filter(Boolean),
      annex: {
        installed: !!r.annexInstalled, version: r.annexInstalled, enabled: r.annex,
        mode: conf['annex.thin'] === 'true' ? 'thin' : conf['annex.addunlocked'] === 'true' ? 'unlocked' : 'locked',
        rules: rl?.list ?? [],
      },
      changes: changes.sort((a, b) => b.bytes - a.bytes).slice(0, LIST_MAX),
      more: Math.max(0, changes.length - LIST_MAX),
      totals,
      misplaced: mis.map((m) => ({ ...m, path: shown(r, m.path) })),
    };
  }

  // ---- space ------------------------------------------------------------------------------------------------------

  /** the annex content on disk here: .git/annex/objects/xx/yy/KEY/KEY */
  function localKeys(r: Repo) {
    const local = new Map<string, { bytes: number; ino: string }>();
    const objs = path.join(r.gitDir, 'annex', 'objects');
    const ls = (d: string) => { try { return fs.readdirSync(d); } catch { return []; } };
    for (const a of ls(objs)) for (const b of ls(path.join(objs, a))) for (const k of ls(path.join(objs, a, b))) {
      try { const st = fs.statSync(path.join(objs, a, b, k, k)); local.set(k, { bytes: st.blocks * 512, ino: `${st.dev}:${st.ino}` }); } catch { /* a partial one */ }
    }
    return local;
  }

  /** every annex key on disk here, and the keys the index, the branch tips and all of history point at */
  async function annexKeys(r: Repo) {
    const local = localKeys(r);
    // git-annex's own refs are not the project's: its branch holds location logs, refs/annex/last-index an old index
    const notAnnexBranch = ['--exclude=refs/heads/git-annex', '--exclude=refs/heads/synced/git-annex', '--exclude=refs/remotes/*/git-annex', '--exclude=refs/remotes/*/synced/git-annex', '--exclude=refs/annex/*'];
    const idx = await index(r, []);
    const tips = (await text(r.top, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads', 'refs/tags', 'refs/remotes'])).split('\n').filter((l) => l && !/\/git-annex$/.test(l)).map((l) => l.split(' ')[0]);
    const tipBlobs: string[] = [];
    for (const t of [...new Set(tips)]) {
      const tree = (await git(r.top, ['ls-tree', '-r', '-z', '--full-tree', t])).out.toString().split('\0');
      for (const e of tree) { const m = /^\d+ blob (\w+)\t/.exec(e); if (m) tipBlobs.push(m[1]); }
    }
    const hist = r.head ? (await git(r.top, ['rev-list', '--objects', ...notAnnexBranch, '--all'])).out.toString().split('\n').map((l) => l.split(' ')[0]) : [];
    const tipInfo = await inspect(r.top, tipBlobs);
    const histInfo = await inspect(r.top, hist);
    const current = new Set<string>();
    for (const e of idx) if (e.key) current.add(e.key);
    for (const v of tipInfo.values()) if (v.key) current.add(v.key);
    const history = new Set<string>();
    for (const v of histInfo.values()) if (v.key) history.add(v.key);
    const cls = (k: string) => (current.has(k) ? 'current' : history.has(k) ? 'history' : 'orphan') as 'current' | 'history' | 'orphan';
    return { local, cls, idx };
  }

  async function unreachable(r: Repo) {
    const list = (await text(r.top, ['prune', '-n', '--expire=now'])).split('\n').map((l) => l.split(' ')[0]).filter((s) => /^[0-9a-f]{40,64}$/.test(s));
    let bytes = 0;
    for (const s of list) { try { bytes += fs.statSync(path.join(r.gitDir, 'objects', s.slice(0, 2), s.slice(2))).blocks * 512; } catch { /* packed */ } }
    return { objects: list.length, bytes };
  }

  async function space(): Promise<VcSpace | null> {
    const t0 = Date.now();
    const r = await repo();
    if (!r) return null;
    const seen = new Map<string, 'git' | 'work'>();
    const g = { bytes: 0, packs: 0, loose: 0, annex: 0, annexOther: 0, other: 0 };
    const walk = (abs: string, rel: string, f: (rel: string, st: fs.Stats) => void, skip?: (abs: string) => boolean) => {
      let es: fs.Dirent[];
      try { es = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        const a = path.join(abs, e.name);
        if (skip?.(a)) continue;
        const rr = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(a, rr, f, skip);
        else { try { f(rr, fs.lstatSync(a)); } catch { /* gone */ } }
      }
    };
    walk(r.gitDir, '', (rel, st) => {
      const id = `${st.dev}:${st.ino}`;
      if (seen.has(id)) return;
      seen.set(id, 'git');
      const b = st.blocks * 512;
      g.bytes += b;
      if (rel.startsWith('objects/pack/')) g.packs += b;
      else if (/^objects\/[0-9a-f]{2}\//.test(rel)) g.loose += b;
      else if (rel.startsWith('annex/objects/')) g.annex += b;
      else if (rel.startsWith('annex/')) g.annexOther += b;
      else g.other += b;
    });
    const ignoredList = (await git(r.top, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--', ...scope(r)])).out.toString().split('\0').filter(Boolean);
    const ignored = new Set(ignoredList.map((p) => p.replace(/\/$/, '')));
    const isIgnored = (rel: string) => { const s = rel.split('/'); for (let i = 1; i <= s.length; i++) if (ignored.has(s.slice(0, i).join('/'))) return true; return false; };
    const work = { files: 0, bytes: 0, ignored: 0, linked: 0 };
    const skip = new Set([r.gitDir, fs.realpathSync(r.gitDir)]);
    walk(project, '', (rel, st) => {
      const id = `${st.dev}:${st.ino}`;
      const b = st.blocks * 512;
      if (seen.get(id) === 'git') { work.linked += b; return; }
      if (seen.has(id)) return;
      seen.set(id, 'work');
      work.files++; work.bytes += b;
      if (isIgnored(pre(r) + rel)) work.ignored += b;
    }, (abs) => skip.has(abs));

    const [unr, keys] = await Promise.all([unreachable(r), r.annex ? annexKeys(r) : null]);
    let annex: VcSpace['annex'] = null;
    if (keys) {
      const by = { current: { files: 0, bytes: 0 }, history: { files: 0, bytes: 0 }, orphan: { files: 0, bytes: 0 } };
      for (const [k, v] of keys.local) { const c = by[keys.cls(k)]; c.files++; c.bytes += v.bytes; }
      const copies = { files: 0, bytes: 0, shared: 0 };
      for (const e of keys.idx) {
        if (!e.key || e.mode === '120000' || !e.path.startsWith(pre(r))) continue;
        try {
          const st = fs.lstatSync(path.join(r.top, e.path));
          if (!st.isFile()) continue;
          const obj = keys.local.get(e.key);
          if (obj && obj.ino === `${st.dev}:${st.ino}`) copies.shared += st.blocks * 512;
          else { copies.files++; copies.bytes += st.blocks * 512; }
        } catch { /* not in the project now */ }
      }
      const [find, info] = await Promise.all([
        run(r.top, 'git', ['annex', 'find', '--not', '--copies=2', '--format=${bytesize}\\n', '--', ...scope(r)]),
        run(r.top, 'git', ['annex', 'info', '--fast', '--json']),
      ]);
      const sizes = find.code === 0 ? find.out.toString().split('\n').filter(Boolean).map(Number) : [];
      let repositories = 1;
      try {
        const j = JSON.parse(info.out.toString());
        repositories = ['trusted repositories', 'semitrusted repositories', 'untrusted repositories'].flatMap((k) => j[k] ?? []).filter((x: any) => !/^0{8}-0{4}-0{4}-0{4}-0{11}\d$/.test(x.uuid)).length;
      } catch { /* old git-annex */ }
      annex = { ...by, copies, onlyHere: { files: sizes.length, bytes: sizes.reduce((a, b) => a + (b || 0), 0) }, repositories };
    }
    return { at: Date.now(), ms: Date.now() - t0, work, git: g, unreachable: unr, annex };
  }

  // ---- log --------------------------------------------------------------------------------------------------------

  async function log(n = 30): Promise<VcLog> {
    const r = await repo();
    if (!r || !r.head) return { commits: [], total: 0 };
    const [raw, total] = await Promise.all([
      must(r.top, ['log', `-n${n}`, '--no-renames', '--raw', '--no-abbrev', '--format=%x1e%H%x1f%x1f%an%x1f%at%x1f%s', '--', ...scope(r)]),
      text(r.top, ['rev-list', '--count', 'HEAD', '--', ...scope(r)]),
    ]);
    const chunks = raw.split('\x1e').filter((c) => c.trim());
    const parsed = chunks.map((c) => {
      const [head, ...lines] = c.split('\n');
      const [hash, , author, at, subject] = head.split('\x1f');
      const files = lines.filter((l) => l.startsWith(':')).map((l) => {
        const [meta, p0] = l.split('\t');
        const [, dstMode, , dst, st] = meta.slice(1).split(' ');
        let p = p0;
        if (p.startsWith('"')) { try { p = JSON.parse(p); } catch { /* keep */ } }
        return { path: p, state: st, sha: dst, mode: dstMode };
      });
      return { hash, short: hash.slice(0, 7), author, at: Number(at) * 1000, subject, files };
    });
    const info = await inspect(r.top, parsed.flatMap((c) => c.files.map((f) => f.sha)));
    const commits: VcCommit[] = parsed.map((c) => {
      let gitBytes = 0, annexBytes = 0;
      const files = c.files.map((f) => {
        const o = info.get(f.sha);
        const annexed = !!o?.key;
        const bytes = o ? (o.key ? keyBytes(o.key) : o.size) : 0;
        if (f.state !== 'D') { if (annexed) annexBytes += bytes; else gitBytes += bytes; }
        return { path: shown(r, f.path), state: f.state, annexed, bytes };
      }).sort((a, b) => b.bytes - a.bytes);
      return { hash: c.hash, short: c.short, author: c.author, at: c.at, subject: c.subject, files: files.slice(0, 300), more: Math.max(0, files.length - 300), gitBytes, annexBytes };
    });
    return { commits, total: Number(total) || commits.length };
  }

  // ---- changes ----------------------------------------------------------------------------------------------------

  /** who commits: Settings → Project → Version control (empty: git's own identity) */
  const author = () => {
    const name = setting('vc.authorName', project).trim(), email = setting('vc.authorEmail', project).trim();
    return [...(name ? ['-c', `user.name=${name}`] : []), ...(email ? ['-c', `user.email=${email}`] : [])];
  };
  /** the message of a commit nobody wrote one for: Settings → Project → Version control, {date} and {time} filled in */
  const checkpointMessage = () => {
    const now = new Date();
    const date = now.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return setting('vc.message', project).replace(/\{date\}/g, date).replace(/\{time\}/g, time).trim() || date; // (an emptied template: the date alone)
  };

  async function commit(message: string) {
    const r = await repo();
    if (!r) throw new Error('the project is not in a git repository');
    const msg = message.trim() || checkpointMessage();
    const tr = jobs.track({ kind: 'git', title: 'Commit' });
    try {
      // never the generated data or the API keys, even when someone staged them
      if (r.head) await git(r.top, ['reset', '-q', '--', ...excluded(r)]);
      else await git(r.top, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...excluded(r)]);
      tr.update({ detail: 'adding files' });
      await must(r.top, ['add', '-A', '--', ...scope(r), ...(await exclSpec(r))]);
      const fix = (await misplaced(r)).filter((m) => m.staged).map((m) => m.path);
      if (fix.length) { tr.update({ detail: `moving ${fix.length} files to the annex` }); await toAnnex(r, fix); }
      tr.update({ detail: 'committing' });
      await must(r.top, [...author(), 'commit', '-q', '-m', msg]);
      const hash = await text(r.top, ['rev-parse', '--short', 'HEAD']);
      tr.finish();
      return { hash, message: msg, moved: fix.length };
    } catch (e: any) {
      tr.finish(String(e?.message ?? e));
      throw e;
    }
  }

  async function trim(what: string) {
    const r = await repo();
    if (!r) throw new Error('the project is not in a git repository');
    if (what === 'unreachable') {
      const before = await unreachable(r);
      await must(r.top, ['prune', '--expire=now']);
      return { freed: before.bytes, items: before.objects };
    }
    if (what !== 'orphan' && what !== 'history') throw new Error(`nothing to trim called ${what}`);
    if (!r.annex) throw new Error('git-annex is not on in this repository');
    const k = await annexKeys(r); // worked out again here: never from what a page sent
    const drop = [...k.local.entries()].filter(([key]) => k.cls(key) === what);
    if (!drop.length) return { freed: 0, items: 0 };
    const res = await run(r.top, 'git', ['annex', 'dropkey', '--batch', '--force'], drop.map(([key]) => key).join('\n') + '\n');
    const left = localKeys(r);
    const gone = drop.filter(([key]) => !left.has(key));
    if (res.code !== 0 && !gone.length) throw new Error(res.err.trim().split('\n').slice(-2).join(' ') || 'git annex dropkey failed');
    return { freed: gone.reduce((n, [, v]) => n + v.bytes, 0), items: gone.length };
  }

  async function setup() {
    const gv = await run(project, 'git', ['--version']);
    if (gv.code !== 0) throw new Error('git is not installed');
    let r = await repo();
    if (!r) { await must(project, ['init', '-q', '-b', 'main']); r = await repo(); }
    if (!r) throw new Error('git init did not make a repository');
    const add = (file: string, lines: string[], when: (have: string[]) => boolean = () => true) => {
      const f = path.join(project, file);
      const have = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()) : [];
      const missing = lines.filter((l) => l.startsWith('#') || !have.includes(l));
      if (!when(have) || !missing.some((l) => !l.startsWith('#'))) return;
      const body = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
      fs.writeFileSync(f, `${body}${body && !body.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
    };
    // the lines come from Settings → Project → Version control → Files
    add('.gitignore', ignoreLines(setting('vc.ignore', project)));
    if (!r.annex && r.annexInstalled) {
      const init = await run(r.top, 'git', ['annex', 'init']);
      if (init.code !== 0) throw new Error(init.err.trim().split('\n').slice(-2).join(' ') || 'git annex init failed');
      await must(r.top, ['config', 'annex.addunlocked', 'true']);
      add('.gitattributes', largefilesLines({ largerThan: setting('vc.largerThan', project), annexTypes: setting('vc.annexTypes', project), gitTypes: setting('vc.gitTypes', project) }), (have) => !have.some((l) => l.includes('annex.largefiles')));
    }
    return { annex: !!r.annexInstalled };
  }

  async function annexify() {
    const r = await repo();
    if (!r?.annex) throw new Error('git-annex is not on in this repository');
    const m = await misplaced(r);
    await toAnnex(r, m.map((x) => x.path));
    return { moved: m.length, bytes: m.reduce((n, x) => n + x.bytes, 0) };
  }

  return async (req: any, res: any, url: URL, json: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (!p.startsWith('/api/vc/')) return false;
    const reply = async (f: () => Promise<unknown>) => { try { send(res, 200, await f()); } catch (e: any) { send(res, 400, { error: String(e?.message ?? e) }); } };
    if (req.method === 'GET') {
      if (p === '/api/vc/status') await reply(status);
      else if (p === '/api/vc/space') await reply(space);
      else if (p === '/api/vc/log') await reply(() => log(Math.min(200, Number(url.searchParams.get('n')) || 30)));
      else return false;
      return true;
    }
    if (req.method !== 'POST') return false;
    const body = await json().catch(() => ({}));
    if (p === '/api/vc/commit') await reply(() => serial(() => commit(String(body.message ?? ''))));
    else if (p === '/api/vc/trim') await reply(() => serial(() => trim(String(body.what ?? ''))));
    else if (p === '/api/vc/setup') await reply(() => serial(setup));
    else if (p === '/api/vc/annexify') await reply(() => serial(annexify));
    else return false;
    return true;
  };
}
