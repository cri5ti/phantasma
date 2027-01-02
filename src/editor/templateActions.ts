// Clip templates in the editor (core/templates.ts has the model and the rule that keeps clips and templates together):
// making and using them, opening one for editing, and what is read-only on a clip that uses one.
import type { Draft } from 'immer';
import { uid } from '../core/project';
import { clipsUsing, fitsTemplate, setsParam, setsPicture, setsSound, templateFrom, templateOf, templatesOf } from '../core/templates';
import { containerOf, type Container } from '../core/timeline';
import type { ClipTemplate, Layer, Project } from '../core/types';
import { onTemplateBlock, store, outNow } from './store';
import { toast } from './toast';

const cur = (p: Project) => containerOf(p, store.state.comp);
const clips = (n: number) => `${n} clip${n === 1 ? '' : 's'}`;

/** the project's templates that this clip can use, by name */
export const templatesFor = (l: Layer): ClipTemplate[] =>
  templatesOf(store.state.project).filter((t) => fitsTemplate(t, l)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
export const useCount = (id: string) => clipsUsing(store.state.project, id).length;

/** a template of this clip's settings, which the clip uses from then on; returns its id */
export function createTemplate(clip: string, name: string): string | null {
  const p = store.state.project, l = cur(p).layers.find((x) => x.id === clip);
  if (!l || !name.trim()) return null;
  const t = templateFrom(l, uid('tp'), name.trim(), outNow().fps);
  store.edit((d) => {
    if (!Array.isArray(d.templates)) d.templates = [];
    d.templates.push(t as Draft<ClipTemplate>);
    const x = cur(d as Project).layers.find((q) => q.id === clip);
    if (x) x.tpl = { id: t.id, at: x.start };
  });
  store.set({ tplEdit: null, ...CLOSED });
  return t.id;
}

/** what is open on the player to change a clip's settings, closed: they are read-only from now on */
const CLOSED = { trackEdit: null, screenEdit: null, keyView: null, maskEdit: false, maskDraw: null };

/** these clips take their settings from the template (the ones it isn't for are left alone); returns how many do */
export function applyTemplate(ids: string[], id: string): number {
  const t = templatesOf(store.state.project).find((x) => x.id === id);
  if (!t) return 0;
  let n = 0;
  store.edit((d) => {
    for (const l of (cur(d as Project) as Draft<Container>).layers) {
      if (!ids.includes(l.id) || !fitsTemplate(t, l)) continue;
      l.tpl = { id, at: l.start };
      n++;
    }
  }, { label: `Use template ‘${t.name}’` });
  store.set({ tplEdit: null, ...CLOSED });
  return n;
}

/** the clips keep the settings they have, as their own */
export function detachTemplate(ids: string[]) {
  store.edit((d) => { for (const l of cur(d as Project).layers) if (ids.includes(l.id)) delete l.tpl; }, { label: 'Detach from the template' });
}

export function renameTemplate(id: string, name: string) {
  if (name.trim()) store.edit((d) => { const t = templatesOf(d as Project).find((x) => x.id === id); if (t) t.name = name.trim(); });
}

/** the template goes; the clips that used it keep the settings they have */
export function deleteTemplate(id: string) {
  store.edit((d) => {
    if (Array.isArray(d.templates)) d.templates = d.templates.filter((t) => t?.id !== id);
    if (!d.templates?.length) delete d.templates;
    for (const c of [d, ...(d.comps ?? [])]) for (const l of c.layers) if (l.tpl?.id === id) delete l.tpl;
  });
}

/** open the template for editing on this clip: the panel is live again, and what changes, changes on every clip that uses it */
export function editTemplate(clip: string) {
  const s = store.state, t = templateOf(s.project, cur(s.project).layers.find((l) => l.id === clip));
  if (t) store.set({ sel: { ...(s.sel.layerId === clip ? s.sel : {}), layerId: clip, layerIds: undefined }, tplEdit: { tpl: t.id, clip } });
}
export const doneEditing = () => store.set({ tplEdit: null, ...CLOSED });

/** run edits that may go through to the templates of the clips they touch (what a template's own effect worked out) */
export function throughTemplate(fn: () => void) {
  const was = store.throughTemplates;
  store.throughTemplates = true;
  try { fn(); } finally { store.throughTemplates = was; }
}

// ---- what is read-only -----------------------------------------------------------------------------------------------

/** the template that keeps this clip's settings from being changed (none while that template is open for editing) */
export function lockedBy(l: Layer | undefined): ClipTemplate | undefined {
  const t = templateOf(store.state.project, l);
  return t && store.state.tplEdit?.tpl !== t.id ? t : undefined;
}

/** is this keyframe path of the clip ("p.x", "m.<mask>.y", "e.<effect>.z", "s.<sound effect>.w") its template's? */
export function pathLocked(l: Layer, path: string): boolean {
  const t = lockedBy(l);
  if (!t) return false;
  return path.startsWith('p.') ? setsParam(t, l, path.slice(2)) : path.startsWith('s.') ? setsSound(t, l) : setsPicture(t, l);
}

/** …and this row of the properties panel ("p.x", "l.blend", "m0.feather", "fx.color.gSat", "sfx.eq.0.gain")? */
export function rowLocked(t: ClipTemplate, l: Layer, id: string): boolean {
  if (/^[la]\.fade(In|Out)$/.test(id)) return true;
  if (id === 'l.blend' || id === 'l.clipBelow' || /^(m\d+|fx)\./.test(id)) return setsPicture(t, l);
  if (id === 'l.soundGain' || id === 'a.gain' || id.startsWith('sfx.')) return setsSound(t, l);
  return id.startsWith('p.') && setsParam(t, l, id.slice(2).replace(/#\d+$/, ''));
}

// said after whatever the edit itself says ("Pasted 3 effects"), which isn't what happened to these clips
let said = 0;
onTemplateBlock.run = (ls) => {
  if (store.actor) return; // (an agent is told in its answer)
  clearTimeout(said);
  const names = [...new Set(ls.map((l) => templateOf(store.state.project, l)?.name ?? ''))].filter(Boolean);
  said = window.setTimeout(() => toast(`⚠ ${ls.length === 1 ? `“${ls[0].name}”` : clips(ls.length)} left as ${ls.length === 1 ? 'it was' : 'they were'}: set by the template ${names.map((n) => `“${n}”`).join(', ')}. Edit the template to change it`), 0);
};
