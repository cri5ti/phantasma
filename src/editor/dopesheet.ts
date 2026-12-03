// Dopesheet: keyframe rows (one per animated param, masks included) + key selection / move / delete / ease.
// A timeline track expands into the key rows of the clips on it. A key is addressed by layer (clip) id + param path +
// its time: "p.<key>" (layer param) or "m.<maskId>.<key>" (mask param). Clips are looked up in the open composition.
import type { Draft } from 'immer';
import { COMMON_PARAMS, MEDIA_PARAMS, TRAIL_PARAMS, VIDEO_PARAMS } from '../comp/common';
import { handlesAt, type Handle } from '../core/curve';
import { isAnimated, paramLabel, setKey, type ParamDef } from '../core/params';
import { KEY_PARAMS } from '../comp/chromaKey';
import { COMP_PARAMS, GRADE_PARAMS } from '../comp/common';
import { isRemapped, timeDef } from '../core/remap';
import { containerOf } from '../core/timeline';
import type { Easing, Keyframe, Layer, ParamMap, Project } from '../core/types';
import { getGen } from '../gen/registry';
import { store, type KeyRef } from './store';

export type { KeyRef };

/** clips of the open composition inside a draft */
const clipsOf = (p: Draft<Project>) => containerOf(p, store.state.comp).layers as Draft<Layer>[];

export interface KeyTrack {
  path: string;
  label: string;
  /** group name in the inspector (or the mask name) */
  group: string;
  keys: Keyframe[];
}

const EPS = 1e-4;

export function layerDefs(l: Layer): ParamDef[] {
  const typed = l.kind === 'gen' ? [...(getGen(l.gen)?.params ?? []), ...TRAIL_PARAMS] : l.kind === 'video' ? VIDEO_PARAMS : l.kind === 'comp' ? COMP_PARAMS : MEDIA_PARAMS;
  const key = l.kind === 'video' || l.kind === 'image' ? KEY_PARAMS : [];
  const time = isRemapped(l) ? [timeDef(l, null)] : [];
  return [...time, ...typed, ...key, ...COMMON_PARAMS, ...GRADE_PARAMS];
}

/** keyframed params of a layer (and its masks), in inspector order */
export function layerTracks(l: Layer): KeyTrack[] {
  const out: KeyTrack[] = [];
  const defs = layerDefs(l);
  const seen = new Set<string>();
  const add = (map: ParamMap, prefix: string, ds: ParamDef[], group?: string) => {
    const keys = [...ds.map((d) => d.key), ...Object.keys(map)]; // params without a def (renamed in a scene) still show
    for (const k of keys) {
      const path = prefix + k;
      if (seen.has(path)) continue;
      seen.add(path);
      const v = map[k];
      if (!isAnimated(v) || !v.$k?.length) continue;
      const d = ds.find((x) => x.key === k);
      out.push({ path, label: paramLabel(d ?? { key: k }), group: group ?? d?.group ?? 'Params', keys: [...v.$k].sort((a, b) => a.t - b.t) });
    }
  };
  add(l.params, 'p.', defs);
  l.masks.forEach((m, i) => add(m.params, `m.${m.id}.`, getGen(m.gen)?.params ?? [], `Mask ${i + 1}`));
  return out;
}

function paramMap(l: Draft<Layer>, path: string): Draft<ParamMap> | undefined {
  if (path.startsWith('p.')) return l.params;
  const [, maskId] = path.split('.');
  return l.masks.find((m) => m.id === maskId)?.params;
}
const paramKey = (path: string) => path.slice(path.lastIndexOf('.') + 1);

/** one key row of a timeline track: a param path, with the keys of every clip on the track that animates it */
export interface KeyRow { path: string; label: string; group: string; keys: { layer: string; k: Keyframe }[] }

/** key rows of a track: the union over its clips (clips on a track rarely overlap, so their keys line up in time) */
export function trackKeyRows(clips: Layer[]): KeyRow[] {
  const rows = new Map<string, KeyRow>();
  for (const l of [...clips].sort((a, b) => a.start - b.start)) {
    for (const tr of layerTracks(l)) {
      let r = rows.get(tr.path);
      if (!r) rows.set(tr.path, (r = { path: tr.path, label: tr.label, group: tr.group, keys: [] }));
      r.keys.push(...tr.keys.map((k) => ({ layer: l.id, k })));
    }
  }
  for (const r of rows.values()) r.keys.sort((a, b) => a.k.t - b.k.t);
  return [...rows.values()];
}

function keysOf(p: Draft<Project>, r: KeyRef): Draft<Keyframe>[] | undefined {
  const l = clipsOf(p).find((x) => x.id === r.layer);
  const v = l && paramMap(l, r.path)?.[paramKey(r.path)];
  return isAnimated(v) ? v.$k : undefined;
}

export const sameKey = (a: KeyRef, b: KeyRef) => a.layer === b.layer && a.path === b.path && Math.abs(a.t - b.t) < EPS;
export const isKeySel = (r: KeyRef) => store.state.keySel.some((k) => sameKey(k, r));

/** move keys (each from its own time `from[i]` to `from[i] + dt`); returns the new refs */
export function moveKeys(refs: KeyRef[], from: number[], dt: number, merge: string): KeyRef[] {
  const next = refs.map((r, i) => ({ ...r, t: Math.max(0, +(from[i] + dt).toFixed(4)) }));
  store.edit((p) => {
    refs.forEach((r, i) => {
      const ks = keysOf(p, r);
      const k = ks?.find((x) => Math.abs(x.t - r.t) < EPS);
      if (k) k.t = next[i].t;
    });
    for (const r of refs) keysOf(p, r)?.sort((a, b) => a.t - b.t);
  }, merge);
  return next;
}

export function deleteKeys(refs: KeyRef[]) {
  if (!refs.length) return;
  store.edit((p) => {
    for (const r of refs) {
      const l = clipsOf(p).find((x) => x.id === r.layer);
      const map = l && paramMap(l, r.path);
      const key = paramKey(r.path);
      const v = map?.[key];
      if (!map || !isAnimated(v) || !v.$k) continue;
      const removed = v.$k.find((k) => Math.abs(k.t - r.t) < EPS);
      v.$k = v.$k.filter((k) => Math.abs(k.t - r.t) >= EPS);
      if (!v.$k.length) {
        // last key gone: keep its value as the static one (and any modulation)
        if (v.$mod?.length) { delete v.$k; v.v = removed?.v ?? v.v; }
        else map[key] = (removed?.v ?? v.v ?? 0) as any;
      }
    }
  });
  store.set({ keySel: [] });
}

export function setEase(refs: KeyRef[], e: Easing) {
  store.edit((p) => {
    for (const r of refs) {
      const k = keysOf(p, r)?.find((x) => Math.abs(x.t - r.t) < EPS);
      if (k) k.e = e;
    }
  });
}

/** leave a copy of each key in place (alt-drag): the originals then move on, the copies stay behind */
export function duplicateKeys(refs: KeyRef[], merge: string) {
  store.edit((p) => {
    for (const r of refs) {
      const ks = keysOf(p, r);
      const k = ks?.find((x) => Math.abs(x.t - r.t) < EPS);
      if (ks && k) ks.push({ ...k });
    }
    for (const r of refs) keysOf(p, r)?.sort((a, b) => a.t - b.t);
  }, merge);
}

// ---- clipboard --------------------------------------------------------------------------------

interface ClipKey { layer: string; path: string; dt: number; k: Keyframe }
let clip: ClipKey[] = [];

export function copyKeys(refs: KeyRef[]): number {
  const p = store.state.project;
  const out: ClipKey[] = [];
  for (const r of refs) {
    const k = keysOf(p as Draft<Project>, r)?.find((x) => Math.abs(x.t - r.t) < EPS);
    if (k) out.push({ layer: r.layer, path: r.path, dt: r.t, k: JSON.parse(JSON.stringify(k)) });
  }
  if (!out.length) return 0;
  const t0 = Math.min(...out.map((c) => c.dt));
  out.forEach((c) => { c.dt -= t0; });
  clip = out;
  return out.length;
}

export const hasClipKeys = () => clip.length > 0;

/**
 * Paste the copied keys with the earliest one at `t`. They go to the selected layer when there is one
 * (same param names; mask keys only onto their own layer), else back to the layer they came from.
 * Keys already at a pasted time are replaced. Selects the pasted keys.
 */
export function pasteKeys(t: number): boolean {
  if (!clip.length) return false;
  const s = store.state;
  const target = s.sel.layerId && containerOf(s.project, s.comp).layers.some((l) => l.id === s.sel.layerId) ? s.sel.layerId : undefined;
  const pasted: KeyRef[] = [];
  store.edit((p) => {
    for (const c of clip) {
      const layerId = target ?? c.layer;
      if (c.path.startsWith('m.') && layerId !== c.layer) continue;
      const l = clipsOf(p).find((x) => x.id === layerId);
      const map = l && paramMap(l, c.path);
      if (!l || !map) continue;
      const key = paramKey(c.path);
      // skip params the target layer doesn't have (e.g. gen-specific ones)
      if (layerId !== c.layer && !(key in map) && !layerDefs(l as Layer).some((d) => d.key === key)) continue;
      const nt = Math.max(0, +(t + c.dt).toFixed(4));
      const a = setKey(map[key] as any, nt, c.k.v, c.k.e);
      const k = a.$k!.find((x) => Math.abs(x.t - nt) < EPS)!;
      delete k.hi; delete k.ho; delete k.br;
      Object.assign(k, c.k.hi ? { hi: [...c.k.hi] } : {}, c.k.ho ? { ho: [...c.k.ho] } : {}, c.k.br ? { br: true } : {});
      map[key] = a as any;
      pasted.push({ layer: layerId, path: c.path, t: nt });
    }
  });
  if (pasted.length) store.set({ keySel: pasted, sel: { layerId: pasted[0].layer } });
  return pasted.length > 0;
}

/** expand / collapse a timeline track into its key rows */
export function toggleDope(trackId: string) {
  const d = store.state.dope;
  store.set({ dope: d.includes(trackId) ? d.filter((x) => x !== trackId) : [...d, trackId] });
}

// ---- bezier handles ----------------------------------------------------------------------------

/** how the curve runs through a key: smooth by itself, handles kept in line, handles on their own, or level */
export type HandleMode = 'auto' | 'aligned' | 'free' | 'flat';

/** make the curve a bezier through these keys (both sides of each) and give them that kind of handles */
export function setHandles(refs: KeyRef[], mode: HandleMode) {
  store.edit((p) => {
    const byParam = new Map<Draft<Keyframe>[], number[]>();
    for (const r of refs) {
      const ks = keysOf(p, r);
      const i = ks?.findIndex((x) => Math.abs(x.t - r.t) < EPS) ?? -1;
      if (!ks || i < 0) continue;
      ks[i].e = 'bezier';
      if (i > 0) ks[i - 1].e = 'bezier';
      const list = byParam.get(ks);
      if (list) list.push(i); else byParam.set(ks, [i]);
    }
    for (const [ks, at] of byParam) {
      for (const i of at) {
        const k = ks[i];
        if (mode === 'auto') { delete k.hi; delete k.ho; delete k.br; continue; }
        if (typeof k.v !== 'number') continue; // colours and vectors have automatic handles only
        const h = handlesAt(ks as Keyframe[], i);
        let { hi, ho } = h;
        if (mode === 'flat') { hi = hi && [hi[0], 0]; ho = ho && [ho[0], 0]; }
        // back in line: both take the outgoing speed
        else if (mode === 'aligned' && hi && ho && ho[0] > 0) hi = [hi[0], (hi[0] * ho[1]) / ho[0]] as Handle;
        if (hi) k.hi = [+hi[0].toFixed(6), +hi[1].toFixed(6)];
        if (ho) k.ho = [+ho[0].toFixed(6), +ho[1].toFixed(6)];
        if (mode === 'free') k.br = true; else delete k.br;
      }
    }
  });
}

/** the keys of one param of a clip, as stored (sorted by time) */
export function paramKeys(layer: string, path: string): Keyframe[] {
  const ks = keysOf(store.state.project as Draft<Project>, { layer, path, t: 0 });
  return ks ? [...ks].sort((a, b) => a.t - b.t) : [];
}

/** replace the keys of params (the graph's drags and added keys: each writes whole lists made from the ones it began with) */
export function writeKeys(lists: { layer: string; path: string; keys: Keyframe[] }[], merge?: string) {
  store.edit((p) => {
    for (const w of lists) {
      const l = clipsOf(p).find((x) => x.id === w.layer);
      const v = l && paramMap(l, w.path)?.[paramKey(w.path)];
      if (isAnimated(v)) v.$k = w.keys.map((k) => ({ ...k })) as any;
    }
  }, merge);
}

/** the definition of a param path of a clip (range, step), if its generator still has it */
export function pathDef(l: Layer, path: string): ParamDef | undefined {
  if (path.startsWith('p.')) return layerDefs(l).find((d) => d.key === paramKey(path));
  const m = l.masks.find((x) => x.id === path.split('.')[1]);
  return m && getGen(m.gen)?.params.find((d) => d.key === paramKey(path));
}

// ---- graph view ---------------------------------------------------------------------------------

/** a param shown in a track's graph */
export const graphId = (track: string, path: string) => `${track}|${path}`;
/** only numbers have a value axis */
export const isNumberRow = (r: KeyRow) => r.keys.every((x) => typeof x.k.v === 'number');
