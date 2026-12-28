// Settings for phantasma's node scripts (definitions: src/core/settings). Started by the server, a script gets every
// value in MV_SETTINGS (server/settings.ts childEnv); run by hand, it reads the app settings file
// ($PHANTASMA_HOME/settings.json) and the project's phantasma.json → settings. Else the default given here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
let fromServer;
try { fromServer = process.env.MV_SETTINGS ? JSON.parse(process.env.MV_SETTINGS) : null; } catch { fromServer = null; }

/** the app settings file (phantasma's home for this user) */
export const appSettingsFile = () => path.join(process.env.PHANTASMA_HOME || path.join(os.homedir(), '.phantasma'), 'settings.json');

/** a setting's value; `projectDir`: also look in that project's own settings (run by hand) */
export function setting(key, def, projectDir) {
  const ok = (v) => v !== undefined && v !== null && (typeof v === typeof def || def === undefined) && Array.isArray(v) === Array.isArray(def);
  if (fromServer && ok(fromServer[key])) return fromServer[key];
  if (projectDir) {
    const p = readJson(path.join(projectDir, 'phantasma.json')) ?? readJson(path.join(projectDir, 'mv.project.json'));
    if (ok(p?.settings?.[key])) return p.settings[key];
  }
  const app = readJson(appSettingsFile())?.values;
  if (ok(app?.[key])) return app[key];
  return def;
}

/** the program to run for a tool (ffmpeg, ffprobe, python, chrome…): its setting, else `found`, else the bare name */
export const tool = (name, found) => String(setting(`tool.${name}`, '') || '').trim() || found || name;
