// Motion tracking, the math: the analysis file (analyze/track.py), reading it at a time, and how a track moves a clip.
// What the Track effect is and how it reads the project lives in comp/effects/track.ts.
import { baseAt, isAnimated } from './params';
import type { ParamMap } from './types';
import type { XY } from './xform';

/** analyze/track.py's result: a shape followed through footage */
export interface TrackFile {
  v: 1;
  /** the picture's size (px) */
  w: number; h: number;
  fps: number;
  /** source second of the first sample, and the step between samples */
  t0: number; dt: number; n: number;
  /** source second the shape was drawn on */
  ref: number;
  /** the shape on that frame: centre x, y and size (picture px) */
  box: [number, number, number, number];
  shape: 'rect' | 'circle' | 'polygon';
  vertices?: XY[][];
  /** what the analysis fitted */
  flags: TrackFlags;
  /** still being written by a running analysis: only the source seconds in `span` are followed so far */
  partial?: boolean;
  span?: [number, number];
  /** the frames it was fitted through (a refit between corrections) */
  anchors?: Anchor[];
  /** which way from the reference frame it was followed */
  dir?: TrackDir;
  /** registration method used by the analysis */
  method?: TrackMethod;
  /** per sample: centre x, y (picture px), scale, rotation (°, since the reference frame), quality 0..1 */
  data: number[];
}
/** a frame where the shape's place is known: drawn, or corrected by hand (source seconds, picture px, scale, degrees) */
export interface Anchor { t: number; cx: number; cy: number; s: number; r: number }
export type TrackDir = 'both' | 'forward' | 'back';
export type TrackMethod = 'polygon' | 'contour' | 'region' | 'template' | 'points';
export interface TrackFlags { pos: boolean; scale: boolean; rot: boolean }
export interface TrackPose { cx: number; cy: number; s: number; r: number; q: number }

const STRIDE = 5;

/** a loaded file is usable (anything else in the folder is ignored) */
export const isTrackFile = (f: unknown): f is TrackFile => {
  const x = f as TrackFile | null;
  return !!x && x.v === 1 && Array.isArray(x.data) && x.n > 0 && x.data.length >= x.n * STRIDE && x.dt > 0 && x.w > 0 && x.h > 0 && Array.isArray(x.box);
};

/**
 * the shape's place at a source second: linear between samples, held before the first and after the last.
 * `smooth` (frames, 0 = as measured) averages the frames around it, nearer ones counting more and doubtful ones (low quality)
 * less, so a few bad frames are pulled toward their neighbours
 */
export function poseAt(f: TrackFile, ts: number, smooth = 0): TrackPose {
  const x = Math.min(f.n - 1, Math.max(0, (ts - f.t0) / f.dt));
  const d = f.data;
  const raw = (x: number): TrackPose => {
    const i = Math.floor(x), j = Math.min(f.n - 1, i + 1), k = x - i;
    const at = (c: number) => d[i * STRIDE + c] + (d[j * STRIDE + c] - d[i * STRIDE + c]) * k;
    return { cx: at(0), cy: at(1), s: at(2), r: at(3), q: k < 1e-8 ? d[i * STRIDE + 4] : Math.min(d[i * STRIDE + 4], d[j * STRIDE + 4]) };
  };
  const R = Math.floor(smooth);
  if (!(smooth > 0) || R < 1) return raw(x);
  // Preserve the drawn pose and manual anchors even when smoothing is enabled.
  const fixed = [f.ref, ...(f.anchors ?? []).map((a) => a.t)];
  const distance = Math.min(...fixed.map((t) => Math.abs(x - Math.round((t - f.t0) / f.dt))));
  const blend = Math.min(1, distance / R);
  if (blend < 1e-8) return raw(Math.round(x));
  const sigma = smooth / 2;
  let w = 0, cx = 0, cy = 0, s = 0, r = 0;
  for (let o = -R; o <= R; o++) {
    const u = x + o;
    if (u < 0 || u > f.n - 1) continue;
    const p = raw(u), k = Math.exp(-(o * o) / (2 * sigma * sigma)) * (0.1 + p.q);
    w += k; cx += p.cx * k; cy += p.cy * k; s += p.s * k; r += p.r * k;
  }
  const c = raw(x);
  return w > 0 ? { cx: c.cx + blend * (cx / w - c.cx), cy: c.cy + blend * (cy / w - c.cy), s: c.s + blend * (s / w - c.s), r: c.r + blend * (r / w - c.r), q: c.q } : c;
}

export const contourFields = ['contourX', 'contourY', 'contourScale', 'contourRot'] as const;

export function contourTimes(params: ParamMap): number[] {
  const times = new Set<number>();
  for (const field of contourFields) {
    const value = params[field];
    if (isAnimated(value)) for (const key of value.$k ?? []) times.add(key.t);
  }
  return [...times].sort((a, b) => a - b);
}

export function manualPose(params: ParamMap, t: number): TrackPose {
  const [cx, cy, s, r] = contourFields.map((field, i) => Number(baseAt(params[field], t, i === 2 ? 1 : 0)));
  return { cx, cy, s, r, q: 1 };
}

/** Preview edits immediately. Residuals against the fitted path vanish as the solver reaches the keys. */
export function contourPose(file: TrackFile, params: ParamMap, t: number, sourceAt: (t: number) => number, smooth: number): TrackPose {
  const pose = poseAt(file, sourceAt(t), smooth);
  const times = contourTimes(params);
  if (!times.length) return pose;
  const right = times.findIndex((k) => k >= t);
  const b = right < 0 ? times.length - 1 : right;
  const a = right < 0 ? b : Math.max(0, b - 1);
  const weight = a === b ? 0 : (t - times[a]) / (times[b] - times[a]);
  const shift = (idx: number) => {
    const key = manualPose(params, times[idx]), fit = poseAt(file, sourceAt(times[idx]), smooth);
    return [key.cx - fit.cx, key.cy - fit.cy, Math.log(key.s / fit.s), key.r - fit.r];
  };
  const l = shift(a), r = a === b ? l : shift(b);
  const delta = l.map((v, i) => v + weight * (r[i] - v));
  return { cx: pose.cx + delta[0], cy: pose.cy + delta[1], s: pose.s * Math.exp(delta[2]), r: pose.r + delta[3], q: pose.q };
}

/** the clip's own placement, as the transform params hold it: stage px, a factor and degrees */
export interface Place { x: number; y: number; scale: number; rotation: number }

export interface Follow {
  /** where the tracked spot is now / was on the reference frame, in stage px (the source clip's own transform included) */
  now: XY;
  ref: XY;
  /** how much the spot has scaled / turned since the reference frame (factor, °) */
  scale: number;
  rot: number;
  /** the clip's transform centre (stage px): what its Scale and Rotation hold still */
  pivot: XY;
  /** where the clip is now (stage px): its centre goes to the spot in pin mode */
  centre: XY;
  /** follow: the clip keeps its place on the reference frame · pin: its centre sits on the spot */
  pin: boolean;
  /** corrections added to the track (stage px, factor, °) */
  fix: { x: number; y: number; scale: number; rot: number };
  /** the clip's own adjustments: where it hangs from the spot (stage px, turning and growing with it) and its size on top of the track's */
  offset: XY;
  size: number;
}

/**
 * What a track does to the stage, as one move: the point `from` goes to `to`, and everything turns by `deg` and grows by
 * `s` about it; before that the clip is shifted by `off` and then grown by `u` about the pin `from` (so Scale always scales around the
 * tracker centre, offset included):  q → to + s·R(deg)·u·(q − from + off)
 */
export interface Stamp { to: XY; from: XY; s: number; deg: number; u: number; off: XY }

export function stampOf(f: Follow): Stamp {
  return {
    to: [f.now[0] + f.fix.x, f.now[1] + f.fix.y],
    from: f.pin ? f.centre : f.ref,
    s: Math.max(1e-4, f.scale * f.fix.scale),
    deg: f.rot + f.fix.rot,
    u: f.size,
    off: f.offset,
  };
}

/** a point through the stamp */
export function stampPoint(m: Stamp, q: XY): XY {
  const r = (m.deg * Math.PI) / 180, cos = Math.cos(r) * m.s, sin = Math.sin(r) * m.s;
  const a = m.u * (q[0] - m.from[0] + m.off[0]), b = m.u * (q[1] - m.from[1] + m.off[1]);
  return [m.to[0] + cos * a - sin * b, m.to[1] + sin * a + cos * b];
}

/** the same on a canvas whose transform maps stage px to pixels: draw through it, then draw the clip as usual */
export function stampCanvas(ctx: { translate(x: number, y: number): void; rotate(a: number): void; scale(x: number, y: number): void }, m: Stamp) {
  ctx.translate(m.to[0], m.to[1]);
  ctx.rotate((m.deg * Math.PI) / 180);
  ctx.scale(m.s, m.s);
  ctx.scale(m.u, m.u);
  ctx.translate(m.off[0], m.off[1]);
  ctx.translate(-m.from[0], -m.from[1]);
}

/**
 * The clip's placement (Offset, Scale, Rotation about its transform centre) after following a track: the stamp applied to
 * where the clip is.
 */
export function follow(p: Place, f: Follow): Place {
  const m = stampOf(f);
  const c = stampPoint(m, f.centre);
  // (the stamp turns and grows everything by deg / s, the clip's own size by u as well)
  return { x: c[0] - f.pivot[0], y: c[1] - f.pivot[1], scale: p.scale * m.s * m.u, rotation: p.rotation + m.deg };
}
