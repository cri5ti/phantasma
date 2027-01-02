// Copy / paste of what is selected in the properties panel — effect cards (a picture's, or a sound's), or property rows —
// as JSON on the OS
// clipboard, so it reaches other clips, compositions, projects and a text editor. Keyframe times are written relative
// to the clip's start and land relative to the start of the clip pasted onto. What arrives may be hand-written: only
// values that fit the property are taken.
import type { Draft } from 'immer';
import { effectDef } from '../comp/effects';
import { effectRowIds, effectsOf } from '../core/effects';
import { isHandle } from '../core/curve';
import { EASINGS, isAnimated, defaults, type ParamDef } from '../core/params';
import { FX_DEFS, newEffect as newSoundEffect } from '../core/daw';
import { convertEffects, convertKey } from '../core/gradeConvert';
import { uid } from '../core/project';
import { BAND_DEFS, bandMap, inRange, soundFxDefs, soundFxOf, soundRow } from '../core/soundFx';
import { canRemap, isRemapped, setRemap, timeDef } from '../core/remap';
import { containerOf, lengthLimit, type Container } from '../core/timeline';
import { BLEND_MODES, type Animated, type Effect, type Keyframe, type Layer, type Modulation, type ParamMap, type ParamValue, type Prim, type Project, type DawEffect, type DawFxType, type EqBand, type EqBandType, type Track } from '../core/types';
import { getGen } from '../gen/registry';
import { layerDefs } from './dopesheet';
import { newEffect, removeEffects, worksOn } from './effectActions';
import { editSoundFx, onClip, removeSoundFx, type SoundOwner } from './soundFxActions';
import { selectedLayerIds } from './groups';
import { insp } from './insp';
import { MOD_SOURCES } from './ParamField';
import { session } from './daw/state';
import { hasRow } from './Props';
import { store, outNow, viewNow } from './store';
import { toast } from './toast';
import { cur, findClip } from './tracks';

interface CopiedEffect { type: string; enabled: boolean; params: ParamMap }
interface CopiedSound { type: DawFxType; on: boolean; params: Record<string, unknown>; bands?: unknown[] }
type CopiedProp = { key: string; value: ParamValue } & (
  /** the clip's own settings: start, end, fades, blend … */
  | { of: 'timing' }
  | { of: 'clip' }
  | { of: 'mask'; index: number }
  /** `n`: the n-th effect of that type on the clip (from 1) */
  | { of: 'effect'; type: string; n: number }
  /** the same of its sound's effects; `band`: of an EQ's band (from 0) */
  | { of: 'sound'; type: DawFxType; n: number; band?: number }
);
/** what keyframe times count from: a clip's start (which is second `from` of its composition), or the timeline's own 0 */
interface Clock { timeline: boolean; from: number }
export type PanelClip = { kind: 'effects'; effects: CopiedEffect[] } | { kind: 'sounds'; effects: CopiedSound[]; clock: Clock } | { kind: 'props'; props: CopiedProp[]; clock: Clock };

const TIMING = ['start', 'end', 'fadeIn', 'fadeOut', 'blend', 'clipBelow', 'enabled'] as const;
const MASK_OWN = ['$mode', '$invert', '$feather', '$gen', '$opacity', '$space'];

/** a value with its keyframes moved by dt */
export function shifted(v: ParamValue, dt: number): ParamValue {
  const c = JSON.parse(JSON.stringify(v)) as ParamValue;
  if (isAnimated(c)) c.$k?.forEach((k) => { k.t = +(k.t + dt).toFixed(6); });
  return c;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- copy ------------------------------------------------------------------------------------------------

/** the clip the properties panel shows, when the keys belong to the panel */
function panelClip(): Layer | undefined {
  return panelOpen() ? findClip(store.state.sel.layerId) : undefined;
}
function panelOpen() {
  const s = store.state;
  return s.mode === 'edit' && insp.state.armed && s.sel.section === undefined && !s.sel.groupId && !s.sel.trans;
}

/** a track's rack: its effects, and the keys the panel has in it */
interface Rack extends SoundOwner { fx: DawEffect[]; name: string }

/** the audio track whose effects the panel's selection (or its current row) is in: the one selected, or the one the clip is on */
function panelTrack(): Rack | undefined {
  const s = store.state;
  const of = (t: Pick<Track, 'id' | 'name'> & { fx?: unknown } | undefined, scope: 'tfx' | 'dfx'): Rack | undefined => {
    const { pick, current } = insp.state;
    return t && (pick ? pick.layer === t.id : current?.startsWith(`${scope}.`)) ? { scope, id: t.id, name: t.name, fx: soundFxOf({ sound: { fx: t.fx } }) } : undefined;
  };
  if (s.mode === 'daw') return insp.state.armed ? session().tracks.map((t) => of(insp.state.pick || dawTrack === t.id ? t : undefined, 'dfx')).find((r) => !!r) : undefined;
  if (!panelOpen()) return undefined;
  const id = findClip(s.sel.layerId)?.track ?? s.trackSel;
  return of(cur().tracks.find((t) => t.id === id && t.kind === 'audio'), 'tfx');
}
let dawTrack: string | null = null;
/** the DAW stage says which track its side shows */
export const setDawTrack = (id: string | null) => { dawTrack = id; };

const pickedSounds = (o: { id: string; fx: DawEffect[] }): DawEffect[] => {
  const p = insp.state.pick;
  return p?.kind === 'sfx' && p.layer === o.id ? o.fx.filter((f) => p.ids.includes(f.id)) : [];
};
/** a map of parameters with their keyframes moved by dt */
const moved = (m: object, dt: number) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v !== null && typeof v === 'object' ? shifted(v as ParamValue, dt) : v]));
const soundJson = (list: DawEffect[], clock: Clock) => ({
  mvgen: 'soundEffects', ...(clock.timeline ? { timeline: true } : { from: clock.from }),
  effects: list.map((f) => ({ type: f.type, on: f.on, params: moved(f.params, -clock.from), ...(f.bands ? { bands: f.bands.map((b) => moved(b, -clock.from)) } : {}) })),
});

/** one row of a rack as it is now */
function readSound(list: DawEffect[], scope: 'sfx' | 'tfx' | 'dfx', id: string, dt: number): CopiedProp | null {
  const r = soundRow(list, scope, id);
  if (!r) return null;
  const b = r.band !== undefined ? r.fx.bands?.[r.band] : undefined;
  if (r.band !== undefined && !b) return null;
  const def = (b ? BAND_DEFS : soundFxDefs(r.fx.type)).find((d) => d.key === r.key);
  const value = (b ? bandMap(b) : r.fx.params)[r.key] ?? def?.default;
  return value === undefined ? null : { of: 'sound', type: r.fx.type, n: r.nth, ...(b ? { band: r.band } : {}), key: r.key, value: shifted(value, dt) };
}

const pickedEffects = (l: Layer): Effect[] => {
  const p = insp.state.pick;
  return p?.kind === 'fx' && p.layer === l.id ? effectsOf(l).filter((e) => p.ids.includes(e.id)) : [];
};

/** one property row of a clip as it is now (an unset param: its default) */
function readRow(l: Layer, id: string): CopiedProp | null {
  const dot = id.indexOf('.');
  const head = id.slice(0, dot), rest = id.slice(dot + 1);
  const of = (map: ParamMap, key: string, def: ParamDef | undefined): ParamValue | undefined => {
    const v = map[key] ?? def?.default;
    return v === undefined ? undefined : shifted(v, -l.start);
  };
  if (head === 'l') {
    const key = TIMING.find((k) => k === rest);
    if (!key) return null;
    return { of: 'timing', key, value: key === 'clipBelow' ? !!l.clipBelow : l[key] };
  }
  if (head === 'p') {
    const key = rest.replace(/#\d+$/, '');
    const value = of(l.params, key, layerDefs(l).find((d) => d.key === key));
    return value === undefined ? null : { of: 'clip', key, value };
  }
  if (/^m\d+$/.test(head)) {
    const index = Number(head.slice(1)), m = l.masks[index];
    if (!m) return null;
    if (MASK_OWN.includes(rest)) return { of: 'mask', index, key: rest, value: rest === '$opacity' ? m.opacity ?? 1 : rest === '$space' ? m.space ?? 'clip' : m[rest.slice(1) as 'mode' | 'invert' | 'feather' | 'gen'] };
    const value = of(m.params, rest, getGen(m.gen)?.params.find((d) => d.key === rest));
    return value === undefined ? null : { of: 'mask', index, key: rest, value };
  }
  if (head === 'sfx') return readSound(soundFxOf(l), 'sfx', id, -l.start);
  if (head === 'fx') {
    const list = effectsOf(l);
    const rowIds = effectRowIds(list);
    const i = rowIds.findIndex((r) => id.startsWith(`${r}.`));
    if (i < 0) return null;
    const e = list[i], key = id.slice(rowIds[i].length + 1);
    const value = of(e.params, key, effectDef(e.type)?.params.find((d) => d.key === key));
    return value === undefined ? null : { of: 'effect', type: e.type, n: list.slice(0, i + 1).filter((x) => x.type === e.type).length, key, value };
  }
  return null;
}

/** `data`: a copy event's, to write into right away */
export function write(json: object, done: string, data?: DataTransfer | null) {
  if (data) { data.setData('text/plain', JSON.stringify(json, null, 2)); return toast(done); }
  const fail = () => toast('⚠ Couldn’t write to the clipboard');
  if (!navigator.clipboard) return fail();
  navigator.clipboard.writeText(JSON.stringify(json, null, 2)).then(() => toast(done), fail);
}

/** Ctrl+C with the keys in the panel: the selected effects, else the selected (or current) property rows. */
export function copyFromPanel(data?: DataTransfer | null): boolean {
  const track = panelTrack();
  if (track) return copyFromTrack(track, data);
  const l = panelClip();
  if (!l) return false;
  const sounds = pickedSounds({ id: l.id, fx: soundFxOf(l) });
  if (sounds.length) {
    write(soundJson(sounds, { timeline: false, from: l.start }), `Copied ${plural(sounds.length, 'sound effect')}`);
    return true;
  }
  const effects = pickedEffects(l);
  if (effects.length) {
    write({ mvgen: 'effects', effects: effects.map((e) => ({ type: e.type, enabled: e.enabled, params: Object.fromEntries(Object.entries(e.params).map(([k, v]) => [k, shifted(v, -l.start)])) })) },
      `Copied ${plural(effects.length, 'effect')}`);
    return true;
  }
  const { pick, current } = insp.state;
  const ids = pick?.layer === l.id ? (pick.kind === 'prop' ? pick.ids : []) : current && hasRow(current) ? [current] : [];
  const props = new Map<string, CopiedProp>(); // two rows can edit one value
  for (const id of ids) {
    const p = readRow(l, id);
    if (p) props.set(JSON.stringify({ ...p, value: 0 }), p);
  }
  if (!props.size) return false;
  write({ mvgen: 'properties', from: l.start, properties: [...props.values()] }, `Copied ${plural(props.size, 'property', 'properties')}`);
  return true;
}

function copyFromTrack(r: Rack, data?: DataTransfer | null): boolean {
  const effects = pickedSounds(r);
  if (effects.length) { write(soundJson(effects, { timeline: true, from: 0 }), `Copied ${plural(effects.length, 'sound effect')}`, data); return true; }
  const { pick, current } = insp.state;
  const ids = pick ? (pick.kind === 'prop' ? pick.ids : []) : current && hasRow(current) ? [current] : [];
  const props = ids.map((id) => readSound(r.fx, r.scope, id, 0)).filter((p): p is CopiedProp => !!p);
  if (!props.length) return false;
  write({ mvgen: 'properties', timeline: true, properties: props }, `Copied ${plural(props.length, 'property', 'properties')}`, data);
  return true;
}

/** Delete with effect cards selected: they go, not the clip */
export function deletePickedEffects(): boolean {
  const track = panelTrack();
  const l = panelClip();
  const owner: Rack | undefined = track ?? (l && { scope: 'sfx', id: l.id, name: l.name, fx: soundFxOf(l) });
  const sounds = owner ? pickedSounds(owner) : [];
  if (owner && sounds.length) {
    removeSoundFx(owner, sounds.map((f) => f.id));
    insp.set({ pick: null });
    return true;
  }
  const effects = l ? pickedEffects(l) : [];
  if (!l || !effects.length) return false;
  removeEffects(l.id, effects.map((e) => e.id));
  insp.set({ pick: null });
  return true;
}

// ---- reading what arrives --------------------------------------------------------------------------------

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPrim = (v: unknown): v is Prim => typeof v === 'string' || typeof v === 'boolean' || isNum(v);

function fits(v: unknown, def?: ParamDef): v is Prim {
  if (!isPrim(v)) return false;
  if (!def) return true;
  if (def.type === 'number') return isNum(v);
  if (def.type === 'bool') return typeof v === 'boolean';
  if (typeof v !== 'string') return false;
  return def.type !== 'select' || !def.options || def.options.includes(v);
}

/** the parts of a param value that fit its definition; undefined = nothing usable */
export function clean(v: unknown, def?: ParamDef): ParamValue | undefined {
  if (fits(v, def)) return v;
  if (!isObj(v)) return undefined;
  const out: Animated = {};
  const keys = (Array.isArray(v.$k) ? v.$k : []).filter((k): k is Record<string, unknown> => isObj(k) && isNum(k.t) && fits(k.v, def)).map((k) => {
    const q: Keyframe = { t: k.t as number, v: k.v as Prim };
    const e = EASINGS.find((x) => x === k.e);
    if (e) q.e = e;
    if (isHandle(k.hi)) q.hi = [k.hi[0], k.hi[1]];
    if (isHandle(k.ho)) q.ho = [k.ho[0], k.ho[1]];
    if (k.br === true) q.br = true;
    return q;
  });
  const mods = (Array.isArray(v.$mod) ? v.$mod : []).filter((m): m is Record<string, unknown> => isObj(m) && MOD_SOURCES.includes(m.src as never) && isNum(m.amount)).map((m) => {
    const q: Modulation = { src: m.src as Modulation['src'], amount: m.amount as number };
    for (const k of ['release', 'curve', 'gate'] as const) if (isNum(m[k])) q[k] = m[k] as number;
    return q;
  });
  if (keys.length) out.$k = keys.sort((a, b) => a.t - b.t);
  if (mods.length && def?.type !== 'bool') out.$mod = mods;
  if (fits(v.v, def)) out.v = v.v;
  return out.$k || out.$mod || out.v !== undefined ? out : undefined;
}

const asEffect = (e: unknown): CopiedEffect | null =>
  isObj(e) && typeof e.type === 'string' && effectDef(e.type)
    ? { type: e.type, enabled: e.enabled !== false, params: (isObj(e.params) ? e.params : {}) as ParamMap }
    : null;

const isSound = (t: unknown): t is DawFxType => typeof t === 'string' && Object.hasOwn(FX_DEFS, t);
const asSound = (e: unknown): CopiedSound | null =>
  isObj(e) && isSound(e.type) ? { type: e.type, on: e.on !== false, params: isObj(e.params) ? e.params : {}, ...(Array.isArray(e.bands) ? { bands: e.bands } : {}) } : null;

function asProp(p: unknown): CopiedProp | null {
  if (!isObj(p) || typeof p.key !== 'string' || p.key === '__proto__' || !(isPrim(p.value) || isObj(p.value))) return null;
  const base = { key: p.key, value: p.value as ParamValue };
  if (p.of === 'timing' || p.of === 'clip') return { ...base, of: p.of };
  if (p.of === 'mask' && isNum(p.index)) return { ...base, of: 'mask', index: p.index };
  if (p.of === 'effect' && (p.type === 'tones' || p.type === 'channels')) { const key = convertKey(p.type, p.key); return key ? { ...base, key, of: 'effect', type: 'color', n: 1 } : null; }
  if (p.of === 'effect' && typeof p.type === 'string') return { ...base, of: 'effect', type: p.type, n: isNum(p.n) ? p.n : 1 };
  if (p.of === 'sound' && isSound(p.type)) return { ...base, of: 'sound', type: p.type, n: isNum(p.n) ? p.n : 1, ...(isNum(p.band) ? { band: p.band } : {}) };
  return null;
}

/** what a clipboard text holds for clips, if it is ours: copied effects / properties, or bare effect JSON */
export function readPanelClip(text: string): PanelClip | null {
  const s = text.trim();
  if (!s.startsWith('{') && !s.startsWith('[')) return null;
  let j: unknown;
  try { j = JSON.parse(s); } catch { return null; }
  const clock: Clock = isObj(j) ? { timeline: j.timeline === true, from: isNum(j.from) ? j.from : 0 } : { timeline: false, from: 0 };
  if (isObj(j) && j.mvgen === 'soundEffects') return { kind: 'sounds', effects: (Array.isArray(j.effects) ? j.effects : []).map(asSound).filter((e): e is CopiedSound => !!e), clock };
  if (isObj(j) && j.mvgen === 'properties') {
    const props = (Array.isArray(j.properties) ? j.properties : []).map(asProp).filter((p): p is CopiedProp => !!p);
    return { kind: 'props', props, clock };
  }
  const ours = isObj(j) && j.mvgen === 'effects';
  const given: unknown[] = ours ? ((j as { effects?: unknown }).effects as unknown[]) : Array.isArray(j) ? j : [j];
  if (!Array.isArray(given)) return { kind: 'effects', effects: [] };
  const list: unknown[] = convertEffects(given as Effect[]); // (copied before Color, Tones and Channels became one)
  const effects = list.map(asEffect).filter((e): e is CopiedEffect => !!e);
  // hand-written sound effects ("reverb", "eq"… are no picture effects)
  const sounds = effects.length ? [] : list.map(asSound).filter((e): e is CopiedSound => !!e);
  if (!ours && sounds.length && sounds.length === list.length && list.every((e) => isObj(e) && (isObj(e.params) || Array.isArray(e.bands)))) return { kind: 'sounds', effects: sounds, clock };
  // text that isn't marked as ours counts only when every item of it is an effect
  return ours || (effects.length && effects.length === list.length && list.every((e) => isObj(e) && isObj(e.params))) ? { kind: 'effects', effects } : null;
}

// ---- paste ------------------------------------------------------------------------------------------------

/** add copied effects to a clip; how many it took */
function addCopies(l: Draft<Layer>, effects: CopiedEffect[]): number {
  let n = 0;
  for (const c of effects) {
    const def = effectDef(c.type);
    if (!def || !worksOn(l, def)) continue;
    const e = newEffect(c.type);
    e.enabled = c.enabled;
    for (const [key, raw] of Object.entries(c.params)) {
      const v = key === '__proto__' ? undefined : clean(raw, def.params.find((d) => d.key === key));
      if (v !== undefined) e.params[key] = shifted(v, l.start);
    }
    if (!Array.isArray(l.effects)) l.effects = [];
    l.effects.push(e as Draft<Effect>);
    n++;
  }
  return n;
}

/** a copied value as a sound parameter takes it: a number in its range, keys moved by dt where it can have them */
function soundValue(raw: unknown, def: ParamDef, dt: number): ParamValue | undefined {
  const v = clean(raw, def);
  if (v === undefined) return undefined;
  if (!isAnimated(v)) return inRange(v, def);
  const first = v.$k?.[0]?.v ?? v.v ?? def.default;
  return inRange(def.static || !v.$k ? first : shifted({ $k: v.$k }, dt), def);
}
const BAND_TYPES: EqBandType[] = ['highpass', 'lowshelf', 'peaking', 'highshelf', 'lowpass'];

/** add copied sound effects to a list, their keyframes moved by dt */
function addSounds(list: Draft<DawEffect>[], effects: CopiedSound[], dt: number) {
  for (const c of effects) {
    const f = newSoundEffect(uid('fx'), c.type);
    f.on = c.on;
    for (const d of soundFxDefs(c.type)) {
      const v = soundValue(c.params[d.key], d, dt);
      if (v !== undefined) f.params[d.key] = v;
    }
    if (f.bands && c.bands) {
      const bands = c.bands.filter((b): b is Record<string, unknown> => isObj(b) && BAND_TYPES.includes(b.type as EqBandType)).slice(0, 12);
      if (bands.length) f.bands = bands.map((b) => ({ type: b.type as EqBandType, on: b.on !== false, ...Object.fromEntries(BAND_DEFS.map((d) => [d.key, soundValue(b[d.key], d, dt) ?? d.default])) }) as EqBand);
    }
    list.push(f as Draft<DawEffect>);
  }
}

/** set copied sound effect properties on a list; an effect it doesn't have yet is added to hold them */
function setSounds(list: Draft<DawEffect>[], props: CopiedProp[], dt: number, took: (p: CopiedProp) => void, added: Set<string>) {
  const made = new Map<string, Draft<DawEffect>>();
  for (const p of props) {
    if (p.of !== 'sound') continue;
    const def = (p.band !== undefined ? BAND_DEFS : soundFxDefs(p.type)).find((d) => d.key === p.key);
    const own = p.band !== undefined && ((p.key === 'on' && typeof p.value === 'boolean') || (p.key === 'type' && BAND_TYPES.includes(p.value as EqBandType)));
    const v = def ? soundValue(p.value, def, dt) : own ? p.value : undefined;
    if (v === undefined) continue;
    const slot = `${p.type} ${p.n}`;
    let f = list.filter((x) => x?.type === p.type)[p.n - 1] ?? made.get(slot);
    if (!f) {
      list.push(newSoundEffect(uid('fx'), p.type) as Draft<DawEffect>);
      f = list[list.length - 1];
      made.set(slot, f);
      added.add(FX_DEFS[p.type].name);
    }
    const map = p.band !== undefined ? f.bands?.[p.band] : f.params;
    if (!map) continue;
    (map as Record<string, unknown>)[p.key] = v;
    took(p);
  }
}

const order = (p: CopiedProp) => (p.of === 'timing' ? 0 : p.key === 'remap' || p.key === '$gen' ? 1 : p.of === 'effect' || p.of === 'sound' ? 3 + p.n / 1000 : 2);

/** set copied properties on a clip; calls `took` for each one it has */
function setProps(l: Draft<Layer>, props: CopiedProp[], srcLen: number | null, frame: number, clock: Clock, took: (p: CopiedProp) => void, added: Set<string>) {
  // timing first: keyframes then land relative to the clip's new start
  const times = props.filter((p) => p.of === 'timing' && (p.key === 'start' || p.key === 'end') && isNum(p.value) && p.value >= 0);
  const next = { start: l.start, end: l.end };
  for (const p of times) next[p.key as 'start' | 'end'] = p.value as number;
  if (times.length && next.end - next.start >= frame - 1e-6) { Object.assign(l, next); times.forEach(took); }
  const sounds = props.filter((p) => p.of === 'sound').sort((a, b) => order(a) - order(b));
  if (sounds.length) onClip(l, (list) => setSounds(list, sounds, clock.timeline ? 0 : l.start, took, added));
  const made = new Map<string, Draft<Effect>>();
  for (const p of [...props].sort((a, b) => order(a) - order(b))) {
    if (p.of === 'sound') continue;
    const v = p.value;
    if (p.of === 'timing') {
      if ((p.key === 'fadeIn' || p.key === 'fadeOut') && isNum(v) && v >= 0) l[p.key] = v;
      else if (p.key === 'blend' && BLEND_MODES.includes(v as never)) l.blend = v as Layer['blend'];
      else if ((p.key === 'clipBelow' || p.key === 'enabled') && typeof v === 'boolean') l[p.key] = v;
      else continue;
    } else if (p.of === 'clip') {
      if (p.key === 'remap') {
        if (!canRemap(l as Layer) || typeof v !== 'boolean') continue;
        if (v !== isRemapped(l as Layer)) setRemap(l as Layer, v, srcLen);
      } else {
        const timed = p.key === 'time' && canRemap(l as Layer);
        const def = timed ? timeDef(l as Layer, srcLen) : layerDefs(l as Layer).find((d) => d.key === p.key);
        const x = def && clean(v, def);
        if (x === undefined) continue;
        if (timed && !isRemapped(l as Layer)) setRemap(l as Layer, true, srcLen);
        l.params[p.key] = shifted(x, l.start) as any;
      }
    } else if (p.of === 'mask') {
      const m = l.masks[p.index];
      if (!m) continue;
      if (p.key === '$mode' && (v === 'alpha' || v === 'luminance')) m.mode = v;
      else if (p.key === '$invert' && typeof v === 'boolean') m.invert = v;
      else if (p.key === '$feather' && isNum(v)) m.feather = Math.max(0, v);
      else if (p.key === '$space' && (v === 'clip' || v === 'canvas')) m.space = v;
      else if (p.key === '$opacity' && isNum(v)) m.opacity = Math.max(0, Math.min(1, v));
      else if (p.key === '$gen' && typeof v === 'string' && getGen(v)) { if (m.gen !== v) { m.gen = v; m.params = defaults(getGen(v)!.params) as any; } }
      else {
        const def = getGen(m.gen)?.params.find((d) => d.key === p.key);
        const x = def && clean(v, def);
        if (x === undefined) continue;
        m.params[p.key] = shifted(x, l.start) as any;
      }
    } else {
      const def = effectDef(p.type);
      if (!def || !worksOn(l, def)) continue;
      const d = def.params.find((q) => q.key === p.key);
      const x = !d && def.params.length ? undefined : clean(v, d); // a shader still loading lists none: take it
      if (x === undefined) continue;
      const slot = `${p.type} ${p.n}`;
      let e = (effectsOf(l) as Draft<Effect>[]).filter((q) => q.type === p.type)[p.n - 1] ?? made.get(slot);
      if (!e) {
        if (!Array.isArray(l.effects)) l.effects = [];
        l.effects.push(newEffect(p.type) as Draft<Effect>);
        e = l.effects[l.effects.length - 1];
        made.set(slot, e);
        added.add(def.name);
      }
      e.params[p.key] = shifted(x, l.start) as any;
    }
    took(p);
  }
}

const sourceLength = (p: Project, l: Layer) =>
  (l.kind === 'video' ? store.state.media.find((m) => m.id === l.media)?.duration : l.kind === 'comp' ? p.comps?.find((c) => c.id === l.comp)?.duration : 0) || null;

/** paste copied effects (added after the ones there) or properties onto the selected clips, and say how many */
export function pastePanelClip(clip: PanelClip) {
  const project = store.state.project;
  // onto an audio track: the one whose effects the panel is in, or the one selected with no clip
  const picked = selectedLayerIds().length > 0;
  const alone = !picked && store.state.mode === 'edit' ? cur(project).tracks.find((t) => t.id === store.state.trackSel && t.kind === 'audio') : undefined;
  const onto = panelTrack() ?? (alone && { scope: 'tfx' as const, id: alone.id, name: alone.name, fx: [] });
  if (onto) return pasteOntoTrack(clip, onto);
  const ids = new Set(selectedLayerIds());
  const targets = cur(project).layers.filter((l) => ids.has(l.id));
  const effects = clip.kind !== 'props';
  if (!(clip.kind !== 'props' ? clip.effects.length : clip.props.length)) return toast(`⚠ No usable ${effects ? 'effects' : 'properties'} on the clipboard`);
  if (!targets.length) return toast(`⚠ Select a clip to paste the ${effects ? 'effects' : 'properties'} onto`);
  const took = new Set<CopiedProp>();
  const added = new Set<string>();
  let count = 0, clips = 0;
  store.edit((p) => {
    for (const l of (containerOf(p, store.state.comp) as Draft<Container>).layers) {
      if (!ids.has(l.id)) continue;
      if (clip.kind === 'effects') {
        const n = addCopies(l, clip.effects);
        count = Math.max(count, n);
        if (n) clips++;
      } else if (clip.kind === 'sounds') {
        if (onClip(l, (list) => addSounds(list, clip.effects, clip.clock.timeline ? 0 : l.start))) { count = clip.effects.length; clips++; }
      } else {
        let any = false;
        const was = l.end - l.start;
        setProps(l, clip.props, sourceLength(project, l as Layer), 1 / outNow().fps, clip.clock, (x) => { took.add(x); any = true; }, added);
        // pasted timing can't stretch footage that stops with its source
        const max = l.end - l.start > was + 1e-6 ? lengthLimit(l as Layer, viewNow(), store.state.media) : null;
        if (max !== null) l.end = Math.min(l.end, l.start + Math.max(was, max));
        if (any) clips++;
      }
    }
  }, { label: effects ? 'Paste effects' : 'Paste properties' });
  const total = clip.kind !== 'props' ? clip.effects.length : clip.props.length;
  const n = clip.kind !== 'props' ? count : took.size;
  const what = (x: number) => (effects ? plural(x, 'effect') : plural(x, 'property', 'properties'));
  if (!n && clip.kind === 'sounds') return toast(`⚠ Nothing pasted: ${targets.length > 1 ? 'these clips have' : 'this clip has'} no sound on`);
  if (!n) return toast(`⚠ Nothing pasted: ${targets.length > 1 ? 'these clips don’t' : 'this clip doesn’t'} take ${total > 1 ? 'any of them' : 'it'}`);
  if (clip.kind === 'sounds' || (clip.kind === 'props' && clip.props.some((p) => p.of === 'sound'))) insp.setOpen('SoundEffects', true);
  if (clip.kind === 'effects' || (clip.kind === 'props' && added.size && clip.props.some((p) => p.of === 'effect'))) insp.setOpen('Effects', true);
  toast([
    `Pasted ${what(n)}${clips > 1 ? ` onto ${clips} clips` : ` onto ${targets.length === 1 ? targets[0].name : '1 clip'}`}`,
    added.size ? `added ${[...added].join(', ')}` : '',
    total > n ? `${total - n} didn’t fit` : '',
  ].filter(Boolean).join(' · '));
}

/** paste copied sound effects, or properties of them, onto an audio track's strip (the timeline's, or the DAW's) */
export function pasteOntoTrack(clip: PanelClip, to: SoundOwner & { name: string }) {
  if (clip.kind === 'effects') return toast('⚠ Nothing pasted: these effects work on a picture, not on a track of sound');
  const props = clip.kind === 'props' ? clip.props.filter((p) => p.of === 'sound') : [];
  const total = clip.kind === 'sounds' ? clip.effects.length : clip.props.length;
  if (!(clip.kind === 'sounds' ? total : props.length)) return toast('⚠ Nothing pasted: no sound effects on the clipboard');
  // keys keep the moment they were at on the timeline they come from
  const dt = clip.clock.timeline ? 0 : clip.clock.from;
  const took = new Set<CopiedProp>(), added = new Set<string>();
  editSoundFx(to, (list) => {
    if (clip.kind === 'sounds') addSounds(list, clip.effects, dt);
    else setSounds(list, props, dt, (p) => took.add(p), added);
  });
  if (to.scope === 'tfx') insp.setOpen('TrackEffects', true);
  const n = clip.kind === 'sounds' ? total : took.size;
  toast([`Pasted ${clip.kind === 'sounds' ? plural(n, 'sound effect') : plural(n, 'property', 'properties')} onto the track ${to.name}`,
    added.size ? `added ${[...added].join(', ')}` : '', total > n ? `${total - n} didn’t fit` : ''].filter(Boolean).join(' · '));
}
