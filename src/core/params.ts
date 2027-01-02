// Parameter evaluation: keyframes + easing + audio/tempo modulation.
import type { AudioData, ScalarName } from './audio';
import { bezierSeg, isHandle, splitBezier } from './curve';
import type { Tempo } from './tempo';
import type { Animated, Easing, Keyframe, Modulation, ParamMap, ParamValue, Prim } from './types';

export interface ParamDef {
  key: string;
  label?: string;
  type: 'number' | 'color' | 'bool' | 'select' | 'text';
  default: Prim;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  group?: string;
  /** shown in the inspector as a hint */
  hint?: string;
  /** not keyframeable (e.g. text content, structural choices) */
  static?: boolean;
  /** text param holding a media id: the inspector shows a media picker of this kind */
  media?: 'image' | 'video' | 'any';
  /** edited by a dedicated UI (e.g. the mesh overlay), not listed in the generic inspector groups */
  hidden?: boolean;
  /** the slider moves by ratios, not amounts (frequencies, times): needs min > 0 */
  log?: boolean;
  /** no audio / beat modulation (the value must be known from the keys alone) */
  noMod?: boolean;
  /** a rate: evalParams also gives `<key>Phase`, its keys added up from time 0 (so that changing it doesn't jump the motion) */
  integrate?: boolean;
  /** a new key takes the easing of the stretch it lands in (else linear), so adding one leaves the curve as it was */
  inheritEase?: boolean;
}

export interface EvalCtx {
  t: number;
  audio: AudioData | null;
  tempo: Tempo;
  layerStart: number;
  layerEnd: number;
}

/** the name a parameter is shown by: its label, else its key spelled out ("lineWidth" → "Line width", "colorA" → "Color A") */
export function paramLabel(def: { key: string; label?: string }): string {
  const s = def.label || def.key.replace(/_+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/ ([A-Z])(?=[a-z])/g, (_, c: string) => ` ${c.toLowerCase()}`).trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const EASINGS: Easing[] = ['linear', 'bezier', 'easeInOut', 'easeIn', 'easeOut', 'expoIn', 'expoOut', 'backIn', 'backOut', 'hold', 'holdNext'];

export function ease(e: Easing | undefined, x: number): number {
  switch (e) {
    case 'hold': return 0;
    case 'holdNext': return 1;
    case 'bezier': return x * x * (3 - 2 * x); // a lone stretch; between keys the curve depends on the neighbours (curve.ts)
    case 'easeIn': return x * x * x;
    case 'easeOut': return 1 - (1 - x) ** 3;
    case 'easeInOut': return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
    case 'expoIn': return x <= 0 ? 0 : 2 ** (10 * (x - 1));
    case 'expoOut': return x >= 1 ? 1 : 1 - 2 ** (-10 * x);
    case 'backIn': { const c = 1.70158; return (c + 1) * x ** 3 - c * x ** 2; }
    case 'backOut': { const c = 1.70158; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; }
    default: return x;
  }
}

/** each easing played backwards: ease(mirrored(e), x) = 1 − ease(e, 1 − x) */
const MIRRORED: Record<Easing, Easing> = {
  linear: 'linear', bezier: 'bezier', easeInOut: 'easeInOut', easeIn: 'easeOut', easeOut: 'easeIn', expoIn: 'expoOut', expoOut: 'expoIn',
  backIn: 'backOut', backOut: 'backIn', hold: 'holdNext', holdNext: 'hold',
};

/**
 * Keyframes over 0..1 played backwards (t → 1 − t): each segment keeps its shape, so its easing moves to the key that
 * now starts it, mirrored. (The unused easing of the last key goes round to the new last one: twice = as before.)
 */
export function mirrorKeys(keys: Keyframe[]): Keyframe[] {
  const k = keys.slice().sort((x, y) => x.t - y.t), n = k.length;
  return k.map((_, j) => {
    const q = k[n - 1 - j], e = k[(2 * n - 2 - j) % n].e;
    const flip = (h: unknown) => (isHandle(h) ? [-h[0], h[1]] as [number, number] : undefined);
    const hi = flip(q.ho), ho = flip(q.hi);
    return { t: +(1 - q.t).toFixed(6), v: q.v, ...(e ? { e: MIRRORED[e] } : { e: 'linear' as const }), ...(hi ? { hi } : {}), ...(ho ? { ho } : {}), ...(q.br ? { br: true } : {}) };
  });
}

export function isAnimated(v: ParamValue | undefined): v is Animated {
  return typeof v === 'object' && v !== null;
}

// ---- colour helpers -------------------------------------------------------

export type RGBA = [number, number, number, number];

export function parseColor(c: string): RGBA {
  if (c.startsWith('#')) {
    let h = c.slice(1);
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('');
    const n = parseInt(h.slice(0, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(',').map((s) => parseFloat(s));
    return [p[0], p[1], p[2], p[3] ?? 1];
  }
  return [255, 255, 255, 1];
}

export function rgba([r, g, b, a]: RGBA): string {
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${+a.toFixed(3)})`;
}

export function withAlpha(c: string, a: number): string {
  const p = parseColor(c);
  return rgba([p[0], p[1], p[2], p[3] * a]);
}

export function mixColor(a: string, b: string, x: number): string {
  const pa = parseColor(a);
  const pb = parseColor(b);
  return rgba(pa.map((v, i) => v + (pb[i] - v) * x) as RGBA);
}

const isColor = (v: unknown) => typeof v === 'string' && (v.startsWith('#') || v.startsWith('rgb'));

// ---- number vectors (e.g. mesh deforms): keyframeable strings "vec:1,2,3" that interpolate component-wise ----

export const VEC = 'vec:';
export const isVec = (v: unknown): v is string => typeof v === 'string' && v.startsWith(VEC);
export function parseVec(v: unknown, n = 0): number[] {
  const out = isVec(v) && v.length > VEC.length ? v.slice(VEC.length).split(',').map(Number) : [];
  while (out.length < n) out.push(0);
  return out.map((x) => (Number.isFinite(x) ? x : 0));
}
export const fmtVec = (a: ArrayLike<number>) => VEC + Array.from(a, (x) => +x.toFixed(2)).join(',');
function mixVec(a: string, b: string, x: number): string {
  const va = parseVec(a), vb = parseVec(b);
  const n = Math.max(va.length, vb.length);
  const o = new Array<number>(n);
  for (let i = 0; i < n; i++) o[i] = (va[i] ?? 0) + ((vb[i] ?? 0) - (va[i] ?? 0)) * x;
  return fmtVec(o);
}

// ---- keyframes ------------------------------------------------------------

export function sortedKeys(a: Animated): Keyframe[] {
  return (a.$k ?? []).slice().sort((x, y) => x.t - y.t);
}

/** Value from keyframes (or static base) at time t, before modulation. */
export function baseAt(raw: ParamValue | undefined, t: number, fallback: Prim): Prim {
  if (raw === undefined) return fallback;
  if (!isAnimated(raw)) return raw;
  const ks = raw.$k;
  if (!ks || ks.length === 0) return raw.v ?? fallback;
  const k = ks.length > 1 ? sortedKeys(raw) : ks;
  if (t <= k[0].t) return k[0].v;
  const last = k[k.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < k.length - 1 && k[i + 1].t <= t) i++;
  const a = k[i];
  const b = k[i + 1];
  if (a.e === 'bezier') return bezierAt(k, i, t);
  const x = ease(a.e, (t - a.t) / Math.max(1e-9, b.t - a.t));
  if (typeof a.v === 'number' && typeof b.v === 'number') return a.v + (b.v - a.v) * x;
  if (isColor(a.v) && isColor(b.v)) return mixColor(a.v as string, b.v as string, x);
  if (isVec(a.v) && isVec(b.v)) return mixVec(a.v, b.v, x);
  return x >= 1 ? b.v : a.v;
}

/** a bezier stretch (curve.ts): numbers follow their handles, colours and vectors the automatic curve per component */
function bezierAt(k: Keyframe[], i: number, t: number): Prim {
  const a = k[i], b = k[i + 1];
  if (typeof a.v === 'number' && typeof b.v === 'number') return segNumber(k, i, t);
  const read: ((v: Prim) => number[]) | null = isColor(a.v) && isColor(b.v) ? (v) => (isColor(v) ? parseColor(v as string) : [])
    : isVec(a.v) && isVec(b.v) ? (v) => (isVec(v) ? parseVec(v) : []) : null;
  if (!read) return t >= b.t ? b.v : a.v;
  const at = new Map<number, number[]>();
  const comps = (j: number) => { let c = at.get(j); if (!c) at.set(j, (c = k[j] ? read(k[j].v) : [])); return c; };
  const n = Math.max(comps(i).length, comps(i + 1).length);
  const out = Array.from({ length: n }, (_, c) => bezierSeg(k, i, t, (j) => { const x = comps(j); return x.length ? x[c] ?? 0 : NaN; }, false));
  if (isVec(a.v)) return fmtVec(out);
  return rgba(out.map((x, c) => Math.max(0, Math.min(c < 3 ? 255 : 1, x))) as RGBA);
}

/** the value at time t on the stretch from key i to key i + 1 of a sorted number curve */
export function segNumber(k: Keyframe[], i: number, t: number): number {
  const a = k[i], b = k[i + 1];
  if (a.e === 'bezier') return bezierSeg(k, i, t, (j) => (typeof k[j]?.v === 'number' ? (k[j].v as number) : NaN));
  return Number(a.v) + (Number(b.v) - Number(a.v)) * ease(a.e, Math.max(0, Math.min(1, (t - a.t) / Math.max(1e-9, b.t - a.t))));
}

export function modSource(m: Modulation, ctx: EvalCtx): number {
  const { t, audio, tempo } = ctx;
  let v = 0;
  switch (m.src) {
    case 'beat': v = Math.exp(-tempo.at(t).sinceBeat / Math.max(0.01, m.release ?? 0.15)); break;
    case 'bar': v = Math.exp(-tempo.at(t).sinceBar / Math.max(0.01, m.release ?? 0.4)); break;
    case 'lfo': v = 0.5 - 0.5 * Math.cos((2 * Math.PI * tempo.at(t).beat) / Math.max(0.25, m.release ?? 4)); break;
    case 'sectionProgress': v = Math.max(0, Math.min(1, tempo.at(t).sectionProgress)); break;
    case 'layerProgress': v = Math.max(0, Math.min(1, (t - ctx.layerStart) / Math.max(1e-6, ctx.layerEnd - ctx.layerStart))); break;
    default: v = audio ? audio.scalar(m.src as ScalarName, t, m.release ?? 0.08) : 0;
  }
  if (m.gate) v = Math.max(0, v - m.gate) / Math.max(1e-6, 1 - m.gate);
  if (m.curve && m.curve !== 1) v = Math.pow(v, m.curve);
  return v;
}

export function evalParam(raw: ParamValue | undefined, def: ParamDef | undefined, ctx: EvalCtx): Prim {
  const fallback = def?.default ?? 0;
  let v = baseAt(raw, ctx.t, fallback);
  if (isAnimated(raw) && raw.$mod?.length && typeof v === 'number') {
    for (const m of raw.$mod) v = (v as number) + m.amount * modSource(m, ctx);
    if (def?.type === 'number' && def.min !== undefined && def.max !== undefined) {
      // allow modulation to overshoot the UI range a bit but not explode
      const span = def.max - def.min;
      v = Math.max(def.min - span, Math.min(def.max + span, v as number));
    }
  }
  if (def?.type === 'number' && typeof v !== 'number') v = Number(v) || 0;
  return v;
}

export type Values = Record<string, any>;

export function evalParams(map: ParamMap, defs: ParamDef[], ctx: EvalCtx): Values {
  const out: Values = {};
  for (const d of defs) {
    out[d.key] = evalParam(map[d.key], d, ctx);
    if (d.integrate) out[`${d.key}Phase`] = integralAt(map[d.key], ctx.t, Number(d.default) || 0);
  }
  return out;
}

/** the area under a number's keys from 0 to t (a still value: value × t). Midpoints: exact on holds and linear stretches */
export function integralAt(raw: ParamValue | undefined, t: number, fallback: number): number {
  if (!isAnimated(raw) || !raw.$k?.length) return Number(baseAt(raw, t, fallback)) * t;
  const cuts = [0, ...sortedKeys(raw).map((k) => k.t).filter((k) => k > 0 && k < t), t];
  let sum = 0;
  for (let c = 1; c < cuts.length; c++) {
    const a = cuts[c - 1], h = (cuts[c] - a) / 32;
    for (let i = 0; i < 32; i++) sum += Number(baseAt(raw, a + (i + 0.5) * h, fallback)) * h;
  }
  return sum;
}

export function defaults(defs: ParamDef[]): ParamMap {
  const o: ParamMap = {};
  for (const d of defs) o[d.key] = d.default;
  return o;
}

// ---- editing helpers (used by the editor) ------------------------------------

const EPS = 1e-3;

export function keyAt(raw: ParamValue | undefined, t: number): Keyframe | undefined {
  return isAnimated(raw) ? raw.$k?.find((k) => Math.abs(k.t - t) < EPS) : undefined;
}

export function setKey(raw: ParamValue | undefined, t: number, v: Prim, e?: Easing): Animated {
  const a: Animated = isAnimated(raw) ? { ...raw } : { v: raw };
  const ks = (a.$k ?? []).filter((k) => Math.abs(k.t - t) >= EPS);
  const prev = a.$k?.find((k) => Math.abs(k.t - t) < EPS);
  // a new key on a bezier curve belongs to it: the key before it (else the one after) decides
  const byTime = ks.slice().sort((x, y) => x.t - y.t);
  const near = byTime.filter((k) => k.t < t).pop() ?? byTime[0];
  ks.push({ ...prev, t, v, e: e ?? prev?.e ?? (near?.e === 'bezier' ? 'bezier' : 'easeInOut') });
  a.$k = ks.sort((x, y) => x.t - y.t);
  return a;
}

/**
 * Add a key at time t where the param already is. On a hand-shaped bezier the curve stays exactly as it was; an
 * automatic one stays automatic (the new key re-smooths as it is moved).
 */
export function insertKey(raw: ParamValue | undefined, t: number, fallback: Prim): Animated {
  const k = isAnimated(raw) ? sortedKeys(raw) : [];
  const i = k.findIndex((a, j) => j < k.length - 1 && a.t < t - EPS && k[j + 1].t > t + EPS);
  if (i >= 0 && k[i].e === 'bezier' && (k[i].ho || k[i + 1].hi) && typeof k[i].v === 'number' && typeof k[i + 1].v === 'number') {
    return { ...(raw as Animated), $k: splitBezier(k, i, t) };
  }
  return setKey(raw, t, baseAt(raw, t, fallback), i >= 0 ? k[i].e : undefined);
}

export function removeKey(raw: ParamValue | undefined, t: number): ParamValue | undefined {
  if (!isAnimated(raw) || !raw.$k) return raw;
  const ks = raw.$k.filter((k) => Math.abs(k.t - t) >= EPS);
  return simplify({ ...raw, $k: ks, v: ks.length ? raw.v : raw.$k.find((k) => Math.abs(k.t - t) < EPS)?.v ?? raw.v });
}

/** the easing to give a key set at t (undefined = setKey's own: what the key there has, else easeInOut) */
export function easeForKey(def: ParamDef, raw: ParamValue | undefined, t: number): Easing | undefined {
  if (!def.inheritEase || keyAt(raw, t)) return undefined;
  const before = isAnimated(raw) ? sortedKeys(raw).filter((k) => k.t < t).pop() : undefined;
  return before?.e ?? 'linear';
}

/** Set the value at time t: updates the key under the playhead if animated, else the static value. */
export function setValue(raw: ParamValue | undefined, t: number, v: Prim, autoKey: boolean, e?: Easing): ParamValue {
  if (isAnimated(raw)) {
    if (raw.$k?.length) return setKey(raw, t, v, e);
    return { ...raw, v };
  }
  return autoKey ? setKey(raw, t, v, e) : v;
}

/** Collapse an Animated with no keys and no mods back to a primitive. */
export function simplify(a: Animated): ParamValue {
  const hasK = !!a.$k?.length;
  const hasM = !!a.$mod?.length;
  if (!hasK && !hasM) return a.v ?? 0;
  const o: Animated = {};
  if (hasK) o.$k = a.$k;
  if (hasM) o.$mod = a.$mod;
  if (!hasK) o.v = a.v;
  return o;
}

export function setMods(raw: ParamValue | undefined, mods: Modulation[], current: Prim): ParamValue {
  const a: Animated = isAnimated(raw) ? { ...raw } : { v: raw ?? current };
  a.$mod = mods;
  return simplify(a);
}

export function allKeyTimes(map: ParamMap): number[] {
  const s = new Set<number>();
  for (const v of Object.values(map)) if (isAnimated(v)) v.$k?.forEach((k) => s.add(k.t));
  return [...s].sort((a, b) => a - b);
}

export function shiftKeys(map: ParamMap, dt: number): ParamMap {
  const o: ParamMap = {};
  for (const [k, v] of Object.entries(map)) {
    o[k] = isAnimated(v) && v.$k ? { ...v, $k: v.$k.map((kf) => ({ ...kf, t: kf.t + dt })) } : v;
  }
  return o;
}
