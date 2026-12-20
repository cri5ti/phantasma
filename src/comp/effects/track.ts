import { outlineAt, outlineKeys, outlinePose } from '../../core/pointContour';
// The Track effect: a clip follows a shape tracked on another clip's footage (analyze/track.py does the tracking; the file's
// maths is core/track.ts). It adds to the clip's own Offset / Scale / Rotation, so nothing about the picture changes: the
// clip's pixels, effects and masks all travel with it.
//
// Where the tracked spot is on the stage: the picture px → the source clip's fitted rect → its transform at that moment.
// Both ends of the move use the source clip's transform of their own time, so a source clip that is itself animated (or
// shows the spot through the 2D part of a 3D turn) is followed on screen, not in the footage.
import { effectsOf } from '../../core/effects';
import { evalParams, type EvalCtx, type ParamDef, type Values } from '../../core/params';
import { isRemapped, sourceTime } from '../../core/remap';
import { contourPose, contourTimes, manualPose, follow, poseAt, stampOf, type Follow, type Stamp } from '../../core/track';
import type { Layer, MediaItem } from '../../core/types';
import { invert3, layerHomography, pivotOffset, project3, type LayerXform, type XY } from '../../core/xform';
import { getGen } from '../../gen/registry';
import { trackFile } from '../../gen/trackData';
import { COMMON_PARAMS, layerMatrix, mediaRect, VIDEO_PARAMS } from '../common';
import type { Env } from '../draw';

const G = 'Track';
export const TRACK_PARAMS: ParamDef[] = [
  // what is followed (set by the Track section of the inspector, not typed)
  { key: 'outline', label: 'Outline points', type: 'text', default: '', hidden: true },
  { key: 'source', type: 'text', default: '', static: true, hidden: true },
  { key: 'data', type: 'text', default: '', static: true, hidden: true },
  // A fit in progress becomes the active sample file only after completion.
  { key: 'dataNext', type: 'text', default: '', static: true, hidden: true },
  { key: 'ref', type: 'number', default: 0, min: 0, max: 100000, static: true, hidden: true },
  { key: 'tPos', label: 'Position', type: 'bool', default: true, static: true, hidden: true, group: G, hint: 'follow where the shape goes' },
  { key: 'tScale', label: 'Scale', type: 'bool', default: false, static: true, hidden: true, group: G, hint: 'grow and shrink with the shape' },
  { key: 'tRot', label: 'Rotation', type: 'bool', default: false, static: true, hidden: true, group: G, hint: 'turn with the shape' },
  { key: 'smooth', label: 'Smooth', type: 'number', default: 0, min: 0, max: 30, step: 1, static: true, group: G, hint: 'averages the track over this many frames either side (nearer frames count more, doubtful ones less), so a few bad frames are pulled toward their neighbours. 0 = as measured. Applies to what is followed (position, scale, rotation); too much rounds off quick moves' },
  { key: 'mode', type: 'select', default: 'follow', options: ['follow', 'pin'], static: true, hidden: true, group: G, hint: 'follow: the clip keeps its place relative to the shape on the frame you drew it on · pin: the clip\'s centre sits on the shape' },
  // the clip's own adjustments, on top of the track
  { key: 'offX', label: 'Offset X', type: 'number', default: 0, min: -2000, max: 2000, step: 1, group: 'Adjust', hint: 'moves the clip away from the tracked spot, stage px (it turns and scales with the shape; Scale then grows it around the spot)' },
  { key: 'offY', label: 'Offset Y', type: 'number', default: 0, min: -2000, max: 2000, step: 1, group: 'Adjust' },
  { key: 'size', label: 'Scale', type: 'number', default: 1, min: 0, max: 5, step: 0.001, group: 'Adjust', hint: 'grows / shrinks the clip around the tracked spot (after Offset), on top of what the shape does' },
  // corrections: keyed at the frames where the track is off, they are added to the track and eased in between
  { key: 'fixX', label: 'Fix X', type: 'number', default: 0, min: -2000, max: 2000, step: 0.5, group: 'Correction', hidden: true, hint: 'correction added to the tracked position, stage px — key it where the track drifts; the frames between are refitted along the keys' },
  { key: 'fixY', label: 'Fix Y', type: 'number', default: 0, min: -2000, max: 2000, step: 0.5, group: 'Correction' },
  { key: 'fixScale', label: 'Fix scale', type: 'number', default: 1, min: 0.1, max: 4, step: 0.001, group: 'Correction', hidden: true, hint: 'correction multiplied onto the tracked scale' },
  { key: 'fixRot', label: 'Fix rotation', type: 'number', default: 0, min: -360, max: 360, step: 0.1, group: 'Correction', hidden: true, hint: 'correction added to the tracked rotation, degrees' },
];

/** a source clip's way from the picture to the stage at one moment */
export interface SourceView {
  /** the footage picture's size (px) */
  pw: number;
  ph: number;
  c: Values & LayerXform;
  flip: boolean;
  rect: { x: number; y: number; w: number; h: number };
  W: number;
  H: number;
  m: ReturnType<typeof layerHomography>;
}

/** the footage clip `src` at `ec.t`; null when it isn't one a track can read */
export function sourceView(src: Layer, item: MediaItem | undefined, ec: EvalCtx, W: number, H: number): SourceView | null {
  if (src.kind !== 'video' || !item || !item.width || !item.height) return null;
  const c = evalParams(src.params, COMMON_PARAMS, ec) as Values & LayerXform;
  const m = evalParams(src.params, VIDEO_PARAMS, ec);
  const rect = mediaRect(m, item.width, item.height, W, H);
  return { pw: item.width, ph: item.height, c, flip: !!m.flipX, rect, W, H, m: layerHomography(c, W, H) };
}

/** a point of the footage picture (its px) on the stage */
export function pictureToStage(v: SourceView, cx: number, cy: number): XY {
  const u = cx / v.pw, w = cy / v.ph;
  const lx = v.flip ? v.W - (v.rect.x + u * v.rect.w) : v.rect.x + u * v.rect.w;
  return project3(v.m, [lx, v.rect.y + w * v.rect.h]);
}
/** a stage point back on the footage picture (px); null when the source clip shows edge-on */
export function stageToPicture(v: SourceView, p: XY): XY | null {
  const inv = invert3(v.m);
  if (!inv) return null;
  const [lx, ly] = project3(inv, p);
  const u = ((v.flip ? v.W - lx : lx) - v.rect.x) / v.rect.w;
  return [u * v.pw, ((ly - v.rect.y) / v.rect.h) * v.ph];
}

/** the comp second the source clip shows source second `ref` (where the shape was drawn): by its timing, or its start when remapped */
export function showsAt(src: Layer, ref: number): number {
  if (isRemapped(src)) return src.start;
  const off = Number(src.params.offset) || 0, speed = Number(src.params.speed);
  const sp = Number.isFinite(speed) && speed > 0 ? speed : 1;
  return Math.min(src.end, Math.max(src.start, src.start + (ref - off) / sp));
}

/** the Track effects of a clip that are on and point at a footage clip with an analysis */
export const trackEffects = (l: Pick<Layer, 'effects'>) => effectsOf(l).filter((e) => e.type === 'track' && e.enabled);

type TrackEnv = Pick<Env, 'layers' | 'media' | 'W' | 'H'>;

/** each Track effect of the clip, worked out for this moment (those whose source or analysis is missing are left out) */
function followsOf(layer: Pick<Layer, 'effects' | 'kind' | 'gen' | 'params'>, c: Values, ec: EvalCtx, env: TrackEnv): Follow[] {
  const out: Follow[] = [];
  // a generator with a position of its own (x / y as fractions of the stage) keeps its centre there
  const own = layer.kind === 'gen' ? getGen(layer.gen)?.params : undefined;
  const ownAt = own?.some((d) => d.key === 'x') && own.some((d) => d.key === 'y');
  const g = ownAt ? evalParams(layer.params, own!, ec) : null;
  for (const e of trackEffects(layer)) {
    const v = evalParams(e.params, TRACK_PARAMS, ec);
    const src = env.layers?.find((l) => l.id === v.source);
    const file = trackFile(String(v.data));
    const keys = outlineKeys(e.params);
    if (!src || (!keys.length && !file && !contourTimes(e.params).length)) continue;
    const item = src.media ? env.media.get(src.media) : undefined;
    const ecS: EvalCtx = { ...ec, layerStart: src.start, layerEnd: src.end };
    const now = sourceView(src, item, ecS, env.W, env.H);
    const refTime = keys[0]?.t ?? showsAt(src, file?.ref ?? Number(v.ref));
    const was = sourceView(src, item, { ...ecS, t: refTime }, env.W, env.H);
    if (!now || !was) continue;
    const sm = Number(v.smooth) || 0;
    const pose = keys.length ? outlinePose(keys[0].points, outlineAt(keys, ec.t, (at) => sourceTime(src, at, item!.duration), file, sm)) : file ? contourPose(file, e.params, ec.t, (time) => sourceTime(src, time, item!.duration), sm) : manualPose(e.params, ec.t);
    const p0 = keys.length ? outlinePose(keys[0].points, keys[0].points) : file ? poseAt(file, file.ref, sm) : manualPose(e.params, refTime);
    const ref = pictureToStage(was, p0.cx, p0.cy);
    const at = v.tPos ? pictureToStage(now, pose.cx, pose.cy) : ref;
    // the footage's own change, and the source clip's on top of it (it is the stage the spot is followed on)
    const scale = v.tScale ? (pose.s / (p0.s || 1)) * (now.c.scale / (was.c.scale || 1)) : 1;
    const rot = v.tRot ? (pose.r - p0.r) * (now.flip ? -1 : 1) + (now.c.rotation - was.c.rotation) : 0;
    const [dx, dy] = pivotOffset(c as { pivotX: number; pivotY: number }, env.W, env.H);
    const pivot: XY = [env.W / 2 + dx, env.H / 2 + dy];
    out.push({
      now: at, ref, scale, rot, pivot, pin: v.mode === 'pin',
      centre: g ? [Number(g.x) * env.W, Number(g.y) * env.H] : [pivot[0] + c.x, pivot[1] + c.y],
      fix: e.params.contourImported ? { x: 0, y: 0, scale: 1, rot: 0 } : { x: v.fixX, y: v.fixY, scale: v.fixScale, rot: v.fixRot }, offset: [v.offX, v.offY], size: v.size,
    });
  }
  return out;
}

/**
 * The clip's transform values (`c`: evaluated COMMON_PARAMS) after its Track effects: footage, images and compositions are
 * placed by them. `ec` is the clip's own evaluation context; the source clips are looked up in `env.layers`.
 */
export function trackedCommon(layer: Pick<Layer, 'effects' | 'kind' | 'gen' | 'params'>, c: Values, ec: EvalCtx, env: TrackEnv): Values {
  if (layer.kind === 'gen') return c; // (generators are drawn through trackStamps)
  let out = c;
  for (const f of followsOf(layer, c, ec, env)) out = { ...out, ...follow({ x: out.x, y: out.y, scale: out.scale, rotation: out.rotation }, { ...f, centre: [f.pivot[0] + out.x, f.pivot[1] + out.y] }) };
  return out;
}

/** a generator's way through its Track effects, first one applied last: draw with `stampCanvas` for each, then as usual */
export function trackStamps(layer: Pick<Layer, 'effects' | 'kind' | 'gen' | 'params'>, c: Values, ec: EvalCtx, env: TrackEnv): Stamp[] {
  if (!trackEffects(layer).length) return [];
  return followsOf(layer, c, ec, env).map(stampOf).reverse();
}

/** a stamp as a matrix in stage px (the same move `stampCanvas` makes) */
export const stampMatrix = (m: Stamp) =>
  new DOMMatrix().translate(m.to[0], m.to[1]).rotate(m.deg).scale(m.s).scale(m.u).translate(m.off[0], m.off[1]).translate(-m.from[0], -m.from[1]);

/**
 * Where the clip's own space sits on the stage: its Track effects, then its transform (`c`: evaluated COMMON_PARAMS). Everything
 * that hangs from the clip (path masks in "clip" space, the mesh overlay) is placed by this, so it follows the track
 * wherever the clip itself is drawn another way (footage moves by its params, generators by a stamp: same result).
 */
export function clipPlacement(layer: Pick<Layer, 'effects' | 'kind' | 'gen' | 'params'>, c: Values, ec: EvalCtx, env: TrackEnv): DOMMatrix {
  let M = new DOMMatrix();
  for (const st of trackStamps(layer, c, ec, env)) M = M.multiply(stampMatrix(st));
  return M.multiply(layerMatrix(c, env.W, env.H));
}
