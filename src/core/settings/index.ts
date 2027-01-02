// Every setting phantasma has, and how a value is found. Browser-free (server, editor, render page).
//   value = what is stored (app file or the project's phantasma.json) → else its .env variable (server) → else the default
// Reading one: server `setting(key)` (server/settings.ts), editor `getSetting(key)` / `useSetting(key)` (src/editor/settings.ts).
// Adding one: an entry in the file of its page (general, project, ai, playback, machine, stages): the page shows it.
import { clean, type PageId, type SettingDef } from './types';
import { general, newProject } from './general';
import { projectAudio, projectLyrics, projectGeneration, projectStorage, projectVc } from './project';
import { aiModels, aiGeneration, aiAgents } from './ai';
import { playbackPreview, playbackRender, playbackAudio } from './playback';
import { machineTools, machinePython, machinePerformance } from './machine';
import { stagesEdit, stagesPlan, stagesDaw, stages3d, stagesTracking, stagesAnalyzers, server } from './stages';

export * from './types';
export { LLM_SCREENS } from './ai';
export { TOOLS, VENVS, type Tool, type Venv } from './machine';

export const SETTINGS = {
  ...general, ...newProject,
  ...projectAudio, ...projectLyrics, ...projectGeneration, ...projectStorage, ...projectVc,
  ...aiModels, ...aiGeneration, ...aiAgents,
  ...playbackPreview, ...playbackRender, ...playbackAudio,
  ...machineTools, ...machinePython, ...machinePerformance,
  ...stagesEdit, ...stagesPlan, ...stagesDaw, ...stages3d, ...stagesTracking, ...stagesAnalyzers, ...server,
};

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = (typeof SETTINGS)[K]['def'];
/** stored values: only the keys that were set (an unknown key is kept on disk but never read) */
export type SettingValues = Partial<Record<string, unknown>>;

export const isSetting = (k: string): k is SettingKey => Object.prototype.hasOwnProperty.call(SETTINGS, k);
export const defOf = (k: SettingKey): SettingDef => SETTINGS[k] as SettingDef;

/**
 * A setting's value from the stored values of its scope (app or project) and the environment fallbacks.
 * Unknown or broken stored values give the default (clean()).
 */
export function resolveSetting<K extends SettingKey>(k: K, stored: { app?: SettingValues; project?: SettingValues; env?: SettingValues }): SettingValue<K> {
  const d = defOf(k);
  const own = d.scope === 'project' ? stored.project : stored.app;
  const v = own?.[k];
  if (v !== undefined && v !== null) return clean(d, v) as SettingValue<K>;
  const e = stored.env?.[k];
  if (e !== undefined) return clean(d, e) as SettingValue<K>;
  return d.def as SettingValue<K>;
}

/** an .env variable's text as a setting's value (lists: comma separated) */
export function envValue(d: SettingDef, text: string): unknown {
  if (d.kind === 'list') return text.split(',').map((x) => x.trim()).filter(Boolean);
  if (d.kind === 'number') return Number(text);
  if (d.kind === 'bool') return !/^(0|false|no|off)$/i.test(text.trim());
  return text;
}

/** the settings of a page, in their order, by group */
export function settingsOf(p: PageId): { key: SettingKey; def: SettingDef }[] {
  return (Object.keys(SETTINGS) as SettingKey[]).filter((k) => SETTINGS[k].page === p).map((key) => ({ key, def: defOf(key) }));
}

/** keep only known keys with values of the right shape, dropping defaults (what is written to a file) */
export function storedOnly(values: SettingValues, scope: 'app' | 'project'): SettingValues {
  const out: SettingValues = {};
  for (const [k, v] of Object.entries(values)) {
    if (!isSetting(k)) { out[k] = v; continue; } // someone else's (a newer phantasma): kept as it is
    const d = defOf(k);
    if (d.scope !== scope || v === undefined || v === null) continue;
    out[k] = clean(d, v);
  }
  return out;
}
