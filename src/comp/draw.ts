// Canvas drawing shared by generator layers, masks and clipping.
import { during } from '../core/frames';
import type { AudioData } from '../core/audio';
import { evalParams, type EvalCtx, type Values } from '../core/params';
import type { Tempo } from '../core/tempo';
import type { Layer, Lyrics, Mask, MediaItem, Project } from '../core/types';
import { getGen } from '../gen/registry';
import { hashString, type FrameCtx } from '../gen/types';
import { shapePts, tracePath } from '../core/maskPath';
import { applyTransform, COMMON_PARAMS, mediaRect, MEDIA_PARAMS, type CamState } from './common';
import { stampCanvas } from '../core/track';
import { clipPlacement, trackedCommon, trackStamps } from './effects/track';

export interface Env {
  t: number;
  fps: number;
  W: number;
  H: number;
  audio: AudioData | null;
  tempo: Tempo;
  media: Map<string, MediaItem>;
  lyrics?: Lyrics;
  /** clips of the composition being drawn (precomposed sources look them up by id) */
  layers?: Layer[];
  /** the whole project (nested compositions) */
  project?: Project;
  /** bumps when shaders / pictures finish loading or reload */
  assets?: number;
  /** the project camera at a moment (the main composition only: a nested one has none) */
  camAt?: (t: number) => CamState;
  /** composition nesting depth (0 = the one being rendered) */
  depth?: number;
  /** remaining temporal samples per clip through nested precompositions */
  cadenceBudget?: number;
  /** a parent shutter needs the frames missing from a high-FPS clip's normal 30 FPS proxy */
  cadenceSource?: boolean;
  /**
   * inside a time-remapped composition: how fast `t` runs against the video's clock (negative = backwards). Footage
   * then takes its source second from `t` itself instead of playing along in a Sequence
   */
  warp?: number;
}

export const evalCtx = (env: Env, layer: Layer): EvalCtx => ({
  t: env.t,
  audio: env.audio,
  tempo: env.tempo,
  layerStart: layer.start,
  layerEnd: layer.end,
});

/** the clip's transform values at this moment: its params, then what its Track effects do to them */
export const commonAt = (env: Env, layer: Layer, ec: EvalCtx = evalCtx(env, layer)): Values => trackedCommon(layer, evalParams(layer.params, COMMON_PARAMS, ec), ec, env);

export function frameCtx(env: Env, layer: Layer): FrameCtx {
  return {
    t: env.t,
    layerT: env.t - layer.start,
    fps: env.fps,
    W: env.W,
    H: env.H,
    audio: env.audio,
    tempo: env.tempo,
    beat: env.tempo.at(env.t),
    seed: hashString(layer.id),
    lyrics: env.lyrics,
    drawLayer: (id, ctx) => drawLayerInto(env, id, ctx),
  };
}

const drawing = new Set<string>();
/** Draw a generator layer (content + its 2D transform) into ctx, guarding against precomp cycles. */
export function drawLayerInto(env: Env, id: string, ctx: CanvasRenderingContext2D): boolean {
  const l = env.layers?.find((x) => x.id === id);
  if (!l || l.kind !== 'gen' || drawing.has(id) || drawing.size > 8) return false;
  drawing.add(id);
  try {
    drawGen(ctx, l.gen, l.params, env, l, true);
  } finally {
    drawing.delete(id);
  }
  return true;
}

const pool = new Map<string, HTMLCanvasElement>();
export function scratch(key: string, w: number, h: number): CanvasRenderingContext2D {
  let c = pool.get(key);
  if (!c) {
    c = document.createElement('canvas');
    pool.set(key, c);
  }
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const ctx = c.getContext('2d', { willReadFrequently: key.endsWith(':lum') })!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

function resetStyle(ctx: CanvasRenderingContext2D) {
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
}

/**
 * Draw a generator layer's content (with its layer transform) into ctx whose transform maps stage units → pixels.
 * Errors in a generator are caught so one broken visualizer never kills the render.
 */
export function drawGen(ctx: CanvasRenderingContext2D, genId: string | undefined, params: Layer['params'], env: Env, layer: Layer, withTransform = true) {
  const gen = getGen(genId);
  if (!gen) return;
  const ec = evalCtx(env, layer);
  ctx.save();
  if (withTransform) {
    const c = evalParams(layer.params, COMMON_PARAMS, ec);
    // what its Track effects do comes first (outermost); the clip's own transform inside it
    for (const st of trackStamps(layer, c, ec, env)) stampCanvas(ctx, st);
    applyTransform(ctx, c, env.W, env.H);
  }
  resetStyle(ctx);
  try {
    gen.draw(ctx, evalParams(params, gen.params, ec), frameCtx(env, layer));
  } catch (e) {
    console.error(`[phantasma] generator ${genId} failed`, e);
  }
  ctx.restore();
}

/** The alpha footprint of a layer (used by "clip to layer below"). */
export function drawSilhouette(ctx: CanvasRenderingContext2D, layer: Layer, env: Env) {
  if (layer.kind === 'gen') {
    drawGen(ctx, layer.gen, layer.params, env, layer);
    return;
  }
  const ec = evalCtx(env, layer);
  const c = commonAt(env, layer, ec);
  const m = evalParams(layer.params, MEDIA_PARAMS, ec);
  const item = layer.media ? env.media.get(layer.media) : undefined;
  const r = mediaRect(m, item?.width ?? env.W, item?.height ?? env.H, env.W, env.H);
  ctx.save();
  applyTransform(ctx, c, env.W, env.H);
  ctx.fillStyle = '#fff';
  ctx.fillRect(m.flipX ? env.W - r.x - r.w : r.x, r.y, r.w, r.h);
  ctx.restore();
}

const finite = (n: unknown, d: number) => (typeof n === 'number' && Number.isFinite(n) ? n : d);

/**
 * The alpha of a path mask: its shapes (paths of corner / curve points) built bottom → top, each included / excluded /
 * intersected with the ones before it, after the shape's own expand, feather and opacity. Drawn at `scale` of stage size;
 * `space` is the matrix from the points' space to the stage (the clip's transform, or none for the canvas).
 */
export function drawShapes(mask: Mask, key: string, space: DOMMatrix, scale: number, w: number, h: number, t: number): HTMLCanvasElement {
  const shapes = (Array.isArray(mask.shapes) ? mask.shapes : []).filter((s) => s && s.enabled !== false)
    .map((s) => ({ s, pts: shapePts(s, mask.params, t) })).filter((x) => x.pts.length >= 3);
  const acc = scratch(`${key}:shapes`, w, h);
  // like layer masks: a first shape that takes away starts from everything
  if (shapes.length && (shapes[0].s.op ?? 'add') !== 'add') {
    acc.fillStyle = '#fff';
    acc.fillRect(0, 0, w, h);
  }
  for (const { s, pts } of shapes) {
    const one = scratch(`${key}:shape`, w, h);
    one.setTransform(new DOMMatrix().scale(scale).multiply(space));
    one.fillStyle = one.strokeStyle = '#fff';
    const grow = finite(s.expand, 0);
    tracePath(one, pts);
    one.fill();
    if (grow !== 0) {
      // the edge moves by `grow`: a stroke twice as wide adds a band outside it, or (cut away) takes one from inside
      one.lineJoin = 'round';
      one.lineWidth = Math.abs(grow) * 2;
      if (grow < 0) one.globalCompositeOperation = 'destination-out';
      one.stroke();
      one.globalCompositeOperation = 'source-over';
    }
    let src: HTMLCanvasElement = one.canvas;
    const soft = finite(s.feather, 0);
    if (soft > 0) {
      const fe = scratch(`${key}:shapefe`, w, h);
      fe.filter = `blur(${(soft / 2) * scale}px)`; // (the blur's radius: the edge is soft about `feather` px across)
      fe.drawImage(src, 0, 0);
      fe.filter = 'none';
      src = fe.canvas;
    }
    acc.globalAlpha = Math.max(0, Math.min(1, finite(s.opacity, 1)));
    acc.globalCompositeOperation = s.op === 'subtract' ? 'destination-out' : s.op === 'intersect' ? 'destination-in' : 'source-over';
    acc.drawImage(src, 0, 0);
    acc.globalCompositeOperation = 'source-over';
    acc.globalAlpha = 1;
  }
  return acc.canvas;
}

/** the matrix from a path mask's points to the stage: the clip's own transform ("clip", the default) or none ("canvas") */
export function pathSpace(m: Mask, layer: Layer, env: Env): DOMMatrix {
  if (m.space === 'canvas') return new DOMMatrix();
  const ec = evalCtx(env, layer);
  return clipPlacement(layer, evalParams(layer.params, COMMON_PARAMS, ec), ec, env);
}

/**
 * Combine the layer's masks (+ optional clip-to-below) into one alpha canvas at `scale` of stage size.
 * Returns null when the layer has no active masking.
 */
export function buildMask(layer: Layer, below: Layer | undefined, env: Env, scale: number): HTMLCanvasElement | null {
  const masks = layer.masks.filter((m) => m.enabled);
  const clip = layer.clipBelow && below && below.enabled && during(env.t, below.start, below.end);
  if (!masks.length && !layer.clipBelow) return null;
  const w = Math.max(2, Math.round(env.W * scale));
  const h = Math.max(2, Math.round(env.H * scale));
  const acc = scratch(`${layer.id}:acc`, w, h);
  if (!masks.length || masks[0].op !== 'add') {
    acc.fillStyle = '#fff';
    acc.fillRect(0, 0, w, h);
  }
  for (const m of masks) {
    let src: HTMLCanvasElement;
    if (m.kind === 'path') {
      src = drawShapes(m, layer.id, pathSpace(m, layer, env), scale, w, h, env.t);
    } else {
      const one = scratch(`${layer.id}:one`, w, h);
      one.setTransform(scale, 0, 0, scale, 0, 0);
      // masks live in stage space: no layer transform
      drawGen(one, m.gen, m.params, env, layer, false);
      src = one.canvas;
      if (m.mode === 'luminance') {
        const lum = scratch(`${layer.id}:lum`, w, h);
        lum.drawImage(src, 0, 0);
        const img = lum.getImageData(0, 0, w, h);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const a = ((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) * d[i + 3]) / 255;
          d[i] = d[i + 1] = d[i + 2] = 255;
          d[i + 3] = a;
        }
        lum.putImageData(img, 0, 0);
        src = lum.canvas;
      }
    }
    if (m.feather > 0) {
      const fe = scratch(`${layer.id}:fe`, w, h);
      fe.filter = `blur(${m.feather * scale}px)`;
      fe.drawImage(src, 0, 0);
      fe.filter = 'none';
      src = fe.canvas;
    }
    if (m.invert) {
      const inv = scratch(`${layer.id}:inv`, w, h);
      inv.fillStyle = '#fff';
      inv.fillRect(0, 0, w, h);
      inv.globalCompositeOperation = 'destination-out';
      inv.drawImage(src, 0, 0);
      inv.globalCompositeOperation = 'source-over';
      src = inv.canvas;
    }
    acc.globalAlpha = Math.max(0, Math.min(1, finite(m.opacity, 1)));
    acc.globalCompositeOperation = m.op === 'subtract' ? 'destination-out' : m.op === 'intersect' ? 'destination-in' : 'source-over';
    acc.drawImage(src, 0, 0);
    acc.globalCompositeOperation = 'source-over';
    acc.globalAlpha = 1;
  }
  if (layer.clipBelow) {
    if (!clip) {
      acc.clearRect(0, 0, w, h);
    } else {
      const sil = scratch(`${layer.id}:sil`, w, h);
      sil.setTransform(scale, 0, 0, scale, 0, 0);
      drawSilhouette(sil, below!, env);
      acc.globalCompositeOperation = 'destination-in';
      acc.drawImage(sil.canvas, 0, 0);
      acc.globalCompositeOperation = 'source-over';
    }
  }
  return acc.canvas;
}

