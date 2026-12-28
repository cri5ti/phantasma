// Compression artifacts: the picture goes through what a JPEG (or one video frame) goes through — luma and colour split,
// colour kept at half resolution, a DCT of every 8×8 block, its coefficients rounded to the quality's steps, and back.
// Blocks, ringing around edges, smeared colour and banding all come out of that, not drawn on top. The DCT is separable,
// so it takes four GPU passes of 8 samples each (two forward, two back) per plane.
//
// The blocks sit on a grid of stage px (times Block size), so a preview proxy and the final render look alike.
import type { ParamDef, Values } from '../../core/params';
import { getGL, type Target } from '../../gen/shaders';

export const COMPRESS_PARAMS: ParamDef[] = [
  { key: 'quality', label: 'Quality', type: 'number', default: 20, min: 1, max: 100, step: 1, group: 'Effect', hint: 'as in JPEG: 100 is nearly untouched, 50 is faint, 20 is clearly compressed, under 8 falls apart into blocks' },
  { key: 'scale', label: 'Block size', type: 'number', default: 1, min: 0.5, max: 8, step: 0.1, group: 'Effect', hint: '1 = blocks of 8 stage px; 2 or more looks like low-resolution video blown up' },
  { key: 'chroma', label: 'Half-res colour', type: 'bool', default: true, group: 'Effect', static: true, hint: '4:2:0, as video does it: colour bleeds past edges' },
];

export interface CompressSpec { quality: number; scale: number; chroma: boolean }

/** an evaluated effect as a spec */
export function compressSpec(v: Values): CompressSpec {
  const n = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  return { quality: Math.min(100, Math.max(1, n(v.quality, 20))), scale: Math.max(0.25, n(v.scale, 1)), chroma: v.chroma !== false };
}

// Planes are kept with row 0 at the top, so the block grid starts at the picture's top left corner as a codec's does.
// Samples are 0…255 levels around 0 (luma − 128, colour as is).

// picture → (Y, Cb, Cr) at the codec's size, over black where see-through
const PREP = `
uniform sampler2D uSrc;
uniform vec2 uSize;     // codec size
uniform float uLod;
void main(){
  vec2 p = min(gl_FragCoord.xy, uSize - .5) / uSize;
  vec3 c = textureLod(uSrc, vec2(p.x, 1. - p.y), uLod).rgb * 255.;   // uploaded premultiplied
  outColor = vec4(
    dot(c, vec3(.299, .587, .114)) - 128.,
    dot(c, vec3(-.168736, -.331264, .5)),
    dot(c, vec3(.5, -.418688, -.081312)), 1.);
}`;

// colour at half resolution: the mean of each 2×2
const HALVE = `
uniform sampler2D uSrc;
void main(){
  ivec2 i = ivec2(gl_FragCoord.xy) * 2, m = textureSize(uSrc, 0) - 1;
  outColor = (texelFetch(uSrc, min(i, m), 0) + texelFetch(uSrc, min(i + ivec2(1, 0), m), 0)
    + texelFetch(uSrc, min(i + ivec2(0, 1), m), 0) + texelFetch(uSrc, min(i + 1, m), 0)) * .25;
}`;

// one direction of the 8-point DCT (uInv 0) or its inverse (1); the second forward pass also quantizes
const DCT = `
uniform sampler2D uSrc;
uniform ivec2 uDir;
uniform float uInv, uScale;   // uScale > 0: round to the quantization table scaled by it (percent)
uniform float uColour;
const float LQ[64] = float[64](
  16.,11.,10.,16.,24.,40.,51.,61.,   12.,12.,14.,19.,26.,58.,60.,55.,
  14.,13.,16.,24.,40.,57.,69.,56.,   14.,17.,22.,29.,51.,87.,80.,62.,
  18.,22.,37.,56.,68.,109.,103.,77.,  24.,35.,55.,64.,81.,104.,113.,92.,
  49.,64.,78.,87.,103.,121.,120.,101., 72.,92.,95.,98.,112.,100.,103.,99.);
const float CQ[64] = float[64](
  17.,18.,24.,47.,99.,99.,99.,99.,   18.,21.,26.,66.,99.,99.,99.,99.,
  24.,26.,56.,99.,99.,99.,99.,99.,   47.,66.,99.,99.,99.,99.,99.,99.,
  99.,99.,99.,99.,99.,99.,99.,99.,   99.,99.,99.,99.,99.,99.,99.,99.,
  99.,99.,99.,99.,99.,99.,99.,99.,   99.,99.,99.,99.,99.,99.,99.,99.);
float basis(int freq, int n){ return (freq == 0 ? .353553391 : .5) * cos(float((2 * n + 1) * freq) * .196349541); }
void main(){
  ivec2 at = ivec2(gl_FragCoord.xy), m = textureSize(uSrc, 0) - 1;
  int k = uDir.x == 1 ? at.x % 8 : at.y % 8;
  ivec2 start = at - uDir * k;
  vec3 sum = vec3(0.);
  for (int n = 0; n < 8; n++)
    sum += texelFetch(uSrc, min(start + uDir * n, m), 0).rgb * (uInv > .5 ? basis(n, k) : basis(k, n));
  if (uScale > 0.) {
    int i = (at.y % 8) * 8 + at.x % 8;
    float ql = clamp(floor((LQ[i] * uScale + 50.) / 100.), 1., 255.);
    float qc = clamp(floor((CQ[i] * uScale + 50.) / 100.), 1., 255.);
    vec3 q = uColour > .5 ? vec3(qc) : vec3(ql, qc, qc);
    sum = floor(sum / q + .5) * q;
  }
  outColor = vec4(sum, 1.);
}`;

// back to RGB at the picture's own size; see-through stays as it was
const COMPOSE = `
uniform sampler2D uSrc, uLuma, uChroma;
uniform vec2 uSize;        // codec size
uniform float uSub;        // codec px per colour sample
vec3 plane(sampler2D t, vec2 p, float sub){
  return texture(t, clamp(p / sub, vec2(.5), ceil(uSize / sub) - .5) / vec2(textureSize(t, 0))).rgb;
}
void main(){
  float a = texture(uSrc, vUv).a;
  vec2 p = vec2(vUv.x, 1. - vUv.y) * uSize;
  float y = plane(uLuma, p, 1.).r + 128.;
  vec2 c = plane(uChroma, p, uSub).gb;
  vec3 rgb = vec3(y + 1.402 * c.y, y - .344136 * c.x - .714136 * c.y, y + 1.772 * c.x) / 255.;
  outColor = vec4(a > 0. ? clamp(rgb / a, 0., 1.) : vec3(0.), a);
}`;

const up8 = (n: number) => Math.ceil(n / 8) * 8;

/** `img` (w × h, `px` of its pixels per stage px) compressed into `out` (sized like it) */
export function applyCompress(s: CompressSpec, img: TexImageSource, w: number, h: number, px: number, out: CanvasRenderingContext2D) {
  const glr = getGL();
  if (!glr.canFloat()) throw new Error('this GPU cannot render to float textures');
  const step = Math.max(1e-3, px * s.scale); // picture px per codec px
  const cw = Math.min(4096, Math.max(8, Math.round(w / step))), ch = Math.min(4096, Math.max(8, Math.round(h / step)));
  const qs = s.quality < 50 ? 5000 / s.quality : 200 - 2 * s.quality;

  const prep = glr.target('jpg:prep', up8(cw), up8(ch), true);
  glr.render('fx:jpg:prep', PREP, prep.w, prep.h, (u, gl) => {
    glr.upload(0, 'fx:jpg', img, { premultiply: true, mip: true });
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform2f(u('uSize'), cw, ch);
    gl.uniform1f(u('uLod'), Math.max(0, Math.log2(Math.max(w / cw, h / ch))));
  }, prep);

  /** a plane through the DCT, quantization and back */
  const code = (name: string, src: Target, colour: boolean): Target => {
    const a = glr.target(`jpg:${name}:a`, up8(src.w), up8(src.h), true), b = glr.target(`jpg:${name}:b`, a.w, a.h, true);
    const pass = (from: Target, to: Target, x: number, y: number, inv: boolean, scale: number) => glr.render('fx:jpg:dct', DCT, to.w, to.h, (u, gl) => {
      glr.bindTarget(1, from);
      gl.uniform1i(u('uSrc'), 1);
      gl.uniform2i(u('uDir'), x, y);
      gl.uniform1f(u('uInv'), inv ? 1 : 0);
      gl.uniform1f(u('uScale'), scale);
      gl.uniform1f(u('uColour'), colour ? 1 : 0);
    }, to);
    pass(src, a, 1, 0, false, 0);
    pass(a, b, 0, 1, false, Math.max(0.001, qs));
    pass(b, a, 1, 0, true, 0);
    pass(a, b, 0, 1, true, 0);
    return b;
  };

  // full-res colour goes along with the luma; half-res colour is coded as a plane of its own
  const luma = code('luma', prep, false);
  let chroma = luma;
  if (s.chroma) {
    const half = glr.target('jpg:half', prep.w / 2, prep.h / 2, true);
    glr.render('fx:jpg:halve', HALVE, half.w, half.h, (u, gl) => {
      glr.bindTarget(1, prep);
      gl.uniform1i(u('uSrc'), 1);
    }, half);
    chroma = code('chroma', half, true);
  }

  const canvas = glr.render('fx:jpg:compose', COMPOSE, w, h, (u, gl) => {
    glr.rebind(0, 'fx:jpg');
    glr.bindTarget(1, luma);
    glr.bindTarget(2, chroma);
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform1i(u('uLuma'), 1);
    gl.uniform1i(u('uChroma'), 2);
    gl.uniform2f(u('uSize'), cw, ch);
    gl.uniform1f(u('uSub'), s.chroma ? 2 : 1);
  });
  out.drawImage(canvas, 0, 0, w, h);
}
