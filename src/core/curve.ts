// Bezier keyframes: the smooth curve through them, and the handles that shape it.
// A stretch whose first key has the easing 'bezier' is a cubic bezier in (time, value). A key without handles of its own
// gets automatic ones: the curve runs through it without a kink (flat at a peak or a trough, so it doesn't overshoot),
// carries on at the speed of a neighbouring stretch with another easing, and starts / ends at rest.
import type { Easing, Keyframe } from './types';

/** a handle: from its key, in (seconds, value units). `hi` points back in time (≤ 0), `ho` forward (≥ 0) */
export type Handle = [number, number];

export const isHandle = (h: unknown): h is Handle => Array.isArray(h) && h.length === 2 && Number.isFinite(h[0]) && Number.isFinite(h[1]);

/** the value of key i on the channel being evaluated (a number param has one; a colour or vector one per component) */
type Val = (i: number) => number;

const EXPO = 10 * Math.LN2, BACK = 1.70158 + 3;
/** how fast each easing leaves its first key and reaches its second (1 = the average speed of the stretch) */
const ENDS: Record<Exclude<Easing, 'bezier'>, [number, number]> = {
  linear: [1, 1], easeIn: [0, 3], easeOut: [3, 0], easeInOut: [0, 0], expoIn: [EXPO / 1024, EXPO], expoOut: [EXPO, EXPO / 1024],
  backIn: [0, BACK], backOut: [BACK, 0], hold: [0, 0], holdNext: [0, 0],
};
const endsOf = (e: Easing | undefined) => (ENDS as Record<string, [number, number]>)[e ?? 'linear'] ?? ENDS.linear;
const jumps = (e: Easing | undefined) => e === 'hold' || e === 'holdNext';

/** the automatic slope (value per second) at key i */
export function autoSlope(k: Keyframe[], i: number, val: Val): number {
  const a: Keyframe | undefined = k[i - 1], b = k[i], c: Keyframe | undefined = k[i + 1];
  const left = a && !jumps(a.e), right = c && !jumps(b.e);
  const hl = left ? Math.max(1e-9, b.t - a.t) : 0, hr = right ? Math.max(1e-9, c.t - b.t) : 0;
  const dl = left ? (val(i) - val(i - 1)) / hl : NaN, dr = right ? (val(i + 1) - val(i)) / hr : NaN;
  let m = 0;
  if (left && a.e !== 'bezier') m = dl * endsOf(a.e)[1];
  else if (right && b.e !== 'bezier') m = dr * endsOf(b.e)[0];
  else if (dl * dr > 0) {
    // weighted harmonic mean (Fritsch–Carlson): smooth, and never past the keys' own values
    const w1 = 2 * hr + hl, w2 = hr + 2 * hl;
    m = (w1 + w2) / (w1 / dl + w2 / dr);
  }
  return Number.isFinite(m) ? m : 0;
}

/** a stored handle cut to the length of its stretch (keeping its direction); dir: +1 = out, -1 = in */
function fit(h: Handle, len: number, dir: 1 | -1): Handle {
  const dt = h[0] * dir;
  if (dt <= 0) return [0, h[1]];
  return dt > len ? [len * dir, h[1] * (len / dt)] : [h[0], h[1]];
}

/** the two handles of the bezier stretch from key i to key i + 1; `own`: use the keys' stored ones where they have them */
export function segHandles(k: Keyframe[], i: number, val: Val, own = true): { out: Handle; in: Handle } {
  const a = k[i], b = k[i + 1];
  const len = Math.max(1e-9, b.t - a.t);
  return {
    out: own && isHandle(a.ho) ? fit(a.ho, len, 1) : [len / 3, (autoSlope(k, i, val) * len) / 3],
    in: own && isHandle(b.hi) ? fit(b.hi, len, -1) : [-len / 3, (-autoSlope(k, i + 1, val) * len) / 3],
  };
}

const cubic = (s: number, p0: number, p1: number, p2: number, p3: number) => {
  const r = 1 - s;
  return r * r * r * p0 + 3 * r * r * s * p1 + 3 * r * s * s * p2 + s * s * s * p3;
};

/** the curve parameter at `tau` seconds into a stretch of length `len` whose handles end at times x1 and x2 */
function solve(tau: number, len: number, x1: number, x2: number): number {
  if (Math.abs(x1 - len / 3) < 1e-9 && Math.abs(x2 - (2 * len) / 3) < 1e-9) return tau / len; // evenly timed: linear in time
  let lo = 0, hi = 1;
  for (let n = 0; n < 40; n++) {
    const mid = (lo + hi) / 2;
    if (cubic(mid, 0, x1, x2, len) < tau) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** the value at time t on the bezier stretch from key i to key i + 1 */
export function bezierSeg(k: Keyframe[], i: number, t: number, val: Val, own = true): number {
  const a = k[i], b = k[i + 1];
  const len = Math.max(1e-9, b.t - a.t);
  const tau = Math.max(0, Math.min(len, t - a.t));
  const h = segHandles(k, i, val, own);
  const s = solve(tau, len, h.out[0], len + h.in[0]);
  return cubic(s, val(i), val(i) + h.out[1], val(i + 1) + h.in[1], val(i + 1));
}

const numVal = (k: Keyframe[]): Val => (i) => (typeof k[i]?.v === 'number' ? (k[i].v as number) : NaN);

/** the handles key i of a number curve shows: only on the sides where the stretch is a bezier */
export function handlesAt(k: Keyframe[], i: number): { hi?: Handle; ho?: Handle } {
  const val = numVal(k);
  return {
    hi: i > 0 && k[i - 1].e === 'bezier' ? segHandles(k, i - 1, val).in : undefined,
    ho: i < k.length - 1 && k[i].e === 'bezier' ? segHandles(k, i, val).out : undefined,
  };
}

const r6 = (x: number) => +x.toFixed(6);
const rh = (h: Handle): Handle => [r6(h[0]), r6(h[1])];

/**
 * A key added at time t inside the bezier stretch from key i of a number curve, leaving the curve exactly as it was:
 * the stretch is split in two, and the handles around it are written down (automatic ones would move with the new key).
 * `k` is sorted; returns the new list.
 */
export function splitBezier(k: Keyframe[], i: number, t: number): Keyframe[] {
  const a = k[i], b = k[i + 1];
  const val = numVal(k);
  const len = b.t - a.t;
  const h = segHandles(k, i, val);
  const p0 = [0, val(i)], p1 = [h.out[0], val(i) + h.out[1]], p2 = [len + h.in[0], val(i + 1) + h.in[1]], p3 = [len, val(i + 1)];
  const s = solve(t - a.t, len, p1[0], p2[0]);
  const mix = (p: number[], q: number[]) => [p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s];
  const q0 = mix(p0, p1), q1 = mix(p1, p2), q2 = mix(p2, p3), r0 = mix(q0, q1), r1 = mix(q1, q2), m = mix(r0, r1);
  const from = (p: number[], o: number[]): Handle => rh([p[0] - o[0], p[1] - o[1]]);
  const before = handlesAt(k, i).hi, after = handlesAt(k, i + 1).ho;
  const na: Keyframe = { ...a, ho: from(q0, p0), ...(before ? { hi: rh(before) } : {}) };
  const nb: Keyframe = { ...b, hi: from(q2, p3), ...(after ? { ho: rh(after) } : {}) };
  const mid: Keyframe = { t, v: r6(m[1]), e: 'bezier', hi: from(r0, m), ho: from(r1, m) };
  return [...k.slice(0, i), na, mid, nb, ...k.slice(i + 2)];
}
