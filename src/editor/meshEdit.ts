// Mesh deform editing: the mesh / deform state of a layer at the playhead, and the edits the overlay + inspector make.
import { CAMERA_PARAMS, cameraMatrix, cameraState, CAM_IDENTITY, COMMON_PARAMS, layerMatrix } from '../comp/common';
import { addPoint, delaunay, gridMesh, locate, parseMesh, rectMesh, removePoint, fmtMesh, type MeshData, type Pt } from '../core/mesh';
import { evalParams, fmtVec, isAnimated, parseVec, setKey, type Values } from '../core/params';
import { newGenLayer } from '../core/project';
import type { Tempo } from '../core/tempo';
import { containerOf, newTrack, type Container } from '../core/timeline';
import type { Layer, ParamValue } from '../core/types';
import { imageFor } from '../gen/assets';
import { isLayerSrc, LAYER_SRC, meshPlacement, MESH_PARAMS, sourceSize } from '../gen/mesh';
import type { FrameCtx } from '../gen/types';
import { compShift, store, tempoNow, outNow } from './store';
import { clipPlacement } from '../comp/effects/track';
import { trackEnv } from './trackEnv';

export interface MeshCtx {
  p: Values;
  c: Values;
  src: string;
  sw: number;
  sh: number;
  mesh: MeshData;
  /** current deform offsets (2 per point) at the playhead */
  off: number[];
  /** source px → stage px, as drawn (camera · layer transform · placement · squash / groove) */
  M: DOMMatrix;
  /** layer is turned in 3D right now: the overlay can't follow it */
  turned: boolean;
}

/** Mesh state of a mesh layer at time t, or a reason why there's none. */
export function meshCtx(layer: Layer, t: number, tempo: Tempo, withGroove: boolean): MeshCtx | string {
  const { project } = store.state;
  // the open composition's clock (a comp edited alone is offset into the song)
  const audio = store.state.audio?.shifted(compShift()) ?? null;
  const { width: W, height: H } = outNow();
  const ec = { t, audio, tempo, layerStart: layer.start, layerEnd: layer.end };
  const p = evalParams(layer.params, MESH_PARAMS, ec);
  const c = evalParams(layer.params, COMMON_PARAMS, ec);
  const src = String(layer.params.src ?? '');
  if (!src) return 'pick a source image (or a layer) in the Inspector → Mesh';
  const size = sourceSize(src, W, H);
  if (!size) return 'loading the source image…';
  const [sw, sh] = size;
  const mesh = parseMesh(layer.params.mesh, sw, sh);
  const off = parseVec(p.deform, mesh.pts.length * 2);
  const f = withGroove ? ({ t, audio, beat: tempo.at(t), W, H, fps: outNow().fps, layerT: t - layer.start, tempo, seed: 0 } as FrameCtx) : null;
  let cam = CAM_IDENTITY;
  if (project.camera && !store.state.comp) cam = cameraState(evalParams(project.camera, CAMERA_PARAMS, { ...ec, layerStart: 0, layerEnd: project.duration }));
  const M = cameraMatrix(cam, c.depth, W, H).multiply(clipPlacement(layer, c, ec, trackEnv())).multiply(meshPlacement(p, sw, sh, W, H, isLayerSrc(src), f));
  return { p, c, src, sw, sh, mesh, off, M, turned: !!(c.rotX || c.rotY || c.z) };
}

function editLayer(id: string, fn: (l: Layer) => void, merge?: string) {
  store.edit((d) => {
    const l = containerOf(d, store.state.comp).layers.find((x) => x.id === id);
    if (l) fn(l as Layer);
  }, merge);
}

/** Apply fn to every deform vector of the param (keys and base value). */
function mapDeforms(raw: ParamValue | undefined, n2: number, fn: (a: number[]) => number[]): ParamValue {
  if (isAnimated(raw)) {
    return {
      ...raw,
      ...(raw.$k ? { $k: raw.$k.map((k) => ({ ...k, v: fmtVec(fn(parseVec(k.v, n2))) })) } : {}),
      ...(raw.v !== undefined ? { v: fmtVec(fn(parseVec(raw.v, n2))) } : {}),
    };
  }
  return fmtVec(fn(parseVec(raw, n2)));
}

/** Offsets for the points of `to`, interpolated from the deform of `from` (so replacing a mesh keeps the animation). */
function remap(from: MeshData, to: MeshData, d: number[]): number[] {
  const out: number[] = [];
  for (const p of to.pts) {
    const hit = locate(from, p);
    let x = 0, y = 0;
    if (hit) for (let k = 0; k < 3; k++) { x += hit.w[k] * (d[hit.tri[k] * 2] ?? 0); y += hit.w[k] * (d[hit.tri[k] * 2 + 1] ?? 0); }
    out.push(x, y);
  }
  return out;
}

export function setMeshAndRemap(layer: Layer, ctx: MeshCtx, next: MeshData, merge?: string) {
  editLayer(layer.id, (l) => {
    l.params.mesh = fmtMesh(next);
    l.params.deform = mapDeforms(l.params.deform, ctx.mesh.pts.length * 2, (d) => remap(ctx.mesh, next, d));
  }, merge);
}

export function addMeshPoint(layer: Layer, ctx: MeshCtx, p: Pt) {
  editLayer(layer.id, (l) => {
    const n2 = ctx.mesh.pts.length * 2;
    let mesh = ctx.mesh;
    l.params.deform = mapDeforms(l.params.deform, n2, (d) => {
      const r = addPoint(ctx.mesh, p, [d]);
      mesh = r.mesh;
      return r.deforms[0];
    });
    if (mesh === ctx.mesh) mesh = addPoint(ctx.mesh, p, []).mesh;
    l.params.mesh = fmtMesh(mesh);
  });
}

export function removeMeshPoint(layer: Layer, ctx: MeshCtx, i: number) {
  if (ctx.mesh.pts.length <= 3) return;
  editLayer(layer.id, (l) => {
    l.params.deform = mapDeforms(l.params.deform, ctx.mesh.pts.length * 2, (d) => removePoint(ctx.mesh, i, [d]).deforms[0]);
    l.params.mesh = fmtMesh(removePoint(ctx.mesh, i, []).mesh);
  });
}

/** Rest-mesh point moved (mesh mode). Triangles are rebuilt on release (`final`). */
export function moveMeshPoint(layer: Layer, ctx: MeshCtx, i: number, p: Pt, final: boolean) {
  editLayer(layer.id, (l) => {
    const pts = ctx.mesh.pts.map((q, j) => (j === i ? p : q)) as Pt[];
    l.params.mesh = fmtMesh({ pts, tris: final ? delaunay(pts) : ctx.mesh.tris });
  }, `${layer.id}.mesh.drag`);
}

/** Key the deform at time t (animate mode). */
export function keyDeform(layer: Layer, t: number, off: number[], merge?: string) {
  editLayer(layer.id, (l) => {
    l.params.deform = setKey(l.params.deform, t, fmtVec(off));
  }, merge);
}

/** Replace the mesh with a grid over the opaque part of the source (keeps the animation, remapped). */
export function autoMesh(layer: Layer, ctx: MeshCtx, cols: number) {
  let alphaAt: ((x: number, y: number) => number) | undefined;
  if (!isLayerSrc(ctx.src)) {
    const img = imageFor(ctx.src);
    if (img) {
      const s = Math.min(1, 400 / Math.max(ctx.sw, ctx.sh));
      const cw = Math.max(1, Math.round(ctx.sw * s)), ch = Math.max(1, Math.round(ctx.sh * s));
      const cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      const x = cv.getContext('2d', { willReadFrequently: true })!;
      x.drawImage(img, 0, 0, cw, ch);
      const data = x.getImageData(0, 0, cw, ch).data;
      alphaAt = (px, py) => {
        const ix = Math.round(px * s), iy = Math.round(py * s);
        if (ix < 0 || iy < 0 || ix >= cw || iy >= ch) return 0;
        return data[(iy * cw + ix) * 4 + 3] / 255;
      };
    }
  }
  setMeshAndRemap(layer, ctx, gridMesh(ctx.sw, ctx.sh, cols, alphaAt));
}

export function clearMesh(layer: Layer, ctx: MeshCtx) {
  editLayer(layer.id, (l) => {
    l.params.mesh = fmtMesh(rectMesh(ctx.sw, ctx.sh));
    l.params.deform = 'vec:';
  });
}

/** Key every point back to its rest position at t. */
export function keyRest(layer: Layer, ctx: MeshCtx, t: number) {
  keyDeform(layer, t, new Array(ctx.mesh.pts.length * 2).fill(0));
}

/** Look params that are applied to the layer's pixels (not its geometry): they move to the precomp on top. */
const PIXEL_KEYS = COMMON_PARAMS.map((d) => d.key).filter((k) => !['x', 'y', 'scale', 'rotation', 'pivotX', 'pivotY'].includes(k));

/**
 * Precompose: a new mesh deform layer above `layer`, fed by it — deform on top of a deform. The source is switched off
 * (it still renders into the precomp) and hands its opacity / look / 3D / tint / parallax, effects and fades to the new
 * layer.
 */
export function precompose(layer: Layer) {
  const { project } = store.state;
  const { width: W, height: H } = outNow();
  const nl = newGenLayer('mesh', layer.start, layer.end, `${layer.name} ▸ deform`);
  nl.params.src = LAYER_SRC + layer.id;
  nl.params.fit = 'none';
  // keep the squash / groove pivot over the same spot: the source anchor in stage px
  const ctx = layer.gen === 'mesh' ? meshCtx(layer, store.time, tempoNow(), false) : null;
  if (ctx && typeof ctx !== 'string') {
    const a = layerMatrix(ctx.c, W, H).multiply(meshPlacement(ctx.p, ctx.sw, ctx.sh, W, H, isLayerSrc(ctx.src), null))
      .transformPoint(new DOMPoint(ctx.p.anchorX * ctx.sw, ctx.p.anchorY * ctx.sh));
    nl.params.anchorX = +(a.x / W).toFixed(4);
    nl.params.anchorY = +(a.y / H).toFixed(4);
  }
  const defaults = Object.fromEntries(COMMON_PARAMS.map((d) => [d.key, d.default]));
  store.edit((dp) => {
    const d = containerOf(dp, store.state.comp);
    const i = d.layers.findIndex((x) => x.id === layer.id);
    if (i < 0) return;
    const src = d.layers[i];
    for (const k of PIXEL_KEYS) {
      if (src.params[k] !== undefined) nl.params[k] = JSON.parse(JSON.stringify(src.params[k]));
      src.params[k] = defaults[k] as any;
    }
    // the transform center serves both: the source keeps scaling / rotating about it, the new layer turns in 3D about it
    for (const k of ['pivotX', 'pivotY']) if (src.params[k] !== undefined) nl.params[k] = JSON.parse(JSON.stringify(src.params[k]));
    nl.blend = src.blend;
    nl.fadeIn = src.fadeIn;
    nl.fadeOut = src.fadeOut;
    nl.color = src.color;
    if (src.effects) nl.effects = JSON.parse(JSON.stringify(src.effects));
    delete src.effects;
    src.fadeIn = src.fadeOut = 0;
    src.blend = 'normal';
    src.enabled = false;
    // on a new track right above the source, so it composites over it
    const ti = d.tracks.findIndex((t) => t.id === src.track);
    const nt = newTrack(d as Container);
    d.tracks.splice(ti + 1, 0, nt);
    nl.track = nt.id;
    d.layers.push(nl as any);
    const g = d.groups?.find((x) => x.layerIds.includes(layer.id));
    if (g) g.layerIds.push(nl.id);
  });
  store.set({ sel: { layerId: nl.id } });
}


