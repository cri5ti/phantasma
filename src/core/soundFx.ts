// The DAW's effects (core/daw.ts FX_DEFS) as keyframeable parameters, the way a clip's picture effects are: their
// definitions for the properties panel, every map of them that can hold keys, and what they are worth at a moment.
// Keys are on the clock of what holds the effect: its composition's for a clip or an audio track, the session's for a
// DAW track. Settings that make the effect be built again (a room's size, a filter's kind) are `static`: no keys.
import { EQ_BAND_RANGE, FX_DEFS, playableFx, type FxParamDef } from './daw';
import { baseAt, isAnimated, shiftKeys, simplify, type ParamDef } from './params';
import type { DawEffect, DawFxType, EqBand, Layer, ParamMap, ParamValue } from './types';

const UNIT: Record<string, string> = { dB: ' (dB)', Hz: ' (Hz)', s: ' (s)', m: ' (m)' };
const toDef = (p: FxParamDef): ParamDef => ({
  key: p.key, label: `${p.label}${UNIT[p.unit ?? ''] ?? ''}`, type: 'number', default: p.def, min: p.min, max: p.max,
  step: p.step ?? (p.unit === 'dB' ? 0.1 : 1), noMod: true, ...(p.log ? { log: true } : {}), ...(p.fixed || p.choices ? { static: true } : {}),
  ...(p.fixed ? { hint: `${p.label}: one value for the whole sound (it can't be keyframed)` } : {}),
});
const DEFS = Object.fromEntries(Object.entries(FX_DEFS).map(([type, d]) => [type, d.params.map(toDef)])) as Record<DawFxType, ParamDef[]>;

/** an effect's parameters as the properties panel, the key rows and the graph take them */
export const soundFxDefs = (type: DawFxType): ParamDef[] => DEFS[type] ?? [];

/** an EQ band's numbers; its kind and on / off aren't keyframeable */
export const BAND_DEFS: ParamDef[] = [
  { key: 'freq', label: 'Frequency (Hz)', type: 'number', default: 1000, min: EQ_BAND_RANGE.freq[0], max: EQ_BAND_RANGE.freq[1], step: 1, log: true, noMod: true },
  { key: 'gain', label: 'Gain (dB)', type: 'number', default: 0, min: EQ_BAND_RANGE.gain[0], max: EQ_BAND_RANGE.gain[1], step: 0.1, noMod: true },
  { key: 'q', label: 'Q', type: 'number', default: 0.71, min: EQ_BAND_RANGE.q[0], max: EQ_BAND_RANGE.q[1], step: 0.01, log: true, noMod: true },
];

const NONE: DawEffect[] = [];
/** the effects of a clip's own sound; what this version can't play is skipped */
export const soundFxOf = (l: { sound?: { fx?: unknown } }): DawEffect[] => (Array.isArray(l.sound?.fx) && l.sound.fx.length ? playableFx(l.sound.fx) : NONE);

export const bandsOf = (f: DawEffect): EqBand[] => (Array.isArray(f.bands) ? f.bands.filter((b) => !!b && typeof b === 'object') : []);
/** a band's numbers, as a map of parameters */
export const bandMap = (b: EqBand) => b as unknown as ParamMap;

/** every map of these effects that can hold keyframes */
export const soundFxMaps = (list: DawEffect[]): ParamMap[] => list.flatMap((f) => [f.params, ...bandsOf(f).map(bandMap)]);

/** run `fn` over every parameter map of the effects, putting what it returns in its place (on a draft, or a copy) */
export function mapSoundFx(list: DawEffect[], fn: (m: ParamMap) => ParamMap) {
  for (const f of list) {
    if (!f?.params || typeof f.params !== 'object') continue;
    const p = fn(f.params);
    if (p !== f.params) f.params = p;
    if (Array.isArray(f.bands)) f.bands.forEach((b, i) => {
      if (!b || typeof b !== 'object') return;
      const q = fn(bandMap(b));
      if (q !== bandMap(b)) f.bands![i] = q as unknown as EqBand;
    });
  }
}

/** shift the effects' keyframes by dt, in place */
export const shiftSoundFx = (list: DawEffect[], dt: number) => mapSoundFx(list, (m) => shiftKeys(m, dt));

/** time put in at `at` (dt > 0), or the stretch before it taken out (dt < 0): keys there go, later ones move along */
export const sweepSoundFx = (list: DawEffect[], at: number, dt: number) => mapSoundFx(list, (m) => {
  const out: ParamMap = {};
  for (const [k, v] of Object.entries(m)) {
    if (!isAnimated(v) || !v.$k?.length) { out[k] = v; continue; }
    const keys = v.$k.filter((q) => dt > 0 || q.t < at + dt - 1e-6 || q.t >= at - 1e-6).map((q) => (q.t >= at - 1e-6 ? { ...q, t: Math.max(0, +(q.t + dt).toFixed(6)) } : q));
    out[k] = keys.length ? { ...v, $k: keys } : simplify({ ...v, $k: undefined, v: baseAt(v, at, 0) });
  }
  return out;
});

const within = (v: unknown, d: ParamDef): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : Number(d.default);
  return Math.max(d.min!, Math.min(d.max!, n));
};
/** a value kept in its parameter's range, keys and all: past it an effect does nothing more, or does harm */
export function inRange(v: ParamValue, d: ParamDef): ParamValue {
  if (!isAnimated(v)) return within(v, d);
  const out = { ...v };
  if (v.$k) out.$k = v.$k.map((k) => (within(k.v, d) === k.v ? k : { ...k, v: within(k.v, d) }));
  if (v.v !== undefined) out.v = within(v.v, d);
  return out;
}

/** an effect with plain numbers: what it does at one moment */
export interface FxNow {
  type: DawFxType;
  params: Record<string, number>;
  bands: { type: EqBand['type']; on: boolean; freq: number; gain: number; q: number }[];
}

const at = (raw: ParamValue | undefined, d: ParamDef, t: number) => within(baseAt(raw, d.static ? 0 : t, d.default), d);
/** the effect at second t of its clock. Parameters an older project doesn't have take their defaults */
export function fxAt(f: DawEffect, t = 0): FxNow {
  const params: Record<string, number> = {};
  for (const d of soundFxDefs(f.type)) params[d.key] = at(f.params?.[d.key], d, t);
  const bands = bandsOf(f).map((b) => {
    const [freq, gain, q] = BAND_DEFS.map((d) => at(bandMap(b)[d.key], d, t));
    return { type: b.type, on: !!b.on, freq, gain, q };
  });
  return { type: f.type, params, bands };
}

/** the times of the effect's first and last key, or null when nothing about it moves */
export function fxKeySpan(f: DawEffect): [number, number] | null {
  let a = Infinity, b = -Infinity;
  const see = (m: ParamMap, defs: ParamDef[]) => {
    for (const d of defs) {
      const v = m[d.key];
      if (d.static || !isAnimated(v) || !v.$k?.length) continue;
      for (const k of v.$k) { a = Math.min(a, k.t); b = Math.max(b, k.t); }
    }
  };
  if (f.params) see(f.params, soundFxDefs(f.type));
  for (const x of bandsOf(f)) if (x.on) see(bandMap(x), BAND_DEFS);
  return b >= a ? [a, b] : null;
}

/** the most a parameter gets to, over all its keys */
export function fxMost(f: DawEffect, key: string): number {
  const d = soundFxDefs(f.type).find((x) => x.key === key)!;
  const v = f.params?.[key];
  return isAnimated(v) && v.$k?.length ? Math.max(...v.$k.map((k) => within(k.v, d))) : at(v, d, 0);
}

/** row ids of a rack's effects, like comp effects' ("sfx.reverb", "sfx.reverb#2"): `prefix` says whose they are */
export function soundRowIds(list: { type: string }[], prefix: SoundScope): string[] {
  const nth = new Map<string, number>();
  return list.map((e) => { const n = (nth.get(e.type) ?? 0) + 1; nth.set(e.type, n); return `${prefix}.${e.type}${n > 1 ? `#${n}` : ''}`; });
}
/** whose effects: a clip's own (sfx), a timeline audio track's strip (tfx), a DAW track's (dfx) */
export type SoundScope = 'sfx' | 'tfx' | 'dfx';

/** what a row id of a rack is about: the effect, the EQ band (if it is one of a band's) and the parameter */
export function soundRow(list: DawEffect[], prefix: SoundScope, id: string): { fx: DawEffect; nth: number; band?: number; key: string } | null {
  const ids = soundRowIds(list, prefix);
  const i = ids.findIndex((r) => id.startsWith(`${r}.`));
  if (i < 0) return null;
  const rest = id.slice(ids[i].length + 1).split('.');
  const nth = list.slice(0, i + 1).filter((x) => x.type === list[i].type).length;
  return rest.length > 1 ? { fx: list[i], nth, band: Number(rest[0]), key: rest[1] } : { fx: list[i], nth, key: rest[0] };
}

/** the keyframe path of a clip's sound effect parameter ("s.<effect>.<key>", "s.<effect>.<band>.<key>") */
export const soundPath = (r: { fx: DawEffect; band?: number; key: string }) => `s.${r.fx.id}.${r.band !== undefined ? `${r.band}.` : ''}${r.key}`;
/** the map such a path points into */
export function soundPathMap(l: Pick<Layer, 'sound'>, path: string): { map: ParamMap; fx: DawEffect; band?: number } | undefined {
  const [, id, band, key] = path.split('.');
  const fx = soundFxOf(l).find((f) => f.id === id);
  if (!fx) return undefined;
  if (key === undefined) return { map: fx.params, fx };
  const b = fx.bands?.[Number(band)];
  return b && typeof b === 'object' ? { map: bandMap(b), fx, band: Number(band) } : undefined;
}
