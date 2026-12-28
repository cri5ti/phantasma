// Editing the effects of clips (the Inspector's Effects section and the timeline's clip menu).
import type { Draft } from 'immer';
import { effectsOf, isPrecomposed } from '../core/effects';
import { uid } from '../core/project';
import { containerOf, type Container } from '../core/timeline';
import type { Effect, Layer, Prim } from '../core/types';
import { GRADE_PRESETS } from '../comp/common';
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

/** give these clips a look: their Color and Tones effects take its values (added where missing) */
export function applyLook(ids: string[], name: string) {
  const look = GRADE_PRESETS[name];
  if (!look) return;
  editClips(ids, (list) => {
    for (const type of ['color', 'tones']) {
      const keys = new Set(EFFECTS.find((d) => d.type === type)!.params.map((d) => d.key));
      const values = Object.fromEntries(Object.entries(look).filter(([k]) => keys.has(k)));
      const e = list.find((x) => x?.type === type);
      if (e) { e.params = values; e.enabled = true; }
      else if (Object.keys(values).length) list.push(newEffect(type, values) as Draft<Effect>);
    }
  });
  reveal();
}

/** give these clips a matched grade: their Channels and Color effects take these settings (added where missing; their other settings are reset) */
export function setGrade(ids: string[], grade: { channels: Record<string, number>; color: Record<string, number> }) {
  editClips(ids, (list) => {
    for (const [type, values] of [['channels', grade.channels], ['color', grade.color]] as const) {
      const e = list.find((x) => x?.type === type);
      if (e) { e.params = { ...values }; e.enabled = true; }
      else if (Object.keys(values).length) list.push(newEffect(type, values) as Draft<Effect>);
    }
  });
  reveal();
}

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
