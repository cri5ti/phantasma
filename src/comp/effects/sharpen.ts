// Sharpen: an unsharp mask, run as a step of the clip's effect stack like any other pixel effect — what is above it in the
// list has run on the clip's own pixels, what is below it runs on the result. At its place the picture is also enlarged to
// the size it is shown at (with the project's Scaling kernel), so the sharpening works on output pixels: footage enlarged
// from 720p to 4K gets a halo as fine as the frame instead of one stretched along with the picture, and effects below it
// (film grain, glow) then run at the frame's resolution, on a picture that is already sharp.
import { effectsOf } from '../../core/effects';
import type { ParamDef, Values } from '../../core/params';
import type { Layer, Resample } from '../../core/types';
import { getGL } from '../../gen/shaders';

export const SHARPEN_PARAMS: ParamDef[] = [
  { key: 'amount', label: 'Amount', type: 'number', default: 0.8, min: 0, max: 5, step: 0.05, group: 'Effect', hint: 'how much of the detail is added back: 0.3 subtle, 0.8 clear, above 1.5 crunchy' },
  { key: 'radius', label: 'Radius', type: 'number', default: 1.5, min: 0.3, max: 8, step: 0.1, group: 'Effect', hint: 'the size of the detail it works on, in stage px (the output frame\'s pixels): about 1 for fine texture, 2–3 for the edges of 720p footage enlarged to 4K' },
  { key: 'coring', label: 'Noise floor', type: 'number', default: 0, min: 0, max: 0.2, step: 0.005, group: 'Effect', hint: 'detail weaker than this is left alone, so grain, noise and compression blocks are not sharpened along with the picture' },
  { key: 'halo', label: 'Halo limit', type: 'number', default: 0.6, min: 0, max: 1, step: 0.05, group: 'Effect', hint: '0 = unlimited (bright and dark outlines along edges) · 1 = a pixel never goes brighter or darker than its surroundings, so edges get steeper without halos' },
  { key: 'luma', label: 'Luma only', type: 'bool', default: true, group: 'Effect', static: true, hint: 'sharpen brightness only: no colour fringes along edges' },
];

/** the clip's enabled sharpen effect */
export const sharpenEffect = (l: Pick<Layer, 'effects'>) => effectsOf(l).find((e) => e.type === 'sharpen' && e.enabled);

export interface SharpenSpec { amount: number; radius: number; coring: number; halo: number; luma: boolean }

/** an evaluated effect as a spec (null: nothing to add) */
export function sharpenSpec(v: Values): SharpenSpec | null {
  const n = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const amount = Math.max(0, n(v.amount, 0.8));
  if (amount <= 0) return null;
  return { amount, radius: Math.max(0.1, n(v.radius, 1.5)), coring: Math.max(0, n(v.coring, 0)), halo: Math.min(1, Math.max(0, n(v.halo, 0.6))), luma: v.luma !== false };
}

// Straight-alpha picture in and out (as every effect pass); the filtering is done on premultiplied colour.
const FRAG = `
uniform sampler2D uSrc;
uniform vec2 uIn;       // the input picture's size
uniform int uMode;      // how it is enlarged: 0 bilinear, 1 Catmull-Rom, 2 Lanczos-3
uniform vec4 uSharp;    // amount, radius (output px), coring, halo limit
uniform float uLuma;
vec4 pm(vec4 t){ return vec4(t.rgb * t.a, t.a); }
vec4 px(ivec2 i){ return pm(texelFetch(uSrc, clamp(i, ivec2(0), ivec2(uIn) - 1), 0)); }
// the result kept within the range of the four texels around the spot (softened): no ringing along sharp edges
vec4 tame(vec4 r, vec2 sp){
  ivec2 i = ivec2(floor(sp - .5));
  vec4 a = px(i), b = px(i + ivec2(1, 0)), c = px(i + ivec2(0, 1)), d = px(i + 1);
  r = mix(r, clamp(r, min(min(a, b), min(c, d)), max(max(a, b), max(c, d))), .8);
  r.a = clamp(r.a, 0., 1.);
  r.rgb = clamp(r.rgb, 0., r.a);
  return r;
}
vec4 cr(float f){ return vec4(f * (-.5 + f * (1. - .5 * f)), 1. + f * f * (-2.5 + 1.5 * f), f * (.5 + f * (2. - 1.5 * f)), f * f * (-.5 + .5 * f)); }
vec4 catmull(vec2 sp){
  vec2 base = floor(sp - .5), f = sp - (base + .5);
  vec4 wx = cr(f.x), wy = cr(f.y);
  ivec2 i0 = ivec2(base) - 1;
  vec4 r = vec4(0.);
  for (int j = 0; j < 4; j++) for (int k = 0; k < 4; k++) r += px(i0 + ivec2(k, j)) * (wx[k] * wy[j]);
  return tame(r, sp);
}
float lz(float x){
  x = abs(x);
  if (x < 1e-4) return 1.;
  if (x >= 3.) return 0.;
  float p = 3.14159265 * x;
  return 3. * sin(p) * sin(p / 3.) / (p * p);
}
vec4 lanczos(vec2 sp){
  vec2 base = floor(sp - .5), f = sp - (base + .5);
  ivec2 i0 = ivec2(base);
  float wx[6], wy[6];
  float sx = 0., sy = 0.;
  for (int k = 0; k < 6; k++) { wx[k] = lz(float(k - 2) - f.x); wy[k] = lz(float(k - 2) - f.y); sx += wx[k]; sy += wy[k]; }
  vec4 r = vec4(0.);
  for (int j = 0; j < 6; j++) {
    vec4 row = vec4(0.);
    for (int k = 0; k < 6; k++) row += px(i0 + ivec2(k - 2, j - 2)) * wx[k];
    r += row * wy[j];
  }
  return tame(r / (sx * sy), sp);
}
void main(){
  vec2 sp = vUv * uIn;
  // texels per output px: below 1 the picture is being enlarged
  float mag = max(uIn.x / uRes.x, uIn.y / uRes.y);
  vec4 c = uMode == 1 && mag < 1. ? catmull(sp) : uMode == 2 && mag < 1. ? lanczos(sp) : pm(texture(uSrc, vUv));
  // the soft version: a Gaussian-weighted spiral of samples around the pixel
  float sg = max(uSharp.y, .05);
  vec4 sum = c; float ws = 1.;
  vec3 lo = c.rgb, hi = c.rgb;
  for (int i = 0; i < 16; i++) {
    float f = (float(i) + .5) / 16., r = sqrt(f) * sg * 2., a = float(i) * 2.39996;
    vec4 t = pm(texture(uSrc, clamp(vUv + vec2(cos(a), sin(a)) * r / uRes, 0., 1.)));
    float w = exp(-2. * f);
    sum += t * w; ws += w;
    lo = min(lo, t.rgb); hi = max(hi, t.rgb);
  }
  vec3 d = c.rgb - sum.rgb / ws;
  if (uLuma > .5) d = vec3(dot(d, vec3(.2126, .7152, .0722)));
  d = sign(d) * max(abs(d) - uSharp.z * c.a, 0.);
  vec3 r = c.rgb + d * uSharp.x;
  r = clamp(mix(r, clamp(r, lo, hi), uSharp.w), 0., c.a);
  outColor = vec4(c.a > 1e-5 ? r / c.a : vec3(0.), c.a);
}`;

const MODE: Record<Resample, number> = { bilinear: 0, bicubic: 1, lanczos: 2 };

/** `img` (w × h) enlarged to outW × outH and sharpened into `out`; radius in output px */
export function applySharpen(s: SharpenSpec, img: TexImageSource, w: number, h: number, outW: number, outH: number, radius: number, mode: Resample, out: CanvasRenderingContext2D) {
  const glr = getGL();
  const canvas = glr.render('fx:sharpen', FRAG, outW, outH, (u, gl) => {
    glr.upload(0, 'fx:input', img);
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform2f(u('uRes'), outW, outH);
    gl.uniform2f(u('uIn'), w, h);
    gl.uniform1i(u('uMode'), MODE[mode] ?? 1);
    gl.uniform4f(u('uSharp'), s.amount, radius, s.coring, s.halo);
    gl.uniform1f(u('uLuma'), s.luma ? 1 : 0);
  });
  out.drawImage(canvas, 0, 0, outW, outH);
}
