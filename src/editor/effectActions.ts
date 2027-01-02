// Editing the effects of clips (the Inspector's Effects section and the timeline's clip menu).
import type { Draft } from 'immer';
import { effectsOf, isPrecomposed } from '../core/effects';
import { uid } from '../core/project';
import { containerOf, type Container } from '../core/timeline';
import type { Effect, Layer, Prim } from '../core/types';
import { GRADE_PARAMS, GRADE_PRESETS } from '../comp/common';
import { EFFECTS, type EffectDef } from '../comp/effects';
import { acceptsCadence } from '../comp/effects/cadence';
import { insp } from './insp';
import { store } from './store';
import { getSetting } from './settingsStore';

export const newEffect = (type: string, params: Record<string, Prim> = {}): Effect => ({ id: uid('fx'), type, enabled: true, params: type === 'track' ? { mode: 'pin', tScale: true, tRot: true, ...params } : params });
/** an effect added afresh (not pasted): a green screen starts on the key colour of Settings → Stages → Tracking (written into
 *  it, so changing the setting leaves the clips keyed before alone) */
export const addedEffect = (type: string, params: Record<string, Prim> = {}): Effect =>
  newEffect(type, type === 'key' ? { kColor: getSetting('chroma.color'), ...params } : params);

/** a composition has no pixels of its own to key or blur until it is precomposed: before that only colour effects and tracks work on it */
export const worksOn = (l: Pick<Layer, 'kind' | 'params'>, def: Pick<EffectDef, 'kind'>) =>
  def.kind === 'cadence' ? acceptsCadence(l) : l.kind !== 'comp' || isPrecomposed(l) || def.kind === 'color' || def.kind === 'track' || def.kind === 'screen';
const kindOf = (type: string) => EFFECTS.find((d) => d.type === type) ?? ({ kind: 'shader' } as const);

/** run `fn` on each of these clips of the open composition, with their effect list ready to change */
function editClips(ids: string[], fn: (list: Draft<Effect>[], l: Draft<Layer>) => void, merge?: string) {
  store.edit((p) => {
    for (const l of (containerOf(p, store.state.comp) as Draft<Container>).layers) {
      if (!ids.includes(l.id)) continue;
      if (!Array.isArray(l.effects)) l.effects = [];
      fn(l.effects, l);
      if (!l.effects!.length) delete l.effects;
    }
  }, merge);
}

const reveal = () => insp.setOpen('Effects', true);

export function addEffect(ids: string[], type: string) {
  editClips(ids, (list, l) => { if (worksOn(l, kindOf(type))) list.push(addedEffect(type) as Draft<Effect>); });
  reveal();
}

/** scroll the Properties panel to this effect's card, open, and light it up for a moment */
export function showEffect(fxId: string) {
  insp.set({ query: '', keyed: false }); // (a search could hide it)
  reveal();
  insp.setOpen(`fx:${fxId}`, true);
  let tries = 20; // (a new effect, or the panel itself, may not be drawn yet)
  const look = () => {
    const card = document.querySelector(`[data-fx="${CSS.escape(fxId)}"]`);
    if (!card) { if (tries--) requestAnimationFrame(look); return; }
    card.scrollIntoView({ block: 'start' });
    card.animate([{ boxShadow: '0 0 0 2px var(--accent-2)' }, { boxShadow: '0 0 0 2px transparent' }], 900);
  };
  requestAnimationFrame(look);
}

/** the clip's Color correction (the first that is on, else the first) */
export const colorOf = (l: Layer) => { const all = effectsOf(l).filter((e) => e.type === 'color'); return all.find((e) => e.enabled) ?? all[0]; };
/** go to the clip's Color correction; it gets one when it has none */
export function goToColor(id: string) {
  const clip = () => containerOf(store.state.project, store.state.comp).layers.find((l) => l.id === id);
  let l = clip();
  if (l && !colorOf(l)) { addEffect([id], 'color'); l = clip(); }
  const fx = l && colorOf(l);
  if (fx) showEffect(fx.id);
}

const groupKeys = (...groups: string[]) => new Set(GRADE_PARAMS.filter((d) => groups.includes(d.group!)).map((d) => d.key));

/** set a grade on these clips: their Color correction takes `values` (added where missing), keeping its settings of `keep` and resetting the rest.
 *  `fxId`: that one; absent: the first they have */
function putGrade(ids: string[], values: Record<string, number>, keep: Set<string>, fxId?: string) {
  editClips(ids, (list) => {
    const e = (fxId && list.find((x) => x?.id === fxId)) || list.find((x) => x?.type === 'color');
    if (!e) { if (Object.keys(values).length) list.push(newEffect('color', values) as Draft<Effect>); return; }
    e.params = { ...Object.fromEntries(Object.entries(e.params).filter(([k]) => keep.has(k))), ...values };
    e.enabled = true;
  });
  reveal();
}

/** give these clips a look, over their primary wheels (where a matched grade or a correction by hand sits) */
export function applyLook(ids: string[], name: string, fxId?: string) {
  const look = GRADE_PRESETS[name];
  if (look) putGrade(ids, look, groupKeys('Primary wheels'), fxId);
}

/** give these clips a matched grade: it replaces their balance and primary wheels; tones and log wheels stay */
export const setGrade = (ids: string[], values: Record<string, number>) => putGrade(ids, values, groupKeys('Tones', 'Log wheels'));

export function editEffect(layerId: string, fxId: string, fn: (e: Draft<Effect>) => void, merge?: string) {
  editClips([layerId], (list) => { const e = list.find((x) => x?.id === fxId); if (e) fn(e); }, merge);
}

export function removeEffects(layerId: string, fxIds: string[]) {
  const gone = new Set(fxIds);
  if (gone.has(store.state.keyView?.fx ?? '')) store.set({ keyView: null });
  editClips([layerId], (list) => { for (let i = list.length - 1; i >= 0; i--) if (gone.has(list[i]?.id)) list.splice(i, 1); });
}

export const removeEffect = (layerId: string, fxId: string) => removeEffects(layerId, [fxId]);

export function moveEffect(layerId: string, fxId: string, dir: -1 | 1) {
  editClips([layerId], (list) => {
    const i = list.findIndex((x) => x?.id === fxId), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    const [e] = list.splice(i, 1);
    list.splice(j, 0, e);
  });
}

/** replace the effects of other clips with copies of this clip's (keys and all) */
export function copyEffects(from: Layer, ids: string[]) {
  const src = effectsOf(from);
  editClips(ids, (list, l) => {
    list.splice(0, list.length, ...(JSON.parse(JSON.stringify(src.filter((e) => worksOn(l, kindOf(e.type))))) as Draft<Effect>[]));
  });
}
