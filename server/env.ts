// .env files: phantasma/.env for every project, <project>/.env for that project only.
//
// One server runs every project, so a project's .env must never go into process.env (it used to: the first project
// opened set the keys for every project opened after it). env(name) looks a variable up for the project the current
// request or job belongs to (server/context.ts):
//   the shell phantasma was started in  →  <project>/.env  →  phantasma/.env
// The files are read again when they change: no restart needed. Child processes get the same view: childEnv()
// (server/settings.ts) puts the project's variables into their environment.
import fs from 'node:fs';
import path from 'node:path';
import { currentProject } from './context';

/** the variables a .env file sets, in order (null: no such file) */
export function readEnvFile(file: string): Map<string, string> | null {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!out.has(m[1])) out.set(m[1], v); // a name set twice: the first one counts, as it always did
  }
  return out;
}

// kept across vite's re-imports of the server modules (one process)
const G = globalThis as { __mvEnv?: { shell: Set<string>; root: string; files: Map<string, { mtime: number; vars: Map<string, string> }> } };
/** `shell`: the names set before any .env was read — they win over every file */
const S = (G.__mvEnv ??= { shell: new Set(Object.keys(process.env)), root: '', files: new Map() });

/** a .env file's variables, read again when it changes (an empty map when there is none) */
function fileVars(file: string): Map<string, string> {
  let mtime = -1;
  try { mtime = fs.statSync(file).mtimeMs; } catch { /* none */ }
  const c = S.files.get(file);
  if (c && c.mtime === mtime) return c.vars;
  const vars = (mtime >= 0 && readEnvFile(file)) || new Map<string, string>();
  S.files.set(file, { mtime, vars });
  return vars;
}

/**
 * phantasma's own .env: its variables also go into process.env (for code and programs that read it directly), as
 * before. Call once when the server starts. A project's .env is never loaded this way: see env().
 */
export function loadEnv(root: string) {
  S.root = root;
  for (const [k, v] of fileVars(path.join(root, '.env'))) if (!S.shell.has(k) && process.env[k] === undefined) process.env[k] = v;
}

/** where a variable comes from, for the current project */
export function envSource(name: string, dir = currentProject()?.dir): 'shell' | 'project' | 'app' | undefined {
  if (S.shell.has(name)) return 'shell';
  if (dir && fileVars(path.join(dir, '.env')).has(name)) return 'project';
  if (S.root && fileVars(path.join(S.root, '.env')).has(name)) return 'app';
  return process.env[name] !== undefined ? 'shell' : undefined;
}

/** a variable for the current project (or `dir`'s): the shell's, else the project's .env, else phantasma/.env */
export function env(name: string, dir = currentProject()?.dir): string | undefined {
  if (S.shell.has(name)) return process.env[name];
  if (dir) { const v = fileVars(path.join(dir, '.env')).get(name); if (v !== undefined) return v; }
  if (S.root) { const v = fileVars(path.join(S.root, '.env')).get(name); if (v !== undefined) return v; }
  return process.env[name];
}

/** the variables of a project's .env that a child process should see (the shell's still win) */
export function projectEnv(dir = currentProject()?.dir): Record<string, string> {
  const out: Record<string, string> = {};
  if (!dir) return out;
  for (const [k, v] of fileVars(path.join(dir, '.env'))) if (!S.shell.has(k)) out[k] = v;
  return out;
}

/** phantasma's folder (where its .env is), once the server started */
export const envRoot = () => S.root;
