// Settings in the editor (definitions: src/core/settings; on the server: server/settings.ts).
//   getSetting(key)        the value now (outside React: actions, renderers, workers' hosts)
//   useSetting(key)        the value, re-rendering when it changes
//   setSetting(key, v)     app settings: saved to ~/.phantasma/settings.json (PUT api/settings, batched)
//                          project settings: into the project (phantasma.json → settings) with the autosave, not an undo step
//   resetSetting(key)      back to the default
// App settings are fetched before the store is made (main.tsx: loadSettings) and again when the tab comes back into
// focus (another tab, or an agent, may have changed them). Until then (and in pages without a project) the defaults hold.
import { useSyncExternalStore } from 'react';
import { defOf, isSetting, resolveSetting, type SettingKey, type SettingValue, type SettingValues } from '../core/settings';
import { store } from './store';

let app: SettingValues = {};
let envFallback: SettingValues = {};
let file = '';
let loaded = false;
const subs = new Set<() => void>();
const bump = () => subs.forEach((f) => f());

/** fetch the app settings (relative to the page: the project's api/settings, which also knows its .env fallbacks) */
export async function loadSettings(url = 'api/settings'): Promise<void> {
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${r.status}`);
    const j = await r.json();
    app = j.values && typeof j.values === 'object' ? j.values : {};
    envFallback = j.env && typeof j.env === 'object' ? j.env : {};
    file = String(j.file ?? '');
    loaded = true;
    bump();
  } catch (e) { console.warn('settings: using the defaults', e); }
  if (!focusHooked && typeof window !== 'undefined') {
    focusHooked = true;
    window.addEventListener('focus', () => { if (!pending) void loadSettings(url); });
  }
}
let focusHooked = false;

/** where the app settings are kept (for the dialog) */
export const settingsFile = () => file;
export const settingsLoaded = () => loaded;

/** pages without the editor's store (the render page) say where their project's settings are */
let projectSource: (() => SettingValues | undefined) | null = null;
export const setProjectSettingsSource = (f: () => SettingValues | undefined) => { projectSource = f; };
const projectValues = (): SettingValues | undefined => (store as typeof store | undefined)?.state.project.settings ?? projectSource?.();

/**
 * a setting's value now. The same value object while what it comes from is unchanged: resolving cleans lists and
 * objects into new ones, and useSyncExternalStore loops forever on a snapshot that is new at every read
 */
const resolved = new Map<string, { own: unknown; env: unknown; out: unknown }>();
export function getSetting<K extends SettingKey>(k: K): SettingValue<K> {
  const project = projectValues();
  const own = (defOf(k)?.scope === 'project' ? project : app)?.[k];
  const env = envFallback[k];
  const c = resolved.get(k);
  if (c && c.own === own && c.env === env) return c.out as SettingValue<K>;
  const out = resolveSetting(k, { app, project, env: envFallback });
  resolved.set(k, { own, env, out });
  return out;
}

/** is it set (not the default)? and from where: 'set' (stored), 'env' (.env fallback), undefined (default) */
export function settingSource(k: SettingKey): 'set' | 'env' | undefined {
  const d = defOf(k);
  const own = d.scope === 'project' ? projectValues() : app;
  if (own?.[k] !== undefined && own?.[k] !== null) return 'set';
  return envFallback[k] !== undefined ? 'env' : undefined;
}

const subscribe = (f: () => void) => {
  subs.add(f);
  const s = store as typeof store | undefined;
  const off = s ? s.subscribe(f) : undefined;
  return () => { subs.delete(f); off?.(); };
};

/** a setting's value, re-rendering the component when it changes */
export function useSetting<K extends SettingKey>(k: K): SettingValue<K> {
  return useSyncExternalStore(subscribe, () => getSetting(k), () => getSetting(k));
}

/** follow app settings changes outside React (returns the unsubscribe) */
export const onSettings = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

// app writes, batched: a slider drag sends one request at the end
let pending: { set: SettingValues; reset: Set<string> } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
function flush() {
  timer = null;
  const p = pending;
  pending = null;
  if (!p) return;
  void fetch('api/settings', { method: 'PUT', body: JSON.stringify({ set: p.set, reset: [...p.reset] }) })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status}`))))
    .then((j) => { if (!pending && j?.values) { app = j.values; bump(); } })
    .catch((e) => console.error('settings: not saved', e));
}

/** change a setting (the default value resets it: the file keeps only what differs) */
export function setSetting<K extends SettingKey>(k: K, v: SettingValue<K>): void {
  if (!isSetting(k)) return;
  const d = defOf(k);
  const reset = same(v, d.def) && envFallback[k] === undefined;
  if (d.scope === 'project') {
    const s = store as typeof store | undefined;
    if (!s) return;
    s.amend((p) => {
      if (reset) { if (p.settings) delete p.settings[k]; if (p.settings && !Object.keys(p.settings).length) delete p.settings; }
      else (p.settings ??= {})[k] = v as never;
    });
    return;
  }
  app = { ...app };
  pending ??= { set: {}, reset: new Set() };
  if (reset) { delete app[k]; delete pending.set[k]; pending.reset.add(k); }
  else { app[k] = v; pending.set[k] = v; pending.reset.delete(k); }
  bump();
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, 300);
}

/** back to the default (or the .env value, for the few that fall back to one) */
export function resetSetting(k: SettingKey): void {
  const d = defOf(k);
  if (d.scope === 'project') {
    const s = store as typeof store | undefined;
    s?.amend((p) => { if (p.settings) delete p.settings[k]; if (p.settings && !Object.keys(p.settings).length) delete p.settings; });
    return;
  }
  app = { ...app };
  delete app[k];
  pending ??= { set: {}, reset: new Set() };
  delete pending.set[k];
  pending.reset.add(k);
  bump();
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, 300);
}

/**
 * Preferences this browser kept before they were settings (localStorage), taken over once: when the setting is still
 * unset, the old value becomes it; the old key is removed either way. Only app settings: a browser's old values
 * belong to no project in particular.
 */
const ADOPT: [string, SettingKey, (raw: string) => unknown][] = [
  ['mv.chime', 'ui.chime', (r) => r !== '0'],
  ['mv.pcache', 'cache.fill', (r) => r === '1'],
  ['mv.pcache.secs', 'cache.fillSecs', Number],
  ['mv.pcache.mem', 'cache.memGB', Number],
  ['mv.pcache.disk', 'cache.diskGB', Number],
  ['mv.play.mode', 'play.mode', (r) => r],
  ['mv.play.buffer', 'play.bufferSecs', Number],
  ['mv.flow.opts', 'flow.defaults', (r) => JSON.parse(r)],
  ['mv.gen', 'gen.bar', (r) => { const { gateway: _, ...rest } = JSON.parse(r); return rest; }],
  ['mv.imgsize', 'gen.localSize', (r) => r],
  ['mv.me.flowEngine', 'morph.engine', (r) => (r.startsWith('"') ? JSON.parse(r) : r)],
  ['mv.render.preset', 'render.preset', (r) => JSON.parse(r)],
  ['mv.render.codec', 'render.codec', (r) => JSON.parse(r)],
  ['mv.render.mbps', 'render.mbps', (r) => Number(JSON.parse(r)) || 0],
  ['mv.llm', 'ai.llm', (r) => { const j = JSON.parse(r); return j?.provider ? (j.model ? `${j.provider}:${j.model}` : String(j.provider)) : undefined; }],
];
export function adoptLocalPrefs(): void {
  if (!loaded) return; // never over a file we could not read
  // the Generate bar's gateways were inside mv.gen; they are their own settings now
  try {
    const gw = JSON.parse(localStorage.getItem('mv.gen') ?? '{}')?.gateway;
    for (const w of ['text', 'image', 'video'] as const) {
      const k = `gen.gateway.${w}` as const;
      if (typeof gw?.[w] === 'string' && gw[w] && settingSource(k) !== 'set') setSetting(k, gw[w]);
    }
  } catch { /* junk: dropped */ }
  for (const [ls, k, parse] of ADOPT) {
    let raw: string | null = null;
    try { raw = localStorage.getItem(ls); } catch { return; }
    if (raw === null) continue;
    if (settingSource(k) !== 'set') {
      try {
        const v = parse(raw);
        if (v !== undefined && v !== null && !(typeof v === 'number' && !Number.isFinite(v))) setSetting(k, v as never);
      } catch { /* junk: dropped */ }
    }
    try { localStorage.removeItem(ls); } catch { /* ignore */ }
  }
  // per-browser values that are project settings now (lyrics.language, script.pace*): each project starts from the default
  for (const ls of ['mv.lyrics.lang', 'mv.script.pace']) try { localStorage.removeItem(ls); } catch { /* ignore */ }
}
