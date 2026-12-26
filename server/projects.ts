// The projects root: every direct child folder is a project. Lists them with what each one has (lyrics, music,
// plan, timeline, renders — the manager page's icons), keeps their tags, creates and renames them, and holds the
// server side of each opened project (server/projectApi.ts), made the first time it is asked for.
import fs from 'node:fs';
import path from 'node:path';
import { readProjectFile } from './boardFiles';
import { AUDIO_EXT, PROJECT_FILE, WORK_DIR, projectApi, type ProjectApi } from './projectApi';

export interface ProjectInfo {
  name: string;
  title: string;
  hasProject: boolean;
  stages: { lyrics: boolean; sheet: boolean; synced: boolean; music: boolean; plan: boolean; video: boolean; render: boolean };
  audio: string;
  duration: number;
  clips: number;
  cards: number;
  renders: number;
  modified: number;
  /** folders with nothing phantasma-ish in them (only images, …) */
  other: boolean;
  tags: string[];
}

const SKIP = new Set(['node_modules', 'out', WORK_DIR]);
const readJson = (f: string, d: any) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

/** a folder name typed by someone: no path separators or characters the file systems refuse, no leading dots */
export const cleanName = (s: unknown) => String(s ?? '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+/, '').trim();

export function projectsRoot(root: string, base: string) {
  const META = path.join(base, '.phantasma-manager.json');
  const meta = (): { tags: Record<string, string[]>; created: string[] } => ({ tags: {}, created: [], ...readJson(META, {}) });
  const saveMeta = (m: ReturnType<typeof meta>) => { fs.writeFileSync(META + '.tmp', JSON.stringify(m, null, 2)); fs.renameSync(META + '.tmp', META); };

  const scanCache = new Map<string, { key: string; info: Omit<ProjectInfo, 'other' | 'tags'> }>();
  const apis = new Map<string, ProjectApi>();
  /** old name → new name, so pages still open on a renamed project keep working */
  const renamed = new Map<string, string>();

  function scan(name: string) {
    const dir = path.join(base, name);
    const files = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
    const audio = files.filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase()));
    const pf = path.join(dir, PROJECT_FILE);
    const pst = fs.existsSync(pf) ? fs.statSync(pf) : null;
    const outDir = path.join(dir, 'out');
    const outs = fs.existsSync(outDir)
      ? fs.readdirSync(outDir).filter((f) => /\.(mp4|mov|webm)$/i.test(f)).map((f) => fs.statSync(path.join(outDir, f)).mtimeMs)
      : [];
    const key = [pst?.mtimeMs, audio.join('|'), files.length, outs.length, Math.max(0, ...outs)].join(':');
    const hit = scanCache.get(name);
    if (hit && hit.key === key) return hit.info;

    const p = pst ? readProjectFile(dir, pf) ?? {} : {};
    const lyricLines = p.lyrics?.lines?.length ?? 0;
    const sheetBlocks = p.sheet?.blocks?.length ?? 0;
    const srt = files.some((f) => /\.(srt|lrc)$/i.test(f)) || files.some((f) => /^lyrics/i.test(f));
    // cards of the Plan (an older project keeps them on its storyboard board until it is opened once)
    const cards = (p.plan?.main?.board?.length ?? p.storyboard?.board?.length ?? 0) + (p.plan?.boards ?? []).reduce((n: number, b: any) => n + (b?.board?.length ?? 0), 0);
    const clips = p.layers?.length ?? 0;
    const info = {
      name,
      title: p.name || name,
      hasProject: !!pst,
      stages: {
        lyrics: lyricLines > 0 || sheetBlocks > 0 || srt,
        sheet: sheetBlocks > 0,
        synced: lyricLines > 0,
        music: audio.length > 0 || !!p.audio,
        plan: cards > 0,
        video: clips > 0,
        render: outs.length > 0,
      },
      audio: audio[0] ?? p.audio ?? '',
      duration: p.duration || 0,
      clips,
      cards,
      renders: outs.length,
      modified: Math.max(pst?.mtimeMs ?? 0, ...outs, fs.statSync(dir).mtimeMs),
    };
    scanCache.set(name, { key, info });
    return info;
  }

  /** a project is a direct child folder of the root: never a path, never the app's own folder */
  const exists = (name: string) => {
    if (!name || /[\\/]/.test(name) || name.startsWith('.') || SKIP.has(name)) return false;
    const dir = path.join(base, name);
    return path.resolve(dir) !== path.resolve(root) && fs.existsSync(dir) && fs.statSync(dir).isDirectory();
  };

  return {
    base,
    exists,
    dir: (name: string) => path.join(base, name),
    /** the current name of a project that was renamed while the server ran (else the name itself) */
    resolve(name: string): string {
      let n = name;
      for (let i = 0; i < 20 && !exists(n) && renamed.has(n); i++) n = renamed.get(n)!;
      return n;
    },

    list(): ProjectInfo[] {
      const m = meta();
      const out: ProjectInfo[] = [];
      for (const e of fs.readdirSync(base, { withFileTypes: true })) {
        if (!e.isDirectory() || !exists(e.name)) continue;
        try {
          const info = scan(e.name);
          const st = info.stages;
          const relevant = info.hasProject || st.music || st.lyrics || m.created.includes(e.name);
          out.push({ ...info, other: !relevant, tags: m.tags[e.name] ?? [] });
        } catch { /* unreadable folder */ }
      }
      return out;
    },

    /** the server side of a project, made on first use */
    api(name: string): ProjectApi {
      let a = apis.get(name);
      if (!a) apis.set(name, (a = projectApi(root, path.join(base, name))));
      return a;
    },

    create(raw: unknown): string {
      const name = cleanName(raw);
      if (!name) throw Object.assign(new Error('name required'), { code: 400 });
      if (fs.existsSync(path.join(base, name))) throw Object.assign(new Error(`${name} already exists`), { code: 409 });
      fs.mkdirSync(path.join(base, name));
      const m = meta(); // folders made here are projects even while empty
      m.created.push(name);
      saveMeta(m);
      return name;
    },

    /** rename the folder (and the project's title); refused while something runs for it */
    rename(from: string, raw: unknown): string {
      const to = cleanName(raw);
      if (!exists(from)) throw Object.assign(new Error('unknown project'), { code: 404 });
      if (!to) throw Object.assign(new Error('name required'), { code: 400 });
      if (to === from) return to;
      // a case-only rename is the same folder on macOS / Windows: allowed
      if (fs.existsSync(path.join(base, to)) && to.toLowerCase() !== from.toLowerCase()) throw Object.assign(new Error(`${to} already exists`), { code: 409 });
      const a = apis.get(from);
      if (a?.busy()) throw Object.assign(new Error(`something is still running in ${from} (a render, a job or a generation) — wait for it or stop it, then rename`), { code: 409 });
      a?.dispose();
      apis.delete(from);
      fs.renameSync(path.join(base, from), path.join(base, to));
      scanCache.delete(from);
      renamed.set(from, to);
      renamed.delete(to);
      // the title follows the folder
      const pf = path.join(base, to, PROJECT_FILE);
      const p = readJson(pf, null);
      if (p && typeof p === 'object') {
        p.name = to;
        fs.writeFileSync(pf + '.tmp', JSON.stringify(p, null, 1));
        fs.renameSync(pf + '.tmp', pf);
      }
      const m = meta();
      if (m.tags[from]) { m.tags[to] = m.tags[from]; delete m.tags[from]; }
      m.created = m.created.map((n) => (n === from ? to : n));
      saveMeta(m);
      return to;
    },

    /** delete the project folder and everything in it (permanently); `confirm` must be the folder's name, typed out —
     *  refused while something runs for it */
    remove(name: string, confirm: unknown): void {
      if (!exists(name)) throw Object.assign(new Error('unknown project'), { code: 404 });
      if (confirm !== name) throw Object.assign(new Error('the typed name does not match the project'), { code: 400 });
      const a = apis.get(name);
      if (a?.busy()) throw Object.assign(new Error(`something is still running in ${name} (a render, a job or a generation) — wait for it or stop it, then delete`), { code: 409 });
      a?.dispose();
      apis.delete(name);
      fs.rmSync(path.join(base, name), { recursive: true, force: true, maxRetries: 3 });
      scanCache.delete(name);
      renamed.delete(name);
      const m = meta();
      delete m.tags[name];
      m.created = m.created.filter((n) => n !== name);
      saveMeta(m);
    },

    setTags(name: string, raw: unknown): string[] {
      if (!exists(name)) throw Object.assign(new Error('unknown project'), { code: 404 });
      const tags = [...new Set((Array.isArray(raw) ? raw : []).map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 12);
      const m = meta();
      if (tags.length) m.tags[name] = tags; else delete m.tags[name];
      saveMeta(m);
      return tags;
    },

    /** stop what the open projects run (server shutdown) */
    disposeAll() { for (const a of apis.values()) a.dispose(); },
  };
}

export type Projects = ReturnType<typeof projectsRoot>;
