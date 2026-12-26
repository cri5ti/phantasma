// The Screen pin effect: a clip is pinned onto a screen followed through another clip's footage (analyze/track_screen.py
// does the tracking; the file's maths is core/screenTrack.ts). The stage becomes the screen: the clip is drawn as it
// always is (its own transform, fit, effects and masks), and the whole stage rectangle is then laid onto the screen's four
// corners, with the perspective the footage shows. The corners come out of the footage's own placement, so a source
// clip that is itself moved, scaled or animated is followed on screen, not in the footage.
import { effectsOf } from '../../core/effects';
import { evalParams, type EvalCtx, type ParamDef } from '../../core/params';
import { sourceTime } from '../../core/remap';
import { homography4, parseCorners, screenQuadAt } from '../../core/screenTrack';
import type { Layer } from '../../core/types';
import type { Mat3, XY } from '../../core/xform';
import { screenFile } from '../../gen/screenData';
import type { Env } from '../draw';
import { pictureToStage, sourceView } from './track';

export const SCREEN_PARAMS: ParamDef[] = [
  // what is followed (set by the Screen pin section of the inspector, not typed)
  { key: 'source', type: 'text', default: '', static: true, hidden: true },
  { key: 'data', type: 'text', default: '', static: true, hidden: true },
  // A track in progress becomes the active file only after completion.
  { key: 'dataNext', type: 'text', default: '', static: true, hidden: true },
  { key: 'ref', type: 'number', default: 0, min: 0, max: 100000, static: true, hidden: true },
  { key: 'corners', type: 'text', default: '', static: true, hidden: true },
  { key: 'margin', label: 'Margin', type: 'number', default: 0.06, min: 0, max: 0.5, step: 0.01, static: true, group: 'Tracking', hint: 'how much of the frame around the screen is followed with it (bezel, casing), as a fraction of the screen\'s height. Used the next time you track' },
  { key: 'below', label: 'Below', type: 'number', default: 0, min: 0, max: 1, step: 0.01, static: true, group: 'Tracking', hint: 'more of the same flat surface under the screen to follow, as a fraction of its height (a monitor\'s chin). It keeps the track alive when the screen\'s own edges are out of frame. Used the next time you track' },
  { key: 'smooth', label: 'Smooth', type: 'number', default: 0, min: 0, max: 30, step: 1, static: true, group: 'Tracking', hint: 'averages the track over this many frames either side (nearer and surer frames count more), so a few bad frames are pulled toward their neighbours. 0 = as measured; too much rounds off quick moves' },
  { key: 'grow', label: 'Grow', type: 'number', default: 0, min: -0.3, max: 0.3, step: 0.001, group: 'Adjust', hint: 'grows (+) or shrinks (−) the pinned picture about the middle of the screen, to cover the bezel edge or tuck in under it. To move one corner, drag it with Place corners' },
];

/** the Screen pin effect of a clip, when it is on */
export const screenEffect = (l: Pick<Layer, 'effects'>) => effectsOf(l).find((e) => e.type === 'screen' && e.enabled);
/** the Screen pin effects of a clip that are on */
export const screenEffects = (l: Pick<Layer, 'effects'>) => effectsOf(l).filter((e) => e.type === 'screen' && e.enabled);

type ScreenEnv = Pick<Env, 'layers' | 'media' | 'W' | 'H'>;

/** the screen's four corners on the stage (px; TL TR BR BL as the viewer reads the picture) at this moment; null when there is nothing to pin to yet */
export function screenCorners(layer: Pick<Layer, 'effects'>, ec: EvalCtx, env: ScreenEnv): XY[] | null {
  const e = screenEffect(layer);
  if (!e) return null;
  const v = evalParams(e.params, SCREEN_PARAMS, ec);
  const src = env.layers?.find((l) => l.id === v.source);
  const file = screenFile(String(v.data));
  if (!src || !file) return null;
  const item = src.media ? env.media.get(src.media) : undefined;
  const view = sourceView(src, item, { ...ec, layerStart: src.start, layerEnd: src.end }, env.W, env.H);
  if (!view || !item) return null;
  const quad = screenQuadAt(file, parseCorners(e.params.corners), sourceTime(src, ec.t, item.duration), Number(v.smooth) || 0);
  if (!quad) return null;
  // a flipped footage clip shows the screen mirrored: the pinned picture stays the right way round
  const ordered = view.flip ? [quad[1], quad[0], quad[3], quad[2]] : quad;
  const stage = ordered.map((p) => pictureToStage(view, p[0], p[1]));
  const k = Number(v.grow) || 0;
  if (!k) return stage;
  const cx = stage.reduce((s, p) => s + p[0], 0) / 4, cy = stage.reduce((s, p) => s + p[1], 0) / 4;
  return stage.map((p): XY => [cx + (p[0] - cx) * (1 + k), cy + (p[1] - cy) * (1 + k)]);
}

/** the stage → the screen, as a homography: null when the clip has no usable Screen pin */
export function screenPin(layer: Pick<Layer, 'effects'>, ec: EvalCtx, env: ScreenEnv): Mat3 | null {
  const q = screenCorners(layer, ec, env);
  return q ? homography4([[0, 0], [env.W, 0], [env.W, env.H], [0, env.H]], q) : null;
}
