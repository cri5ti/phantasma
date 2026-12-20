// Smooth cut: a transition that hides a jump cut (the same shot with a piece taken out: a speaker who is a little
// further left after the cut) by moving the picture instead of fading it.
//
// For every frame of the transition the two pictures that are on screen (the outgoing clip playing on past the cut, the
// incoming one playing in from before it) get a dense optical flow G between them, solved on the GPU. At progress p a
// spot is carried p of the way along the flow out of the outgoing picture and 1 − p of the way back out of the incoming
// one, and the two warped pictures cross-dissolve:
//
//     out(x) = mix( A(x − p·G(x)),  B(x + (1 − p)·G(x)),  p )
//
// G lives in the coordinates of the in-between picture (not of A or B), so no flow has to be inverted or splatted, and
// p = 0 / 1 give A / B exactly. Where the pictures already agree G is 0 and this is a plain cross fade.
//
// The flow is Horn–Schunck on luminance, coarse to fine (a pyramid of half-size pictures, each level warped by the flow
// found so far and refined with Jacobi iterations). Nothing is cached between frames: the same time always gives the
// same picture, in the editor and in a render.
import { getGL, type Target } from './shaders';

export const SMOOTH_QUALITY = ['fast', 'normal', 'best'] as const;
export type SmoothQuality = (typeof SMOOTH_QUALITY)[number];

export interface SmoothCutOpts {
  /** 0..1: how much of the flow is applied (0 = plain cross fade) */
  strength: number;
  /** 0..1: how rigid the flow is (higher = smoother, follows less detail) */
  smoothness: number;
  quality: SmoothQuality;
}

/** per quality: the long side of the finest flow, Jacobi iterations there (more on coarser levels), warps per level */
const QUALITY: Record<SmoothQuality, { side: number; iters: number; warps: number }> = {
  fast: { side: 256, iters: 6, warps: 1 },
  normal: { side: 384, iters: 8, warps: 2 },
  best: { side: 576, iters: 12, warps: 3 },
};
/** the coarsest level's long side stops the pyramid here */
const COARSEST = 24;

const PRE = `precision highp float; precision highp sampler2D;\n`;

// every pass is a fullscreen shader over a (small) float target; flows are in the pixels of their own level
const LUM = PRE + `
uniform sampler2D uA, uB; uniform float uLod;
float lum(vec4 c){ return dot(c.rgb, vec3(0.299, 0.587, 0.114)); }
void main(){ outColor = vec4(lum(textureLod(uA, vUv, uLod)), lum(textureLod(uB, vUv, uLod)), 0.0, 1.0); }`;

const ZERO = PRE + `void main(){ outColor = vec4(0.0); }`;

// the flow of the coarser level, resampled and scaled to this level's pixels
const UP = PRE + `
uniform sampler2D uG; uniform vec2 uK;
void main(){ outColor = vec4(texture(uG, vUv).xy * uK, 0.0, 1.0); }`;

// brightness constancy linearised around the flow so far: (Ix, Iy) = d(residual)/dG, It = the residual
const GRAD = PRE + `
uniform sampler2D uP, uG; uniform vec2 uSize; uniform float uT;
void main(){
  vec2 px = 1.0 / uSize;
  vec2 g = texture(uG, vUv).xy * px;
  vec2 pa = vUv - uT * g, pb = vUv + (1.0 - uT) * g;
  float a = texture(uP, pa).r, b = texture(uP, pb).g;
  vec2 dx = vec2(px.x, 0.0), dy = vec2(0.0, px.y);
  vec2 ga = vec2(texture(uP, pa + dx).r - texture(uP, pa - dx).r, texture(uP, pa + dy).r - texture(uP, pa - dy).r) * 0.5;
  vec2 gb = vec2(texture(uP, pb + dx).g - texture(uP, pb - dx).g, texture(uP, pb + dy).g - texture(uP, pb - dy).g) * 0.5;
  vec2 I = (1.0 - uT) * gb + uT * ga;
  outColor = vec4(I, b - a, 1.0);
}`;

// one Jacobi step of Horn–Schunck on the whole flow u (u0 = the flow the derivatives were taken at)
const HS = PRE + `
uniform sampler2D uD, uG0, uU; uniform vec2 uSize; uniform float uAlpha2;
void main(){
  vec2 px = 1.0 / uSize;
  vec2 ub = 0.25 * (texture(uU, vUv + vec2(px.x, 0.0)).xy + texture(uU, vUv - vec2(px.x, 0.0)).xy
                  + texture(uU, vUv + vec2(0.0, px.y)).xy + texture(uU, vUv - vec2(0.0, px.y)).xy);
  vec3 d = texture(uD, vUv).xyz;
  vec2 u0 = texture(uG0, vUv).xy;
  float r = dot(d.xy, ub - u0) + d.z;
  vec2 u = ub - d.xy * r / (uAlpha2 + dot(d.xy, d.xy));
  outColor = vec4(clamp(u, vec2(-1e3), vec2(1e3)), 0.0, 1.0);
}`;

// the in-between picture; colours in and out are premultiplied by alpha (the canvas wants them straight)
const COMP = PRE + `
uniform sampler2D uFrom, uTo, uG; uniform vec2 uSize; uniform float uT, uStrength;
void main(){
  vec2 g = texture(uG, vUv).xy / uSize * uStrength;
  vec4 a = texture(uFrom, vUv - uT * g), b = texture(uTo, vUv + (1.0 - uT) * g);
  vec4 c = mix(a, b, uT);
  outColor = vec4(clamp(c.rgb / max(c.a, 1e-4), 0.0, 1.0), c.a);
}`;

/** program ids carry a hash of their source, so an edited pass is compiled anew (the GL helper caches by id) */
const hashOf = (src: string) => { let h = 5381; for (let i = 0; i < src.length; i++) h = ((h << 5) + h + src.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const ID = Object.fromEntries(Object.entries({ lum: LUM, zero: ZERO, up: UP, grad: GRAD, hs: HS, comp: COMP }).map(([k, src]) => [k, `sc:${k}#${hashOf(src)}`])) as Record<'lum' | 'zero' | 'up' | 'grad' | 'hs' | 'comp', string>;

let usable: boolean | null = null;
/** can this browser run it (float render targets)? false = the cut cross fades */
export function smoothCutAvailable(): boolean {
  if (usable === null) {
    try { usable = getGL().canFloat(); } catch { usable = false; }
  }
  return usable;
}

/** the picture sizes of the pyramid, finest first */
export function pyramid(w: number, h: number, side: number): [number, number][] {
  const k = Math.min(1, side / Math.max(w, h));
  const out: [number, number][] = [];
  let x = Math.max(4, Math.round(w * k)), y = Math.max(4, Math.round(h * k));
  for (;;) {
    out.push([x, y]);
    if (Math.max(x, y) / 2 < COARSEST) break;
    x = Math.max(4, Math.round(x / 2));
    y = Math.max(4, Math.round(y / 2));
  }
  return out;
}

/** how the data term is weighed against smoothness (luminance 0..1): 0 → 0.0005 (follows detail), 1 → 0.05 (nearly rigid) */
const alpha2 = (smoothness: number) => 0.0005 * Math.pow(100, Math.min(1, Math.max(0, smoothness)));

/**
 * The in-between of two stage-sized pictures (premultiplied canvases) at `progress`, drawn into `out`.
 * false = not possible here (no float render targets): the caller cross fades.
 */
export function smoothCut(from: TexImageSource, to: TexImageSource, progress: number, w: number, h: number, o: SmoothCutOpts, out: CanvasRenderingContext2D): boolean {
  if (!smoothCutAvailable()) return false;
  const glr = getGL(), gl = glr.gl;
  const q = QUALITY[o.quality] ?? QUALITY.normal;
  const p = Math.min(1, Math.max(0, progress));
  const levels = pyramid(w, h, q.side);

  // each level: its pictures, and three flow targets that take turns (the one the derivatives were taken at stays put)
  const P = levels.map(([x, y], L) => glr.target(`sc:P${L}`, x, y, true));
  const D = levels.map(([x, y], L) => glr.target(`sc:D${L}`, x, y, true));
  const F = levels.map(([x, y], L) => [0, 1, 2].map((i) => glr.target(`sc:F${L}.${i}`, x, y, true)));

  // (a new target binds a texture to unit 0: the pictures go up after them)
  glr.upload(0, 'sc:from', from, { premultiply: true, mip: true });
  glr.upload(1, 'sc:to', to, { premultiply: true, mip: true });
  for (let L = 0; L < levels.length; L++) {
    const [sx] = levels[L];
    glr.render(ID.lum, LUM, sx, levels[L][1], (u) => {
      gl.uniform1i(u('uA'), 0);
      gl.uniform1i(u('uB'), 1);
      gl.uniform1f(u('uLod'), Math.max(0, Math.log2(w / sx)));
    }, P[L]);
  }

  // coarse → fine; g = the flow so far (in its level's pixels)
  let g: Target | null = null;
  const a2 = alpha2(o.smoothness);
  for (let L = levels.length - 1; L >= 0; L--) {
    const [sx, sy] = levels[L];
    let cur = F[L][0];
    let spare = F[L].slice(1);
    if (g) {
      const prev = g;
      glr.bindTarget(2, prev);
      glr.render(ID.up, UP, sx, sy, (u) => {
        gl.uniform1i(u('uG'), 2);
        gl.uniform2f(u('uK'), sx / prev.w, sy / prev.h);
      }, cur);
    } else glr.render(ID.zero, ZERO, sx, sy, () => {}, cur);
    // finer levels start from a good guess: fewer steps; coarse ones carry the flow across the whole picture
    const steps = Math.min(48, Math.round(q.iters * Math.pow(1.45, L)));
    for (let k = 0; k < q.warps; k++) {
      glr.bindTarget(2, P[L]);
      glr.bindTarget(3, cur);
      glr.render(ID.grad, GRAD, sx, sy, (u) => {
        gl.uniform1i(u('uP'), 2);
        gl.uniform1i(u('uG'), 3);
        gl.uniform2f(u('uSize'), sx, sy);
        gl.uniform1f(u('uT'), p);
      }, D[L]);
      // `cur` stays the base (u0) while the two spare targets take turns holding the refined flow
      let src = cur;
      for (let i = 0; i < steps; i++) {
        const dst = spare[i % 2];
        glr.bindTarget(2, D[L]);
        glr.bindTarget(3, cur);
        glr.bindTarget(4, src);
        glr.render(ID.hs, HS, sx, sy, (u) => {
          gl.uniform1i(u('uD'), 2);
          gl.uniform1i(u('uG0'), 3);
          gl.uniform1i(u('uU'), 4);
          gl.uniform2f(u('uSize'), sx, sy);
          gl.uniform1f(u('uAlpha2'), a2);
        }, dst);
        src = dst;
      }
      // the refined flow is the next warp's base
      cur = src;
      spare = F[L].filter((t) => t !== cur);
    }
    g = cur;
  }

  const flow = g!;
  glr.bindTarget(2, flow);
  glr.render(ID.comp, COMP, w, h, (u) => {
    glr.rebind(0, 'sc:from');
    glr.rebind(1, 'sc:to');
    gl.uniform1i(u('uFrom'), 0);
    gl.uniform1i(u('uTo'), 1);
    gl.uniform1i(u('uG'), 2);
    gl.uniform2f(u('uSize'), flow.w, flow.h);
    gl.uniform1f(u('uT'), p);
    gl.uniform1f(u('uStrength'), Math.min(1, Math.max(0, o.strength)));
  });
  out.clearRect(0, 0, w, h);
  out.drawImage(glr.canvas, 0, 0, w, h);
  return true;
}
