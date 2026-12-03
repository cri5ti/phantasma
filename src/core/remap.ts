// Time remapping (After Effects style): a video or composition clip with `remap` on shows the source / comp second its
// keyframed `time` param says, instead of in-point + speed. The keys are on the composition's clock like every other key
// (they move with the clip; trimming or splitting it leaves the picture at each moment where it was). Between keys the
// easing shapes the speed: rising = forwards, level = hold, falling = backwards. Past the source's end a looping clip
// starts over from its in-point, any other holds the last frame.
import { baseAt, isAnimated, segNumber, sortedKeys, type ParamDef } from './params';
import type { Keyframe, Layer } from './types';

const EPS = 1e-3;
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const r4 = (x: number) => +x.toFixed(4);

export const canRemap = (l: Layer) => l.kind === 'video' || l.kind === 'comp';
export const isRemapped = (l: Layer) => canRemap(l) && l.params.remap === true;

const inPointOf = (l: Layer) => Math.max(0, num(l.params.offset, 0));
const speedOf = (l: Layer) => (l.kind === 'video' ? Math.max(0, num(l.params.speed, 1)) : 1);
const loopsOn = (l: Layer) => (l.kind === 'comp' ? l.params.loop === true : l.params.loop !== false);

const timeKeys = (l: Layer): Keyframe[] => {
  const raw = l.params.time;
  return isAnimated(raw) && raw.$k?.length ? sortedKeys(raw) : [];
};
const holds = (k: Keyframe) => k.e === 'hold' || k.e === 'holdNext';
/** average source seconds per second from key a to key b (0 = a hold, even one that jumps) */
const slope = (a: Keyframe, b: Keyframe) => (holds(a) ? 0 : num((Number(b.v) - Number(a.v)) / Math.max(1e-9, b.t - a.t), 0));

/**
 * The remap curve at composition time t: source seconds, before looping / clamping to the source. Between and beyond
 * the keys like any param, except outside the clip (the roll of a transition): a curve keyed right up to that end of
 * the clip carries on at the speed it had there.
 */
export function remapAt(l: Layer, t: number): number {
  const raw = l.params.time;
  const off = inPointOf(l);
  if (raw === undefined) return off + (t - l.start) * speedOf(l);
  const k = timeKeys(l);
  if (k.length > 1) {
    const first = k[0], last = k[k.length - 1];
    if (t < l.start && t < first.t && first.t <= l.start + EPS) return num(Number(first.v) - slope(first, k[1]) * (first.t - t), off);
    if (t > l.end && t > last.t && last.t >= l.end - EPS) return num(Number(last.v) + slope(k[k.length - 2], last) * (t - last.t), off);
  }
  return num(Number(baseAt(raw, t, off)), off);
}

/** the source / comp second a video or comp clip shows at composition time t; `len` = the source's length (s) */
export function sourceTime(l: Layer, t: number, len?: number | null): number {
  const off = inPointOf(l);
  let x = isRemapped(l) ? remapAt(l, t) : off + (t - l.start) * speedOf(l);
  if (len && len > 0) {
    if (loopsOn(l) && x > len + EPS && len - off > EPS) x = off + ((x - off) % (len - off));
    x = Math.min(x, len);
  }
  return Math.max(0, x);
}

/** source seconds per second at time t (negative = backwards) */
export function sourceRate(l: Layer, t: number): number {
  if (!isRemapped(l)) return speedOf(l);
  const h = 1 / 240;
  return (remapAt(l, t + h) - remapAt(l, t)) / h;
}

/** one stretch of a remapped clip: between two keys, or the flat run before the first / after the last */
export interface RemapSeg {
  /** the part of it inside the clip (composition s) */
  from: number;
  to: number;
  k0?: Keyframe;
  k1?: Keyframe;
  /** all the time keys, and which of them k0 is (a bezier's shape depends on the neighbours) */
  keys?: Keyframe[];
  i?: number;
  /** average speed between its keys: 1 = normal, 0 = hold, < 0 = backwards */
  speed: number;
}

export function remapSegments(l: Layer): RemapSeg[] {
  const k = timeKeys(l);
  const out: RemapSeg[] = [];
  const add = (a: number, b: number, speed: number, i?: number) => {
    const from = Math.max(a, l.start), to = Math.min(b, l.end);
    if (to - from > 1e-4) out.push({ from, to, speed, ...(i === undefined ? {} : { k0: k[i], k1: k[i + 1], keys: k, i }) });
  };
  if (!k.length) add(l.start, l.end, l.params.time === undefined ? speedOf(l) : 0);
  else {
    add(-Infinity, k[0].t, 0);
    for (let i = 0; i < k.length - 1; i++) add(k[i].t, k[i + 1].t, slope(k[i], k[i + 1]), i);
    add(k[k.length - 1].t, Infinity, 0);
  }
  return out;
}

/** the speed at time t inside a stretch (follows the easing) */
export function segSpeed(s: RemapSeg, t: number): number {
  const { k0, k1 } = s;
  if (!k0 || !k1) return s.speed;
  if (holds(k0)) return 0;
  const dt = Math.max(1e-9, k1.t - k0.t);
  const at = Math.min(k1.t, Math.max(k0.t, t));
  const a = Math.max(k0.t, at - 0.002 * dt), b = Math.min(k1.t, at + 0.002 * dt);
  return num((segNumber(s.keys!, s.i!, b) - segNumber(s.keys!, s.i!, a)) / (b - a), 0);
}

/** lowest and highest source second the curve reaches while the clip is on (easing overshoot included) */
export function remapSpan(l: Layer): [number, number] {
  let lo = Infinity, hi = -Infinity;
  const see = (t: number) => { const v = remapAt(l, Math.min(t, l.end - 1e-6)); lo = Math.min(lo, v); hi = Math.max(hi, v); };
  see(l.start);
  see(l.end);
  for (const s of remapSegments(l)) {
    const n = s.k0 && s.k1 ? 48 : 1;
    for (let i = 0; i <= n; i++) see(s.from + ((s.to - s.from) * i) / n);
  }
  return [lo, hi];
}

/**
 * The slowest motion a remapped clip shows for a noticeable time, either direction (source s per s) — what decides how
 * many in-between frames optical flow needs. Holds and the very tail of an ease into one don't count; 0 = it only holds.
 */
export function remapSlowest(l: Layer, fps: number): number {
  const v: number[] = [];
  for (const s of remapSegments(l)) {
    const n = Math.max(1, Math.round((s.to - s.from) * fps));
    for (let i = 0; i < n; i++) {
      const x = Math.abs(segSpeed(s, s.from + ((i + 0.5) / n) * (s.to - s.from)));
      if (x > 0.05) v.push(x);
    }
  }
  if (!v.length) return 0;
  v.sort((a, b) => a - b);
  return Math.round(v[Math.floor(v.length * 0.1)] * 1000) / 1000;
}

/**
 * Switch a clip's time remap (mutates). On: two linear keys that play exactly what the clip played (a clip longer than
 * its source that doesn't loop gets the end key where the source runs out). Off: the keys go, and the clip plays on at
 * its speed from the frame it started on.
 */
export function setRemap(l: Layer, on: boolean, len: number | null) {
  if (!canRemap(l)) return;
  if (on) {
    const off = inPointOf(l), sp = speedOf(l);
    let t1 = l.end, v1 = off + (l.end - l.start) * sp;
    if (len && !loopsOn(l) && len > off && v1 > len + EPS) { t1 = l.start + (len - off) / sp; v1 = len; }
    l.params.time = { $k: [{ t: r4(l.start), v: r4(off), e: 'linear' }, { t: r4(t1), v: r4(v1), e: 'linear' }] };
    l.params.remap = true;
  } else {
    if (isRemapped(l)) l.params.offset = r4(sourceTime(l, l.start, len));
    delete l.params.remap;
    delete l.params.time;
  }
}

/** the `time` row of a remapped clip; `len` = the source's length, when known */
export function timeDef(l: Layer, len: number | null): ParamDef {
  const max = Math.max(len ?? 0, ...timeKeys(l).map((k) => num(k.v, 0)));
  return {
    key: 'time', label: 'Time (s)', type: 'number', default: inPointOf(l), step: 0.01, min: 0, max: max > 0 ? +max.toFixed(2) : 3600,
    group: l.kind === 'comp' ? 'Composition' : 'Media', noMod: true, inheritEase: true,
    hint: `the ${l.kind === 'comp' ? 'composition' : 'source'} second shown at each moment. Add keys (◇) and change their values: rising = forwards (steeper = faster), equal = hold, falling = backwards; ⋯ sets the easing. Past the end: ${loopsOn(l) ? 'starts over from the in-point (Loop is on)' : 'holds the last frame'}`,
  };
}
