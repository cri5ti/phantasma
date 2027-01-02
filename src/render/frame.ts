// One frame of a composition, drawn through the compositor (gl.ts). This is what comp/MV.tsx did with the page — the
// clips of a composition bottom → top, transitions, nested compositions, effects, masks, motion blur, the camera — as
// plain drawing: every clip becomes a picture (footage frame, generator canvas, effects output, a nested composition's
// buffer), gets its look (colour effects, tint, the look filters) and is placed and blended onto the frame.
//
// Everything a frame needs from elsewhere (decoded video frames, pictures) is loaded before drawing starts (engine.ts),
// so a frame is always whole: no clip shows a different moment than the others.
import { morphPair, rigIdOf, drawMorph, type MorphPair } from '../gen/morph';
import { morphKeys } from '../gen/keyedPicture';
import { smoothCut, smoothCutAvailable, type SmoothQuality } from '../gen/smoothCut';
import { applyTransition, shaderError, shaderInfo } from '../gen/userShaders';
import { htmlRequest, isHtmlId } from '../gen/htmlGen';
import { getGen } from '../gen/registry';
import { effectsOf, isPrecomposed } from '../core/effects';
import { evalParams, parseColor } from '../core/params';
import { during, nearFrame } from '../core/frames';
import { isRemapped, sourceRate, sourceTime } from '../core/remap';
import { belowAt, flowCovers, renderedClips, shiftLyrics, stackOrder } from '../core/timeline';
import { clipSpan, readsPictures, shape, transOut, transParams, transWindows, winProgress, type TransWindow } from '../core/transitions';
import type { Comp, Layer, MediaItem, Resample } from '../core/types';
import { affine3, layerHomography, mul3, type LayerXform, type Mat3 } from '../core/xform';
import {
  CAM_IDENTITY, cameraMatrix, layerMatrix, mediaRect, COMMON_PARAMS, COMP_PARAMS, frameNeed, tintMatrix, TRAIL_PARAMS, VIDEO_PARAMS, MEDIA_PARAMS,
  type CamState, type GradeSpec,
} from '../comp/common';
import type { KeyView } from '../comp/chromaKey';
import { buildMask, commonAt, drawGen, evalCtx, frameCtx, scratch, type Env } from '../comp/draw';
import { effectPad, layerEffects, NO_SIDES, runEffects, type Step } from '../comp/effects';
import { screenPin } from '../comp/effects/screen';
import { CADENCE_BUDGET, cadenceEffect, cadenceSamples } from '../comp/effects/cadence';
import { applyMotionBlur, genPlacement, mediaPlacement, MOTION_PARAMS, motionEffect, planBlur } from '../comp/effects/motion';
import { feedbackFrame } from '../comp/feedback';
import { cssOps, gradeOps, type LookOp } from './look';
import { setSourceFrame } from './sourceFrames';
import { reportProblem } from './problems';
import { sizeOf, type Buf, type Compositor, type Tex } from './gl';
import { compOutput } from '../core/output';

/** nesting deeper than this renders nothing (guards against comp loops) */
export const MAX_DEPTH = 6;

export interface DrawOpts {
  gl: Compositor;
  /** output px per stage px */
  scale: number;
  /** generator / transition canvases: px per stage px */
  genScale: number;
  maskScale: number;
  /** how pictures that are shown larger than they are get enlarged (the composition's setting; unset: bicubic) */
  resample?: Resample;
  useProxies: boolean;
  keyView?: KeyView | null;
  /** a project path as a url */
  asset: (p: string) => string;
  /** the decoded footage this frame uses, by needKey */
  frames: Map<string, VideoFrame>;
  /** the pictures of image clips, by url */
  images: Map<string, ImageBitmap>;
}

type Rect = { x: number; y: number; w: number; h: number };

export function fadeFactor(l: Layer, t: number) {
  let f = 1;
  if (l.fadeIn > 0) f *= Math.min(1, Math.max(0, (t - l.start) / l.fadeIn));
  if (l.fadeOut > 0) f *= Math.min(1, Math.max(0, (l.end - t) / l.fadeOut));
  return f;
}

const S = (k: number): Mat3 => [k, 0, 0, 0, k, 0, 0, 0, 1];
const RECT = (r: Rect): Mat3 => [r.w, 0, r.x, 0, r.h, r.y, 0, 0, 1];
const camOf = (cam: CamState, depth: number, W: number, H: number): Mat3 => affine3(cameraMatrix(cam, depth, W, H));
const has3d = (c: Record<string, any>) => !!(c.rotX || c.rotY || c.z);
const blendOf = (l: Layer) => l.blend ?? 'normal';

// ---- what a frame needs loaded ------------------------------------------------------------------------------------

export interface Need {
  kind: 'video' | 'image' | 'html';
  url: string;
  t: number;
  /** html: what the picture is of (the generator finds it by this) */
  key?: string;
}

/** the key a clip's decoded picture is found by */
export const needKey = (url: string, t: number) => `${url}|${t.toFixed(5)}`;

/** the file a footage clip plays, and the second of it shown now (null: nothing shows) */
export function videoAt(l: Layer, env: Env, item: MediaItem, useProxies: boolean, asset: (p: string) => string, fullRate = false): { url: string; t: number } | null {
  const m = evalParams(l.params, VIDEO_PARAMS, evalCtx(env, l));
  // optical flow: its interpolated copy, the same timing with more frames, starting at source second `from`
  const flow = m.flow && item.flow && flowCovers(item.flow, l, item) ? item.flow : null;
  const file = flow ? (useProxies && flow.proxy ? flow.proxy : flow.src) : useProxies && item.proxy && !fullRate ? item.proxy : item.src;
  if (!file) return null;
  const base = flow ? flow.from ?? 0 : 0;
  const srcDur = flow ? (flow.to ?? item.duration) - base : item.duration;
  const frameLen = 1 / ((item.fps || env.fps) * (flow ? flow.factor : 1));
  const s = sourceTime(l, env.t, item.duration || null) - base;
  // (a hair into the frame, so a moment on a frame boundary is that frame and not the one before)
  const t = Math.max(0, Math.min(s, (srcDur || Infinity) - frameLen)) + 1e-4;
  return { url: absolute(asset(file)), t };
}

/** footage played out with Loop and Hold last frame both off: nothing shows */
function ranOut(l: Layer, env: Env, item: MediaItem): boolean {
  if (l.kind !== 'video' || isRemapped(l) || !(item.duration > 0)) return false;
  const m = evalParams(l.params, VIDEO_PARAMS, evalCtx(env, l));
  if (m.loop || m.hold) return false;
  const speed = Math.max(0, m.speed), at = (t: number) => m.offset + (t - l.start) * speed;
  return speed > 0 && at(env.t) >= item.duration - 1e-4 && (env.t < l.end - 1e-6 || at(l.end) > item.duration + speed / env.fps);
}

export const absolute = (u: string) => (typeof location !== 'undefined' ? new URL(u, location.href).href : u);

type SourceOpts = { useProxies: boolean; asset: (p: string) => string; /** output px per stage px of generator pictures (html clips are taken at the density it asks for) */ genScale?: number };
const atTime = (env: Env, t: number): Env => t === env.t ? env : { ...env, t };
const exposures = (layer: Layer, env: Env) => cadenceSamples(layer, evalCtx(env, layer), env.fps, env.cadenceBudget);

function videoExposures(layer: Layer, env: Env, item: MediaItem, o: SourceOpts) {
  const out = new Map<string, { url: string; t: number; weight: number }>();
  if (ranOut(layer, env, item)) return out;
  const fullRate = item.fps > 30 && (env.cadenceSource || !!cadenceEffect(layer));
  for (const { t, weight } of exposures(layer, env)) {
    const e = atTime(env, t);
    if (ranOut(layer, e, item)) continue;
    const v = videoAt(layer, e, item, o.useProxies, o.asset, fullRate);
    if (!v) continue;
    const key = needKey(v.url, v.t);
    out.set(key, { ...v, weight: (out.get(key)?.weight ?? 0) + weight });
  }
  return out;
}

/** everything frame `env.t` of a composition draws from (footage frames, pictures), into `out` */
export function collectNeeds(c: { tracks: Comp['tracks']; layers: Layer[] }, env: Env, o: SourceOpts & { keyView?: KeyView | null }, out: Map<string, Need>, solo?: string | null) {
  for (const l of stackFor(c, o.keyView, solo).stack) {
    const span = clipSpan(c.layers, l);
    if (!during(env.t, span.start, span.end)) continue;
    if (l.kind === 'comp') {
      // (a precomposed composition draws its clips without the key view: drawCompLayer)
      const opts = isPrecomposed(l) ? { ...o, keyView: null } : o;
      for (const f of compExposures(l, env)) collectNeeds(f.sub, f.inner, opts, out);
      continue;
    }
    if (l.kind === 'gen' && isHtmlId(l.gen)) {
      const g = getGen(l.gen);
      const r = g && htmlRequest(l.gen, evalParams(l.params, g.params, evalCtx(env, l)), env.t - l.start, env.W, env.H, o.genScale ?? 1);
      if (r) out.set(r.url, { kind: 'html', url: r.url, t: 0, key: r.key });
      continue;
    }
    const item = l.media ? env.media.get(l.media) : undefined;
    if (!item) continue;
    if (l.kind === 'video') {
      for (const [key, { url, t }] of videoExposures(l, env, item, o)) out.set(key, { kind: 'video', url, t });
    } else if (l.kind === 'image') {
      const url = absolute(o.asset(item.src));
      out.set(url, { kind: 'image', url, t: 0 });
    }
  }
}

// ---- the stack ------------------------------------------------------------------------------------------------------

function stackFor(c: { tracks: Comp['tracks']; layers: Layer[] }, keyView?: KeyView | null, solo?: string | null) {
  const all = renderedClips(c);
  // looking at one clip's key: it alone
  const focus = keyView ? all.filter((l) => l.id === keyView.id) : [];
  // an isolated clip: it alone too, but still clipped to what is under it in the full picture
  const lone = !focus.length && solo ? c.layers.filter((l) => l.id === solo) : [];
  const stack = focus.length ? focus : lone.length ? lone : all;
  const under = lone.length ? stackOrder(c).filter((l) => l.id === solo || all.includes(l)) : stack;
  return { stack, under };
}

/** the pictures of two image clips (a morph needs two pictures; anything else cross fades) */
function picturesOf(a: Layer, b: Layer, media: Map<string, MediaItem>): [string, string] | null {
  if (a.kind !== 'image' || b.kind !== 'image' || !a.media || !b.media) return null;
  const ma = media.get(a.media), mb = media.get(b.media);
  return ma && mb ? [ma.src, mb.src] : null;
}

function clipMorph(w: TransWindow, tp: Record<string, unknown>, env: Env): MorphPair | null {
  const s = picturesOf(w.from, w.to, env.media);
  return s ? morphPair(rigIdOf(tp, s[0], s[1]), s[0], s[1], morphKeys(w.from, w.to, w.w0, w.w1, env)) : null;
}

interface LayerArgs {
  layer: Layer;
  below?: Layer;
  env: Env;
  cam: CamState;
  /** transition opacity factor */
  tmul: number;
  /** drawn on its own (a transition's picture): normal blend */
  alone?: boolean;
}

/**
 * One composition's clips composited bottom → top onto a new buffer (stage × scale), over `bg` (inside the group:
 * a composition's own background). A clip is on screen over its span widened by its transitions: a cross fade ramps
 * the incoming clip's opacity over the outgoing one; a morph or a transition shader draws both as one in-between
 * picture in the incoming clip's slot.
 */
export function drawStack(c: { tracks: Comp['tracks']; layers: Layer[] }, env: Env, cam: CamState, o: DrawOpts, solo?: string | null, bg?: string): Buf {
  const { gl } = o;
  const w = Math.round(env.W * o.scale), h = Math.round(env.H * o.scale);
  let acc: Buf = gl.buf(w, h);
  if (bg) acc = fill(acc, bg, o);
  const { stack, under } = stackFor(c, o.keyView, solo);
  const wins = transWindows(c.layers);
  const shown = new Set(stack.map((l) => l.id));
  const t = env.t;
  const belowOf = (l: Layer) => belowAt(under, under.indexOf(l), t);
  // a transition shader that can run: its file compiles and both clips have pictures of their own (a composition
  // cross fades instead)
  const shaded = (win: TransWindow | undefined) => !!win && readsPictures(win.tr.type) && shown.has(win.from.id) && shown.has(win.to.id)
    && [win.from, win.to].every((l) => l.kind === 'gen' || (l.kind !== 'comp' && !!l.media && env.media.has(l.media)))
    && (win.tr.type === 'smoothcut' ? smoothCutAvailable() : !!shaderInfo(win.tr.type)?.transition && !shaderError(win.tr.type));

  for (const l of stack) {
    const span = clipSpan(c.layers, l);
    if (!during(t, span.start, span.end)) continue;
    let tmul = 1;
    let morph: { from: Layer; pair: MorphPair; x: number; tp: Record<string, unknown> } | null = null;
    let shader: { w: TransWindow; progress: number; tp: Record<string, unknown> } | null = null;
    const tin = wins.get(l.id);
    if (tin && during(t, tin.w0, tin.w1)) {
      const x = winProgress(tin, t), tp = transParams(tin.tr);
      const pair = tin.tr.type === 'morph' && shown.has(tin.from.id) ? clipMorph(tin, tp, env) : null;
      // the incoming clip draws the in-between of both; its own picture waits underneath, invisible
      if (pair) { morph = { from: tin.from, pair, x, tp }; tmul = 0; }
      else if (shaded(tin)) { shader = { w: tin, progress: shape(tp.easing, x), tp }; tmul = 0; }
      else tmul *= shape(tp.curve ?? tp.easing, x);
    }
    const tout = transOut(c.layers, l);
    if (tout && during(t, tout.w0, tout.w1)) {
      const x = winProgress(tout, t), tp = transParams(tout.tr);
      if (tout.tr.type === 'morph' && shown.has(tout.to.id) && clipMorph(tout, tp, env)) tmul = 0; // drawn by the incoming clip
      else if (shaded(tout)) tmul = 0; // likewise
      else if (tp.fadeOut === true) tmul *= 1 - shape(tp.curve ?? tp.easing, x);
    }
    const a: LayerArgs = { layer: l, below: belowOf(l), env, cam, tmul };
    try {
      if (tmul > 0) acc = drawLayer(acc, a, o);
      if (morph) acc = drawMorphLayer(acc, { ...a, tmul: 1 }, morph, o);
      if (shader) acc = drawShaderTransition(acc, a, shader, belowOf(shader.w.from), o);
    } catch (e) {
      reportProblem(`clip "${l.name}" failed`, e);
    }
  }
  return acc;
}

function drawLayer(acc: Buf, a: LayerArgs, o: DrawOpts): Buf {
  if (a.layer.kind === 'gen') return drawGenLayer(acc, a, o);
  if (a.layer.kind === 'comp') return drawCompLayer(acc, a, o);
  return drawMediaLayer(acc, a, o);
}

/** a solid colour under everything (a composition's background) */
function fill(acc: Buf, color: string, o: DrawOpts): Buf {
  const [r, g, b, a] = parseColor(color);
  o.gl.fill(acc, [r / 255, g / 255, b / 255, a]);
  return acc;
}

// ---- looks ----------------------------------------------------------------------------------------------------------

interface Look {
  /** colour effects + tint (before the blur) */
  pre: LookOp[];
  /** σ of the blur, in the picture's local units (stage px before its placement) */
  blur: number;
  /** brightness … invert (after the blur) */
  post: LookOp[];
}

const NO_LOOK: Look = { pre: [], blur: 0, post: [] };

function lookOf(c: Record<string, any>, grades: GradeSpec[], blur: number, withTint = true): Look {
  return { pre: gradeOps(grades, withTint ? tintMatrix(c) : null), blur: Math.max(0, blur || 0), post: cssOps(c) };
}

/**
 * A picture covering `local` (its rect in local units, stage px before placement) with its look applied: a buffer and
 * the rect it now covers (a blur grows it). Buffers made here are given back by `done`.
 */
function applyLook(o: DrawOpts, pic: Tex, local: Rect, look: Look): { tex: Tex; local: Rect; done: () => void } {
  const { gl } = o;
  const own: Buf[] = [];
  let tex: Tex = pic;
  let r = local;
  if (look.pre.length) { const b = gl.look(tex, look.pre); own.push(b); tex = b; }
  if (look.blur > 0.01 && r.w > 0 && r.h > 0) {
    // σ in the picture's own pixels, room around it for the blur to spread into (CSS blur reaches past the element)
    const k = (tex.w / r.w + tex.h / r.h) / 2;
    const sigma = look.blur * k;
    const pad = Math.ceil(sigma * 3);
    const padded = gl.pad(tex, tex.w + pad * 2, tex.h + pad * 2, pad, pad);
    own.push(padded);
    const { buf } = gl.blur(padded, sigma);
    own.push(buf);
    tex = buf;
    const p = pad / k;
    r = { x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p };
  }
  if (look.post.length) { const b = gl.look(tex, look.post); own.push(b); tex = b; }
  return { tex, local: r, done: () => own.forEach((b) => gl.release(b)) };
}

/** the mask's matrix: target px → the mask's uv, through the camera's inverse (masks live before the camera) */
function maskMatrix(cam: CamState, depth: number, env: Env, scale: number): Mat3 {
  const C = cameraMatrix(cam, depth, env.W, env.H).inverse();
  return mul3([1 / env.W, 0, 0, 0, 1 / env.H, 0, 0, 0, 1], mul3(affine3(C), S(1 / scale)));
}

/**
 * Place a picture (with its look) onto the frame: `place` maps its local units to the stage (camera included),
 * then opacity, the mask and the blend.
 */
function placeOnto(acc: Buf, o: DrawOpts, pic: Tex, local: Rect, place: Mat3, look: Look, x: { opacity: number; blend: Layer['blend']; mask?: HTMLCanvasElement | null; maskM?: Mat3; slot: string }): Buf {
  const l = applyLook(o, pic, local, look);
  const mask = x.mask ? o.gl.upload(`${x.slot}:mask`, x.mask) : null;
  const out = o.gl.composite(acc, acc.w, acc.h, l.tex, mul3(S(o.scale), mul3(place, RECT(l.local))), { opacity: x.opacity, blend: x.blend ?? 'normal', mask, maskM: x.maskM, resample: o.resample });
  l.done();
  return out;
}

/** run pixel effects over a stage-sized canvas, in place (generated pictures: nothing around them to grow into) */
function effectsOnCanvas(canvas: HTMLCanvasElement, layer: Layer, env: Env, steps: Step[], matte = false) {
  if (!steps.length) return;
  const w = canvas.width, h = canvas.height, k = w / env.W;
  const out = runEffects(layer.id, { img: canvas, w, h, sx: k, sy: h / env.H, unit: k, pad: NO_SIDES, need: NO_SIDES, res: k }, steps, frameCtx(env, layer), matte);
  if (out.img === canvas) return;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(out.img, 0, 0, w, h);
}

// ---- generators ---------------------------------------------------------------------------------------------------

/** the generator's picture: a stage-sized canvas, its 2D transform, trails, effects and masks drawn in */
function genCanvas(layer: Layer, below: Layer | undefined, env: Env, cam: CamState, o: DrawOpts, steps: Step[], matte: boolean, blur: ReturnType<typeof planBlur>, c: Record<string, any>): HTMLCanvasElement {
  const k = o.genScale;
  const cw = Math.max(2, Math.round(env.W * k)), ch = Math.max(2, Math.round(env.H * k));
  const ctx = scratch(`${layer.id}:gen`, cw, ch);
  const canvas = ctx.canvas;
  const tr = evalParams(layer.params, TRAIL_PARAMS, evalCtx(env, layer));
  if (tr.trailMode === 'feedback') {
    // previous frame transformed + faded, current frame on top — one generator draw per frame
    const fb = feedbackFrame(layer, env, Math.round(env.t * env.fps), cw, ch, {
      decay: tr.fbDecay, zoom: tr.fbZoom, rotate: tr.fbRotate, driftX: tr.fbDriftX, driftY: tr.fbDriftY,
      blur: tr.fbBlur, hue: tr.fbHue, blend: tr.fbBlend, res: Number(tr.fbRes) || 0.5, warm: tr.fbWarm,
    });
    const cur = scratch(`${layer.id}:cur`, cw, ch);
    cur.setTransform(k, 0, 0, k, 0, 0);
    drawGen(cur, layer.gen, layer.params, env, layer, true);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (fb.hist) ctx.drawImage(fb.hist, 0, 0, cw, ch);
    ctx.globalCompositeOperation = tr.fbBlend;
    ctx.drawImage(cur.canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    fb.commit(cur.canvas);
  }
  const echoes = tr.trailMode === 'feedback' ? 0 : Math.round(tr.trails);
  if (echoes > 0) {
    // echoes are drawn at half resolution — they get blurred anyway
    const ts = k * 0.5;
    const tw = Math.max(2, Math.round(env.W * ts)), th = Math.max(2, Math.round(env.H * ts));
    for (let e = echoes; e >= 1; e--) {
      const tk = env.t - e * tr.trailStep;
      if (tk < layer.start) continue;
      const tmp = scratch(`${layer.id}:trail`, tw, th);
      tmp.setTransform(ts, 0, 0, ts, 0, 0);
      drawGen(tmp, layer.gen, layer.params, { ...env, t: tk }, layer, true);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = Math.pow(tr.trailDecay, e);
      ctx.globalCompositeOperation = tr.trailBlend;
      if (tr.trailBlur > 0) ctx.filter = `blur(${tr.trailBlur * e * k}px)`;
      const z = Math.pow(tr.trailZoom, e);
      ctx.translate(cw / 2, ch / 2);
      ctx.scale(z, z);
      ctx.translate(-cw / 2, -ch / 2);
      ctx.drawImage(tmp.canvas, 0, 0, cw, ch);
      ctx.restore();
    }
  }
  if (tr.trailMode !== 'feedback') {
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawGen(ctx, layer.gen, layer.params, env, layer, !blur);
  }
  effectsOnCanvas(canvas, layer, env, steps, matte);
  if (blur) {
    const placed = applyMotionBlur(canvas, cw, ch, blur);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(placed, 0, 0, cw, ch);
  }
  if (!matte) {
    const mask = buildMask(layer, below, env, o.maskScale);
    if (mask) {
      // (the mask is made before the camera; a blurred picture has the camera in it already)
      ctx.setTransform(blur ? new DOMMatrix().scale(k).multiply(cameraMatrix(cam, c.depth, env.W, env.H)) : new DOMMatrix());
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(mask, 0, 0, blur ? env.W : cw, blur ? env.H : ch);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  return canvas;
}

/** the 3D turn of a picture that has the clip's 2D transform drawn in already (generators, morphs): about the centre that follows the offset */
function turnOnly(c: Record<string, any>, W: number, H: number): Mat3 {
  if (!has3d(c)) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return mul3(layerHomography({ ...(c as LayerXform), scale: 1, rotation: 0 }, W, H), [1, 0, -c.x, 0, 1, -c.y, 0, 0, 1]);
}

function drawGenLayer(acc: Buf, { layer, below, env, cam, tmul, alone }: LayerArgs, o: DrawOpts): Buf {
  const ec = evalCtx(env, layer);
  const c = evalParams(layer.params, COMMON_PARAMS, ec);
  const fx = layerEffects(layer, ec, o.keyView);
  const look = fx.view;
  const opacity = look ? 1 : c.opacity * fadeFactor(layer, env.t) * tmul;
  // faded right out: nothing to draw (a full-screen shader costs the same whether it shows or not)
  if (!look && opacity <= 0) return acc;
  // a motion blur that has movement to show (not with trails: they draw the generator at other moments, in place)
  const mfx = !look ? motionEffect(layer) : undefined;
  const mv = mfx ? evalParams(mfx.params, MOTION_PARAMS, ec) : null;
  const tr0 = mv ? evalParams(layer.params, TRAIL_PARAMS, ec) : null;
  const blur = mv && tr0!.trailMode !== 'feedback' && Math.round(tr0!.trails) <= 0
    ? planBlur({ t: env.t, fps: env.fps, v: mv, at: genPlacement(layer, env, cam, !!mv.camera), W: env.W, H: env.H, k: o.genScale }) : null;
  const canvas = genCanvas(layer, below, env, cam, o, fx.pixel, look === 'matte', blur, c);
  if (look) setSourceFrame(layer.id, canvas, canvas.width, canvas.height);
  const tex = o.gl.upload(`gen:${layer.id}`, canvas);
  const stage = { x: 0, y: 0, w: env.W, h: env.H };
  // motion blurred: the picture is on the stage already, camera included; the look's blur is then in stage px
  const pin = blur ? null : screenPin(layer, ec, env);
  const place = blur ? ([1, 0, 0, 0, 1, 0, 0, 0, 1] as Mat3) : mul3(camOf(cam, c.depth, env.W, env.H), pin ? mul3(pin, turnOnly(c, env.W, env.H)) : turnOnly(c, env.W, env.H));
  const lk = look ? NO_LOOK : lookOf(c, fx.filters, blur ? c.blur * Math.abs(c.scale) : c.blur);
  return placeOnto(acc, o, tex, stage, place, lk, { opacity, blend: look || alone ? 'normal' : blendOf(layer), slot: layer.id });
}

// ---- footage and stills ---------------------------------------------------------------------------------------------

/** Stream the samples through the shader so only the running average and one new picture are needed at a time. */
function averageExposures<T>(gl: Compositor, samples: Iterable<{ picture: T; weight: number }>, texture: (picture: T) => { tex: Tex; owned?: Buf }): { tex: Tex; owned?: Buf } | undefined {
  let average: { tex: Tex; owned?: Buf } | undefined;
  let total = 0;
  try {
    for (const { picture, weight } of samples) {
      const next = texture(picture);
      if (!average) average = next;
      else {
        const prior = average;
        try {
          const mixed = gl.mixExposures(prior.tex, next.tex, weight / (total + weight));
          average = { tex: mixed, owned: mixed };
        } finally {
          gl.release(prior.owned);
          gl.release(next.owned);
        }
      }
      total += weight;
    }
    return average;
  } catch (e) {
    gl.release(average?.owned);
    throw e;
  }
}

function videoPicture(layer: Layer, env: Env, item: MediaItem, o: DrawOpts): VideoFrame | HTMLCanvasElement | undefined {
  const samples = [...videoExposures(layer, env, item, o)].flatMap(([key, { weight }]) => {
    const picture = o.frames.get(key);
    return picture ? [{ picture, weight }] : [];
  });
  if (samples.length <= 1) return samples[0]?.picture;
  const { gl } = o;
  let slot = 0;
  const average = averageExposures(gl, samples, (picture) => ({ tex: gl.upload(`exposure:${slot++ % 2}`, picture) }))!;
  try { return gl.snapshot(average.tex, 'video-exposure'); }
  finally { gl.release(average.owned); }
}

function drawMediaLayer(acc: Buf, { layer, below, env, cam, tmul, alone }: LayerArgs, o: DrawOpts): Buf {
  const item = layer.media ? env.media.get(layer.media) : undefined;
  if (!item) return acc;
  const ec = evalCtx(env, layer);
  const c = commonAt(env, layer, ec);
  const m = evalParams(layer.params, layer.kind === 'video' ? VIDEO_PARAMS : MEDIA_PARAMS, ec);
  const fx = layerEffects(layer, ec, o.keyView);
  const look = fx.view;
  const opacity = look ? 1 : c.opacity * fadeFactor(layer, env.t) * tmul;
  if (!look && opacity <= 0) return acc;
  const src = layer.kind === 'video' ? videoPicture(layer, env, item, o) : o.images.get(absolute(o.asset(item.src)));
  if (!src) return acc; // (an export has stopped already: engine.ts)
  const { w: sw, h: sh } = sizeOf(src);
  // where the fitted footage sits, in stage px: with `cover` it reaches past the stage
  const r = mediaRect(m, item.width || sw, item.height || sh, env.W, env.H);
  // an edge blur grows the picture past the footage, as far as the frame shows nothing there
  const grows = fx.pixel.some((s) => s.def.kind === 'edge');
  const need = grows ? frameNeed(c, cam, r, m.flipX, env.W, env.H) : NO_SIDES;
  const pad = effectPad(fx.pixel, need);
  const out = { x: r.x - pad.l, y: r.y - pad.t, w: r.w + pad.l + pad.r, h: r.h + pad.t + pad.b };
  // a motion blur that has movement to show: placed and averaged over the shutter on a stage-sized canvas
  const mfx = !look ? motionEffect(layer) : undefined;
  const mv = mfx ? evalParams(mfx.params, MOTION_PARAMS, ec) : null;
  const blur = mv ? planBlur({ t: env.t, fps: env.fps, v: mv, at: mediaPlacement(layer, env, cam, !!mv.camera, out, !!m.flipX), W: env.W, H: env.H, k: Math.max(0.25, o.genScale) }) : null;
  // the picture through the pixel effects (kept at stage resolution where an edge blur grows it)
  const res = Math.max(0.25, Math.abs(c.scale * (1 + (cam.zoom - 1) * c.depth)));
  // (the effects' and the motion blur's GL passes flip what they upload, which a WebGL upload of an ImageBitmap ignores:
  // a still goes in as a canvas, drawn once)
  const input: TexImageSource = src instanceof ImageBitmap && (fx.pixel.length || blur) ? canvasOf(src) : src;
  let pic: { img: TexImageSource; w: number; h: number } = { img: input, w: sw, h: sh };
  if (fx.pixel.length) {
    const p = runEffects(layer.id, { img: input, w: sw, h: sh, sx: sw / r.w, sy: sh / r.h, unit: sw / (item.width || sw), pad: NO_SIDES, need, res, shown: res * o.scale, resample: o.resample }, fx.pixel, frameCtx(env, layer), look === 'matte');
    pic = { img: p.img as TexImageSource, w: p.w, h: p.h };
  }
  if (look) setSourceFrame(layer.id, keepable(layer.id, pic), pic.w, pic.h);
  const mask = look ? null : buildMask(layer, below, env, o.maskScale);
  const maskM = maskMatrix(cam, c.depth, env, o.scale);
  const blendMode = look || alone ? 'normal' : blendOf(layer);
  if (blur) {
    const placed = applyMotionBlur(pic.img, pic.w, pic.h, blur);
    const tex = o.gl.upload(`blur:${layer.id}`, placed);
    return placeOnto(acc, o, tex, { x: 0, y: 0, w: env.W, h: env.H }, [1, 0, 0, 0, 1, 0, 0, 0, 1], lookOf(c, fx.filters, c.blur * Math.abs(c.scale)), { opacity, blend: blendMode, mask, maskM, slot: layer.id });
  }
  const tex = (pic.img === src || pic.img === input) && src instanceof ImageBitmap
    ? o.gl.stillTexture(absolute(o.asset(item.src)), src)
    : o.gl.upload(`media:${layer.id}`, pic.img, pic.w > out.w * o.scale * Math.abs(c.scale) * 1.5);
  const pin = screenPin(layer, ec, env);
  let M = mul3(camOf(cam, c.depth, env.W, env.H), pin ? mul3(pin, layerHomography(c as LayerXform, env.W, env.H)) : layerHomography(c as LayerXform, env.W, env.H));
  // mirrored about the stage centre
  if (m.flipX) M = mul3(M, [-1, 0, env.W, 0, 1, 0, 0, 0, 1]);
  // the clip's blur is in its own units, before its scale (as the page did it)
  const lk = look ? NO_LOOK : lookOf(c, fx.filters, c.blur);
  return placeOnto(acc, o, tex, out, M, lk, { opacity, blend: blendMode, mask, maskM, slot: layer.id });
}

const canvases = new WeakMap<ImageBitmap, HTMLCanvasElement>();
/** a still as a canvas (made once per picture) */
function canvasOf(b: ImageBitmap): HTMLCanvasElement {
  let c = canvases.get(b);
  if (!c) {
    c = document.createElement('canvas');
    c.width = b.width;
    c.height = b.height;
    c.getContext('2d')!.drawImage(b, 0, 0);
    canvases.set(b, c);
  }
  return c;
}

/** a picture the colour picker can read later (a video frame is closed once the frame is drawn) */
function keepable(id: string, pic: { img: TexImageSource; w: number; h: number }): CanvasImageSource {
  if (!(pic.img instanceof VideoFrame)) return pic.img as CanvasImageSource;
  const g = scratch(`${id}:pick`, pic.w, pic.h);
  g.drawImage(pic.img, 0, 0);
  return g.canvas;
}

// ---- transitions ----------------------------------------------------------------------------------------------------

function drawMorphLayer(acc: Buf, { layer, below, env, cam }: LayerArgs, m: { from: Layer; pair: MorphPair; x: number; tp: Record<string, unknown> }, o: DrawOpts): Buf {
  const ec = evalCtx(env, layer);
  const c = commonAt(env, layer, ec);
  const fx = layerEffects({ ...layer, effects: effectsOf(layer).filter((e) => e.type !== 'key') }, ec);
  const k = o.genScale;
  const cw = Math.max(2, Math.round(env.W * k)), ch = Math.max(2, Math.round(env.H * k));
  const ctx = scratch(`${layer.id}:morph`, cw, ch);
  const W = env.W, H = env.H;
  // source px → canvas px, as the image clip places its picture: 2D transform about the centre, flip, fit
  const place = (l: Layer, { w, h }: { w: number; h: number }) => {
    const e = evalCtx(env, l);
    const cc = commonAt(env, l, e);
    const mm = evalParams(l.params, MEDIA_PARAMS, e);
    const r = mediaRect(mm, w, h, W, H);
    let M = new DOMMatrix().scale(k).multiply(layerMatrix(cc, W, H));
    if (mm.flipX) M = M.translate(W / 2, 0).scale(-1, 1).translate(-W / 2, 0);
    return M.translate(r.x, r.y).scale(r.w / w, r.h / h);
  };
  drawMorph(ctx, m.pair, m.x, m.tp, place(m.from, m.pair.pics[0]), place(layer, m.pair.pics[1]));
  effectsOnCanvas(ctx.canvas, layer, env, fx.pixel);
  const mask = buildMask(layer, below, env, o.maskScale);
  if (mask) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, 0, 0, cw, ch);
    ctx.globalCompositeOperation = 'source-over';
  }
  const tex = o.gl.upload(`morph:${layer.id}`, ctx.canvas);
  const M = mul3(camOf(cam, c.depth, W, H), turnOnly(c, W, H));
  return placeOnto(acc, o, tex, { x: 0, y: 0, w: W, h: H }, M, lookOf(c, fx.filters, c.blur), { opacity: c.opacity * fadeFactor(layer, env.t), blend: blendOf(layer), slot: layer.id });
}

/**
 * A shader transition (or a smooth cut) drawn in the incoming clip's slot with its blend mode: both clips are drawn on
 * their own (each with its placement, effects, opacity and masks) and the shader makes the in-between.
 */
function drawShaderTransition(acc: Buf, into: LayerArgs, s: { w: TransWindow; progress: number; tp: Record<string, unknown> }, fromBelow: Layer | undefined, o: DrawOpts): Buf {
  const { gl } = o;
  const { env } = into;
  const w = acc.w, h = acc.h;
  const pa = drawLayer(gl.buf(w, h), { ...into, layer: s.w.from, below: fromBelow, tmul: 1, alone: true }, o);
  const pb = drawLayer(gl.buf(w, h), { ...into, tmul: 1, alone: true }, o);
  const a = gl.snapshot(pa, 'trans:a'), b = gl.snapshot(pb, 'trans:b');
  gl.release(pa);
  gl.release(pb);
  const out = scratch(`${into.layer.id}:trans`, w, h);
  let ok = false;
  try {
    if (s.w.tr.type === 'smoothcut') {
      const tp = s.tp;
      ok = smoothCut(a, b, s.progress, w, h, { strength: Number(tp.strength ?? 1), smoothness: Number(tp.smoothness ?? 0.5), quality: tp.quality as SmoothQuality }, out);
    } else {
      const shader = shaderInfo(s.w.tr.type);
      if (shader) {
        const values = evalParams(s.w.tr.params ?? {}, shader.params, evalCtx(env, into.layer));
        ok = applyTransition(shader, values, frameCtx(env, into.layer), a, b, s.progress, w, h, out);
      }
    }
  } catch (e) {
    reportProblem(`transition ${s.w.tr.type} failed`, e);
  }
  if (!ok) { out.clearRect(0, 0, w, h); out.globalAlpha = 1 - s.progress; out.drawImage(a, 0, 0); out.globalAlpha = s.progress; out.drawImage(b, 0, 0); out.globalAlpha = 1; }
  const tex = gl.upload(`trans:${into.layer.id}`, out.canvas);
  return gl.composite(acc, acc.w, acc.h, tex, [w, 0, 0, 0, h, 0, 0, 0, 1], { opacity: 1, blend: blendOf(into.layer) });
}

// ---- compositions ---------------------------------------------------------------------------------------------------

/**
 * The composition a clip plays, and the clock its clips run on (the comp's local time: t - start + in-point, looping
 * when on). Audio and beats inside follow the song at this spot. Null: no such composition, or nested too deep.
 */
export function compFrame(layer: Layer, env: Env, ec: ReturnType<typeof evalCtx>): { sub: Comp; inner: Env } | null {
  const sub = env.project?.comps?.find((c) => c.id === layer.comp);
  const depth = env.depth ?? 0;
  if (!sub || depth >= MAX_DEPTH) return null;
  const m = evalParams(layer.params, COMP_PARAMS, ec);
  const fps = env.fps;
  const off = Math.max(0, Number(m.offset) || 0);
  const period = sub.duration - off;
  const loop = !!m.loop && period > 1 / fps;
  const into = env.t - layer.start;
  const remap = isRemapped(layer);
  // before its start (a transition into it): the comp from before its in-point, as far as it goes.
  // Time remap: the comp second the curve says, its last frame held at the end
  const local = remap ? Math.min(sourceTime(layer, env.t, sub.duration), Math.max(0, sub.duration - 1 / fps))
    : nearFrame(into < 0 ? Math.max(0, off + into) : off + (loop ? nearFrame(into, fps) % period : into), fps);
  // the parent clock runs `dt` ahead of the comp's: song-time views shift by it
  const dt = env.t - local;
  const size = compOutput(env.project!, sub); // (its own, else the project's; its frames are the playing timeline's)
  const inner: Env = {
    ...env, W: size.width, H: size.height, t: local, layers: sub.layers, depth: depth + 1, camAt: undefined,
    warp: remap ? sourceRate(layer, env.t) * (env.warp ?? 1) : env.warp,
    audio: env.audio?.shifted(dt) ?? null, tempo: env.tempo.shifted(dt), lyrics: shiftLyrics(env.lyrics, dt),
  };
  return { sub, inner };
}

function compExposures(layer: Layer, env: Env) {
  const samples = exposures(layer, env);
  const budget = Math.max(1, Math.floor((env.cadenceBudget ?? CADENCE_BUDGET) / samples.length));
  const cadenceSource = env.cadenceSource || !!cadenceEffect(layer);
  return samples.flatMap(({ t, weight }) => {
    const e = atTime(env, t);
    const f = compFrame(layer, e, evalCtx(e, layer));
    return f ? [{ ...f, inner: { ...f.inner, cadenceBudget: budget, cadenceSource }, weight }] : [];
  });
}

/**
 * A composition placed as a clip: its clips drawn on the comp's local clock into a picture of the comp's own size (its
 * background inside), which is fitted into the stage (Fit, Focus) and then gets this clip's look, transform, opacity, blend and masks. A precomposed one also
 * goes through the clip's pixel effects and motion blur, like footage.
 */
function drawCompLayer(acc: Buf, { layer, below, env, cam, tmul, alone }: LayerArgs, o: DrawOpts): Buf {
  const { gl } = o;
  const ec = evalCtx(env, layer);
  const c = commonAt(env, layer, ec);
  const pre = isPrecomposed(layer);
  const fx = pre ? layerEffects(layer, ec, o.keyView) : layerEffects(layer, ec, null, false);
  const look = fx.view;
  const opacity = look ? 1 : c.opacity * fadeFactor(layer, env.t) * tmul;
  if (!look && opacity <= 0) return acc;
  // the clips inside, at each exposure on their own clock (a precomposed one doesn't pass the key view in)
  const frames = compExposures(layer, env);
  if (!frames.length) return acc;
  const average = averageExposures(gl, frames.map((picture) => ({ picture, weight: picture.weight })), ({ sub, inner }) => {
    const buf = drawStack(sub, inner, CAM_IDENTITY, { ...o, keyView: pre ? null : o.keyView, resample: sub.resample ?? o.resample }, null, sub.background);
    return { tex: buf, owned: buf };
  })!;
  const inner = average.owned!;
  // its picture, and where that sits on the stage
  const own = { W: frames[0].inner.W, H: frames[0].inner.H };
  const stage = { x: 0, y: 0, w: env.W, h: env.H };
  const rect = mediaRect(evalParams(layer.params, COMP_PARAMS, ec), own.W, own.H, env.W, env.H);
  const mask = look ? null : buildMask(layer, below, env, o.maskScale);
  const maskM = maskMatrix(cam, c.depth, env, o.scale);
  const blendMode = look || alone ? 'normal' : blendOf(layer);
  const pin = screenPin(layer, ec, env);
  const M = mul3(camOf(cam, c.depth, env.W, env.H), pin ? mul3(pin, layerHomography(c as LayerXform, env.W, env.H)) : layerHomography(c as LayerXform, env.W, env.H));
  const mfx = pre && !look ? motionEffect(layer) : undefined;
  const mv = mfx ? evalParams(mfx.params, MOTION_PARAMS, ec) : null;
  const blur = mv ? planBlur({ t: env.t, fps: env.fps, v: mv, at: mediaPlacement(layer, env, cam, !!mv.camera, rect, false), W: env.W, H: env.H, k: o.genScale }) : null;
  if (!pre || (!fx.pixel.length && !blur && !look)) {
    const out = placeOnto(acc, o, inner, rect, M, look ? NO_LOOK : lookOf(c, fx.filters, c.blur), { opacity, blend: blendMode, mask, maskM, slot: layer.id });
    gl.release(inner);
    return out;
  }
  // precomposed with pixel work: the picture goes through the effects (and the motion blur) as a canvas
  const snap = gl.snapshot(inner, 'pre');
  gl.release(inner);
  const g = scratch(`${layer.id}:pre`, snap.width, snap.height);
  g.drawImage(snap, 0, 0);
  effectsOnCanvas(g.canvas, layer, { ...env, ...own }, fx.pixel, look === 'matte');
  if (look) setSourceFrame(layer.id, g.canvas, g.canvas.width, g.canvas.height);
  if (blur) {
    const placed = applyMotionBlur(g.canvas, g.canvas.width, g.canvas.height, blur);
    const tex = gl.upload(`blur:${layer.id}`, placed);
    return placeOnto(acc, o, tex, stage, [1, 0, 0, 0, 1, 0, 0, 0, 1], lookOf(c, fx.filters, c.blur * Math.abs(c.scale)), { opacity, blend: blendMode, mask, maskM, slot: layer.id });
  }
  const tex = gl.upload(`pre:${layer.id}`, g.canvas);
  return placeOnto(acc, o, tex, rect, M, look ? NO_LOOK : lookOf(c, fx.filters, c.blur), { opacity, blend: blendMode, mask, maskM, slot: layer.id });
}
