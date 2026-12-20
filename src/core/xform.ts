// A layer's transform as math the player's transform HUD can run both ways (comp/common.ts draws the same thing with
// CSS / DOMMatrix). Offset moves; Scale and Rotation — and the 3D turns — hold the transform centre (pivotX/Y) still.
export interface LayerXform {
  x: number; y: number; scale: number; rotation: number;
  /** transform centre as a fraction of the stage (0.5 = middle), carried along by the offset */
  pivotX: number; pivotY: number;
  rotX: number; rotY: number; z: number; persp: number;
}

export type XY = [number, number];
/** 3×3 homography, row-major */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** the transform centre, measured from the middle of the stage */
export const pivotOffset = (v: { pivotX: number; pivotY: number }, W: number, H: number): XY => [(v.pivotX - 0.5) * W, (v.pivotY - 0.5) * H];

/** the linear parts: 2D scale + rotation (a b / c d), then the 3D card turn of a flat vector */
function parts(v: LayerXform) {
  const r = (v.rotation * Math.PI) / 180, ax = (v.rotX * Math.PI) / 180, ay = (v.rotY * Math.PI) / 180;
  const a = v.scale * Math.cos(r), b = -v.scale * Math.sin(r), c = -b, d = a;
  const turn = (qx: number, qy: number): [number, number, number] => [
    Math.cos(ay) * qx,
    Math.sin(ax) * Math.sin(ay) * qx + Math.cos(ax) * qy,
    -Math.cos(ax) * Math.sin(ay) * qx + Math.sin(ax) * qy,
  ];
  return { a, b, c, d, turn, flat: !(v.rotX || v.rotY || v.z) };
}

/** layer-local stage px (the picture before the transform) → stage px as shown (before the project camera) */
export function layerHomography(v: LayerXform, W: number, H: number): Mat3 {
  const { a, b, c, d, turn, flat } = parts(v);
  const cx = W / 2, cy = H / 2, [dx, dy] = pivotOffset(v, W, H);
  const px = cx + dx, py = cy + dy;
  // the scaled / rotated point about the pivot, as rows [u, v, 1]
  const qx = [a, b, -(a * px + b * py)], qy = [c, d, -(c * px + d * py)];
  // turned: each column of those rows is a flat vector
  const cols = [0, 1, 2].map((i) => turn(qx[i], qy[i]));
  const X = cols.map((k) => k[0]), Y = cols.map((k) => k[1]), Z = cols.map((k) => k[2]);
  X[2] += dx + v.x;
  Y[2] += dy + v.y;
  Z[2] += v.z;
  const persp = Math.max(1, v.persp);
  const w = flat ? [0, 0, 1] : [-Z[0] / persp, -Z[1] / persp, 1 - Z[2] / persp];
  return [
    X[0] + cx * w[0], X[1] + cx * w[1], X[2] + cx * w[2],
    Y[0] + cy * w[0], Y[1] + cy * w[1], Y[2] + cy * w[2],
    w[0], w[1], w[2],
  ];
}

export function project3(m: Mat3, [x, y]: XY): XY {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

/** a·b: b first, then a */
export function mul3(a: Mat3, b: Mat3): Mat3 {
  const o = new Array(9) as number[];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o as Mat3;
}

/** a 2D affine matrix (DOMMatrix a b c d e f) as a homography */
export const affine3 = (m: { a: number; b: number; c: number; d: number; e: number; f: number }): Mat3 => [m.a, m.c, m.e, m.b, m.d, m.f, 0, 0, 1];

/** null when the layer shows as a line or a point (scale 0, turned edge-on) */
export function invert3(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-9) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det) as Mat3;
}

/** perspective divisor at a local point: a screen move of Δ there takes an offset change of Δ × this */
export function depthAt(m: Mat3, [x, y]: XY): number {
  return m[6] * x + m[7] * y + m[8];
}

/** +1 when the layer shows its front, −1 when a 3D turn shows its back (on screen it rotates the other way) */
export const facing = (v: { rotX: number; rotY: number }) => (Math.cos((v.rotX * Math.PI) / 180) * Math.cos((v.rotY * Math.PI) / 180) < 0 ? -1 : 1);

/** the offsets that keep the picture exactly where it is when the transform centre moves to (pivotX, pivotY) */
export function movePivot(v: LayerXform, pivotX: number, pivotY: number, W: number, H: number): { x: number; y: number; z: number } {
  const { a, b, c, d, turn } = parts(v);
  const ex = (v.pivotX - pivotX) * W, ey = (v.pivotY - pivotY) * H;
  const [tx, ty, tz] = turn(a * ex + b * ey, c * ex + d * ey);
  return { x: v.x + ex - tx, y: v.y + ey - ty, z: v.z - tz };
}
