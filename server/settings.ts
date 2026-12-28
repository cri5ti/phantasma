// Settings on the server (definitions: src/core/settings).
//   app      $PHANTASMA_HOME/settings.json (default ~/.phantasma) → { values: { key: value } }, written by PUT /api/settings
//   project  <project>/phantasma.json → settings, written by the editor (its autosave); read here from disk
// setting(key) answers for the project of the current request or job (server/context.ts). Child processes get every
// value as JSON in MV_SETTINGS, and the environment the Python scripts read (childEnv).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { currentProject } from './context';
import { env, projectEnv } from './env';
import { projectFileIn } from './layout';
import {
  SETTINGS, defOf, envValue, isSetting, resolveSetting, storedOnly,
  type SettingKey, type SettingValue, type SettingValues, type Tool, type Venv,
} from '../src/core/settings';

/** phantasma's home for this user: global skills, app settings ($PHANTASMA_HOME, a shell variable only) */
export const phantasmaHome = () => process.env.PHANTASMA_HOME || path.join(os.homedir(), '.phantasma');
export const appSettingsFile = () => path.join(phantasmaHome(), 'settings.json');

// files read again when they change; kept across vite's re-imports of the server modules
const G = globalThis as { __mvSettings?: Map<string, { mtime: number; values: SettingValues }> };
const files = (G.__mvSettings ??= new Map());

function readValues(file: string, pick: (j: any) => unknown): SettingValues {
  let mtime = -1;
  try { mtime = fs.statSync(file).mtimeMs; } catch { /* none */ }
  const c = files.get(file);
  if (c && c.mtime === mtime) return c.values;
  let values: SettingValues = {};
  if (mtime >= 0) {
    try {
      const v = pick(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (v && typeof v === 'object' && !Array.isArray(v)) values = v as SettingValues;
    } catch { /* a broken file: the defaults (never a crash) */ }
  }
  files.set(file, { mtime, values });
  return values;
}

/** the app settings that are set (this computer, every project) */
export const appValues = (): SettingValues => readValues(appSettingsFile(), (j) => j?.values);

/** a project's settings that are set (its phantasma.json → settings) */
export const projectValues = (dir: string): SettingValues => readValues(projectFileIn(dir), (j) => j?.settings);

/** the .env variables some settings fall back to, for a project */
export function envFallbacks(dir = currentProject()?.dir): SettingValues {
  const out: SettingValues = {};
  for (const k of Object.keys(SETTINGS) as SettingKey[]) {
    const d = defOf(k);
    if (!d.env) continue;
    const v = env(d.env, dir) ?? (k === 'ai.openaiModels' ? env('MV_OPENAI_MODEL', dir) : undefined);
    if (v !== undefined && v !== '') out[k] = envValue(d, v);
  }
  return out;
}

/** a setting's value for the current project (or `dir`'s) */
export function setting<K extends SettingKey>(k: K, dir = currentProject()?.dir): SettingValue<K> {
  const d = defOf(k);
  return resolveSetting(k, {
    app: appValues(),
    project: d.scope === 'project' && dir ? projectValues(dir) : undefined,
    env: d.env ? envFallbacks(dir) : undefined,
  });
}

/** every setting's value, for a project (what child processes get in MV_SETTINGS) */
export function allSettings(dir = currentProject()?.dir): Record<SettingKey, unknown> {
  const stored = { app: appValues(), project: dir ? projectValues(dir) : undefined, env: envFallbacks(dir) };
  const out = {} as Record<SettingKey, unknown>;
  for (const k of Object.keys(SETTINGS) as SettingKey[]) out[k] = resolveSetting(k, stored);
  return out;
}

/** change app settings: `set` values, `reset` keys back to their defaults. Returns what is stored now */
export function writeAppValues(set: SettingValues = {}, reset: string[] = []): SettingValues {
  const next: SettingValues = { ...appValues() };
  for (const [k, v] of Object.entries(set)) {
    if (!isSetting(k) || defOf(k).scope !== 'app') throw Object.assign(new Error(`not an app setting: ${k}`), { code: 400 });
    next[k] = v;
  }
  for (const k of reset) delete next[k];
  const values = storedOnly(next, 'app');
  const file = appSettingsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, values }, null, 1));
  fs.renameSync(tmp, file);
  files.delete(file);
  for (const l of listeners) { try { l(); } catch { /* a listener's problem is not the save's */ } }
  return values;
}

const listeners = new Set<() => void>();
/** told when the app settings were changed through the API (cached clients and the like start over) */
export const onAppSettings = (f: () => void) => { listeners.add(f); return () => void listeners.delete(f); };

// ---- programs and environments --------------------------------------------------------------------------------

/** the program to run for a tool: its setting, else `found()` (the usual places), else the bare name (the PATH) */
export function tool(name: Tool, found?: () => string | null | undefined): string {
  const set = String(setting(`tool.${name}` as SettingKey) ?? '').trim();
  return set || found?.() || name;
}

/** a Python environment's folder: its setting, else <phantasma>/.venv-<name> */
export function venvDir(root: string, name: Venv): string {
  const set = String(setting(`venv.${name}` as SettingKey) ?? '').trim();
  return set ? path.resolve(set.replace(/^~(?=$|\/)/, os.homedir())) : path.join(root, `.venv-${name}`);
}

/** the python of a Python environment (bin/python, Scripts/python.exe on Windows) */
export function venvPython(root: string, name: Venv): string {
  const dir = venvDir(root, name);
  return process.platform === 'win32' ? path.join(dir, 'Scripts', 'python.exe') : path.join(dir, 'bin', 'python');
}

/** where phantasma keeps its own downloaded models (face landmarker, LaMa, UFM…) */
export function modelCache(): string {
  const dir = String(setting('models.dir') ?? '').trim();
  return dir ? path.join(path.resolve(dir.replace(/^~(?=$|\/)/, os.homedir())), 'mvgen') : path.join(os.homedir(), '.cache', 'mvgen');
}

/**
 * The environment for a child process of the current project: phantasma's, the project's .env on top (the shell's
 * variables still win), every setting as JSON in MV_SETTINGS, and what the Python scripts read: MV_DEVICE,
 * MV_PRECISION, MVGEN_CACHE, HF_HOME / TORCH_HOME (when a model folder is set), HF_ENDPOINT. `extra` last.
 */
export function childEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...process.env, ...projectEnv() };
  const all = allSettings();
  out.MV_SETTINGS = JSON.stringify(all);
  out.MV_DEVICE = String(all['models.device']);
  out.MV_PRECISION = String(all['models.precision']);
  out.MVGEN_CACHE = modelCache();
  const dir = String(all['models.dir'] ?? '').trim();
  if (dir) {
    const d = path.resolve(dir.replace(/^~(?=$|\/)/, os.homedir()));
    out.HF_HOME ??= path.join(d, 'huggingface');
    out.TORCH_HOME ??= path.join(d, 'torch');
  }
  const hf = String(all['models.hfEndpoint'] ?? '').trim();
  if (hf) out.HF_ENDPOINT = hf;
  for (const [k, v] of Object.entries(extra)) if (v === undefined) delete out[k]; else out[k] = v;
  return out;
}

// ---- the API ----------------------------------------------------------------------------------------------------

type Send = (res: any, code: number, body: unknown) => void;

/** what the editor needs: the app values, the .env fallbacks of this project, where the file is */
export function settingsState() {
  return { file: appSettingsFile(), home: phantasmaHome(), values: appValues(), env: envFallbacks() };
}

/**
 * GET /api/settings → settingsState();  PUT /api/settings { set?: {key: value}, reset?: [key] } → settingsState().
 * Mounted on the server (/api/settings) and on each project (/p/<name>/api/settings: the .env fallbacks are that project's).
 */
export async function settingsHttp(req: any, res: any, body: () => Promise<any>, send: Send): Promise<boolean> {
  if (req.method === 'GET') { send(res, 200, settingsState()); return true; }
  if (req.method === 'PUT' || req.method === 'POST') {
    const b = (await body()) ?? {};
    try {
      writeAppValues(b.set && typeof b.set === 'object' ? b.set : {}, Array.isArray(b.reset) ? b.reset.map(String) : []);
      send(res, 200, settingsState());
    } catch (e: any) { send(res, e?.code === 400 ? 400 : 500, { error: String(e?.message ?? e) }); }
    return true;
  }
  return false;
}
