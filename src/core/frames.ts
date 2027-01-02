// The frame grid. Times are stored in seconds, but a composition only ever shows whole frames: frame f is on screen from
// f/fps up to (not including) (f+1)/fps. Clip edges, fades, transition sides and keyframes sit exactly on that grid, and
// a clip covers [start, end): one ending where the next starts hands over on that frame.
import { mapSoundFx, soundFxOf } from './soundFx';
import { effectsOf } from './effects';
import { isAnimated } from './params';
import type { Comp, Keyframe, Layer, ParamMap, Project } from './types';
import { compOutput } from './output';

/** float noise in times worked out from other times (s) */
const EPS = 1e-6;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** the frame on screen at time t */
export const frameAt = (t: number, fps: number) => Math.floor(t * fps + 1e-4);
/** t moved to the nearest frame boundary */
export const onFrame = (t: number, fps: number) => Math.round(t * fps) / fps;
/** frames a composition of length d has: a last partial frame counts (less than 1/20 of one is rounding noise) */
export const frameCount = (d: number, fps: number) => {
  const f = d * fps;
  return Math.max(1, Math.abs(f - Math.round(f)) < 0.05 ? Math.round(f) : Math.ceil(f));
};
/** is something spanning [start, end) on screen at t? */
export const during = (t: number, start: number, end: number) => t >= start - EPS && t < end - EPS;
/** a time worked out from others (a composition's local clock) that should be a frame boundary, but for float noise */
export const nearFrame = (t: number, fps: number) => (Math.abs(t * fps - Math.round(t * fps)) < 0.01 ? onFrame(t, fps) : t);

// ---- putting a project on the grid -------------------------------------------------------------------------------
// Everything below returns the object it was given when there is nothing to move.

/** keyframes onto frames; of two different times landing on one frame, the later key stays */
function alignKeys(map: ParamMap, fps: number): ParamMap {
  let out = map;
  for (const [name, v] of Object.entries(map ?? {})) {
    if (!isAnimated(v) || !Array.isArray(v.$k)) continue;
    const ks = v.$k;
    const at = ks.map((k) => (num(k?.t) ? onFrame(k.t, fps) : k?.t));
    if (ks.every((k, i) => at[i] === k?.t)) continue;
    const next: Keyframe[] = [];
    ks.forEach((k, i) => {
      if (i < ks.length - 1 && at[i + 1] === at[i] && ks[i + 1]?.t !== k?.t) return;
      next.push(at[i] === k?.t ? k : { ...k, t: at[i] });
    });
    if (out === map) out = { ...map };
    out[name] = { ...v, $k: next };
  }
  return out;
}

const alignList = <T extends { params: ParamMap }>(list: T[], fps: number): T[] => {
  const next = list.map((x) => {
    if (!x?.params) return x;
    const params = alignKeys(x.params, fps);
    return params === x.params ? x : { ...x, params };
  });
  return next.every((x, i) => x === list[i]) ? list : next;
};

/** `tail`: the composition's length before and after it was aligned (clips reaching its end keep reaching it) */
function alignLayer(l: Layer, fps: number, tail: [number, number]): Layer {
  const patch: Partial<Layer> = {};
  const put = <K extends keyof Layer>(k: K, v: Layer[K]) => { if (v !== l[k]) patch[k] = v; };
  if (num(l.start) && num(l.end)) {
    const a = Math.round(l.start * fps);
    const b = Math.abs(l.end - tail[0]) < 1e-3 ? Math.round(tail[1] * fps) : Math.round(l.end * fps);
    put('start', a / fps);
    put('end', Math.max(a + 1, b) / fps);
  }
  if (num(l.fadeIn)) put('fadeIn', onFrame(l.fadeIn, fps));
  if (num(l.fadeOut)) put('fadeOut', onFrame(l.fadeOut, fps));
  if (l.trans && num(l.trans.a) && num(l.trans.b)) {
    const a = onFrame(l.trans.a, fps), b = onFrame(l.trans.b, fps);
    if (a !== l.trans.a || b !== l.trans.b) patch.trans = { ...l.trans, a, b };
  }
  if (l.params) {
    let params = alignKeys(l.params, fps);
    // a composition's in-point is on its own frames (footage keeps its exact source second)
    const off = params.offset;
    if (l.kind === 'comp' && num(off) && onFrame(off, fps) !== off) params = { ...params, offset: onFrame(off, fps) };
    put('params', params);
  }
  if (Array.isArray(l.masks)) put('masks', alignList(l.masks, fps));
  const fx = effectsOf(l);
  if (fx.length && fx === l.effects) put('effects', alignList(fx, fps));
  if (l.sound && soundFxOf(l).length) {
    const list = l.sound.fx!.map((f) => (f && typeof f === 'object' ? { ...f, ...(Array.isArray(f.bands) ? { bands: [...f.bands] } : {}) } : f));
    let moved = false;
    mapSoundFx(list, (m) => { const q = alignKeys(m, fps); if (q !== m) moved = true; return q; });
    if (moved) put('sound', { ...l.sound, fx: list });
  }
  return Object.keys(patch).length ? { ...l, ...patch } : l;
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** `was`: the container as it was before an edit — clips the edit didn't touch are left alone */
function alignContainer<C extends Project | Comp>(c: C, fps: number, was: Project | Comp | undefined): C {
  if (was === c) return c;
  const dur = num(c.duration) ? frameCount(c.duration, fps) / fps : c.duration;
  const old = new Map(was?.layers.map((l) => [l.id, l]));
  let layers = c.layers.map((l) => {
    const o = old.get(l.id);
    if (o === l) return l;
    const x = alignLayer(l, fps, [c.duration, dur]);
    return o && same(o, x) ? o : x;
  });
  if (was && layers.length === was.layers.length && layers.every((l, i) => l === was.layers[i])) layers = was.layers;
  else if (layers.every((l, i) => l === c.layers[i])) layers = c.layers;
  if (layers === c.layers && dur === c.duration) return c;
  const out = { ...c, layers, duration: dur };
  return was && sameFields(out, was) ? (was as C) : out;
}

const sameFields = (a: object, b: object) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
};

/**
 * The project with every composition on its frame grid. `before` (the project an edit started from) limits the work to
 * what the edit touched, and gives that project back when the edit came to nothing on the grid.
 */
export function alignProject(p: Project, before?: Project): Project {
  const fps = p.fps;
  if (!(fps > 0)) return p;
  const was = before && before.fps === fps ? before : undefined; // a new frame rate moves everything
  let out = alignContainer(p, fps, was);
  if (out === was) return was;
  if (out.camera && out.camera !== was?.camera) {
    const camera = alignKeys(out.camera, fps);
    if (camera !== out.camera) out = { ...out, camera };
  }
  if (out.comps?.length) {
    let comps = out.comps.map((c) => {
      // (each on its own frame grid: a composition can have its own rate)
      const rate = compOutput(p, c).fps, old = before?.comps?.find((x) => x.id === c.id);
      return alignContainer(c, rate, old && compOutput(before!, old).fps === rate ? old : undefined);
    });
    if (was?.comps && comps.length === was.comps.length && comps.every((c, i) => c === was.comps![i])) comps = was.comps;
    else if (comps.every((c, i) => c === out.comps![i])) comps = out.comps;
    if (comps !== out.comps) out = { ...out, comps };
  }
  return was && sameFields(out, was) ? was : out;
}
