// A Blender scene as phantasma reads it: the format `analyze/blendscene.py` writes (Blender, headless, does the reading of the
// .blend itself) and the maths the 3D stage needs on it — the frame a time is, an object's world matrix at a frame, which camera
// is looking, its projection. Pure: no DOM, no Node (the renderer is src/render/scene3d.ts).
//
// Files, in <project>/_phantasma/blender/<key>/ (made by server/blenderApi.ts, safe to delete):
// Instances (collection instances, geometry nodes, particles) arrive as objects of their own, sharing the instanced mesh.
//   scene.json  SceneMeta (below)             scene.bin  float32s, scene.json holds [offset, count] pairs into it (in floats)
//   tex/*.png   base-colour pictures, named by Material.tex
// Space: Blender's own — right-handed, Z up, metres, cameras look down their local −Z with +Y up. Nothing is converted.
// Time: Blender frames. The scene plays at `fps` from `frameStart` to `frameEnd` (both included). An object that moves has
// its WORLD transform (parents, constraints and drivers already applied) at every frame; one that does not has a single one.
// Frames are whole: a camera that cuts between frames 120 and 121 cuts, it never glides across.

export type Span = [offset: number, count: number];

export interface SceneInfo {
  name: string;
  fps: number;
  frameStart: number;
  frameEnd: number;
  /** the frame the file was saved at */
  frameCurrent: number;
  /** the render size in pixels (its aspect is the frame the cameras shoot) */
  width: number;
  height: number;
  /** index in `objects` of the scene's camera */
  camera: number | null;
  /** the colour management's exposure in stops, and its view transform's name (AgX, Filmic, Standard…) */
  exposure: number;
  view: string;
  look: string;
  engine: string;
}

export interface Material {
  name: string;
  /** linear RGB */
  base: [number, number, number];
  alpha: number;
  metallic: number;
  roughness: number;
  /** linear RGB, already times the strength */
  emissive: [number, number, number];
  /** a base-colour picture, relative to the scene's folder */
  tex: string | null;
  /** drawn blended (back to front, no shadow) */
  blend: boolean;
  /** both faces drawn (Blender's default) */
  double: boolean;
}

export interface MeshData {
  /** float triples: three vertices per triangle, in the object's own space (no index buffer) */
  pos: Span;
  nrm: Span;
  /** float pairs, or null */
  uv: Span | null;
  /** [material, first vertex, vertex count]: the triangles sorted by material */
  ranges: [number, number, number][];
  /** over every frame, for a mesh that deforms */
  bbox: [[number, number, number], [number, number, number]];
  /**
   * A mesh that changes shape over time (armature, shape keys, lattice…): the object-space position of every vertex at every
   * frame (`pos`: frame-major, `nv` float triples a frame). `vidx` gives, for each vertex of the triangle soup above, the
   * vertex it is a corner of. Normals are worked out again from the positions.
   */
  anim?: { frames: number; nv: number; vidx: Span; pos: Span };
}

export interface CameraData {
  type: 'PERSP' | 'ORTHO';
  sensorW: number;
  sensorH: number;
  fit: 'AUTO' | 'HORIZONTAL' | 'VERTICAL';
  near: number;
  far: number;
  /** the settings at the first frame: `ch` has them per frame when they move */
  lens: number;
  ortho: number;
  shiftX: number;
  shiftY: number;
}

export interface LightData {
  type: 'SUN' | 'POINT' | 'SPOT' | 'AREA';
  color: [number, number, number];
  /** Blender's: W/m² for a sun, watts for the others */
  energy: number;
  shadow: boolean;
  size: number;
  sizeY: number;
  shape: string;
  /** a spot's cone, radians (the full angle), and the share of it that is soft */
  spot: number;
  blend: number;
  angle: number;
  radius: number;
}

export interface SceneObject {
  name: string;
  kind: 'mesh' | 'camera' | 'light';
  mesh?: number;
  camera?: CameraData;
  light?: LightData;
  /** never drawn (hidden for render) */
  hidden?: boolean;
  /** the top of its parent chain (a prefab's empty: the bookshelf for its boxes); absent when it has no parent. The outline shading draws one outline round a group */
  group?: string;
  /** 10 floats per frame: position, quaternion x y z w, scale. `frames` of them (1: it does not move) */
  track: Span;
  frames: number;
  /** 0 / 1 per frame, when it is shown for some frames only */
  vis?: Span;
  /** camera: lens, ortho scale, shift x, shift y — light: energy, r, g, b — per frame, when they are animated */
  ch?: Span;
  chFrames?: number;
  /** the frames with a key (cameras, lights, whatever moves) */
  keys?: number[];
}

export interface Marker {
  name: string;
  frame: number;
  /** a camera bound to the marker: from this frame on it is the scene's camera (Blender's "bind camera to markers") */
  camera: number | null;
}

export interface SceneMeta {
  format: 'phantasma-blender-scene';
  version: number;
  blender: string;
  /** the .blend, from the project folder */
  source: string;
  scene: SceneInfo;
  world: { color: [number, number, number]; strength: number };
  materials: Material[];
  meshes: MeshData[];
  objects: SceneObject[];
  markers: Marker[];
  bin: string;
  floats: number;
  /** things Blender could show that were left out or simplified, in words */
  warnings?: string[];
}

/** the scene.json plus its floats, ready to read */
export interface BlenderScene {
  meta: SceneMeta;
  f: Float32Array;
}

export const SCENE_FORMAT = 'phantasma-blender-scene';

export function parseScene(meta: unknown, bin: ArrayBuffer): BlenderScene {
  const m = meta as SceneMeta;
  if (!m || m.format !== SCENE_FORMAT || typeof m.version !== 'number') throw new Error('not a phantasma Blender scene');
  if (m.version > 2) throw new Error(`scene format ${m.version} is newer than this editor reads`);
  const f = new Float32Array(bin);
  if (f.length < m.floats) throw new Error(`scene.bin is short (${f.length} of ${m.floats} floats)`);
  return { meta: m, f };
}

// ---- time ------------------------------------------------------------------------------------------------------------------

export const frameCount = (s: SceneInfo) => s.frameEnd - s.frameStart + 1;
export const durationOf = (s: SceneInfo) => frameCount(s) / s.fps;
/** seconds from the first frame → a frame number (whole, in range) */
export const frameAt = (s: SceneInfo, t: number) => Math.max(s.frameStart, Math.min(s.frameEnd, s.frameStart + Math.floor(t * s.fps + 1e-6)));
export const timeOf = (s: SceneInfo, frame: number) => (frame - s.frameStart) / s.fps;

/** frame 1234 → "0:51.4" style: m:ss and the frame inside the second ("0:51+10") */
export function frameLabel(s: SceneInfo, frame: number): string {
  const rel = Math.max(0, frame - s.frameStart);
  const fps = Math.round(s.fps) || 1;
  const sec = Math.floor(rel / fps);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}+${String(rel % fps).padStart(2, '0')}`;
}

// ---- matrices (column-major, as GL wants them) ------------------------------------------------------------------------

export type Mat4 = Float32Array;
export const mat4 = (): Mat4 => { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };

export function mul(a: ArrayLike<number>, b: ArrayLike<number>, out: Mat4 = new Float32Array(16)): Mat4 {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

/** general 4 × 4 inverse (null when singular) */
export function invert(m: ArrayLike<number>, out: Mat4 = new Float32Array(16)): Mat4 | null {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3], a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11], a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  det = 1 / det;
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

/** position, quaternion (x y z w), scale → matrix */
export function compose(t: ArrayLike<number>, o = 0, out: Mat4 = new Float32Array(16)): Mat4 {
  const qx = t[o + 3], qy = t[o + 4], qz = t[o + 5], qw = t[o + 6];
  const sx = t[o + 7], sy = t[o + 8], sz = t[o + 9];
  const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
  out[0] = (1 - 2 * (yy + zz)) * sx; out[1] = 2 * (xy + wz) * sx; out[2] = 2 * (xz - wy) * sx; out[3] = 0;
  out[4] = 2 * (xy - wz) * sy; out[5] = (1 - 2 * (xx + zz)) * sy; out[6] = 2 * (yz + wx) * sy; out[7] = 0;
  out[8] = 2 * (xz + wy) * sz; out[9] = 2 * (yz - wx) * sz; out[10] = (1 - 2 * (xx + yy)) * sz; out[11] = 0;
  out[12] = t[o]; out[13] = t[o + 1]; out[14] = t[o + 2]; out[15] = 1;
  return out;
}

export const det3 = (m: ArrayLike<number>) =>
  m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);

// ---- objects at a frame ----------------------------------------------------------------------------------------------

/** the sample of a per-frame series at a frame (`n` samples from frameStart; one sample holds for every frame) */
const sampleIndex = (s: SceneInfo, n: number, frame: number) => (n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(frame) - s.frameStart)));

export function worldMatrix(sc: BlenderScene, o: SceneObject, frame: number, out: Mat4 = new Float32Array(16)): Mat4 {
  return compose(sc.f, o.track[0] + sampleIndex(sc.meta.scene, o.frames, frame) * 10, out);
}

/** is the object drawn at the frame (not hidden for render) */
export function shownAt(sc: BlenderScene, o: SceneObject, frame: number): boolean {
  if (o.hidden) return false;
  if (!o.vis) return true;
  return sc.f[o.vis[0] + sampleIndex(sc.meta.scene, o.vis[1], frame)] > 0.5;
}

export interface CameraAt extends CameraData { world: Mat4 }

/** a camera as it is at a frame: its animated settings and where it stands */
export function cameraAt(sc: BlenderScene, index: number, frame: number): CameraAt | null {
  const o = sc.meta.objects[index];
  if (!o || o.kind !== 'camera' || !o.camera) return null;
  const c: CameraAt = { ...o.camera, world: worldMatrix(sc, o, frame) };
  if (o.ch && o.chFrames) {
    const k = o.ch[0] + sampleIndex(sc.meta.scene, o.chFrames, frame) * 4;
    c.lens = sc.f[k]; c.ortho = sc.f[k + 1]; c.shiftX = sc.f[k + 2]; c.shiftY = sc.f[k + 3];
  }
  return c;
}

export interface LightAt extends LightData { world: Mat4 }

export function lightAt(sc: BlenderScene, index: number, frame: number): LightAt | null {
  const o = sc.meta.objects[index];
  if (!o || o.kind !== 'light' || !o.light || !shownAt(sc, o, frame)) return null;
  const l: LightAt = { ...o.light, world: worldMatrix(sc, o, frame) };
  if (o.ch && o.chFrames) {
    const k = o.ch[0] + sampleIndex(sc.meta.scene, o.chFrames, frame) * 4;
    l.energy = sc.f[k]; l.color = [sc.f[k + 1], sc.f[k + 2], sc.f[k + 3]];
  }
  return l;
}

// ---- cameras ---------------------------------------------------------------------------------------------------------

export const cameraIndexes = (m: SceneMeta): number[] => m.objects.flatMap((o, i) => (o.kind === 'camera' ? [i] : []));

/** which camera: a chosen one, or (null) the scene's own — the one bound to the latest marker at or before the frame, else the scene camera, else the first */
export function activeCamera(m: SceneMeta, frame: number, choice: number | null): number | null {
  if (choice !== null && m.objects[choice]?.kind === 'camera') return choice;
  let bound: number | null = null;
  let at = -Infinity;
  for (const mk of m.markers) if (mk.camera !== null && mk.frame <= frame && mk.frame >= at) { bound = mk.camera; at = mk.frame; }
  if (bound !== null) return bound;
  if (m.scene.camera !== null && m.objects[m.scene.camera]?.kind === 'camera') return m.scene.camera;
  return cameraIndexes(m)[0] ?? null;
}

/** does a marker bind a camera (Blender switches cameras at markers) */
export const hasBoundCameras = (m: SceneMeta) => m.markers.some((k) => k.camera !== null);

/** the render's aspect (width / height) */
export const aspectOf = (s: SceneInfo) => (s.height > 0 ? s.width / s.height : 16 / 9);

/**
 * The camera's projection (GL clip space, looking down −Z) for a frame of the given aspect. Blender's sensor: `sensor_fit` says
 * which side of the frame the sensor's width (or height) spans — AUTO: the longer one; shift is a share of that side.
 */
export function projection(c: CameraData, aspect: number, out: Mat4 = new Float32Array(16)): Mat4 {
  out.fill(0);
  const horizontal = c.fit === 'HORIZONTAL' || (c.fit !== 'VERTICAL' && aspect >= 1);
  const n = c.near, f = c.far;
  if (c.type === 'ORTHO') {
    const half = c.ortho / 2; // the fit side's half extent
    const hw = horizontal ? half : half * aspect, hh = horizontal ? half / aspect : half;
    out[0] = 1 / hw; out[5] = 1 / hh; out[10] = -2 / (f - n); out[15] = 1; out[14] = -(f + n) / (f - n);
    out[12] = -2 * c.shiftX / (horizontal ? 1 : aspect); out[13] = -2 * c.shiftY * (horizontal ? aspect : 1);
    return out;
  }
  const sensor = c.fit === 'VERTICAL' ? c.sensorH : c.sensorW;
  const k = (2 * c.lens) / sensor; // image-plane units per camera-space unit, over the fit side
  out[0] = horizontal ? k : k / aspect;
  out[5] = horizontal ? k * aspect : k;
  out[8] = 2 * c.shiftX / (horizontal ? 1 : aspect);
  out[9] = 2 * c.shiftY * (horizontal ? aspect : 1);
  out[10] = -(f + n) / (f - n); out[11] = -1; out[14] = -(2 * f * n) / (f - n);
  return out;
}

/** the vertical field of view in radians (what a viewer thinks of as "the lens") */
export function verticalFov(c: CameraData, aspect: number): number {
  const p = projection(c, aspect);
  return 2 * Math.atan(1 / p[5]);
}

// ---- the scene's extent ----------------------------------------------------------------------------------------------

/** the world-space box of everything drawn at a frame: [min, max] (null when nothing is) */
export function sceneBounds(sc: BlenderScene, frame: number): [[number, number, number], [number, number, number]] | null {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const w = new Float32Array(16);
  for (const o of sc.meta.objects) {
    if (o.kind !== 'mesh' || o.mesh === undefined || !shownAt(sc, o, frame)) continue;
    const [bl, bh] = sc.meta.meshes[o.mesh].bbox;
    worldMatrix(sc, o, frame, w);
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? bh[0] : bl[0], y = i & 2 ? bh[1] : bl[1], z = i & 4 ? bh[2] : bl[2];
      for (let a = 0; a < 3; a++) {
        const v = w[a] * x + w[4 + a] * y + w[8 + a] * z + w[12 + a];
        if (v < lo[a]) lo[a] = v;
        if (v > hi[a]) hi[a] = v;
      }
    }
  }
  return lo[0] === Infinity ? null : [lo as [number, number, number], hi as [number, number, number]];
}
