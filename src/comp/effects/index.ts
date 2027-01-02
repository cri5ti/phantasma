// Effects: what each one does, and running a clip's list of them over its picture. Colour effects alone stay an SVG
// filter on the clip (any clip, compositions included); as soon as a pixel effect (key, edge blur, project shader) is in
// the list, everything up to the last of those runs on the GPU, in list order, and later colour effects go back to the
// filter. Used the same way by the editor and the final render.
import { reportProblem } from '../../render/problems';
import { getSetting } from '../../editor/settingsStore';
import { effectsOf } from '../../core/effects';
import { evalParams, type EvalCtx, type ParamDef, type Values } from '../../core/params';
import type { Layer, Resample } from '../../core/types';
import type { FrameCtx } from '../../gen/types';
import { applyShader, isShaderId, shaderFile, shaderInfo, shaderLast } from '../../gen/userShaders';
import { drawKeyed, KEY_PARAMS, keySpec, type KeyView } from '../chromaKey';
import { GRADE_PARAMS, gradeSpec, tintMatrix, type GradeSpec } from '../common';
import { scratch } from '../draw';
import { applyBands, BANDS_PARAMS, bandsSpec } from './bands';
import { CADENCE_PARAMS } from './cadence';
import { applyCompress, COMPRESS_PARAMS, compressSpec } from './compression';
import { applyEdgeBlur, EDGE_PARAMS, edgePad, type Sides } from './edgeBlur';
import { applyGrade } from './grade';
import { MOTION_PARAMS } from './motion';
import { applySharpen, SHARPEN_PARAMS, sharpenSpec } from './sharpen';
import { applyRecolor, RECOLOR_PARAMS, recolorSpec } from './recolor';
import { SCREEN_PARAMS } from './screen';
import { TRACK_PARAMS } from './track';

export { NO_SIDES, type Sides } from './edgeBlur';

/** track: moves the clip (its transform), no pixels of its own to run · screen: places the finished clip on a tracked screen (the renderer's placement matrix) · motion: blurs the clip's movement, drawn by the clip itself once it is placed */
export type EffectKind = 'color' | 'key' | 'edge' | 'shader' | 'track' | 'screen' | 'motion' | 'sharpen' | 'cadence' | 'bands' | 'compress' | 'recolor';

export interface EffectDef {
  type: string;
  name: string;
  kind: EffectKind;
  params: ParamDef[];
  hint?: string;
}

export const EFFECTS: EffectDef[] = [
  { type: 'color', name: 'Color correction', kind: 'color', params: GRADE_PARAMS, hint: 'exposure, white balance, contrast, saturation, tones, and colour wheels: lift, gamma, gain, offset, and log shadow, midtone, highlight' },
  { type: 'recolor', name: 'Replace colour', kind: 'recolor', params: RECOLOR_PARAMS, hint: 'change one colour into another, keeping light and shade: green glow left on a face or in glasses, or any object\'s colour' },
  { type: 'key', name: 'Green screen', kind: 'key', params: KEY_PARAMS, hint: 'key out a screen colour' },
  { type: 'track', name: 'Motion track', kind: 'track', params: TRACK_PARAMS, hint: 'follow a shape tracked on another clip: position, scale, rotation' },
  { type: 'screen', name: 'Screen pin', kind: 'screen', params: SCREEN_PARAMS, hint: 'pin the clip onto a screen followed through other footage, perspective and all' },
  { type: 'motionblur', name: 'Motion blur', kind: 'motion', params: MOTION_PARAMS, hint: 'a camera shutter: blurs what the clip\'s keyframes, track and the project camera move' },
  { type: 'cadence', name: 'Frame cadence', kind: 'cadence', params: CADENCE_PARAMS, hint: 'hold frames at a lower rate and blend source motion across a virtual shutter' },
  { type: 'sharpen', name: 'Sharpen', kind: 'sharpen', params: SHARPEN_PARAMS, hint: 'unsharp mask at the size the clip is shown at (enlarges it first), in its place in the stack: for footage enlarged to a bigger canvas' },
  { type: 'compression', name: 'Compression artifacts', kind: 'compress', params: COMPRESS_PARAMS, hint: 'JPEG / low-bitrate video: 8×8 blocks, ringing around edges, smeared colour, with a quality slider' },
  { type: 'bands', name: 'Cinematic bands', kind: 'bands', params: BANDS_PARAMS, hint: 'letterbox bars: crop the picture to a wide ratio such as 2.39:1 (or a narrow one, with bars at the sides)' },
  { type: 'edgeblur', name: 'Edge blur', kind: 'edge', params: EDGE_PARAMS, hint: 'the edges of the picture bleed out into a large blur' },
];

const byType = new Map(EFFECTS.map((d) => [d.type, d]));

/** the effect behind a type; undefined = unknown here (skipped). A project shader that isn't ready has no params yet. */
export function effectDef(type: string): EffectDef | undefined {
  if (!isShaderId(type)) return byType.get(type);
  const s = shaderInfo(type) ?? shaderLast(type);
  return { type, name: s?.name ?? shaderFile(type).split('/').pop()!, kind: 'shader', params: s?.params ?? [] };
}

/** one effect at one moment */
export interface Step {
  id: string;
  def: EffectDef;
  v: Values;
  /** colour effects: as filter parts */
  grade?: GradeSpec;
}

/** the clip's active effects at ctx.t (switched off, unknown and neutral ones left out) */
export function effectSteps(layer: Layer, ec: EvalCtx, list = effectsOf(layer)): Step[] {
  const out: Step[] = [];
  for (const e of list) {
    if (!e.enabled) continue;
    const def = effectDef(e.type);
    if (!def || def.kind === 'track' || def.kind === 'screen' || def.kind === 'motion' || def.kind === 'cadence') continue;
    const v = evalParams(e.params, def.params, ec);
    if (def.kind !== 'color') out.push({ id: e.id, def, v });
    else {
      const g = gradeSpec(v);
      if (g) out.push({ id: e.id, def, v, grade: g });
    }
  }
  return out;
}

export interface LayerEffects {
  /** run on the clip's pixels, in order */
  pixel: Step[];
  /** colour filters that go on top as an SVG filter */
  filters: GradeSpec[];
  /** the editor is showing a key or replace colour effect: its input (picking a colour) or what it selects */
  view: KeyView['view'] | null;
}

/** how a clip's effects are carried out. `pixels` false: the clip has no pixels to work on (a composition) */
export function layerEffects(layer: Layer, ec: EvalCtx, keyView?: KeyView | null, pixels = true): LayerEffects {
  const list = effectsOf(layer);
  const at = keyView?.id === layer.id ? list.findIndex((e) => e.id === keyView.fx && (e.type === 'key' || e.type === 'recolor')) : -1;
  if (at >= 0 && pixels) {
    // the effects before that one (edge blur would move the picture), then for the matte the effect itself
    const before = effectSteps(layer, ec, list.slice(0, at)).filter((s) => s.def.kind !== 'edge');
    const view = keyView!.view;
    const key = view === 'matte' ? effectSteps(layer, ec, [{ ...list[at], enabled: true }]) : [];
    return { pixel: [...before, ...key], filters: [], view };
  }
  const steps = effectSteps(layer, ec, list);
  if (!pixels) return { pixel: [], filters: steps.flatMap((s) => (s.grade ? [s.grade] : [])), view: null };
  let last = -1;
  steps.forEach((s, i) => { if (s.def.kind !== 'color') last = i; });
  return { pixel: steps.slice(0, last + 1), filters: steps.slice(last + 1).map((s) => s.grade!), view: null };
}

const TINT: EffectDef = { type: 'tint', name: 'Tint', kind: 'color', params: [] };

/**
 * Everything a clip does to its colours carried out on its pixels — every effect, then the layer's tint (`c` = its
 * common params): for a transition shader, which composites the clips' pictures itself.
 */
export function flatEffects(layer: Layer, ec: EvalCtx, c: Values): LayerEffects {
  const steps = effectSteps(layer, ec);
  const matrix = tintMatrix(c);
  if (matrix) steps.push({ id: 'tint', def: TINT, v: { tint: c.tint, tintAmt: c.tintAmt, tintMode: c.tintMode }, grade: { tables: null, matrix, vibrance: 0 } });
  return { pixel: steps, filters: [], view: null };
}

/** how far the effects grow the picture on each side (stage px), given how much of the frame shows nothing around it */
export function effectPad(steps: Step[], need: Sides): Sides {
  const sum = { l: 0, t: 0, r: 0, b: 0 };
  for (const s of steps) {
    if (s.def.kind !== 'edge') continue;
    const p = edgePad(s.v, { l: need.l - sum.l, t: need.t - sum.t, r: need.r - sum.r, b: need.b - sum.b });
    sum.l += p.l; sum.t += p.t; sum.r += p.r; sum.b += p.b;
  }
  return sum;
}

/** everything a list of pixel steps draws from, besides the picture itself: a change means drawing again */
export function stepsKey(steps: Step[], t: number): string {
  return JSON.stringify(steps.map((s) => [s.def.type, s.v, s.def.kind === 'shader' ? [shaderLast(s.def.type)?.progId, t] : 0]));
}

/** a clip's picture on its way through the effects */
export interface Picture {
  img: CanvasImageSource;
  w: number;
  h: number;
  /** its pixels per stage px */
  sx: number;
  sy: number;
  /** its pixels per footage px (stage px for generated pictures): what the key's pixel settings are in */
  unit: number;
  /** stage px added around the original picture so far */
  pad: Sides;
  /** stage px of the frame showing nothing around the original picture */
  need: Sides;
  /** pixels per stage px worth keeping when the picture grows */
  res: number;
  /** output pixels per stage px it is shown at (what Sharpen enlarges it to); unset: not enlarged */
  shown?: number;
  /** how enlarging is done (the composition's Scaling) */
  resample?: Resample;
}

/** the largest side and area of a picture an effect makes (Settings → Machine → Performance; the area keeps today's
 *  16 Mpx at 8192 px, scaled with the side squared) */
const maxSide = () => getSetting('perf.maxSide');
const maxArea = () => 16e6 * (maxSide() / 8192) ** 2;

function runStep(key: string, p: Picture, s: Step, f: FrameCtx, matte: boolean): Picture {
  switch (s.def.kind) {
    case 'color': {
      const out = scratch(key, p.w, p.h);
      applyGrade(s.grade!, p.img as TexImageSource, p.w, p.h, out);
      return { ...p, img: out.canvas };
    }
    case 'key': {
      const out = scratch(key, p.w, p.h).canvas;
      drawKeyed(out, p.img, p.w, p.h, p.w / p.unit, keySpec(s.v), matte ? 'matte' : 'result');
      const k = out.width / p.w; // (a picture too big for the GPU comes out smaller)
      return { ...p, img: out, w: out.width, h: out.height, sx: p.sx * k, sy: p.sy * k, unit: p.unit * k };
    }
    case 'edge': {
      const add = edgePad(s.v, { l: p.need.l - p.pad.l, t: p.need.t - p.pad.t, r: p.need.r - p.pad.r, b: p.need.b - p.pad.b });
      const grown = add.l || add.t || add.r || add.b;
      const fullW = p.w + (add.l + add.r) * p.sx, fullH = p.h + (add.t + add.b) * p.sy;
      // a picture that grows is kept no finer than it's shown, and within what the GPU takes comfortably
      const k = grown ? Math.min(1, p.res / Math.max(p.sx, p.sy), maxSide() / Math.max(fullW, fullH), Math.sqrt(maxArea() / (fullW * fullH))) : 1;
      const outW = Math.max(2, Math.round(fullW * k)), outH = Math.max(2, Math.round(fullH * k));
      const sx = p.sx * k, sy = p.sy * k;
      const out = scratch(key, outW, outH);
      applyEdgeBlur(s.v, p.img as TexImageSource, {
        w: p.w, h: p.h, outW, outH, left: add.l * sx, bottom: add.b * sy, innerW: p.w * k, innerH: p.h * k, px: (sx + sy) / 2,
      }, out);
      return {
        ...p, img: out.canvas, w: outW, h: outH, sx, sy, unit: p.unit * k,
        pad: { l: p.pad.l + add.l, t: p.pad.t + add.t, r: p.pad.r + add.r, b: p.pad.b + add.b },
      };
    }
    case 'sharpen': {
      const sp = sharpenSpec(s.v);
      if (!sp) return p;
      // enlarged to the size it is shown at (never shrunk, within what the GPU takes comfortably), then sharpened there
      const want = p.shown ? p.shown / ((p.sx + p.sy) / 2) : 1;
      const k = want > 1.02 ? Math.min(want, maxSide() / Math.max(p.w, p.h), Math.sqrt(maxArea() / (p.w * p.h))) : 1;
      const outW = Math.max(p.w, Math.round(p.w * k)), outH = Math.max(p.h, Math.round(p.h * k));
      const kx = outW / p.w, ky = outH / p.h;
      const sx = p.sx * kx, sy = p.sy * ky;
      const out = scratch(key, outW, outH);
      applySharpen(sp, p.img as TexImageSource, p.w, p.h, outW, outH, sp.radius * (sx + sy) / 2, p.resample ?? 'bicubic', out);
      return { ...p, img: out.canvas, w: outW, h: outH, sx, sy, unit: p.unit * (kx + ky) / 2 };
    }
    case 'recolor': {
      const sp = recolorSpec(s.v);
      if (!matte && sp.amount <= 0) return p;
      const out = scratch(key, p.w, p.h);
      applyRecolor(sp, p.img as TexImageSource, p.w, p.h, out, matte);
      return { ...p, img: out.canvas };
    }
    case 'compress': {
      const out = scratch(key, p.w, p.h);
      applyCompress(compressSpec(s.v), p.img as TexImageSource, p.w, p.h, (p.sx + p.sy) / 2, out);
      return { ...p, img: out.canvas };
    }
    case 'bands': {
      const sp = bandsSpec(s.v, p.w, p.h, (p.sx + p.sy) / 2);
      if (!sp) return p;
      const out = scratch(key, p.w, p.h);
      applyBands(sp, p.img, p.w, p.h, out);
      return { ...p, img: out.canvas };
    }
    case 'track':
    case 'screen':
    case 'motion':
    case 'cadence':
      return p;
    case 'shader': {
      const sh = shaderInfo(s.def.type);
      if (!sh) return p;
      const out = scratch(key, p.w, p.h);
      return applyShader(sh, s.v, f, { img: p.img as TexImageSource, w: p.w, h: p.h, px: (p.sx + p.sy) / 2 }, out) ? { ...p, img: out.canvas } : p;
    }
  }
}

/**
 * Run the pixel steps over a picture. `id` names the canvases (one clip's). Returns the input itself when nothing
 * applied. A failing effect is skipped in the editor; an export stops instead of coming out without it (render/problems.ts).
 */
export function runEffects(id: string, input: Picture, steps: Step[], f: FrameCtx, matte = false): Picture {
  let p = input;
  steps.forEach((s, i) => {
    try {
      p = runStep(`${id}:fx${i}`, p, s, f, matte && i === steps.length - 1);
    } catch (e) {
      reportProblem(`effect ${s.def.type} failed`, e);
    }
  });
  return p;
}
