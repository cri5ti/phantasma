// Copy / paste of what is selected in the properties panel — effect cards, or property rows — as JSON on the OS
// clipboard, so it reaches other clips, compositions, projects and a text editor. Keyframe times are written relative
// to the clip's start and land relative to the start of the clip pasted onto. What arrives may be hand-written: only
// values that fit the property are taken.
import type { Draft } from 'immer';
import { effectDef } from '../comp/effects';
import { effectRowIds, effectsOf } from '../core/effects';
import { isHandle } from '../core/curve';
import { EASINGS, isAnimated, defaults, type ParamDef } from '../core/params';
import { canRemap, isRemapped, setRemap, timeDef } from '../core/remap';
import { containerOf, lengthLimit, type Container } from '../core/timeline';
import { BLEND_MODES, type Animated, type Effect, type Keyframe, type Layer, type Modulation, type ParamMap, type ParamValue, type Prim, type Project } from '../core/types';
import { getGen } from '../gen/registry';
import { layerDefs } from './dopesheet';
import { newEffect, removeEffects, worksOn } from './effectActions';
import { selectedLayerIds } from './groups';
import { insp } from './insp';
import { MOD_SOURCES } from './ParamField';
import { hasRow } from './Props';
import { store } from './store';
import { toast } from './toast';
import { cur, findClip } from './tracks';

interface CopiedEffect { type: string; enabled: boolean; params: ParamMap }
type CopiedProp = { key: string; value: ParamValue } & (
  /** the clip's own settings: start, end, fades, blend … */
  | { of: 'timing' }
  | { of: 'clip' }
  | { of: 'mask'; index: number }
  /** `n`: the n-th effect of that type on the clip (from 1) */
  | { of: 'effect'; type: string; n: number }
);
export type PanelClip = { kind: 'effects'; effects: CopiedEffect[] } | { kind: 'props'; props: CopiedProp[] };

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
  const s = store.state;
  if (s.mode !== 'edit' || !insp.state.armed || s.sel.section !== undefined || s.sel.groupId || s.sel.trans) return undefined;
  return findClip(s.sel.layerId);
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

export function write(json: object, done: string) {
  const fail = () => toast('⚠ Couldn’t write to the clipboard');
  if (!navigator.clipboard) return fail();
  navigator.clipboard.writeText(JSON.stringify(json, null, 2)).then(() => toast(done), fail);
}

/** Ctrl+C with the keys in the panel: the selected effects, else the selected (or current) property rows. */
export function copyFromPanel(): boolean {
  const l = panelClip();
  if (!l) return false;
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
  write({ mvgen: 'properties', properties: [...props.values()] }, `Copied ${plural(props.size, 'property', 'properties')}`);
  return true;
}

/** Delete with effect cards selected: they go, not the clip */
export function deletePickedEffects(): boolean {
  const l = panelClip();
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

function asProp(p: unknown): CopiedProp | null {
  if (!isObj(p) || typeof p.key !== 'string' || p.key === '__proto__' || !(isPrim(p.value) || isObj(p.value))) return null;
  const base = { key: p.key, value: p.value as ParamValue };
  if (p.of === 'timing' || p.of === 'clip') return { ...base, of: p.of };
  if (p.of === 'mask' && isNum(p.index)) return { ...base, of: 'mask', index: p.index };
  if (p.of === 'effect' && typeof p.type === 'string') return { ...base, of: 'effect', type: p.type, n: isNum(p.n) ? p.n : 1 };
  return null;
}

/** what a clipboard text holds for clips, if it is ours: copied effects / properties, or bare effect JSON */
export function readPanelClip(text: string): PanelClip | null {
  const s = text.trim();
  if (!s.startsWith('{') && !s.startsWith('[')) return null;
  let j: unknown;
  try { j = JSON.parse(s); } catch { return null; }
  if (isObj(j) && j.mvgen === 'properties') {
    const props = (Array.isArray(j.properties) ? j.properties : []).map(asProp).filter((p): p is CopiedProp => !!p);
    return { kind: 'props', props };
  }
  const ours = isObj(j) && j.mvgen === 'effects';
  const list: unknown[] = ours ? ((j as { effects?: unknown }).effects as unknown[]) : Array.isArray(j) ? j : [j];
  if (!Array.isArray(list)) return { kind: 'effects', effects: [] };
  const effects = list.map(asEffect).filter((e): e is CopiedEffect => !!e);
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

const order = (p: CopiedProp) => (p.of === 'timing' ? 0 : p.key === 'remap' || p.key === '$gen' ? 1 : p.of === 'effect' ? 3 + p.n / 1000 : 2);

/** set copied properties on a clip; calls `took` for each one it has */
function setProps(l: Draft<Layer>, props: CopiedProp[], srcLen: number | null, frame: number, took: (p: CopiedProp) => void, added: Set<string>) {
  // timing first: keyframes then land relative to the clip's new start
  const times = props.filter((p) => p.of === 'timing' && (p.key === 'start' || p.key === 'end') && isNum(p.value) && p.value >= 0);
  const next = { start: l.start, end: l.end };
  for (const p of times) next[p.key as 'start' | 'end'] = p.value as number;
  if (times.length && next.end - next.start >= frame - 1e-6) { Object.assign(l, next); times.forEach(took); }
  const made = new Map<string, Draft<Effect>>();
  for (const p of [...props].sort((a, b) => order(a) - order(b))) {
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
  const ids = new Set(selectedLayerIds());
  const targets = cur(project).layers.filter((l) => ids.has(l.id));
  const effects = clip.kind === 'effects';
  if (!(effects ? clip.effects.length : clip.props.length)) return toast(`⚠ No usable ${effects ? 'effects' : 'properties'} on the clipboard`);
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
      } else {
        let any = false;
        const was = l.end - l.start;
        setProps(l, clip.props, sourceLength(project, l as Layer), 1 / project.fps, (x) => { took.add(x); any = true; }, added);
        // pasted timing can't stretch footage that stops with its source
        const max = l.end - l.start > was + 1e-6 ? lengthLimit(l as Layer, p, store.state.media) : null;
        if (max !== null) l.end = Math.min(l.end, l.start + Math.max(was, max));
        if (any) clips++;
      }
    }
  }, { label: effects ? 'Paste effects' : 'Paste properties' });
  const total = clip.kind === 'effects' ? clip.effects.length : clip.props.length;
  const n = clip.kind === 'effects' ? count : took.size;
  const what = (x: number) => (effects ? plural(x, 'effect') : plural(x, 'property', 'properties'));
  if (!n) return toast(`⚠ Nothing pasted: ${targets.length > 1 ? 'these clips don’t' : 'this clip doesn’t'} take ${total > 1 ? 'any of them' : 'it'}`);
  if (effects || added.size) insp.setOpen('Effects', true);
  toast([
    `Pasted ${what(n)}${clips > 1 ? ` onto ${clips} clips` : ` onto ${targets.length === 1 ? targets[0].name : '1 clip'}`}`,
    added.size ? `added ${[...added].join(', ')}` : '',
    total > n ? `${total - n} didn’t fit` : '',
  ].filter(Boolean).join(' · '));
}
