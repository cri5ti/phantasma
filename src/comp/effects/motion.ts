// Motion blur: what a camera's shutter does to a clip that moves. The clip's placement — its transform with every keyframe,
// audio modulation and Track effect in it, and the project camera — is worked out at a number of moments across the time the
// shutter is open, and the picture is drawn at each, averaged. Only the placement is sampled: the picture itself stays the
// frame's own (footage is already blurred by its own camera; a generator's inner movement is its own business).
//
// On the GPU in one pass: each output pixel looks up where it comes from under each sampled placement (its inverse, a 3 × 3
// homography, so 3D turns and perspective blur too) and averages what it finds. How many samples: enough for no more than a
// couple of px between neighbours, up to the limit; a pixel-wise offset spreads what is left into fine noise instead of
// ghost copies.
import { effectsOf } from '../../core/effects';
import { evalParams, type ParamDef } from '../../core/params';
import type { Effect, Layer } from '../../core/types';
import { affine3, invert3, layerHomography, mul3, project3, type LayerXform, type Mat3 } from '../../core/xform';
import { getGL } from '../../gen/shaders';
import { cameraMatrix, COMMON_PARAMS, type CamState } from '../common';
import { commonAt, evalCtx, type Env } from '../draw';
import { screenPin } from './screen';
import { clipPlacement } from './track';

export const MOTION_PARAMS: ParamDef[] = [
  { key: 'shutter', label: 'Shutter angle', type: 'number', default: 180, min: 0, max: 720, step: 1, group: 'Effect', hint: 'how long the shutter is open, as a part of the frame in degrees: 360 = the whole frame time, 180 = half (film). Keyframe it to turn the blur up for a whip pan' },
  { key: 'shift', label: 'Shutter shift', type: 'number', default: 0, min: -360, max: 360, step: 1, group: 'Effect', hint: 'when the shutter opens: 0 = centred on the frame, negative = the blur trails behind the frame\'s moment, positive = it leads' },
  { key: 'samples', label: 'Max samples', type: 'number', default: 32, min: 4, max: 64, step: 1, group: 'Effect', static: true, hint: 'most moments sampled across the shutter. Fewer are used where the motion is small; more make long blurs smoother, at the cost of render time' },
  { key: 'camera', label: 'Project camera', type: 'bool', default: true, group: 'Effect', static: true, hint: 'blur the project camera\'s moves (pan, zoom, roll) as well as the clip\'s own' },
];

/** the clip's enabled motion blur effect */
export const motionEffect = (l: Pick<Layer, 'effects'>): Effect | undefined => effectsOf(l).find((e) => e.type === 'motionblur' && e.enabled);

/** a blur ready to draw: the sampled placements, as inverse homographies */
export interface BlurPlan {
  /** samples (≥ 3); the picture is averaged over the gaps between neighbours */
  n: number;
  /** per sample, 3 × vec4: the rows of the inverse (stage px → picture 0..1, y down) with the picture's px per output px in the 4th of the first two */
  data: Float32Array;
  /** changes when the picture would */
  key: string;
  /** the stage (px) and the canvas it is drawn on */
  W: number; H: number; outW: number; outH: number;
}

export interface BlurIn {
  /** the frame's time, seconds */
  t: number;
  fps: number;
  /** effect values (evaluated MOTION_PARAMS) */
  v: Record<string, any>;
  /** the picture's way onto the stage (picture 0..1, y down → stage px) at a moment; null when it can't be placed then */
  at: (t: number) => Mat3 | null;
  W: number; H: number;
  /** canvas px per stage px of the result */
  k: number;
}

/** a corner's path below this (stage px) over the whole shutter: nothing moves enough to see */
const STILL = 0.15;
/** px between neighbouring samples worth aiming for */
const STEP = 1.25;

const CORNERS: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];

/** the blur of one frame, or null when the clip doesn't move enough for the shutter to show */
export function planBlur(o: BlurIn): BlurPlan | null {
  const shutter = Math.max(0, Number(o.v.shutter) || 0) / 360 / o.fps;
  if (shutter <= 0) return null;
  const centre = o.t + ((Number(o.v.shift) || 0) / 360) / o.fps;
  const moment = (x: number) => centre + (x - 0.5) * shutter; // x: 0 = shutter opens, 1 = closes
  // how far the corners travel: sampled coarsely first
  const probes = 9;
  const pts: ([number, number][] | null)[] = [];
  for (let i = 0; i < probes; i++) {
    const M = o.at(moment(i / (probes - 1)));
    pts.push(M ? CORNERS.map(([u, v]) => project3(M, [u, v])) : null);
  }
  let path = 0;
  for (let c = 0; c < CORNERS.length; c++) {
    let len = 0;
    for (let i = 1; i < probes; i++) {
      const a = pts[i - 1]?.[c], b = pts[i]?.[c];
      if (a && b) len += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    // (a corner flung out by a perspective turn is no measure of the picture: cap what one corner counts for)
    path = Math.max(path, Math.min(len, 8 * Math.max(o.W, o.H)));
  }
  if (!(path > STILL)) return null;
  const max = Math.max(4, Math.min(64, Math.round(Number(o.v.samples) || 32)));
  const n = Math.max(3, Math.min(max, Math.ceil(path / STEP) + 1));
  const data = new Float32Array(n * 12);
  const key: string[] = [String(n)];
  for (let j = 0; j < n; j++) {
    const M = o.at(moment(j / (n - 1)));
    const inv = M ? invert3(M) : null;
    const f = inv ? px(M!, o.k) : [0, 0];
    const rows = inv ?? [0, 0, 0, 0, 0, 0, 0, 0, 0];
    data.set([rows[0], rows[1], rows[2], f[0], rows[3], rows[4], rows[5], f[1], rows[6], rows[7], rows[8], 0], j * 12);
    key.push(...Array.from(data.subarray(j * 12, j * 12 + 12), (x) => x.toFixed(4)));
  }
  return { n, data, key: key.join(','), W: o.W, H: o.H, outW: Math.round(o.W * o.k), outH: Math.round(o.H * o.k) };
}

/** canvas px per picture 0..1 unit (across, down) where the picture's middle is */
function px(M: Mat3, k: number): [number, number] {
  const e = 0.01, c = project3(M, [0.5, 0.5]), x = project3(M, [0.5 + e, 0.5]), y = project3(M, [0.5, 0.5 + e]);
  return [Math.max(1e-3, (Math.hypot(x[0] - c[0], x[1] - c[1]) / e) * k), Math.max(1e-3, (Math.hypot(y[0] - c[0], y[1] - c[1]) / e) * k)];
}

const FRAG = `
uniform sampler2D uSrc;
uniform vec4 uM[192];
uniform int uN;
uniform vec2 uStage, uPic;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec3 s = vec3(vec2(vUv.x, 1.0 - vUv.y) * uStage, 1.0);
  float jit = ign(gl_FragCoord.xy);
  int gaps = uN - 1;
  vec4 acc = vec4(0.0);
  for (int k = 0; k < 63; k++) {
    if (k >= gaps) break;
    int i = k * 3;
    vec4 a = mix(uM[i], uM[i + 3], jit), b = mix(uM[i + 1], uM[i + 4], jit), c = mix(uM[i + 2], uM[i + 5], jit);
    vec3 q = vec3(dot(a.xyz, s), dot(b.xyz, s), dot(c.xyz, s));
    if (abs(q.z) < 1e-6) continue;
    vec2 uv = q.xy / q.z;
    // soft edge: the picture fades out across the pixel its border falls in
    vec2 d = min(uv, 1.0 - uv) * vec2(a.w, b.w);
    float cov = clamp(d.x + 0.5, 0.0, 1.0) * clamp(d.y + 0.5, 0.0, 1.0);
    if (cov <= 0.0) continue;
    float lod = max(0.0, 0.5 * (log2(uPic.x / max(a.w, 1e-3)) + log2(uPic.y / max(b.w, 1e-3))));
    acc += cov * textureLod(uSrc, vec2(clamp(uv.x, 0.0, 1.0), 1.0 - clamp(uv.y, 0.0, 1.0)), lod);
  }
  acc /= float(gaps);
  outColor = vec4(acc.rgb / max(acc.a, 1e-4), acc.a);
}`;

/** the picture (w × h px) averaged over the plan: the shared GL canvas, plan.outW × plan.outH */
export function applyMotionBlur(img: TexImageSource, w: number, h: number, plan: BlurPlan): HTMLCanvasElement {
  const glr = getGL();
  return glr.render('fx:motion', FRAG, plan.outW, plan.outH, (u, gl) => {
    glr.upload(0, 'fx:motion', img, { premultiply: true, mip: true });
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform4fv(u('uM[0]'), plan.data);
    gl.uniform1i(u('uN'), plan.n);
    gl.uniform2f(u('uStage'), plan.W, plan.H);
    gl.uniform2f(u('uPic'), w, h);
  });
}

// ---- where a clip's picture is, at any moment ----------------------------------------------------------------------

/** the clip's moment `t` in the composition being drawn */
const atTime = (env: Env, t: number): Env => (t === env.t ? env : { ...env, t });

/** the project camera at `t` (the one at the frame when `moving` is off, or when there is none) */
const camera = (env: Env, t: number, now: CamState, moving: boolean): CamState => (moving && env.camAt ? env.camAt(t) : now);

/**
 * A footage / image clip's picture (the rect `r` of the stage, flipped about the stage centre or not) on the stage at moment
 * `t`: the picture px → its fitted rect → the clip's transform (Track effects and 3D turns in it) → the camera. The same
 * placement the page gives it by CSS.
 */
export function mediaPlacement(layer: Layer, env: Env, now: CamState, moving: boolean, r: { x: number; y: number; w: number; h: number }, flip: boolean) {
  const rect: Mat3 = [r.w, 0, r.x, 0, r.h, r.y, 0, 0, 1];
  const F: Mat3 = flip ? [-1, 0, env.W, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return (t: number): Mat3 | null => {
    const e = atTime(env, t);
    const ec = evalCtx(e, layer);
    const c = commonAt(e, layer, ec);
    const cam = affine3(cameraMatrix(camera(env, t, now, moving), c.depth, env.W, env.H));
    const pin = screenPin(layer, ec, e, env.t);
    const home = layerHomography(c as LayerXform, env.W, env.H);
    return mul3(cam, mul3(pin ? mul3(pin, home) : home, mul3(F, rect)));
  };
}

/**
 * A generator's picture, drawn untransformed over the whole stage, on the stage at moment `t`: its Track effects and 2D
 * transform, then the 3D turn (about the centre that follows the offset), then the camera — the way GenLayer places it.
 */
export function genPlacement(layer: Layer, env: Env, now: CamState, moving: boolean) {
  const full: Mat3 = [env.W, 0, 0, 0, env.H, 0, 0, 0, 1];
  return (t: number): Mat3 | null => {
    const e = atTime(env, t), ec = evalCtx(e, layer);
    const c = evalParams(layer.params, COMMON_PARAMS, ec);
    const turn = mul3(layerHomography({ ...(c as LayerXform), scale: 1, rotation: 0 }, env.W, env.H), [1, 0, -c.x, 0, 1, -c.y, 0, 0, 1]);
    const cam = affine3(cameraMatrix(camera(env, t, now, moving), c.depth, env.W, env.H));
    const pin = screenPin(layer, ec, e, env.t);
    return mul3(cam, mul3(pin ? mul3(pin, turn) : turn, mul3(affine3(clipPlacement(layer, c, ec, e)), full)));
  };
}
