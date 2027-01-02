// The 3D stage's free camera: a film camera that is not in the scene's file. Where a scene camera is a matrix, this one is
// kept the way an operator thinks of a camera on a rig — a position, a pan (turn about the vertical), a tilt (up / down), a roll
// (the horizon's lean) and a lens — so every move is one of the moves of a dolly, a head or a crane, and the numbers read back
// as they were set. Pure: no DOM (the controls are src/editor/scene3d/FreeCam.tsx, the state src/editor/scene3d/free.ts).
//
// Space is Blender's: Z up, metres. Pan 0 looks along +Y and turns counter-clockwise seen from above (Blender's rotation Z
// of a camera, whose X rotation is 90° + tilt). Radians here, degrees on screen.
import {
  cameraAt, invert, mat4, projection, shownAt, verticalFov, worldMatrix, type BlenderScene, type CameraAt, type CameraData, type Mat4,
} from './blenderScene';

export type V3 = [number, number, number];

export interface FreeCam {
  pos: V3;
  /** radians */
  pan: number;
  tilt: number;
  roll: number;
  /** mm, on the sensor below */
  lens: number;
  /** what the camera it was seated on had: a share of the frame, as Blender's lens shift */
  shiftX: number;
  shiftY: number;
  sensorW: number;
  sensorH: number;
  fit: CameraData['fit'];
  near: number;
  far: number;
}

export const LENS = { min: 8, max: 400 };
/** the lenses a camera bag has: [ and ] step through them */
export const LENS_STOPS = [10, 12, 14, 16, 18, 21, 24, 28, 35, 40, 50, 65, 75, 85, 100, 135, 200, 300];
export const TILT_MAX = (89 * Math.PI) / 180;
export const DEG = Math.PI / 180;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mulS = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** where the camera looks, its right and its up (a right-handed frame: right × up = −forward) */
export function basis(c: FreeCam): { f: V3; r: V3; u: V3 } {
  const ct = Math.cos(c.tilt), st = Math.sin(c.tilt), cp = Math.cos(c.pan), sp = Math.sin(c.pan);
  const f: V3 = [-sp * ct, cp * ct, st];
  const r0: V3 = [cp, sp, 0];
  const u0 = cross(r0, f);
  const cr = Math.cos(c.roll), sr = Math.sin(c.roll);
  return { f, r: add(mulS(r0, cr), mulS(u0, sr)), u: sub(mulS(u0, cr), mulS(r0, sr)) };
}

/** the camera's place in the world (its columns: right, up, back, position) */
export function freeWorld(c: FreeCam, out: Mat4 = mat4()): Mat4 {
  const { f, r, u } = basis(c);
  out.set([r[0], r[1], r[2], 0, u[0], u[1], u[2], 0, -f[0], -f[1], -f[2], 0, c.pos[0], c.pos[1], c.pos[2], 1]);
  return out;
}

/** what the renderer draws through: always a perspective camera */
export function freeCameraData(c: FreeCam): CameraAt {
  return {
    type: 'PERSP', sensorW: c.sensorW, sensorH: c.sensorH, fit: c.fit, near: c.near, far: c.far, lens: c.lens, ortho: 1,
    shiftX: c.shiftX, shiftY: c.shiftY, world: freeWorld(c),
  };
}

/** the pose that goes with a frame of three axes (looking `f`, right `r`, up `u`) */
export function fromAxes(pos: V3, f: V3, r: V3, like: FreeCam): FreeCam {
  const tilt = Math.asin(clamp(f[2], -1, 1));
  let pan = like.pan;
  const flat = Math.hypot(f[0], f[1]);
  if (flat > 1e-4) pan = Math.atan2(-f[0], f[1]);
  else pan = Math.atan2(r[1], r[0]); // looking straight up or down: the right side still says which way
  const r0: V3 = [Math.cos(pan), Math.sin(pan), 0];
  const u0 = cross(r0, f);
  const roll = Math.atan2(dot(r, u0), dot(r, r0));
  return { ...like, pos, pan, tilt, roll };
}

/** a camera of the scene as a free one (an orthographic camera gets a 50 mm lens: the free camera is always a perspective one) */
export function seatOn(c: CameraAt): FreeCam {
  const w = c.world;
  const r = unit([w[0], w[1], w[2]]), f = unit([-w[8], -w[9], -w[10]]);
  const base: FreeCam = {
    pos: [w[12], w[13], w[14]], pan: 0, tilt: 0, roll: 0, lens: c.type === 'ORTHO' ? 50 : c.lens, shiftX: c.type === 'ORTHO' ? 0 : c.shiftX,
    shiftY: c.type === 'ORTHO' ? 0 : c.shiftY, sensorW: c.sensorW, sensorH: c.sensorH, fit: c.fit, near: Math.min(c.near, 0.1), far: Math.max(c.far, 100),
  };
  return fromAxes(base.pos, f, r, base);
}

/** a camera for a scene that has none (or a first look): outside the scene's box, looking at its middle, in a normal lens
 *  (`lens` mm: the editor passes Settings → Stages → 3D) */
export function defaultFree(box: [V3, V3] | null, lens: number): FreeCam {
  const lo = box?.[0] ?? [-2, -2, 0], hi = box?.[1] ?? [2, 2, 2];
  const mid: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const d = Math.max(1, len(sub(hi as V3, lo as V3)));
  const pos: V3 = [mid[0], mid[1] - d * 0.9, mid[2] + d * 0.25];
  const c: FreeCam = { pos, pan: 0, tilt: 0, roll: 0, lens, shiftX: 0, shiftY: 0, sensorW: 36, sensorH: 24, fit: 'AUTO', near: 0.05, far: Math.max(100, d * 20) };
  return lookAt(c, mid);
}

// ---- moves -----------------------------------------------------------------------------------------------------------------

const flatForward = (c: FreeCam): V3 => [-Math.sin(c.pan), Math.cos(c.pan), 0];
const flatRight = (c: FreeCam): V3 => [Math.cos(c.pan), Math.sin(c.pan), 0];

/** turn the head: pan (counter-clockwise from above) and tilt (up), in radians */
export function look(c: FreeCam, dPan: number, dTilt: number): FreeCam {
  return { ...c, pan: c.pan + dPan, tilt: clamp(c.tilt + dTilt, -TILT_MAX, TILT_MAX) };
}

/** a dolly, a truck and a pedestal: forward along the ground (the camera does not climb when it looks up), sideways, and up, in metres */
export function rig(c: FreeCam, dolly: number, truck: number, pedestal: number): FreeCam {
  return { ...c, pos: add(add(add(c.pos, mulS(flatForward(c), dolly)), mulS(flatRight(c), truck)), [0, 0, pedestal]) };
}

/** a move along the camera's own axes (what a hand does when it grabs the picture): right and up, in metres */
export function slide(c: FreeCam, right: number, up: number): FreeCam {
  const { r, u } = basis(c);
  return { ...c, pos: add(add(c.pos, mulS(r, right)), mulS(u, up)) };
}

/** move by a vector in the world */
export const shift = (c: FreeCam, d: V3): FreeCam => ({ ...c, pos: add(c.pos, d) });

/** the lens, kept in range; the sensor and the rest stay */
export const withLens = (c: FreeCam, lens: number): FreeCam => ({ ...c, lens: clamp(lens, LENS.min, LENS.max) });

/** the next stock lens wider (−1) or longer (+1) than this one */
export function stepLens(lens: number, dir: 1 | -1): number {
  if (dir > 0) return LENS_STOPS.find((l) => l > lens + 0.01) ?? LENS_STOPS[LENS_STOPS.length - 1];
  return [...LENS_STOPS].reverse().find((l) => l < lens - 0.01) ?? LENS_STOPS[0];
}

/** turn the camera so `p` is in the middle of the picture (it stays where it is) */
export function lookAt(c: FreeCam, p: V3): FreeCam {
  const d = sub(p, c.pos);
  if (len(d) < 1e-6) return c;
  const f = unit(d);
  return { ...c, pan: Math.hypot(f[0], f[1]) > 1e-4 ? Math.atan2(-f[0], f[1]) : c.pan, tilt: clamp(Math.asin(clamp(f[2], -1, 1)), -TILT_MAX, TILT_MAX) };
}

/** turn the whole rig (position and where it looks) about an axis through `p`: rotates the camera's frame rigidly, Rodrigues */
function turnAbout(c: FreeCam, p: V3, axis: V3, ang: number): FreeCam {
  const k = unit(axis), co = Math.cos(ang), si = Math.sin(ang);
  const rot = (v: V3): V3 => add(add(mulS(v, co), mulS(cross(k, v), si)), mulS(k, dot(k, v) * (1 - co)));
  const { f, r } = basis(c);
  const next = fromAxes(add(p, rot(sub(c.pos, p))), rot(f), rot(r), c);
  return Math.abs(next.tilt) >= TILT_MAX ? c : next; // (not over the top)
}

/** an arc shot: the camera circles the point it looks at: `around` the vertical, `over` up and down (radians, counter-clockwise / up) */
export function arc(c: FreeCam, p: V3, around: number, over: number): FreeCam {
  let n = around ? turnAbout(c, p, [0, 0, 1], around) : c;
  if (over) n = turnAbout(n, p, flatRight(n), -over);
  return n;
}

// ---- seeing ----------------------------------------------------------------------------------------------------------------

export const vfov = (c: FreeCam, aspect: number) => verticalFov(freeCameraData(c), aspect);
export const hfov = (c: FreeCam, aspect: number) => 2 * Math.atan(Math.tan(vfov(c, aspect) / 2) * aspect);

/** world → clip, for the frame's aspect */
export function viewProj(c: FreeCam, aspect: number): Mat4 {
  const w = freeWorld(c), v = invert(w) ?? mat4();
  const p = projection(freeCameraData(c), aspect), out = new Float32Array(16);
  for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += p[k * 4 + row] * v[col * 4 + k];
    out[col * 4 + row] = s;
  }
  return out;
}

/** a world point on the picture: x and y in 0…1 from the top left, and how far in front of the camera it is (≤ 0: behind) */
export function toScreen(vp: ArrayLike<number>, p: V3): { x: number; y: number; w: number } {
  const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12], y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
  const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
  return { x: (x / (w || 1e-9)) * 0.5 + 0.5, y: 0.5 - (y / (w || 1e-9)) * 0.5, w };
}

/**
 * The ray through a point of the picture (`nx`, `ny`: 0…1 from the top left, outside is fine): from the camera, its direction
 * has one unit of way along the view axis, so the `t` of a hit is the depth in front of the camera.
 */
export function rayThrough(c: FreeCam, aspect: number, nx: number, ny: number): { o: V3; d: V3 } {
  const p = projection(freeCameraData(c), aspect);
  const ndcX = nx * 2 - 1, ndcY = 1 - ny * 2;
  const x = (ndcX + p[8]) / p[0], y = (ndcY + p[9]) / p[5];
  const { f, r, u } = basis(c);
  return { o: c.pos, d: add(add(mulS(r, x), mulS(u, y)), f) };
}

// ---- what is under the pointer ----------------------------------------------------------------------------------------------

/**
 * The first surface a ray meets: `t` along `d` (the ray's direction need not be unit length), or null. Looks at the meshes as
 * they are at `frame` (a mesh that deforms: as at its first frame), through each one's box first.
 */
export function pick(sc: BlenderScene, frame: number, o: V3, d: V3): number | null {
  let best = Infinity;
  const w = new Float32Array(16);
  for (const ob of sc.meta.objects) {
    if (ob.kind !== 'mesh' || ob.mesh === undefined || !shownAt(sc, ob, frame)) continue;
    worldMatrix(sc, ob, frame, w);
    const inv = invert(w);
    if (!inv) continue;
    // the ray in the object's own space (the parameter t stays the same: the direction is transformed as a vector)
    const lo: V3 = [inv[0] * o[0] + inv[4] * o[1] + inv[8] * o[2] + inv[12], inv[1] * o[0] + inv[5] * o[1] + inv[9] * o[2] + inv[13], inv[2] * o[0] + inv[6] * o[1] + inv[10] * o[2] + inv[14]];
    const ld: V3 = [inv[0] * d[0] + inv[4] * d[1] + inv[8] * d[2], inv[1] * d[0] + inv[5] * d[1] + inv[9] * d[2], inv[2] * d[0] + inv[6] * d[1] + inv[10] * d[2]];
    const m = sc.meta.meshes[ob.mesh];
    // the mesh's box (slab test)
    let t0 = 0, t1 = best;
    for (let a = 0; a < 3 && t0 <= t1; a++) {
      if (Math.abs(ld[a]) < 1e-12) { if (lo[a] < m.bbox[0][a] || lo[a] > m.bbox[1][a]) t1 = -1; continue; }
      let ta = (m.bbox[0][a] - lo[a]) / ld[a], tb = (m.bbox[1][a] - lo[a]) / ld[a];
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    }
    if (t0 > t1) continue;
    const f = sc.f, base = m.pos[0], n = Math.floor(m.pos[1] / 9);
    for (let i = 0; i < n; i++) {
      const k = base + i * 9;
      const e1x = f[k + 3] - f[k], e1y = f[k + 4] - f[k + 1], e1z = f[k + 5] - f[k + 2];
      const e2x = f[k + 6] - f[k], e2y = f[k + 7] - f[k + 1], e2z = f[k + 8] - f[k + 2];
      const px = ld[1] * e2z - ld[2] * e2y, py = ld[2] * e2x - ld[0] * e2z, pz = ld[0] * e2y - ld[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-14) continue;
      const iv = 1 / det;
      const tx = lo[0] - f[k], ty = lo[1] - f[k + 1], tz = lo[2] - f[k + 2];
      const uu = (tx * px + ty * py + tz * pz) * iv;
      if (uu < 0 || uu > 1) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      const vv = (ld[0] * qx + ld[1] * qy + ld[2] * qz) * iv;
      if (vv < 0 || uu + vv > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * iv;
      if (t > 1e-4 && t < best) best = t;
    }
  }
  return best === Infinity ? null : best;
}

// ---- out to Blender --------------------------------------------------------------------------------------------------------

const num = (x: number) => (Math.abs(x) < 5e-8 ? 0 : +x.toPrecision(9));

/** Python for Blender's Text editor: puts a camera where this one is, with its lens (and shift) — a camera's name, or the scene's */
export function blenderSnippet(c: FreeCam, camera?: string): string {
  const { f, r, u } = basis(c);
  const row = (a: number, b: number, cc: number, p: number) => `    (${[a, b, cc, p].map(num).join(', ')}),`;
  const name = camera ? JSON.stringify(camera) : null;
  return [
    'import bpy',
    'from mathutils import Matrix',
    name ? `cam = bpy.data.objects[${name}]` : 'cam = bpy.context.scene.camera',
    'cam.matrix_world = Matrix((',
    row(r[0], u[0], -f[0], c.pos[0]),
    row(r[1], u[1], -f[1], c.pos[1]),
    row(r[2], u[2], -f[2], c.pos[2]),
    '    (0, 0, 0, 1),',
    '))',
    `cam.data.lens = ${num(c.lens)}`,
    `cam.data.shift_x = ${num(c.shiftX)}`,
    `cam.data.shift_y = ${num(c.shiftY)}`,
    '',
  ].join('\n');
}

/** the cameras of a scene at a frame, for the overlay */
export function sceneCameras(sc: BlenderScene, frame: number): { index: number; cam: CameraAt }[] {
  const out: { index: number; cam: CameraAt }[] = [];
  sc.meta.objects.forEach((o, index) => { if (o.kind === 'camera') { const cam = cameraAt(sc, index, frame); if (cam) out.push({ index, cam }); } });
  return out;
}

/** the corners of a camera's frame at `depth` metres in front of it (top left, top right, bottom right, bottom left), in the world */
export function frameCorners(cam: CameraAt, aspect: number, depth: number): V3[] {
  const p = projection(cam, aspect), w = cam.world;
  const r: V3 = [w[0], w[1], w[2]], u: V3 = [w[4], w[5], w[6]], b: V3 = [w[8], w[9], w[10]], o: V3 = [w[12], w[13], w[14]];
  return ([[-1, 1], [1, 1], [1, -1], [-1, -1]] as const).map(([nx, ny]) => {
    const x = cam.type === 'ORTHO' ? (nx - p[12]) / p[0] : (depth * (nx + p[8])) / p[0];
    const y = cam.type === 'ORTHO' ? (ny - p[13]) / p[5] : (depth * (ny + p[9])) / p[5];
    return add(add(add(o, mulS(r, x)), mulS(u, y)), mulS(b, -depth)) as V3;
  });
}

export const fromJson = (x: unknown): FreeCam | null => {
  const c = x as Partial<FreeCam> | null;
  const n = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  if (!c || !Array.isArray(c.pos) || c.pos.length !== 3 || !c.pos.every(n)) return null;
  if (![c.pan, c.tilt, c.roll, c.lens, c.shiftX, c.shiftY, c.sensorW, c.sensorH, c.near, c.far].every(n)) return null;
  return { ...(c as FreeCam), pos: [...c.pos] as V3, fit: c.fit === 'HORIZONTAL' || c.fit === 'VERTICAL' ? c.fit : 'AUTO', lens: clamp(c.lens!, LENS.min, LENS.max), tilt: clamp(c.tilt!, -TILT_MAX, TILT_MAX) };
};
