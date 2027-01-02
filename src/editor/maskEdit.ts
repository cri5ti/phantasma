// Path mask editing: the edits the player overlay (MaskOverlay) and the Inspector make on a clip's paths, and the
// matrices they work in. Points are in the mask's space (types.ts Mask.space): the clip's own, or the canvas (stage px).
import { clipPlacement } from '../comp/effects/track';
import { trackEnv } from './trackEnv';
import { CAMERA_PARAMS, cameraMatrix, cameraState, CAM_IDENTITY, COMMON_PARAMS, layerMatrix } from '../comp/common';
import { cleanPts, decodePts, encodePts, pathKey, pathKeys, shapePts, transformPts, type Pt } from '../core/maskPath';
import { evalParams, isAnimated, keyAt, removeKey, setKey } from '../core/params';
import { newMaskShape } from '../core/project';
import type { Tempo } from '../core/tempo';
import { containerOf } from '../core/timeline';
import type { Easing, Layer, Mask, MaskPoint, MaskShape } from '../core/types';
import { compShift, store, tempoNow, outNow } from './store';

export type { Pt };

/** edit one path mask of a clip */
export function editMask(layerId: string, maskId: string, fn: (m: Mask) => void, merge?: string) {
  store.edit((d) => {
    const l = containerOf(d, store.state.comp).layers.find((x) => x.id === layerId);
    const m = l?.masks.find((x) => x.id === maskId);
    if (m) { m.params ??= {}; fn(m as Mask); }
  }, merge);
}

/** edit one shape of a path mask */
export function editShape(layerId: string, maskId: string, shapeId: string, fn: (s: MaskShape, m: Mask) => void, merge?: string) {
  editMask(layerId, maskId, (m) => {
    const s = m.shapes?.find((x) => x.id === shapeId);
    if (s) fn(s, m);
  }, merge);
}

/**
 * Edit the path of one shape as it is at the playhead. A keyframed path takes the result as a key there (like a number
 * does); so does a still one when auto-key is on, unless `plain` (drawing a new shape). `fn` changes points, not how many.
 */
export function editPts(layerId: string, maskId: string, shapeId: string, fn: (pts: MaskPoint[], s: MaskShape) => void, merge?: string, plain = false) {
  editShape(layerId, maskId, shapeId, (s, m) => applyPts(s, m, fn, plain), merge);
}

function applyPts(s: MaskShape, m: Mask, fn: (pts: MaskPoint[], s: MaskShape) => void, plain = false) {
  const t = store.time, key = pathKey(s.id);
  const animated = !!pathKeys(s, m.params);
  const pts = shapePts(s, m.params, t);
  fn(pts, s);
  if (animated || (store.state.autoKey && !plain)) m.params[key] = setKey(m.params[key], t, encodePts(pts));
  else s.pts = pts;
}

/** editPts on several shapes of a mask in one step (moving points picked in more than one shape); `fn` gets each shape's id */
export function editPtsOf(layerId: string, maskId: string, shapeIds: string[], fn: (pts: MaskPoint[], shapeId: string) => void, merge?: string) {
  editMask(layerId, maskId, (m) => {
    for (const s of m.shapes ?? []) if (shapeIds.includes(s.id)) applyPts(s, m, (pts) => fn(pts, s.id));
  }, merge);
}

/** every stored path of a shape: its own points and each key */
export function mapPaths(m: Mask, s: MaskShape, fn: (pts: MaskPoint[]) => MaskPoint[]) {
  s.pts = fn(cleanPts(s.pts));
  const raw = m.params[pathKey(s.id)];
  if (isAnimated(raw) && raw.$k?.length) raw.$k = raw.$k.map((k) => { const pts = decodePts(k.v); return pts ? { ...k, v: encodePts(fn(pts)) } : k; });
}

/** add / remove points: done in every key of a keyframed path, so they all keep the same points */
export function editTopology(layerId: string, maskId: string, shapeId: string, fn: (pts: MaskPoint[]) => MaskPoint[], merge?: string) {
  editShape(layerId, maskId, shapeId, (s, m) => mapPaths(m, s, fn), merge);
}

// ---- keyframes of a path ------------------------------------------------------------------------------------

/** a key at the playhead with the path as it is there; or, where there is one, take it away (the last one leaves the path as it was) */
export function togglePathKey(layerId: string, maskId: string, shapeId: string) {
  editShape(layerId, maskId, shapeId, (s, m) => {
    const t = store.time, key = pathKey(s.id), raw = m.params[key];
    const k = keyAt(raw, t);
    if (!k) { m.params[key] = setKey(raw, t, encodePts(shapePts(s, m.params, t))); return; }
    if ((pathKeys(s, m.params)?.length ?? 0) <= 1) stopPathAnimation(s, m);
    else m.params[key] = removeKey(raw, t) as Mask['params'][string];
  });
}

/** the path stays as it is at the playhead, without keys */
export function stopPathAnimation(s: MaskShape, m: Mask) {
  s.pts = shapePts(s, m.params, store.time);
  delete m.params[pathKey(s.id)];
}

export function setPathEase(layerId: string, maskId: string, shapeId: string, e: Easing) {
  editShape(layerId, maskId, shapeId, (s, m) => {
    const key = pathKey(s.id), k = keyAt(m.params[key], store.time);
    if (k) m.params[key] = setKey(m.params[key], k.t, k.v, e);
  });
}

/** a new shape on top of the mask; returns its id. It is selected, and (`draw`: by default when it has no points) drawn point by point on the player. */
export function addShape(layerId: string, maskId: string, pts: MaskPoint[] = [], draw = !pts.length): string {
  const s = newMaskShape(pts);
  editMask(layerId, maskId, (m) => { (m.shapes ??= []).push(s); });
  store.set({ sel: { ...store.state.sel, layerId, maskId, shapeId: s.id }, maskEdit: true, xform: false, meshEdit: 'off', keyView: null, maskDraw: draw ? s.id : null });
  return s.id;
}

/** a rectangle over the middle half of the frame, as the mask will show it */
export function addRect(layerId: string, maskId: string): string {
  const { width: W, height: H } = store.state.project;
  const layer = containerOf(store.state.project, store.state.comp).layers.find((l) => l.id === layerId);
  const mask = layer?.masks.find((m) => m.id === maskId);
  const inv = layer && mask ? maskFrame(layer, mask, store.time, tempoNow()).inverse() : new DOMMatrix();
  const ok = [inv.a, inv.b, inv.c, inv.d, inv.e, inv.f].every(Number.isFinite);
  const corners: Pt[] = [[W / 4, H / 4], [W * 0.75, H / 4], [W * 0.75, H * 0.75], [W / 4, H * 0.75]];
  const pts = corners.map(([x, y]) => { const q = ok ? inv.transformPoint(new DOMPoint(x, y)) : { x, y }; return { x: round1(q.x), y: round1(q.y) }; });
  return addShape(layerId, maskId, pts);
}

export function removeShape(layerId: string, maskId: string, shapeId: string) {
  editMask(layerId, maskId, (m) => { m.shapes = (m.shapes ?? []).filter((s) => s.id !== shapeId); delete m.params[pathKey(shapeId)]; });
  const { sel, maskDraw } = store.state;
  store.set({ sel: sel.shapeId === shapeId ? { ...sel, shapeId: undefined } : sel, maskDraw: maskDraw === shapeId ? null : maskDraw });
}

/** turn the mask controls on the player on / off (on, they take the player from the transform and mesh tools) */
export function setMaskEdit(on: boolean) {
  store.set(on ? { maskEdit: true, xform: false, meshEdit: 'off', keyView: null } : { maskEdit: false, maskDraw: null });
}

// ---- spaces ---------------------------------------------------------------------------------------------

/** the clip's own 2D transform at time t (and its motion track), as a matrix in stage px */
export function clipMatrix(layer: Layer, t: number, tempo: Tempo): DOMMatrix {
  const { project } = store.state;
  const audio = store.state.audio?.shifted(compShift()) ?? null;
  const ec = { t, audio, tempo, layerStart: layer.start, layerEnd: layer.end };
  // (a clip that follows a motion track: its masks follow too)
  return clipPlacement(layer, evalParams(layer.params, COMMON_PARAMS, ec), ec, trackEnv());
}

/** the project camera as it moves the clip's masks (none inside a composition) */
function cameraOf(layer: Layer, t: number, tempo: Tempo): DOMMatrix {
  const { project } = store.state;
  const audio = store.state.audio?.shifted(compShift()) ?? null;
  const ec = { t, audio, tempo, layerStart: layer.start, layerEnd: layer.end };
  const c = evalParams(layer.params, COMMON_PARAMS, ec);
  let cam = CAM_IDENTITY;
  if (project.camera && !store.state.comp) cam = cameraState(evalParams(project.camera, CAMERA_PARAMS, { ...ec, layerStart: 0, layerEnd: project.duration }));
  return cameraMatrix(cam, c.depth, outNow().width, outNow().height);
}

/** from a mask's points to what the player shows: its space (the clip's transform, or none for the canvas), then the camera */
export function maskFrame(layer: Layer, mask: Mask, t: number, tempo: Tempo): DOMMatrix {
  const cam = cameraOf(layer, t, tempo);
  return mask.space === 'canvas' ? cam : cam.multiply(clipMatrix(layer, t, tempo));
}

/** switch what a mask's points are measured in, moving them so the mask looks the same at the playhead */
export function setMaskSpace(layerId: string, maskId: string, space: 'clip' | 'canvas') {
  const layer = containerOf(store.state.project, store.state.comp).layers.find((l) => l.id === layerId);
  const mask = layer?.masks.find((m) => m.id === maskId);
  if (!layer || !mask || (mask.space ?? 'clip') === space) return;
  const L = clipMatrix(layer, store.time, tempoNow());
  const m = space === 'canvas' ? L : L.inverse();
  const ok = [m.a, m.b, m.c, m.d, m.e, m.f].every(Number.isFinite);
  editMask(layerId, maskId, (x) => {
    if (ok) for (const s of x.shapes ?? []) mapPaths(x, s, (pts) => transformPts(pts, m).map((p) => ({ ...p, x: round1(p.x), y: round1(p.y) })));
    x.space = space;
  });
}

export const round1 = (n: number) => Math.round(n * 10) / 10;
