// The colour effects used to be three: Color, Tones and Channels. They are one now, Color correction (type 'color'). Projects,
// snapshots, templates and copied effects from before are carried over here, and the picture stays the same:
//   · Channels: gain and gamma keep their names; its "lift" was added to the whole channel, which is what Offset does
//   · Tones: the colours pushed into shadows, midtones and highlights are the log wheels; the balance moves both ranges
//   · effects next to each other become one where its stages run in the same order (Channels, Color, Tones: how Match shot and
//     the looks set them up). Otherwise they stay two effects.
import { evalParam, isAnimated, parseColor, sortedKeys } from './params';
import type { Effect, Layer, ParamMap, ParamValue, Project } from './types';

const CH = ['R', 'G', 'B'] as const;

/** a colour's push per channel at full amount: its deviation from its own grey (so it moves hue, not brightness) */
export function tintPush(c: unknown): [number, number, number] {
  const [r, g, b] = parseColor(typeof c === 'string' ? c : '#808080');
  const m = (r + g + b) / 3;
  return [r, g, b].map((v) => (0.6 * (v - m)) / 255) as [number, number, number];
}

/** a + k · value, for a still value, every key and the modulation */
function scaled(raw: ParamValue | undefined, k: number, a = 0): ParamValue | undefined {
  const f = (v: unknown) => +(a + k * (typeof v === 'number' ? v : 0)).toFixed(6);
  if (raw === undefined) return undefined;
  if (!isAnimated(raw)) return f(raw);
  const out = { ...raw };
  if (raw.v !== undefined) out.v = f(raw.v);
  if (raw.$k) {
    out.$k = raw.$k.map((q) => {
      const x = { ...q, v: f(q.v) };
      // (the handles of a hand-shaped curve are in values, from their key)
      for (const h of ['hi', 'ho'] as const) if (x[h]) x[h] = [x[h]![0], x[h]![1] * k];
      return x;
    });
  }
  if (raw.$mod) out.$mod = raw.$mod.map((m) => ({ ...m, amount: m.amount * k }));
  return out;
}

/** a tint (colour × amount) as the three numbers of a log wheel */
function wheelOf(col: ParamValue | undefined, amt: ParamValue | undefined): (ParamValue | undefined)[] {
  if (amt === undefined || amt === 0) return [undefined, undefined, undefined];
  const still = !isAnimated(col) ? col : !col.$k?.length ? col.v : undefined;
  if (still !== undefined || col === undefined) return tintPush(still).map((p) => scaled(amt, p));
  // the colour moves too: a key wherever either has one
  const times = [...new Set([...sortedKeys(col as never), ...(isAnimated(amt) ? sortedKeys(amt) : [])].map((k) => k.t))].sort((a, b) => a - b);
  const at = (raw: ParamValue, t: number) => evalParam(isAnimated(raw) ? { ...raw, $mod: undefined } : raw, undefined, { t } as never);
  const keys = times.map((t) => ({ t, a: Number(at(amt, t)) || 0, p: tintPush(at(col!, t)) }));
  return CH.map((_, i) => ({ $k: keys.map((k) => ({ t: k.t, v: +(k.a * k.p[i]).toFixed(6), e: 'easeInOut' as const })) }));
}

const put = (to: ParamMap, key: string, v: ParamValue | undefined) => { if (v !== undefined) to[key] = v; };

function convert(e: Effect): Effect {
  const p = e.params, out: ParamMap = {};
  if (e.type === 'channels') {
    for (const [k, v] of Object.entries(p)) put(out, k.replace(/^(g[RGB])Lift$/, '$1Off'), v);
  } else {
    for (const k of ['gBlacks', 'gShadows', 'gMids', 'gHighlights', 'gWhites']) put(out, k, p[k]);
    for (const [to, col, amt] of [['Shad', 'gShadowCol', 'gShadowAmt'], ['Mid', 'gMidCol', 'gMidAmt'], ['High', 'gHighCol', 'gHighAmt']]) {
      wheelOf(p[col], p[amt]).forEach((v, i) => put(out, `g${CH[i]}${to}`, v));
    }
    if (p.gBalance !== undefined && p.gBalance !== 0) { put(out, 'gLowRange', scaled(p.gBalance, 0.25, 0.275)); put(out, 'gHighRange', scaled(p.gBalance, 0.25, 0.725)); }
  }
  return { ...e, type: 'color', params: out };
}

/** the stage of the grade a setting belongs to (comp/common.ts gradeSpec), −1 for one it doesn't know */
function stage(key: string): number {
  if (/^g(Exposure|Temp|TintGM)$/.test(key)) return 0;
  if (/^g[RGB](Gain|Off|Lift|Gamma)$/.test(key)) return 1;
  if (/^g(Contrast|Pivot)$/.test(key)) return 2;
  if (/^g(Sat|Hue)$/.test(key)) return 3;
  if (key === 'gVibrance') return 4;
  return /^g(Blacks|Shadows|Mids|Highlights|Whites|LowRange|HighRange|[RGB](Shad|Mid|High))$/.test(key) ? 5 : -1;
}
const NEUTRAL: Record<string, number> = { gSat: 1, gPivot: 0.45, gMix: 1 };
const neutral = (k: string, v: ParamValue) => !isAnimated(v) && v === (NEUTRAL[k] ?? (/(Gain|Gamma)$/.test(k) ? 1 : 0));
const stages = (e: Effect) => Object.entries(e.params).filter(([k, v]) => !neutral(k, v)).map(([k]) => stage(k));

/** two grades in a row as one, or null when that would change the picture */
function joined(a: Effect, b: Effect): Effect | null {
  if (a.enabled !== b.enabled) return null;
  const x = stages(a), y = stages(b);
  if (x.includes(-1) || y.includes(-1)) return null;
  // (a picture clipped by the exposure stays clipped for the gain after it: those two don't join)
  if (x.length && y.length && (Math.max(...x) >= Math.min(...y) || (Math.max(...x) === 0 && Math.min(...y) === 1))) return null;
  const used = (e: Effect) => Object.fromEntries(Object.entries(e.params).filter(([k, v]) => !neutral(k, v)));
  return { ...a, params: { ...used(a), ...used(b) } };
}

const isOld = (e: unknown) => { const t = (e as Effect | null)?.type; return t === 'tones' || t === 'channels'; };

/** a copied setting of an old colour effect, as [its key now]; null for one that has no single heir (split toning) */
export const convertKey = (type: string, key: string): string | null =>
  (type === 'channels' ? key.replace(/^(g[RGB])Lift$/, '$1Off') : /^g(Blacks|Shadows|Mids|Highlights|Whites)$/.test(key) ? key : null);

/** an effect list with the old colour effects as Color correction; the same list when it has none */
export function convertEffects<T extends Effect>(list: T[]): T[] {
  if (!Array.isArray(list) || !list.some(isOld)) return list;
  const out: T[] = [];
  let was = false; // the last one came from, or joined, an old one
  for (const e of list) {
    const old = isOld(e), last = out[out.length - 1];
    const now = old ? convert(e.params && typeof e.params === 'object' ? e : { ...e, params: {} }) as T : e;
    const one: T | null = (old || was) && now?.type === 'color' && last?.type === 'color' ? joined(last, now) as T | null : null;
    if (one) out[out.length - 1] = one; else out.push(now);
    was = old || !!one || now?.type === 'color';
  }
  return out;
}

type Carrier = { effects?: Effect[] };
const each = <T extends Carrier>(list: T[] | undefined): T[] | undefined => {
  if (!list?.some((l) => Array.isArray(l.effects) && l.effects.some(isOld))) return list;
  return list.map((l) => { const fx = l.effects && convertEffects(l.effects); return fx === l.effects ? l : { ...l, effects: fx }; });
};

/** the project with every clip's and template's old colour effects converted; the same object when there are none */
export function convertGrades<P extends Pick<Project, 'layers' | 'comps' | 'templates'>>(p: P): P {
  const layers = each<Layer>(p.layers)!;
  const comps = p.comps?.some((c) => each(c.layers) !== c.layers) ? p.comps.map((c) => { const l = each(c.layers)!; return l === c.layers ? c : { ...c, layers: l }; }) : p.comps;
  const templates = each(p.templates as Carrier[] | undefined) as Project['templates'];
  if (layers === p.layers && comps === p.comps && templates === p.templates) return p;
  return { ...p, layers, ...(comps ? { comps } : {}), ...(templates ? { templates } : {}) };
}
