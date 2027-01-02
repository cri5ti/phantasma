// Editing the effects of a sound: a timeline clip's own (sfx), an audio track's strip (tfx) or a DAW track's (dfx). One
// set of actions for all three, so the rack, the clipboard and the keys work the same everywhere.
import type { Draft } from 'immer';
import { newEffect } from '../core/daw';
import { uid } from '../core/project';
import { soundFxOf, type SoundScope } from '../core/soundFx';
import { containerOf, type Container } from '../core/timeline';
import type { DawEffect, DawFxType, Layer } from '../core/types';
import { editTrack } from './daw/state';
import { store } from './store';

/** whose effects: enough to find them again in an edit */
export interface SoundOwner { scope: SoundScope; id: string }

/** run `fn` on the owner's effect list */
export function editSoundFx(o: SoundOwner, fn: (list: Draft<DawEffect>[]) => void, merge?: string) {
  if (o.scope === 'dfx') return editTrack(o.id, (t) => fn(t.fx), merge);
  store.edit((p) => {
    const c = containerOf(p, store.state.comp) as Draft<Container>;
    if (o.scope === 'tfx') {
      const t = c.tracks.find((x) => x.id === o.id);
      if (!t) return;
      if (!Array.isArray(t.fx)) t.fx = [];
      fn(t.fx);
      if (!t.fx!.length) delete t.fx;
    } else {
      const l = c.layers.find((x) => x.id === o.id);
      if (l) onClip(l, fn);
    }
  }, merge);
}

/** run `fn` on a clip's own sound effects (inside an edit); a clip without sound has nowhere to put any */
export function onClip(l: Draft<Layer>, fn: (list: Draft<DawEffect>[]) => void): boolean {
  if (!l.sound) return false;
  if (!Array.isArray(l.sound.fx)) l.sound.fx = [];
  fn(l.sound.fx);
  if (!l.sound.fx!.length) delete l.sound.fx;
  return true;
}

export const editOne = (o: SoundOwner, id: string, fn: (f: Draft<DawEffect>) => void, merge?: string) =>
  editSoundFx(o, (list) => { const f = list.find((x) => x?.id === id); if (f) fn(f); }, merge);

export const addSoundFx = (owners: SoundOwner[], type: DawFxType) => {
  const merge = `add-sound-fx-${uid('')}`; // on several clips: one undo step
  for (const o of owners) editSoundFx(o, (list) => { list.push(newEffect(uid('fx'), type) as Draft<DawEffect>); }, merge);
};

export const removeSoundFx = (o: SoundOwner, ids: string[]) =>
  editSoundFx(o, (list) => { for (let i = list.length - 1; i >= 0; i--) if (ids.includes(list[i]?.id)) list.splice(i, 1); });

export const moveSoundFx = (o: SoundOwner, id: string, dir: -1 | 1) => editSoundFx(o, (list) => {
  const i = list.findIndex((x) => x?.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const [f] = list.splice(i, 1);
  list.splice(j, 0, f);
});

/** back to how it is when added (its keyframes go) */
export const resetSoundFx = (o: SoundOwner, id: string) => editOne(o, id, (f) => {
  const fresh = newEffect(id, f.type);
  f.params = fresh.params;
  if (fresh.bands) f.bands = fresh.bands;
});

/** replace the sound effects of other clips with copies of this clip's (keys and all) */
export function copySoundEffects(from: Layer, ids: string[]) {
  const src = JSON.stringify(soundFxOf(from));
  store.edit((p) => {
    for (const l of (containerOf(p, store.state.comp) as Draft<Container>).layers) {
      if (ids.includes(l.id)) onClip(l, (list) => { list.splice(0, list.length, ...(JSON.parse(src) as Draft<DawEffect>[])); });
    }
  });
}
