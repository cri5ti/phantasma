// How much of its own history a project keeps (Settings → Project → Storage → Keep). Each limit is applied where its files
// are written (cheaply: the folder is listed, or the file read, at most once an hour), and all at once by "Clean now"
// (POST /api/storage/clean → cleanProject). The defaults keep everything the way it always was: 40 project backups, 300
// board backups, 300 script backups, every automatic snapshot, deleted boards and scripts, AI runs and history lines forever.
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR, WORK_DIR } from './layout';
import { setting } from './settings';

/** what a clean removed */
export interface Freed { files: number; bytes: number }
const none = (): Freed => ({ files: 0, bytes: 0 });
const add = (a: Freed, b: Freed) => { a.files += b.files; a.bytes += b.bytes; return a; };
const DAY = 24 * 3600 * 1000;

/** a file's or a folder's size, everything in it */
function sizeOf(p: string): number {
  try {
    const st = fs.lstatSync(p);
    if (!st.isDirectory()) return st.size;
    return fs.readdirSync(p).reduce((a, f) => a + sizeOf(path.join(p, f)), 0);
  } catch { return 0; }
}

function remove(p: string, out: Freed) {
  const bytes = sizeOf(p);
  try { fs.rmSync(p, { recursive: true, force: true }); out.files++; out.bytes += bytes; } catch (e) { console.error('[keep] could not remove', p, e); }
}

/** the newest `keep` files of a folder stay (by modification time; folders in it are never touched), the older ones go */
export function keepNewest(dir: string, keep: number, match: (name: string) => boolean = () => true): Freed {
  const out = none();
  if (!(keep > 0) || !fs.existsSync(dir)) return out;
  const all = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && match(e.name))
    .map((e) => ({ f: path.join(dir, e.name), t: fs.statSync(path.join(dir, e.name)).mtimeMs })).sort((a, b) => a.t - b.t);
  for (const o of all.slice(0, Math.max(0, all.length - keep))) remove(o.f, out);
  return out;
}

/** what is in a folder (files and folders) that went in more than `days` ago (0: kept forever). A move into the folder
 *  changes the status time (ctime), not the modification time: that is when it was deleted. */
export function dropOlderThan(dir: string, days: number): Freed {
  const out = none();
  if (!(days > 0) || !fs.existsSync(dir)) return out;
  const before = Date.now() - days * DAY;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    try { if (fs.lstatSync(p).ctimeMs < before) remove(p, out); } catch { /* gone meanwhile */ }
  }
  return out;
}

/** the lines of a .jsonl file older than `days` (0: kept forever); a line whose time is unknown stays */
export function trimJsonl(file: string, days: number, timeOf: (row: any) => unknown): Freed {
  const out = none();
  if (!(days > 0) || !fs.existsSync(file)) return out;
  const before = Date.now() - days * DAY;
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n').filter(Boolean);
  const keep = lines.filter((l) => {
    try { const t = Number(timeOf(JSON.parse(l))); return !(Number.isFinite(t) && t > 0 && t < before); } catch { return true; }
  });
  if (keep.length === lines.length) return out;
  const next = keep.length ? `${keep.join('\n')}\n` : '';
  fs.writeFileSync(file + '.tmp', next);
  fs.renameSync(file + '.tmp', file);
  return { files: 0, bytes: Buffer.byteLength(text) - Buffer.byteLength(next) };
}

/**
 * The newest `keep` automatic snapshots of a history scope's folder stay (0: all). Never a named one (source 'manual'),
 * a starred one, or one another snapshot was made from (the graph stays whole).
 */
export function keepAutosaves(dir: string, keep: number): Freed {
  const out = none();
  if (!(keep > 0) || !fs.existsSync(dir)) return out;
  const snaps = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
    try { const v = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); return [{ f: path.join(dir, f), id: String(v.id ?? ''), at: String(v.at ?? ''), source: v.source, starred: !!v.starred, parent: v.parent }]; } catch { return []; }
  });
  const parents = new Set(snaps.map((s) => s.parent).filter(Boolean));
  const auto = snaps.filter((s) => s.source === 'auto').sort((a, b) => a.at.localeCompare(b.at));
  for (const s of auto.slice(0, Math.max(0, auto.length - keep))) if (!s.starred && !parents.has(s.id)) remove(s.f, out);
  return out;
}

/** the folders of a project that hold history snapshots: history/<scope>/ and the lyric sheet's lyrics/versions/ */
function snapshotDirs(project: string): string[] {
  const h = path.join(project, 'history');
  const dirs = fs.existsSync(h) ? fs.readdirSync(h, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(h, e.name)) : [];
  return [...dirs, path.join(project, 'lyrics', 'versions')];
}

// ---- the limits, by what they keep ----------------------------------------------------------------------------------

export const projectBackupsDir = (project: string) => path.join(project, BACKUP_DIR, 'project');
export const keepProjectBackups = (project: string) => keepNewest(projectBackupsDir(project), setting('keep.projectBackups', project), (f) => /^project-.*\.json$/.test(f));
export const keepBoardBackups = (project: string) => keepNewest(path.join(project, BACKUP_DIR, 'boards'), setting('keep.boardBackups', project));
export const keepScriptBackups = (project: string) => keepNewest(path.join(project, BACKUP_DIR, 'scripts'), setting('keep.scriptBackups', project));
export const dropDeleted = (project: string) => {
  const days = setting('keep.deletedDays', project);
  return add(dropOlderThan(path.join(project, BACKUP_DIR, 'boards', 'deleted'), days), dropOlderThan(path.join(project, BACKUP_DIR, 'scripts', 'deleted'), days));
};
export const dropAiLog = (project: string) => dropOlderThan(path.join(project, WORK_DIR, 'ai-log'), setting('keep.aiLogDays', project));
export const jobsHistoryFile = (project: string) => path.join(project, WORK_DIR, 'jobs-history.jsonl');
export const genHistoryFile = (project: string) => path.join(project, WORK_DIR, 'gen-history.jsonl');
export const trimJobsHistory = (project: string) => trimJsonl(jobsHistoryFile(project), setting('keep.historyDays', project), (r) => r?.finishedAt ?? r?.queuedAt);
export const trimGenHistory = (project: string) => trimJsonl(genHistoryFile(project), setting('keep.historyDays', project), (r) => r?.endedAt ?? r?.at);

// at most once an hour per project and kind (listing a folder of AI runs or reading a history file at every write is not free)
const G = globalThis as { __mvKeepAt?: Map<string, number> };
const lastAt = (G.__mvKeepAt ??= new Map());
/** run `fn` for a project unless it ran in the last hour; errors are logged, never thrown (a save must not fail over it) */
export function hourly(project: string, kind: string, fn: (project: string) => unknown, everyMs = 3600 * 1000) {
  const k = `${project}|${kind}`;
  if (Date.now() - (lastAt.get(k) ?? 0) < everyMs) return;
  lastAt.set(k, Date.now());
  try { fn(project); } catch (e) { console.error(`[keep] ${kind}`, e); }
}
/** the same, every time (cheap ones: a folder listed) */
export function always(project: string, kind: string, fn: (project: string) => unknown) {
  try { fn(project); } catch (e) { console.error(`[keep] ${kind}`, e); }
}

/** every limit at once (Settings → Project → Storage → Clean now): what went, by kind */
export function cleanProject(project: string): { freed: Freed; parts: { label: string; files: number; bytes: number }[] } {
  const parts: { label: string; files: number; bytes: number }[] = [];
  const run = (label: string, fn: () => Freed) => {
    try { const f = fn(); if (f.files || f.bytes) parts.push({ label, ...f }); } catch (e) { console.error(`[keep] ${label}`, e); }
  };
  run('Project backups', () => keepProjectBackups(project));
  run('Board backups', () => keepBoardBackups(project));
  run('Script backups', () => keepScriptBackups(project));
  run('Automatic snapshots', () => snapshotDirs(project).reduce((a, d) => add(a, keepAutosaves(d, setting('keep.autosaves', project))), none()));
  run('Deleted boards and scripts', () => dropDeleted(project));
  run('AI log', () => dropAiLog(project));
  run('Job history', () => trimJobsHistory(project));
  run('Generation history', () => trimGenHistory(project));
  const freed = parts.reduce((a, p) => add(a, p), none());
  return { freed, parts };
}
